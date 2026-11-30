import { createHash } from "node:crypto";
import { addDays, formatDate, todayInParis } from "./catalog.ts";
import { database, emailAvailable } from "./store.ts";

export function discordWebhook(value: string) {
  try {
    const url = new URL(value);
    if (url.origin !== "https://discord.com" || url.username || url.password || url.hash || url.search) return null;
    if (!/^\/api(?:\/v\d+)?\/webhooks\/\d{15,22}\/[\w-]{30,150}$/.test(url.pathname)) return null;
    return url.href;
  } catch { return null; }
}

export function emailAllowed(email: string) {
  const allowed = process.env.REMINDER_ALLOWED_EMAILS?.toLowerCase().split(",").map((value) => value.trim()).filter(Boolean);
  return !allowed?.length || allowed.includes(email.toLowerCase());
}

interface Delivery {
  profile: string; id: string; title: string; artist: string; url: string; date: string;
  email: string; discord: string; email_enabled: number; discord_enabled: number; lead_days: number;
}

export async function sendDueReminders(now = new Date(), send = fetch) {
  const db = database();
  const today = todayInParis(now);
  const due = db.prepare(`WITH due_releases AS (
    SELECT * FROM releases WHERE active = 1 AND length(date) = 10 AND date BETWEEN ? AND ?
  ), recipients AS (
    SELECT w.profile, r.id FROM due_releases r JOIN watchlist w ON w.release = r.id
    UNION
    SELECT f.profile, r.id FROM due_releases r JOIN release_artists a ON a.release = r.id
    JOIN artist_follows f ON f.artist = a.artist
  ) SELECT s.*, r.id, r.artist, r.title, r.date,
    CASE WHEN r.source = 'genius' THEN COALESCE(d.source_url, r.url) ELSE r.url END AS url FROM recipients w
    JOIN settings s ON s.profile = w.profile JOIN due_releases r ON r.id = w.id
    LEFT JOIN project_details d ON d.release = r.id WHERE s.email_enabled = 1 OR s.discord_enabled = 1`)
    .all(today, addDays(today, 7)) as unknown as Delivery[];
  const announcements = db.prepare(`SELECT DISTINCT s.*, r.id, r.artist, r.title, r.date,
    CASE WHEN r.source = 'genius' THEN COALESCE(d.source_url, r.url) ELSE r.url END AS url
    FROM artist_follows f JOIN settings s ON s.profile = f.profile JOIN release_artists a ON a.artist = f.artist
    JOIN releases r ON r.id = a.release LEFT JOIN project_details d ON d.release = r.id
    WHERE r.active = 1 AND r.first_seen > f.followed_at AND (s.email_enabled = 1 OR s.discord_enabled = 1)
    AND (r.date > substr(?, 1, length(r.date)) OR (r.announced = 1 AND length(r.date) < 10 AND substr(r.date, 1, 4) >= ?))`)
    .all(today, today.slice(0, 4)) as unknown as Delivery[];
  const claim = db.prepare(`INSERT INTO deliveries (profile, release, date, channel, attempted) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(profile, release, date, channel) DO UPDATE SET attempted=excluded.attempted
    WHERE sent = 0 AND attempted < excluded.attempted - 600000`);
  const markSent = db.prepare("UPDATE deliveries SET sent = 1 WHERE profile = ? AND release = ? AND date = ? AND channel = ?");
  const result = { sent: 0, failed: 0 };
  const isDue = (item: Delivery) => item.date.length === 10 && today >= addDays(item.date, -item.lead_days);
  const events = [
    ...due.filter(isDue).map((item) => ({ item, announcement: false })),
    ...announcements.filter((item) => !isDue(item)).map((item) => ({ item, announcement: true })),
  ];
  for (const { item, announcement } of events) {
    const title = `${item.artist} — ${item.title}`;
    const schedule = item.date.length === 10 ? `Sortie le ${formatDate(item.date, true)}.` :
      item.date.length === 7 ? `Sortie annoncée en ${formatDate(item.date)}.` : "Date de sortie à confirmer.";
    const description = `${announcement ? "Nouveau projet annoncé\n" : ""}${title}\n${schedule}\n${item.url}`;
    const webhook = item.discord_enabled && discordWebhook(item.discord);
    const email = item.email_enabled && emailAvailable() && emailAllowed(item.email);
    const channels = [];
    if (email) channels.push({ channel: "email", url: "https://api.resend.com/emails" });
    if (webhook) channels.push({ channel: "discord", url: webhook });
    for (const { channel, url } of channels) {
      const key = [item.profile, item.id, announcement ? "announcement" : item.date, channel] as const;
      if (!claim.run(...key, now.getTime()).changes) continue;
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        let body;
        if (channel === "email") {
          headers.Authorization = `Bearer ${process.env.RESEND_API_KEY}`;
          headers["Idempotency-Key"] = createHash("sha256").update(JSON.stringify(key)).digest("hex");
          body = { from: process.env.REMINDER_FROM, to: [item.email],
            subject: `Sillon · ${announcement ? "Nouveau projet : " : ""}${title}`, text: description };
        } else {
          body = { content: description.slice(0, 1900), allowed_mentions: { parse: [] } };
        }
        const response = await send(url, { method: "POST", redirect: "error", headers,
          body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        markSent.run(...key);
        result.sent++;
      } catch {
        result.failed++;
      }
    }
  }
  return result;
}
