import { loadProjectDetails } from "@/lib/genius-details";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const details = id.length <= 410 ? await loadProjectDetails(id) : null;
  return Response.json(details, { headers: { "Cache-Control": "no-cache" } });
}
