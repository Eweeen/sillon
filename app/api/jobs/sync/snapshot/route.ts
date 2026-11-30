import { readGeniusPage } from "@/lib/genius";
import { geniusLink } from "@/lib/genius-http";
import { authorizeJob } from "@/lib/job-auth";
import { readBoundedBody } from "@/lib/request-body";
import { database, replacePages } from "@/lib/store";

export const runtime = "nodejs";

const maximumSize = 8 * 1024 * 1024;

export function HEAD(request: Request) {
  return new Response(null, { status: authorizeJob(request) ? 204 : 401 });
}

export async function POST(request: Request) {
  if (!authorizeJob(request)) return Response.json({ error: "Accès refusé." }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const year = searchParams.get("year");
  const page = geniusLink(searchParams.get("page") ?? undefined);
  if (!year || !/^(19[89]\d|20\d{2})$/.test(year) || !page || !/-(?:annotated|lyrics)$/.test(page)) {
    return Response.json({ error: "Page annuelle Genius invalide." }, { status: 400 });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/html" || !request.body) {
    return Response.json({ error: "Page HTML attendue." }, { status: 415 });
  }

  const html = await readBoundedBody(request.body, maximumSize);
  if (html === null) return Response.json({ error: "Page HTML trop volumineuse." }, { status: 413 });

  let snapshot;
  try {
    snapshot = readGeniusPage(html, page, year);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Import impossible." }, { status: 422 });
  }
  replacePages([snapshot]);
  if (searchParams.get("details") !== "1") return Response.json({ releases: snapshot.releases.length });

  const projects = database().prepare(`SELECT r.id, r.title, r.artist, r.url, r.date FROM releases r
    LEFT JOIN project_details d ON d.release = r.id
    WHERE r.page = ? AND r.active = 1 AND r.source = 'genius'
      AND (d.cover IS NULL OR d.tracks IS NULL OR d.tracks = '[]')
    ORDER BY r.date DESC, r.id`).all(page);
  return Response.json({ releases: snapshot.releases.length, projects });
}
