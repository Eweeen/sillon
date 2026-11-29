import "./env.ts";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { GENIUS_URL } from "../lib/catalog.ts";
import { findYearPages, readGeniusPage, syncGenius } from "../lib/genius.ts";
import { replacePages } from "../lib/store.ts";
import type { ImportedPage } from "../lib/store.ts";

async function importSnapshots(directory: string) {
  const names = await readdir(directory);
  const index = names.includes("index.html") ? await readFile(join(directory, "index.html"), "utf8") : "";
  const pages = findYearPages(index);
  const imported: ImportedPage[] = [];
  const failed: { year: string; error: string }[] = [];
  for (const file of names) {
    if (!/^(19[89]\d|20\d{2})\.html$/.test(file)) continue;
    const year = file.slice(0, 4);
    const page = pages.get(year) ?? `https://genius.com/Genius-france-discographie-rap-${year}-annotated`;
    try {
      imported.push(readGeniusPage(await readFile(join(directory, file), "utf8"), page, year));
    } catch (error) {
      failed.push({ year, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!imported.length && !failed.length) throw new Error(`Aucune page annuelle HTML trouvée. Source : ${GENIUS_URL}`);
  replacePages(imported);
  return { pages: imported.length, releases: imported.reduce((total, page) => total + page.releases.length, 0), failed };
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.indexOf("--html-dir");
  const yearsArg = args.indexOf("--years");
  if (dir >= 0 && !args[dir + 1]) throw new Error("Indique le dossier après --html-dir.");
  const years = yearsArg < 0 ? undefined : args[yearsArg + 1]?.split(",");
  if (yearsArg >= 0 && (!years?.length || years.some((year) => !/^\d{4}$/.test(year)))) throw new Error("Indique les années après --years (2026,2025).");
  const result = dir >= 0 ? await importSnapshots(args[dir + 1]) : await syncGenius({ all: args.includes("--all"), years });
  console.log(JSON.stringify(result, null, 2));
  if (result.failed.length || (years && !result.pages)) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(`Import impossible : ${error.message}`);
  process.exitCode = 1;
});
