import { setTimeout } from "node:timers/promises";
import type { ProjectDetails } from "../lib/catalog.ts";
import { fetchGeniusProject } from "../lib/genius-details.ts";
import type { GeniusProjectInput } from "../lib/genius-details.ts";

type DetailUpdate = ProjectDetails & { id: string };

export async function pushGeniusDetails(
  projects: ReadonlyMap<string, GeniusProjectInput>,
  publish: (batch: DetailUpdate[]) => Promise<number>,
) {
  let blocked: number | undefined;
  let previousRequest = 0;
  const pacedRequest: typeof fetch = async (input, init) => {
    if (blocked) throw new Error(`Genius a refusé la requête (HTTP ${blocked}).`);
    const wait = previousRequest + 750 - Date.now();
    if (wait > 0) await setTimeout(wait);
    previousRequest = Date.now();
    const response = await fetch(input, init);
    if ([403, 429].includes(response.status) || response.headers.get("cf-mitigated") === "challenge") {
      blocked = response.status;
      await response.body?.cancel();
      throw new Error(`Genius a refusé la requête (HTTP ${blocked}).`);
    }
    return response;
  };

  let checked = 0;
  let saved = 0;
  let covers = 0;
  let tracklists = 0;
  let failed = 0;
  let batch: DetailUpdate[] = [];
  console.log(`Genius · ${projects.size} fiches sans pochette ou liste de titres.`);
  for (const project of projects.values()) {
    const result = await fetchGeniusProject(project, pacedRequest);
    checked++;
    if (result.failed) failed++;
    if (result.details) {
      batch.push({ id: project.id, ...result.details });
      if (result.details.cover) covers++;
      if (result.details.tracks.length) tracklists++;
    }
    if (batch.length >= 20 || (batch.length && (blocked || checked === projects.size))) {
      saved += await publish(batch);
      batch = [];
      console.log(`Genius · ${checked}/${projects.size} fiches vérifiées, ${saved} enregistrées.`);
    }
    if (blocked) {
      throw new Error(`Genius a interrompu l’enrichissement (HTTP ${blocked}). Les fiches envoyées sont enregistrées. Relance la commande plus tard.`);
    }
  }
  return { checked, saved, covers, tracklists, failed };
}
