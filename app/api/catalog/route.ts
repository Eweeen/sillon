import { getCatalog } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(getCatalog(), { headers: { "Cache-Control": "no-cache" } });
}
