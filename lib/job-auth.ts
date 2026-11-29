import { createHash, timingSafeEqual } from "node:crypto";

export function authorizeJob(request: Request) {
  const token = process.env.JOB_TOKEN;
  if (!token) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${token}`));
}
