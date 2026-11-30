import { loadReleaseArtwork } from "@/lib/release-artwork";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fallback = new URL(request.url).searchParams.get("fallback") === "1";
  const artwork = id.length <= 410 ? await loadReleaseArtwork(id, fallback) : null;
  return Response.json(artwork, { headers: { "Cache-Control": "no-cache" } });
}
