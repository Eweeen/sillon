import type { ProjectDetails } from "@/lib/catalog";
import { geniusCover, geniusProjectLink } from "@/lib/genius-details";
import { geniusLink } from "@/lib/genius-http";
import { authorizeJob } from "@/lib/job-auth";
import { readBoundedBody } from "@/lib/request-body";
import { database, getImportedRelease, saveProjectDetails } from "@/lib/store";

export const runtime = "nodejs";

function readProject(value: unknown): (ProjectDetails & { id: string }) | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { id, url, cover, tracks } = value as Record<string, unknown>;
  if (typeof id !== "string" || !id || id.length > 410 || typeof url !== "string" || url.length > 2048 ||
      !Array.isArray(tracks) || tracks.length > 150) return undefined;
  const projectUrl = geniusProjectLink(url);
  const image = typeof cover === "string" && cover.length <= 2048 ? geniusCover(cover) : undefined;
  if (!projectUrl || (cover !== undefined && !image) || (!image && !tracks.length)) return undefined;

  const titles: ProjectDetails["tracks"] = [];
  for (const track of tracks) {
    if (!track || typeof track.title !== "string" || track.title.length > 280 || !track.title.trim()) return undefined;
    const link = typeof track.url === "string" && track.url.length <= 2048 ? geniusLink(track.url) : undefined;
    if (track.url !== undefined && !link) return undefined;
    titles.push({ title: track.title.trim(), url: link });
  }
  return { id, url: projectUrl, cover: image, tracks: titles };
}

export function HEAD(request: Request) {
  return new Response(null, { status: authorizeJob(request) ? 204 : 401 });
}

export async function POST(request: Request) {
  if (!authorizeJob(request)) return Response.json({ error: "Accès refusé." }, { status: 401 });
  if (!request.body || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Lot JSON attendu." }, { status: 415 });
  }

  const body = await readBoundedBody(request.body, 8 * 1024 * 1024);
  if (body === null) return Response.json({ error: "Lot trop volumineux." }, { status: 413 });
  let input: unknown;
  try { input = JSON.parse(body); } catch { return Response.json({ error: "JSON invalide." }, { status: 400 }); }
  if (!Array.isArray(input) || !input.length || input.length > 20) {
    return Response.json({ error: "Un lot doit contenir de 1 à 20 fiches." }, { status: 400 });
  }
  const projects = input.flatMap((item) => readProject(item) ?? []);
  if (projects.length !== input.length) return Response.json({ error: "Métadonnées Genius invalides." }, { status: 422 });

  let saved = 0;
  const retryAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const db = database();
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { id, ...details } of projects) {
      if (getImportedRelease(id)?.source !== "genius") continue;
      saveProjectDetails(id, details, retryAt);
      saved++;
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return Response.json({ saved });
}
