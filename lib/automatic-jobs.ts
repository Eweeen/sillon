import { syncGenius } from "./genius.ts";
import { enrichRecentProjects } from "./genius-details.ts";
import { GeniusHttpError, geniusEnabled } from "./genius-http.ts";
import { sendDueReminders } from "./reminders.ts";
import { database } from "./store.ts";
import { syncTrackMusik } from "./trackmusik.ts";

const minute = 60_000;

export async function runScheduledJob(name: string, interval: number, run: () => Promise<boolean>, now = Date.now) {
  const db = database();
  const started = now();
  const lease = started + 20 * minute;
  const claim = db.prepare(`INSERT INTO automatic_jobs VALUES (?, ?) ON CONFLICT (job) DO UPDATE SET next_at=excluded.next_at
    WHERE next_at <= ?`).run(name, lease, started);
  if (!claim.changes) return false;
  let succeeded = false;
  try {
    succeeded = await run();
  } catch (error) {
    console.error(`[Sillon] ${name} : ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    db.prepare("UPDATE automatic_jobs SET next_at = ? WHERE job = ? AND next_at = ?")
      .run(succeeded ? Math.max(started + interval, now()) : now() + Math.min(interval, 15 * minute), name, lease);
  }
  return true;
}

async function importReleases(useGenius: boolean, useTrackMusik: boolean) {
  if (useGenius) {
    console.info("[Sillon] Import Genius en cours.");
    let result;
    try {
      result = await syncGenius();
    } catch (error) {
      if (!useTrackMusik || !(error instanceof GeniusHttpError)) throw error;
      console.warn(`[Sillon] Import Genius : ${error.message}`);
    }

    if (result) {
      console.info(`[Sillon] Genius · ${result.pages} pages, ${result.releases} sorties, ${result.failed.length} échecs`);
      const firstFailure = result.failed[0];
      if (firstFailure) console.warn(`[Sillon] Genius ${firstFailure.year} : ${firstFailure.error}`);
      if (result.pages) await enrichRecentProjects();
      if (result.pages && !firstFailure) return true;
      if (!useTrackMusik) return false;
    }
  }

  const releases = await syncTrackMusik();
  console.info(`[Sillon] TrackMusik · ${releases} sorties`);
  return true;
}

export function startAutomaticJobs() {
  const useGenius = geniusEnabled() && process.env.SILLON_AUTO_GENIUS !== "0";
  const useTrackMusik = (process.env.SILLON_AUTO_TRACKMUSIK ?? (geniusEnabled() ? "0" : "1")) === "1";
  const importJob = useGenius ? "Import Genius" : "Import TrackMusik";
  console.info("[Sillon] Tâches automatiques activées.");
  if (!useGenius) console.info("[Sillon] Import direct depuis Genius désactivé.");
  const run = async () => {
    try {
      await Promise.all([
        useGenius || useTrackMusik ? runScheduledJob(importJob, 6 * 60 * minute, () => importReleases(useGenius, useTrackMusik)) : undefined,
        runScheduledJob("Rappels", minute, async () => {
          const result = await sendDueReminders();
          if (result.sent || result.failed) console.info(`[Sillon] Rappels · ${result.sent} envoyés, ${result.failed} échecs`);
          return result.failed === 0;
        }),
      ]);
    } catch (error) {
      console.error(`[Sillon] Tâches automatiques : ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  void run();
  setInterval(run, minute).unref();
}
