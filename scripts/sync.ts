import "./env.ts";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { GENIUS_URL, todayInParis } from "../lib/catalog.ts";
import { fetchGenius, findYearPages, readGeniusPage, syncGenius } from "../lib/genius.ts";
import type { PublishGeniusPage } from "../lib/genius.ts";
import type { GeniusProjectInput } from "../lib/genius-details.ts";
import { replacePages } from "../lib/store.ts";
import type { ImportedPage } from "../lib/store.ts";
import { syncTrackMusik } from "../lib/trackmusik.ts";
import { pushGeniusDetails } from "./genius-archive.ts";

async function importSnapshots(directory: string, publish?: PublishGeniusPage) {
  const names = await readdir(directory);
  const index = names.includes("index.html") ? await readFile(join(directory, "index.html"), "utf8") : "";
  const pages = findYearPages(index);
  const imported: ImportedPage[] = [];
  const failed: { year: string; error: string }[] = [];
  let pagesPublished = 0;
  let releasesPublished = 0;
  for (const file of names) {
    if (!/^(19[89]\d|20\d{2})\.html$/.test(file)) continue;
    const year = file.slice(0, 4);
    const page = pages.get(year) ?? `https://genius.com/Genius-france-discographie-rap-${year}-annotated`;
    try {
      const html = await readFile(join(directory, file), "utf8");
      if (publish) {
        releasesPublished += await publish(page, year, html);
        pagesPublished++;
      } else {
        imported.push(readGeniusPage(html, page, year));
      }
    } catch (error) {
      failed.push({ year, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!imported.length && !pagesPublished && !failed.length) throw new Error(`Aucune page annuelle HTML trouvée. Source : ${GENIUS_URL}`);
  replacePages(imported);
  return { pages: imported.length + pagesPublished, releases: imported.reduce((total, page) => total + page.releases.length, releasesPublished), failed };
}

async function connectToCatalog(destination: string, withDetails: boolean) {
  const url = new URL(destination);
  const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!loopback && url.protocol !== "https:") || url.username || url.password) {
    throw new Error("Indique l’adresse HTTPS de Sillon après --push.");
  }
  const token = process.env.JOB_TOKEN;
  if (!token) throw new Error("JOB_TOKEN est requis pour envoyer un import.");
  const endpoint = new URL("/api/jobs/sync/snapshot", url);
  const detailsEndpoint = new URL("/api/jobs/sync/details", url);
  const headers = { Authorization: `Bearer ${token}` };
  for (const route of withDetails ? [endpoint, detailsEndpoint] : [endpoint]) {
    const check = await fetch(route, { method: "HEAD", headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (check.status !== 204) throw new Error(`Import distant indisponible sur ${route.pathname} (HTTP ${check.status}).`);
  }

  const pending = new Map<string, GeniusProjectInput>();
  const publish: PublishGeniusPage = async (page, year, html) => {
    const target = new URL(endpoint);
    target.search = new URLSearchParams({ page, year }).toString();
    if (withDetails) target.searchParams.set("details", "1");
    const response = await fetch(target, {
      method: "POST",
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      body: html,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(`Import distant (HTTP ${response.status})${result?.error ? ` : ${result.error}` : ""}.`);
    }
    if (!Number.isSafeInteger(result?.releases) || result.releases < 0) throw new Error("Réponse de l’import distant invalide.");
    if (withDetails) {
      if (!Array.isArray(result.projects)) throw new Error("La liste des fiches à compléter manque dans la réponse.");
      for (const project of result.projects as GeniusProjectInput[]) pending.set(project.id, project);
    }
    return result.releases;
  };
  const enrich = withDetails ? () => pushGeniusDetails(pending, async (batch) => {
    const response = await fetch(detailsEndpoint, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify(batch),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(`Envoi des pochettes et titres (HTTP ${response.status})${result?.error ? ` : ${result.error}` : ""}.`);
    }
    if (!Number.isSafeInteger(result?.saved) || result.saved < 0 || result.saved > batch.length) {
      throw new Error("Réponse de l’envoi des pochettes et titres invalide.");
    }
    return result.saved;
  }) : undefined;
  return { publish, enrich };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--trackmusik")) {
    if (args.length > 1) throw new Error("Utilise --trackmusik seul pour importer le calendrier dans cette instance.");
    console.log(JSON.stringify({ releases: await syncTrackMusik() }, null, 2));
    return;
  }
  if (args.includes("--probe")) {
    const years = findYearPages(await fetchGenius(GENIUS_URL));
    const currentYear = todayInParis().slice(0, 4);
    const recent = [...years].filter(([year]) => year <= currentYear).sort(([a], [b]) => b.localeCompare(a))[0];
    if (!recent) throw new Error("Aucune page annuelle détectée sur Genius.");
    const [year, url] = recent;
    const { releases } = readGeniusPage(await fetchGenius(url), url, year);
    console.log(`Accès à Genius confirmé. ${years.size} années détectées, ${releases.length} sorties reconnues pour ${year}.`);
    return;
  }
  const dir = args.indexOf("--html-dir");
  const yearsArg = args.indexOf("--years");
  const pushArg = args.indexOf("--push");
  const archives = args.includes("--archives");
  const withDetails = args.includes("--with-details");
  if (dir >= 0 && !args[dir + 1]) throw new Error("Indique le dossier après --html-dir.");
  const years = yearsArg < 0 ? undefined : args[yearsArg + 1]?.split(",");
  if (yearsArg >= 0 && (!years?.length || years.some((year) => !/^\d{4}$/.test(year)))) throw new Error("Indique les années après --years (2026,2025).");
  if (pushArg >= 0 && !args[pushArg + 1]) throw new Error("Indique l’adresse HTTPS de Sillon après --push.");
  if (withDetails && pushArg < 0) throw new Error("Utilise --with-details avec --push.");
  if (archives && (dir >= 0 || years || args.includes("--all"))) throw new Error("Utilise --archives seul pour sélectionner les années précédentes.");
  const remote = pushArg >= 0 ? await connectToCatalog(args[pushArg + 1], withDetails) : undefined;
  const publish = remote?.publish;
  const result = dir >= 0 ? await importSnapshots(args[dir + 1], publish) : await syncGenius({ all: args.includes("--all"), archives, years, publish });
  const details = await remote?.enrich?.();
  console.log(JSON.stringify(details ? { ...result, details } : result, null, 2));
  if (result.failed.length || (years && !result.pages)) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(`Import impossible : ${error.message}`);
  process.exitCode = 1;
});
