import { getCatalog } from "@/lib/store";
import { Sillon } from "@/components/sillon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function Page() {
  return <Sillon initial={getCatalog()} />;
}
