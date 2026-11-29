import { authorizeJob } from "@/lib/job-auth";
import { syncGenius } from "@/lib/genius";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!authorizeJob(request)) return Response.json({ error: "Accès refusé." }, { status: 401 });
  try {
    const result = await syncGenius();
    return Response.json(result, { status: result.pages ? 200 : 502 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Import impossible." }, { status: 502 });
  }
}
