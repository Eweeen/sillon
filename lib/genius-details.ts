import { load } from "cheerio";
import { addDays, normalize, todayInParis } from "./catalog.ts";
import type { ProjectDetails, Release } from "./catalog.ts";
import { GeniusHttpError, geniusEnabled, geniusLink, geniusResponse } from "./genius-http.ts";
import { database, getImportedRelease, getProjectDetails, saveProjectDetails } from "./store.ts";

export type GeniusProjectInput = Pick<Release, "id" | "title" | "artist" | "url" | "date">;
const hours = 3_600_000;
const inProgress = new Map<string, Promise<ProjectDetails | null>>();
const albumPath = /^\/albums\/[^/]+\/[^/]+\/?$/i;
const annotationPath = /^\/\d+\/[^/]*discographie[^/]*\/[^/]+$/i;

export function geniusCover(value?: string) {
  try {
    const url = new URL(value ?? "");
    if (!["https://images.genius.com", "https://t2.genius.com"].includes(url.origin) || url.username || url.password) return undefined;
    if (!url.pathname || /default|placeholder|genius-icon/i.test(url.pathname)) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function geniusProjectLink(value: string) {
  const url = geniusLink(value);
  if (!url) return undefined;
  const { pathname } = new URL(url);
  if (annotationPath.test(pathname) || (albumPath.test(pathname) && !/\/albums\/(?:genius-france|genius-translations)\//i.test(pathname))) return url;
  return undefined;
}

export function parseGeniusProject(html: string, url: string, requested = url): ProjectDetails | null {
  const $ = load(html);
  const meta = (name: string) => $(`meta[property="og:${name}"]`).first().attr("content");
  const source = geniusProjectLink(geniusLink(meta("url"), url) ?? url);
  if (!source) return null;
  const path = new URL(source).pathname;
  const cover = geniusCover(meta("image"));
  const tracks: ProjectDetails["tracks"] = [];
  if (albumPath.test(path)) {
    $(".chart_row-content-title, [data-testid='track-title']").each((_, element) => {
      const node = $(element).clone();
      node.find(".chart_row-content-title-subtitle").remove();
      const title = node.text().replace(/\s+/g, " ").trim();
      const link = geniusLink($(element).closest("a").attr("href"), source);
      if (title && title.length <= 280 && tracks.length < 150) tracks.push({ title, url: link });
    });
  } else if (annotationPath.test(path) && meta("type") === "rap_genius:annotation") {
    const original = geniusProjectLink(requested);
    if (!original || new URL(original).pathname.split("/")[1] !== path.split("/")[1]) return null;
    const notes = (meta("description") ?? "").split(/\r?\n/).map((line) => line.trim());
    const start = notes.findIndex((line) => /^(?:track\s*list|liste des titres|morceaux|titres|pistes)\s*[:：]?$/i.test(line));
    if (start >= 0) {
      const trackNumber = /^\d+[.)-]\s*/;
      let numbered = false;
      let separated = false;
      for (const line of notes.slice(start + 1)) {
        if (!line) { separated = true; continue; }
        if (/^(?:productions?|crédits?|liens?|date de sortie|pochette|détails)\s*(?:[:：]|$)/i.test(line) ||
            (separated && numbered && !trackNumber.test(line))) break;
        numbered ||= trackNumber.test(line);
        separated = false;
        const title = line.replace(/^(?:\d+[.)-]\s*|[•–-]\s+)/, "").trim();
        if (title && title.length <= 280 && tracks.length < 150) tracks.push({ title });
      }
    }
  } else return null;
  return cover || tracks.length ? { url: source, cover, tracks } : null;
}

interface SearchHit {
  name?: string; url?: string; primary_artist_names?: string; artist?: { name?: string };
  release_date_components?: { year?: number };
}

function artistKey(value: string) {
  return normalize(value.replace(/\s*\((?:FRA|FR|BEL|BE|CHE|CH|CAN|CA|QC|GBR|UK|USA|US)\)\s*$/i, ""));
}

async function searchAlbum(release: GeniusProjectInput, request: typeof fetch) {
  const url = new URL("https://genius.com/api/search/album");
  url.searchParams.set("per_page", "6");
  url.searchParams.set("q", `${release.artist} ${release.title}`);
  const { response } = await geniusResponse(url, "application/json", request);
  const data = await response.json() as { response?: { sections?: { hits?: { result?: SearchHit }[] }[] } };
  for (const section of data.response?.sections ?? []) {
    for (const { result } of section.hits ?? []) {
      if (!result) continue;
      const artist = result.primary_artist_names ?? result.artist?.name;
      const year = result.release_date_components?.year;
      if (typeof result.name !== "string" || typeof artist !== "string" || normalize(result.name) !== normalize(release.title) ||
        artistKey(artist) !== artistKey(release.artist) || (year && String(year) !== release.date.slice(0, 4))) continue;
      const link = geniusLink(result.url);
      if (link && albumPath.test(new URL(link).pathname)) return link;
    }
  }
}

export async function fetchGeniusProject(release: GeniusProjectInput, request = fetch) {
  const parsedUrl = geniusLink(release.url);
  if (!parsedUrl) return { details: null, failed: false };
  const path = new URL(parsedUrl).pathname;
  let failed = false;
  const read = async (url: string) => {
    try {
      const result = await geniusResponse(url, "text/html", request);
      return parseGeniusProject(await result.response.text(), result.url, url);
    } catch (error) {
      if (!(error instanceof GeniusHttpError && error.status === 404)) failed = true;
      return null;
    }
  };
  let album = albumPath.test(path) ? await read(parsedUrl) : null;
  if (!album && !albumPath.test(path)) {
    try {
      const match = await searchAlbum(release, request);
      if (match) album = await read(match);
    } catch { failed = true; }
  }
  if (album?.cover && album.tracks.length) return { details: album, failed };
  const annotation = annotationPath.test(path) ? await read(parsedUrl) : null;
  const details = album ? { ...album, cover: album.cover ?? annotation?.cover,
    tracks: album.tracks.length ? album.tracks : annotation?.tracks ?? [] } : annotation;
  return { details, failed };
}

export async function loadProjectDetails(id: string, request = fetch, now = new Date()): Promise<ProjectDetails | null> {
  const active = inProgress.get(id);
  if (active) return active;
  const release = getImportedRelease(id);
  if (release?.source !== "genius") return null;
  const cached = getProjectDetails(id);
  if (!geniusEnabled() || cached.retryAt > now.getTime()) return cached.details;
  const refresh = async () => {
    const { details, failed } = await fetchGeniusProject(release, request);
    const upcoming = release.date >= todayInParis(now).slice(0, release.date.length);
    const interval = failed ? hours / 4 : upcoming ? 6 * hours : details?.cover && details.tracks.length ? 30 * 24 * hours : 3 * 24 * hours;
    const project = failed && cached.details?.cover && cached.details.tracks.length ? cached.details : details;
    saveProjectDetails(id, project, now.getTime() + interval);
    return getProjectDetails(id).details;
  };
  const promise = refresh().finally(() => inProgress.delete(id));
  inProgress.set(id, promise);
  return promise;
}

export async function enrichRecentProjects(now = new Date()) {
  const today = todayInParis(now);
  const targets = database().prepare(`SELECT r.id FROM releases r LEFT JOIN project_details d ON d.release = r.id
    WHERE r.active = 1 AND r.source = 'genius' AND length(r.date) = 10 AND r.date BETWEEN ? AND ? AND COALESCE(d.retry_at, 0) <= ?
    ORDER BY r.first_seen DESC, ABS(julianday(r.date) - julianday(?)), r.id LIMIT 8`)
    .all(addDays(today, -14), addDays(today, 30), now.getTime(), today);
  for (const [index, { id }] of targets.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, 450));
    await loadProjectDetails(String(id));
  }
}
