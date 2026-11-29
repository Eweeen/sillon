import { authorizeJob } from "@/lib/job-auth";
import { sendDueReminders } from "@/lib/reminders";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!authorizeJob(request)) return Response.json({ error: "Accès refusé." }, { status: 401 });
  const result = await sendDueReminders();
  return Response.json(result, { status: result.failed ? 502 : 200 });
}
