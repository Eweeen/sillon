import { load } from "cheerio";
import { GENIUS_URL, normalize, releaseId, todayInParis } from "./catalog.ts";
import type { Release, ReleaseType } from "./catalog.ts";
import { database, replacePages } from "./store.ts";
import type { ImportedPage } from "./store.ts";
import { geniusLink, geniusResponse } from "./genius-http.ts";

const YEAR = /\b(19[89]\d|20\d{2})\b/;
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const MONTH = "janv(?:ier)?\\.?|f[ée]vr?(?:ier)?\\.?|mars|avr(?:il)?\\.?|mai|juin|juil(?:let)?\\.?|ao[uû]t|sept(?:embre)?\\.?|oct(?:obre)?\\.?|nov(?:embre)?\\.?|d[ée]c(?:embre)?\\.?";
const TYPE = /\s*[\[(](album|ep|mixtape|single|compilation|réédition|deluxe)[\])]\s*$/i;
const TYPES: Record<string, ReleaseType> = { album: "Album", ep: "EP", mixtape: "Mixtape", single: "Single", compilation: "Compilation", reedition: "Album", deluxe: "Album" };

export function findYearPages(html: string) {
  const $ = load(html);
  const years = new Map<string, string>();
  $("a[href]").each((_, element) => {
    const href = geniusLink($(element).attr("href"), GENIUS_URL);
    if (!href) return;
    const path = new URL(href).pathname;
    const label = normalize($(element).text());
    if (!/discographie/.test(path.toLowerCase()) && !/discographie/.test(label)) return;
    if (!(path.endsWith("-lyrics") || path.endsWith("-annotated"))) return;
    const year = (path.match(YEAR) ?? label.match(YEAR))?.[1];
    if (year && !years.has(year)) years.set(year, href);
  });
  return years;
}

type Line = { text: string; albums: { title: string; url: string }[]; annotation?: string };
type HtmlNode = { type: string; data?: string; name?: string; attribs?: Record<string, string>; children?: HtmlNode[] };

function extractLines(html: string, page: string) {
  const $ = load(html);
  const candidates = $("[data-lyrics-container='true'], .lyrics, [class*='Lyrics__Container']");
  const lines: Line[] = [];
  let current: Line = { text: "", albums: [] };
  const flush = () => {
    if (current.text.trim()) lines.push(current);
    current = { text: "", albums: [] };
  };
  const visit = (node: HtmlNode) => {
    if (node.type === "text") { current.text += node.data ?? ""; return; }
    if (!node.name || node.attribs?.["data-exclude-from-selection"] === "true" || /^(?:script|style|button|img|svg)$/i.test(node.name)) return;
    if (node.name === "br") { flush(); return; }
    if (node.name === "td" && current.text.trim()) current.text += " — ";
    const block = /^(?:p|div|h[1-6]|li|tr|section)$/i.test(node.name);
    if (block) flush();
    if (node.name === "a") {
      const link = geniusLink(node.attribs?.href, page);
      if (link) {
        const path = new URL(link).pathname;
        if (path.startsWith("/albums/")) current.albums.push({ title: $(node as Parameters<typeof $>[0]).text().trim(), url: link });
        if (/^\/\d+\/[^/]*discographie[^/]*\/[^/]+$/i.test(path)) current.annotation = link;
      }
    }
    node.children?.forEach(visit);
    if (block) flush();
  };
  candidates.each((_, root) => {
    if ($(root).parents("[data-lyrics-container='true'], .lyrics, [class*='Lyrics__Container']").length) return;
    (root.children as HtmlNode[]).forEach(visit);
    flush();
  });
  return lines;
}

function monthNumber(value: string) {
  const key = normalize(value).replace(/\s/g, "");
  return MONTHS.findIndex((month) => month.startsWith(key)) + 1;
}

function dateValue(year: string, month: number, day = 0) {
  const pad = (value: number) => String(value).padStart(2, "0");
  if (month < 1 || month > 12) return null;
  if (day < 0 || day > new Date(Date.UTC(Number(year), month, 0)).getUTCDate()) return null;
  return `${year}-${pad(month)}${day ? `-${pad(day)}` : ""}`;
}

const namedDate = new RegExp(`^(?:(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\\s+)?(\\d{1,2})(?:er)?\\s+(${MONTH})(?:\\s+(${YEAR.source}))?(?=$|\\s|[:–—-])`, "i");
const monthHeading = new RegExp(`^(${MONTH})(?:\\s+${YEAR.source})?\\s*:?\\s*$`, "i");
const unconfirmedHeading = /^dates?\s+à\s+confirmer\s*:?$/i;
const uncertainHeading = /^(?:dates?\s+(?:non connues?|inconnues?)|sans date|prochainement|sorties? à venir|à venir)\s*:?$/i;

function parseYear(html: string, page: string, year: string) {
  let period = year;
  let announced = false;
  let unconfirmed = false;
  const unique = new Map<string, Release>();
  const excluded = new Set<string>();
  for (const line of extractLines(html, page)) {
    let text = line.text.replace(/\s+/g, " ").trim().replace(/^[•*–—-]+\s*/, "").trim();
    if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1).trim();
    if (!text) continue;
    const month = text.match(monthHeading);
    if (month) {
      period = dateValue(year, monthNumber(month[1])) ?? year;
      announced = false;
      unconfirmed = false;
      continue;
    }
    const isUnconfirmedHeading = unconfirmedHeading.test(text);
    if (isUnconfirmedHeading || uncertainHeading.test(text)) {
      period = year;
      announced = /prochainement|à venir/i.test(text);
      unconfirmed = isUnconfirmedHeading;
      continue;
    }
    let date = period;
    const numeric = text.match(/^(\d{1,2}|[x?]{1,2})(?:er)?[/.\-](\d{1,2}|[x?]{1,2})(?:[/.\-](19[89]\d|20\d{2}))?\/?(?=$|\s|[:–—-])/i);
    const named = text.match(namedDate);
    const dayOnly = text.match(/^(\d{1,2})(?:er)?\s*[:–—]\s*/);
    const entryDate = numeric ?? named ?? (period.length >= 7 ? dayOnly : null);
    if (entryDate) {
      const month = numeric ? Number(numeric[2]) : named ? monthNumber(named[2]) : Number(period.slice(5, 7));
      const entryYear = entryDate[3] ?? year;
      const day = Number(entryDate[1]);
      const parsed = numeric && Number.isNaN(month) ? entryYear : dateValue(entryYear, month, Number.isNaN(day) ? 0 : day);
      if (!parsed) continue;
      date = parsed;
      text = text.slice(entryDate[0].length).replace(/^\s*[:–—-]+\s*/, "").trim();
      if (!text) { period = date; continue; }
    }
    const type = TYPES[normalize(text.match(TYPE)?.[1] ?? "")] ?? "Projet";
    text = text.replace(TYPE, "").trim();
    const separator = text.match(/\s+[—–-]\s+|\s+:\s+/);
    if (!separator || separator.index === undefined) continue;
    const left = text.slice(0, separator.index).trim();
    const right = text.slice(separator.index + separator[0].length).trim().replace(/^[«“"]\s*|\s*[»”"]$/g, "");
    if (!left || !right || left.length > 160 || right.length > 240 || !/\p{L}/u.test(text)) continue;
    const id = releaseId(left, right);
    if (id === ":") continue;
    if (unconfirmed) {
      excluded.add(id);
      continue;
    }
    const album = line.albums.find((link) => normalize(link.title) === normalize(right)) ?? line.albums[0];
    const release: Release = { id, title: right, artist: left, date, type, announced,
      url: album?.url ?? line.annotation ?? page, source: "genius" };
    const previous = unique.get(id);
    if (!previous || previous.date.length < date.length) unique.set(id, release);
  }
  return { releases: [...unique.values()], excludedIds: [...excluded].filter((id) => !unique.has(id)) };
}

export function parseGeniusYear(html: string, page: string, year: string): Release[] {
  return parseYear(html, page, year).releases;
}

export function readGeniusPage(html: string, page: string, year: string): ImportedPage {
  const { releases, excludedIds } = parseYear(html, page, year);
  if (excludedIds.length) return { page, releases, excludedIds };
  if (releases.length) return { page, releases };
  const lines = extractLines(html, page).map(({ text }) => text.replace(/\s+/g, " ").trim());
  const months = new Set(lines.flatMap((line) => {
    const heading = line.match(monthHeading);
    return heading ? [monthNumber(heading[1])] : [];
  }));
  if (months.size === 12 && lines.every((line) => monthHeading.test(line) || uncertainHeading.test(line) ||
      unconfirmedHeading.test(line) || /^[-–—]+$/.test(line))) {
    return { page, releases, empty: true };
  }
  throw new Error("Aucune sortie reconnue sur cette page.");
}

export async function fetchGenius(url: string) {
  const { response } = await geniusResponse(url);
  return response.text();
}

export type PublishGeniusPage = (page: string, year: string, html: string) => Promise<number>;

export async function syncGenius({ all = false, archives = false, years, publish }: {
  all?: boolean;
  archives?: boolean;
  years?: string[];
  publish?: PublishGeniusPage;
} = {}) {
  const index = await fetchGenius(GENIUS_URL);
  const yearPages = findYearPages(index);
  if (!yearPages.size) throw new Error("Aucune page annuelle détectée sur Genius.");
  const currentYear = Number(todayInParis().slice(0, 4));
  const existing = publish ? null : new Set(database().prepare("SELECT page FROM imported_pages UNION SELECT page FROM releases WHERE active = 1")
    .all().map((row) => row.page));
  const targets = [...yearPages].filter(([year, page]) => {
    if (years) return years.includes(year);
    if (archives) return Number(year) < currentYear;
    return all || Number(year) >= currentYear - 1 || (existing && !existing.has(page));
  })
    .sort(([a], [b]) => b.localeCompare(a));
  let pages = 0;
  let releases = 0;
  const failed: { year: string; error: string }[] = [];
  for (const [year, page] of targets) {
    if (pages || failed.length) await new Promise((resolve) => setTimeout(resolve, 450));
    let imported: ImportedPage | undefined;
    try {
      const html = await fetchGenius(page);
      if (publish) {
        releases += await publish(page, year, html);
      } else {
        imported = readGeniusPage(html, page, year);
      }
    } catch (error) {
      failed.push({ year, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (imported) {
      replacePages([imported]);
      releases += imported.releases.length;
    }
    pages++;
  }
  return { pages, releases, failed };
}
