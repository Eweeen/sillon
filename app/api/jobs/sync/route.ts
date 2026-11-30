import { authorizeJob } from "@/lib/job-auth";
import { syncGenius } from "@/lib/genius";
import { geniusEnabled } from "@/lib/genius-http";
import { syncTrackMusik } from "@/lib/trackmusik";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!authorizeJob(request)) return Response.json({ error: "Accès refusé." }, { status: 401 });
  try {
    const result = geniusEnabled() ? await syncGenius() : { pages: 1, releases: await syncTrackMusik(), failed: [] };
    return Response.json(result, { status: result.pages ? 200 : 502 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Import impossible." }, { status: 502 });
  }
}
