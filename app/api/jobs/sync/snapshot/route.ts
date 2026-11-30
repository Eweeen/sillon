import { readGeniusPage } from "@/lib/genius";
import { geniusLink } from "@/lib/genius-http";
import { authorizeJob } from "@/lib/job-auth";
import { replacePages } from "@/lib/store";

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

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximumSize) {
      void reader.cancel().catch(() => undefined);
      return Response.json({ error: "Page HTML trop volumineuse." }, { status: 413 });
    }
    html += decoder.decode(value, { stream: true });
  }
  html += decoder.decode();

  let snapshot;
  try {
    snapshot = readGeniusPage(html, page, year);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Import impossible." }, { status: 422 });
  }
  replacePages([snapshot]);
  return Response.json({ releases: snapshot.releases.length });
}
