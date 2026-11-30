import { PHASE_PRODUCTION_BUILD } from "next/constants";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) return;
  if (process.env.SILLON_AUTO_JOBS === "0") {
    console.info("[Sillon] Tâches automatiques désactivées (SILLON_AUTO_JOBS=0).");
    return;
  }

  const { startAutomaticJobs } = await import("./lib/automatic-jobs.ts");
  startAutomaticJobs();
}
