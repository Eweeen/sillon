import "./env.ts";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { GENIUS_URL, todayInParis } from "../lib/catalog.ts";
import { fetchGenius, findYearPages, readGeniusPage, syncGenius } from "../lib/genius.ts";
import type { PublishGeniusPage } from "../lib/genius.ts";
import { replacePages } from "../lib/store.ts";
import type { ImportedPage } from "../lib/store.ts";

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

async function connectToCatalog(destination: string): Promise<PublishGeniusPage> {
  const url = new URL(destination);
  const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!loopback && url.protocol !== "https:") || url.username || url.password) {
    throw new Error("Indique l’adresse HTTPS de Sillon après --push.");
  }
  const token = process.env.JOB_TOKEN;
  if (!token) throw new Error("JOB_TOKEN est requis pour envoyer un import.");
  const endpoint = new URL("/api/jobs/sync/snapshot", url);
  const headers = { Authorization: `Bearer ${token}` };
  const check = await fetch(endpoint, { method: "HEAD", headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (check.status !== 204) throw new Error(`Import distant indisponible (HTTP ${check.status}).`);

  return async (page, year, html) => {
    const target = new URL(endpoint);
    target.search = new URLSearchParams({ page, year }).toString();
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
    return result.releases;
  };
}

async function main() {
  const args = process.argv.slice(2);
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
  if (dir >= 0 && !args[dir + 1]) throw new Error("Indique le dossier après --html-dir.");
  const years = yearsArg < 0 ? undefined : args[yearsArg + 1]?.split(",");
  if (yearsArg >= 0 && (!years?.length || years.some((year) => !/^\d{4}$/.test(year)))) throw new Error("Indique les années après --years (2026,2025).");
  if (pushArg >= 0 && !args[pushArg + 1]) throw new Error("Indique l’adresse HTTPS de Sillon après --push.");
  const publish = pushArg >= 0 ? await connectToCatalog(args[pushArg + 1]) : undefined;
  const result = dir >= 0 ? await importSnapshots(args[dir + 1], publish) : await syncGenius({ all: args.includes("--all"), years, publish });
  console.log(JSON.stringify(result, null, 2));
  if (result.failed.length || (years && !result.pages)) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(`Import impossible : ${error.message}`);
  process.exitCode = 1;
});
