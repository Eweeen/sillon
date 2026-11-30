export const GENIUS_URL = "https://genius.com/albums/Genius-france/Discographie-du-rap-francais";
export const TRACKMUSIK_URL = "https://www.trackmusik.fr/media/albums-rap-francais";
export const RELEASE_TYPES = ["Album", "EP", "Mixtape", "Single", "Compilation", "Projet"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export interface ReleaseArtwork {
  cover: string;
  appleUrl?: string;
}

export interface Release {
  id: string;
  title: string;
  artist: string;
  type: ReleaseType;
  date: string;
  announced?: boolean;
  url: string;
  cover?: string;
  appleArtwork?: ReleaseArtwork;
  source: "genius" | "trackmusik" | "selection";
}

export interface ProjectDetails {
  url: string;
  cover?: string;
  tracks: { title: string; url?: string }[];
}

export interface ArtistFollow { id: string; name: string }

export interface Catalog {
  releases: Release[];
  syncedAt: string | null;
  source: Release["source"] | "mixed";
  today: string;
}

export interface Preferences {
  watching: string[];
  artists: ArtistFollow[];
  email: string;
  discord: string;
  emailEnabled: boolean;
  discordEnabled: boolean;
  leadDays: number;
  emailAvailable: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  watching: [], artists: [], email: "", discord: "", emailEnabled: false, discordEnabled: false,
  leadDays: 0, emailAvailable: false,
};

export function normalize(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/[^a-z0-9]+/g, " ").trim();
}

export function releaseId(artist: string, title: string) {
  return `${normalize(artist).replaceAll(" ", "-")}:${normalize(title).replaceAll(" ", "-")}`;
}

export function artistCredits(credit: string): ArtistFollow[] {
  const names = [credit, ...credit.split(/\s+(?:&|×|x|feat\.?|ft\.?)\s+/i)];
  const unique = new Map<string, ArtistFollow>();
  for (const name of names) {
    const id = normalize(name);
    if (id) unique.set(id, { id, name: name.trim() });
  }
  return [...unique.values()];
}

const parisDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", dateStyle: "short" });
const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const longFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const monthNameFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });

export function todayInParis(now = new Date()) {
  return parisDate.format(now);
}

export function addDays(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

export function weekToDateBounds(today: string) {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const start = addDays(today, -((weekday + 6) % 7));
  return [start, today] as const;
}

export function formatDate(date: string, long = false) {
  if (date.length === 4) return date;
  if (date.length === 7) return monthFormat.format(new Date(`${date}-01T00:00:00Z`));
  return (long ? longFormat : dayFormat).format(new Date(`${date}T00:00:00Z`));
}

export function formatMonth(month: string) {
  return monthNameFormat.format(new Date(`${month}-01T00:00:00Z`));
}

export function compareDiscographyDates(a: string, b: string) {
  return b.slice(0, 7).localeCompare(a.slice(0, 7)) || a.length - b.length || b.localeCompare(a);
}

export function isUpcoming(date: string, today: string) {
  return date > today.slice(0, date.length);
}

export function matchesSearch(release: Release, query: string) {
  const text = normalize(`${release.artist} ${release.title}`);
  return normalize(query).split(" ").every((word) => text.includes(word));
}
