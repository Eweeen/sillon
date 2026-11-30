import { load } from "cheerio";
import { normalize, TRACKMUSIK_URL } from "./catalog.ts";
import type { Release, ReleaseArtwork } from "./catalog.ts";

type ArtworkProject = Pick<Release, "artist" | "title" | "date" | "type"> & Partial<Pick<Release, "source" | "url">>;

function albumKey(value: string) {
  return normalize(value.replace(/\s+[-–—]\s+(?:single|ep|album)\s*$/i, ""));
}

async function linkedAppleAlbum(project: ArtworkProject, request: typeof fetch) {
  if (project.source !== "trackmusik" || !project.url) return undefined;
  const source = URL.parse(project.url);
  if (!source || source.origin !== new URL(TRACKMUSIK_URL).origin || source.username || source.password ||
      !source.pathname.startsWith("/media/")) return undefined;
  try {
    const response = await request(source, { cache: "no-store", signal: AbortSignal.timeout(6000), redirect: "error" });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const $ = load(await response.text());
    const ids = new Set($("a[href]").toArray().flatMap((element) => {
      const link = URL.parse($(element).attr("href") ?? "");
      const id = link?.origin === "https://music.apple.com" && link.pathname.match(/\/album\/(?:[^/]+\/)?(\d+)\/?$/)?.[1];
      return id ? [id] : [];
    }));
    return ids.size === 1 ? [...ids][0] : undefined;
  } catch {
    return undefined;
  }
}

export async function findAppleArtwork(project: ArtworkProject, request = fetch): Promise<ReleaseArtwork | null> {
  const id = await linkedAppleAlbum(project, request);
  const endpoint = new URL(id ? "https://itunes.apple.com/lookup" : "https://itunes.apple.com/search");
  endpoint.search = new URLSearchParams(id ? { id, country: "FR", entity: "album" } : {
    term: `${project.artist} ${project.title}`, country: "FR", media: "music", entity: "album", limit: "20",
  }).toString();
  const response = await request(endpoint, { cache: "no-store", signal: AbortSignal.timeout(6000), redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Apple a renvoyé HTTP ${response.status}.`);
  }
  const data = await response.json() as { results?: Record<string, unknown>[] };
  for (const album of Array.isArray(data.results) ? data.results : []) {
    if (!album || typeof album.artistName !== "string" || typeof album.collectionName !== "string" ||
        typeof album.releaseDate !== "string" || normalize(album.artistName) !== normalize(project.artist) ||
        albumKey(album.collectionName) !== albumKey(project.title) || album.releaseDate.slice(0, 4) !== project.date.slice(0, 4)) continue;
    if (project.type !== "Single" && project.type !== "Projet" && /\s+[-–—]\s+single\s*$/i.test(album.collectionName)) continue;

    const cover = typeof album.artworkUrl100 === "string" ? URL.parse(album.artworkUrl100) : null;
    const destination = typeof album.collectionViewUrl === "string" ? URL.parse(album.collectionViewUrl) : null;
    if (cover?.protocol !== "https:" || !cover.hostname.endsWith(".mzstatic.com") || cover.username || cover.password ||
        !destination || !["https://music.apple.com", "https://itunes.apple.com"].includes(destination.origin) ||
        destination.username || destination.password) continue;
    return { cover: cover.href, appleUrl: destination.href };
  }
  return null;
}
