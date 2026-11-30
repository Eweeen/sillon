import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { artistCredits, DEFAULT_PREFERENCES, todayInParis } from "./catalog.ts";
import type { ArtistFollow, Catalog, Preferences, ProjectDetails, Release, ReleaseArtwork } from "./catalog.ts";
import { demoReleases } from "./demo.ts";

const root = globalThis as typeof globalThis & { sillonDb?: DatabaseSync };

export function database() {
  if (root.sillonDb) return root.sillonDb;
  const path = resolve(/* turbopackIgnore: true */ process.env.SILLON_DB_PATH || ".sillon/catalog.sqlite");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS releases (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL, type TEXT NOT NULL,
      date TEXT NOT NULL, url TEXT NOT NULL, cover TEXT, page TEXT NOT NULL, active INTEGER NOT NULL,
      announced INTEGER NOT NULL DEFAULT 0, first_seen INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'genius'
    );
    CREATE INDEX IF NOT EXISTS releases_date ON releases (active, date);
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS imported_pages (page TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS settings (
      profile TEXT PRIMARY KEY, email TEXT NOT NULL, discord TEXT NOT NULL,
      email_enabled INTEGER NOT NULL, discord_enabled INTEGER NOT NULL, lead_days INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS watchlist (profile TEXT NOT NULL, release TEXT NOT NULL, PRIMARY KEY (profile, release));
    CREATE TABLE IF NOT EXISTS release_artists (
      release TEXT NOT NULL, artist TEXT NOT NULL, PRIMARY KEY (release, artist)
    );
    CREATE INDEX IF NOT EXISTS release_artists_artist ON release_artists (artist, release);
    CREATE TABLE IF NOT EXISTS artist_follows (
      profile TEXT NOT NULL, artist TEXT NOT NULL, name TEXT NOT NULL, followed_at INTEGER NOT NULL, PRIMARY KEY (profile, artist)
    );
    CREATE INDEX IF NOT EXISTS artist_follows_artist ON artist_follows (artist, profile);
    CREATE TABLE IF NOT EXISTS project_details (
      release TEXT PRIMARY KEY, source_url TEXT, cover TEXT, tracks TEXT NOT NULL DEFAULT '[]',
      retry_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS apple_artwork (
      release TEXT PRIMARY KEY, cover TEXT, apple_url TEXT, retry_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS automatic_jobs (job TEXT PRIMARY KEY, next_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS deliveries (
      profile TEXT NOT NULL, release TEXT NOT NULL, date TEXT NOT NULL, channel TEXT NOT NULL,
      attempted INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (profile, release, date, channel)
    );
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    const columns = db.prepare("PRAGMA table_info(releases)").all();
    if (!columns.some((column) => column.name === "announced")) {
      db.exec("ALTER TABLE releases ADD COLUMN announced INTEGER NOT NULL DEFAULT 0");
    }
    if (!columns.some((column) => column.name === "first_seen")) {
      db.exec("ALTER TABLE releases ADD COLUMN first_seen INTEGER NOT NULL DEFAULT 0");
    }
    if (!columns.some((column) => column.name === "source")) {
      db.exec("ALTER TABLE releases ADD COLUMN source TEXT NOT NULL DEFAULT 'genius'");
    }
    if (!db.prepare("SELECT 1 FROM metadata WHERE key = 'artistCreditsIndexed'").get()) {
      const insert = db.prepare("INSERT OR IGNORE INTO release_artists VALUES (?, ?)");
      for (const row of db.prepare("SELECT id, artist FROM releases").iterate()) {
        for (const { id } of artistCredits(String(row.artist))) insert.run(row.id, id);
      }
      db.exec("INSERT INTO metadata VALUES ('artistCreditsIndexed', '1')");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  root.sillonDb = db;
  return db;
}

export function getCatalog(): Catalog {
  const db = database();
  const syncedAt = db.prepare("SELECT value FROM metadata WHERE key = 'syncedAt'").get()?.value as string | undefined;
  const references = new Map(demoReleases.map((release) => [release.id, release]));
  const rows = db.prepare(`SELECT r.id, r.title, r.artist, r.type, r.date, r.url, COALESCE(d.cover, r.cover) AS cover,
    r.announced, r.source, a.cover AS appleCover, a.apple_url AS appleUrl
    FROM releases r LEFT JOIN project_details d ON d.release = r.id LEFT JOIN apple_artwork a ON a.release = r.id
    WHERE r.active = 1 ORDER BY r.date DESC, r.artist`).all() as unknown as
    (Omit<Release, "announced"> & { announced: number; appleCover: string | null; appleUrl: string | null })[];
  const releases = rows.map(({ announced, appleCover, appleUrl, ...release }) => {
    const reference = references.get(release.id);
    return { ...release, announced: Boolean(announced) || undefined, cover: release.cover || reference?.cover,
      appleArtwork: appleCover && appleUrl ? { cover: appleCover, appleUrl } : undefined,
      type: release.type === "Projet" ? reference?.type ?? release.type : release.type };
  });
  const sources = new Set(releases.map((release) => release.source));
  const source = sources.size > 1 ? "mixed" : releases[0]?.source ?? "genius";
  return { releases: syncedAt ? releases : demoReleases, syncedAt: syncedAt ?? null,
    source: syncedAt ? source : "selection", today: todayInParis() };
}

export interface ImportedPage { page: string; releases: Release[]; empty?: boolean; rolling?: boolean; excludedIds?: string[] }

export function replacePages(pages: ImportedPage[], now = new Date()) {
  const valid = pages.filter(({ releases, empty, excludedIds }) => releases.length || empty || excludedIds?.length);
  if (!valid.length) return;
  const db = database();
  const count = db.prepare("SELECT COUNT(*) AS count FROM releases WHERE page = ? AND active = 1");
  const disable = db.prepare("UPDATE releases SET active = 0 WHERE page = ? AND active = 1");
  const disableExcluded = db.prepare("UPDATE releases SET active = 0 WHERE page = ? AND id = ? AND active = 1");
  const disableUpcoming = db.prepare("UPDATE releases SET active = 0 WHERE page = ? AND active = 1 AND date >= ?");
  const recordPage = db.prepare("INSERT OR IGNORE INTO imported_pages (page) VALUES (?)");
  const clearArtists = db.prepare("DELETE FROM release_artists WHERE release = ?");
  const recordArtist = db.prepare("INSERT INTO release_artists VALUES (?, ?)");
  const upsert = db.prepare(`INSERT INTO releases (id, title, artist, type, date, url, cover, page, announced, active, first_seen, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET
    title=excluded.title, artist=excluded.artist, type=excluded.type, date=excluded.date, url=excluded.url,
    cover=COALESCE(excluded.cover, releases.cover), page=excluded.page, announced=excluded.announced, active=1, source=excluded.source
    WHERE releases.page = excluded.page OR releases.active = 0 OR
      (excluded.source = 'genius' AND (excluded.date >= releases.date OR
        (releases.source = 'trackmusik' AND length(excluded.date) >= length(releases.date))))`);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { page, releases, empty, rolling, excludedIds = [] } of valid) {
      if (rolling) {
        disableUpcoming.run(page, todayInParis(now));
      } else if (releases.length || empty) {
        const previous = Number(count.get(page)?.count ?? 0);
        if (empty || previous <= 10 || releases.length >= previous * 0.5) disable.run(page);
      }
      for (const id of excludedIds) disableExcluded.run(page, id);
      for (const release of releases) {
        const result = upsert.run(release.id, release.title, release.artist, release.type, release.date,
          release.url, release.cover ?? null, page, Number(Boolean(release.announced)), now.getTime(), release.source);
        if (result.changes) {
          clearArtists.run(release.id);
          for (const { id } of artistCredits(release.artist)) recordArtist.run(release.id, id);
        }
      }
      recordPage.run(page);
    }
    db.prepare("INSERT OR REPLACE INTO metadata VALUES ('syncedAt', ?)").run(now.toISOString());
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function emailAvailable() {
  return Boolean(process.env.RESEND_API_KEY && process.env.REMINDER_FROM);
}

export function getPreferences(profile?: string): Preferences {
  const defaults = { ...DEFAULT_PREFERENCES, emailAvailable: emailAvailable() };
  if (!profile) return defaults;
  const db = database();
  const settings = db.prepare("SELECT * FROM settings WHERE profile = ?").get(profile);
  const watching = db.prepare("SELECT release FROM watchlist WHERE profile = ?").all(profile)
    .map((row) => String(row.release));
  const artists = db.prepare("SELECT artist AS id, name FROM artist_follows WHERE profile = ? ORDER BY name COLLATE NOCASE")
    .all(profile).map(({ id, name }) => ({ id: String(id), name: String(name) }));
  if (!settings) return { ...defaults, watching, artists };
  return { watching, artists, email: String(settings.email), discord: String(settings.discord),
    emailEnabled: Boolean(settings.email_enabled), discordEnabled: Boolean(settings.discord_enabled),
    leadDays: Number(settings.lead_days), emailAvailable: defaults.emailAvailable };
}

export function watchRelease(profile: string, release: string, enabled: boolean) {
  const db = database();
  if (enabled) db.prepare("INSERT OR IGNORE INTO watchlist VALUES (?, ?)").run(profile, release);
  else db.prepare("DELETE FROM watchlist WHERE profile = ? AND release = ?").run(profile, release);
}

export function followArtist(profile: string, artist: ArtistFollow, enabled: boolean, now = new Date()) {
  const db = database();
  if (enabled) db.prepare(`INSERT INTO artist_follows (profile, artist, name, followed_at)
    SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM artist_follows WHERE profile = ?) < 200
    ON CONFLICT (profile, artist) DO NOTHING`).run(profile, artist.id, artist.name, now.getTime(), profile);
  else db.prepare("DELETE FROM artist_follows WHERE profile = ? AND artist = ?").run(profile, artist.id);
  return Boolean(enabled && db.prepare("SELECT 1 FROM artist_follows WHERE profile = ? AND artist = ?").get(profile, artist.id));
}

export function saveSettings(profile: string, settings: Omit<Preferences, "watching" | "artists" | "emailAvailable">) {
  database().prepare(`INSERT OR REPLACE INTO settings
    (profile, email, discord, email_enabled, discord_enabled, lead_days) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(profile, settings.email, settings.discord, Number(settings.emailEnabled), Number(settings.discordEnabled), settings.leadDays);
}

export function getImportedRelease(id: string) {
  return database().prepare("SELECT id, title, artist, url, date, source, type, cover FROM releases WHERE id = ? AND active = 1")
    .get(id) as Pick<Release, "id" | "title" | "artist" | "url" | "date" | "source" | "type" | "cover"> | undefined;
}

export function getAppleArtwork(id: string) {
  const row = database().prepare("SELECT cover, apple_url, retry_at FROM apple_artwork WHERE release = ?").get(id);
  const artwork = row?.cover && row.apple_url ? { cover: String(row.cover), appleUrl: String(row.apple_url) } : null;
  return { artwork, retryAt: Number(row?.retry_at ?? 0) };
}

export function saveAppleArtwork(id: string, artwork: ReleaseArtwork | null, retryAt: number) {
  database().prepare(`INSERT INTO apple_artwork VALUES (?, ?, ?, ?)
    ON CONFLICT(release) DO UPDATE SET cover=excluded.cover, apple_url=excluded.apple_url, retry_at=excluded.retry_at`)
    .run(id, artwork?.cover ?? null, artwork?.appleUrl ?? null, retryAt);
}
export function getProjectDetails(id: string) {
  const row = database().prepare("SELECT source_url, cover, tracks, retry_at FROM project_details WHERE release = ?").get(id);
  const details: ProjectDetails | null = row?.source_url ? {
    url: String(row.source_url), cover: row.cover ? String(row.cover) : undefined,
    tracks: JSON.parse(String(row.tracks)),
  } : null;
  return { details, retryAt: Number(row?.retry_at ?? 0) };
}

export function saveProjectDetails(id: string, details: ProjectDetails | null, retryAt: number) {
  database().prepare(`INSERT INTO project_details (release, source_url, cover, tracks, retry_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (release) DO UPDATE SET source_url=COALESCE(excluded.source_url, project_details.source_url),
    cover=COALESCE(excluded.cover, project_details.cover),
    tracks=CASE WHEN excluded.tracks <> '[]' THEN excluded.tracks ELSE project_details.tracks END, retry_at=excluded.retry_at`)
    .run(id, details?.url ?? null, details?.cover ?? null, JSON.stringify(details?.tracks ?? []), retryAt);
}
