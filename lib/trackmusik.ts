import { load } from "cheerio";
import { normalize, releaseId, TRACKMUSIK_URL } from "./catalog.ts";
import type { Release, ReleaseType } from "./catalog.ts";
import { replacePages } from "./store.ts";

const months = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const types: Record<string, ReleaseType> = {
  album: "Album", ep: "EP", mixtape: "Mixtape", single: "Single", compilation: "Compilation",
};

function parseDate(value: string) {
  const date = normalize(value).match(/^(\d{1,2})(?:er)? ([a-z]+) (20\d{2})$/);
  if (!date) return undefined;
  const [, day, month, year] = date;
  const monthNumber = months.indexOf(month) + 1;
  if (!monthNumber) return undefined;
  const result = `${year}-${String(monthNumber).padStart(2, "0")}-${day.padStart(2, "0")}`;
  const parsed = new Date(`${result}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === result ? result : undefined;
}

export function parseTrackMusik(html: string): Release[] {
  const $ = load(html);
  const cards = $(".projet.music.csoon, .projet.music.clast");
  if (!cards.length) throw new Error("Aucune sortie détectée sur TrackMusik.");

  const releases = new Map<string, Release>();
  const origin = new URL(TRACKMUSIK_URL).origin;
  for (const card of cards.toArray()) {
    const item = $(card);
    const entry = item.find(".details > a.title").first();
    const title = entry.text().replace(/\s+[-–—]\s+(?:single|ep|album)\s*$/i, "").trim();
    const artist = item.find(".details > .subtitle-contenu").first().text().trim();
    const date = parseDate(item.find(".datepublish").first().text());
    const href = entry.attr("href");
    const url = href ? URL.parse(href, origin) : null;
    if (!title || !artist || !date || !url || url.origin !== origin || url.username || url.password || !url.pathname.startsWith("/media/")) {
      throw new Error("Une fiche TrackMusik ne contient pas les informations de sortie attendues.");
    }

    const type = types[normalize(item.find(".release-type").first().text())] ?? "Projet";
    const id = releaseId(artist, title);
    if (!releases.has(id)) releases.set(id, { id, title, artist, type, date, url: url.href, source: "trackmusik" });
  }
  return [...releases.values()];
}

export async function syncTrackMusik(request = fetch) {
  const response = await request(TRACKMUSIK_URL, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: "text/html", "User-Agent": "Sillon/0.1 (rap release catalog)" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`TrackMusik a refusé la requête (HTTP ${response.status}).`);
  }
  const releases = parseTrackMusik(await response.text());
  replacePages([{ page: TRACKMUSIK_URL, releases, rolling: true }]);
  return releases.length;
}
