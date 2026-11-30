import { syncGenius } from "./genius.ts";
import { enrichRecentProjects } from "./genius-details.ts";
import { sendDueReminders } from "./reminders.ts";
import { database } from "./store.ts";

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

export function startAutomaticJobs() {
  const importOnServer = process.env.SILLON_AUTO_GENIUS !== "0";
  console.info("[Sillon] Tâches automatiques activées.");
  if (!importOnServer) console.info("[Sillon] Import direct depuis Genius désactivé (SILLON_AUTO_GENIUS=0).");
  const run = async () => {
    try {
      await Promise.all([
        importOnServer ? runScheduledJob("Import Genius", 6 * 60 * minute, async () => {
          console.info("[Sillon] Import Genius en cours.");
          const result = await syncGenius();
          console.info(`[Sillon] Genius · ${result.pages} pages, ${result.releases} sorties, ${result.failed.length} échecs`);
          const firstFailure = result.failed[0];
          if (firstFailure) console.warn(`[Sillon] Genius ${firstFailure.year} : ${firstFailure.error}`);
          if (result.pages) await enrichRecentProjects();
          return result.pages > 0 && result.failed.length === 0;
        }) : undefined,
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
