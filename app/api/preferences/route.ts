import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { normalize } from "@/lib/catalog";
import { followArtist, getCatalog, getPreferences, saveSettings, watchRelease } from "@/lib/store";
import { discordWebhook, emailAllowed } from "@/lib/reminders";

export const runtime = "nodejs";
const COOKIE = "sillon-profile";
const PRIVATE = { "Cache-Control": "private, no-store" };

async function getProfile() {
  const value = (await cookies()).get(COOKIE)?.value;
  return value && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value) ? value : undefined;
}

function invalid(error: string, status = 400) {
  return NextResponse.json({ error }, { status, headers: PRIVATE });
}

export async function GET() {
  return NextResponse.json(getPreferences(await getProfile()), { headers: PRIVATE });
}

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return invalid("Origine de la requête refusée.", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return invalid("Format de requête invalide.");
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== "object") return invalid("Format de requête invalide.");
  const existing = await getProfile();
  const profile = existing ?? randomUUID();
  if (data.action === "watch") {
    const { id, enabled } = data;
    if (typeof id !== "string" || typeof enabled !== "boolean") return invalid("Rappel invalide.");
    if (enabled && !getCatalog().releases.some((release) => release.id === id)) return invalid("Cette sortie est introuvable.", 404);
    if (enabled && getPreferences(profile).watching.length >= 200) return invalid("La liste de rappels est pleine.");
    watchRelease(profile, id, enabled);
  } else if (data.action === "artist") {
    const { name, enabled } = data;
    if (typeof name !== "string" || typeof enabled !== "boolean") return invalid("Artiste invalide.");
    const cleanName = name.replace(/\s+/g, " ").trim();
    const id = normalize(cleanName);
    if (!id || cleanName.length > 160) return invalid("Saisissez un nom d’artiste valide.");
    if (!followArtist(profile, { name: cleanName, id }, enabled) && enabled) return invalid("La liste d’artistes suivis est pleine.");
  } else if (data.action === "settings") {
    const { email, discord, emailEnabled, discordEnabled, leadDays } = data;
    if (typeof email !== "string" || typeof discord !== "string" || typeof emailEnabled !== "boolean" ||
        typeof discordEnabled !== "boolean" || ![0, 1, 3, 7].includes(leadDays)) return invalid("Préférences invalides.");
    const cleanEmail = email.trim();
    const cleanDiscord = discord.trim();
    if ((cleanEmail || emailEnabled) && (cleanEmail.length > 254 || !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(cleanEmail))) {
      return invalid("Saisissez une adresse e-mail valide.");
    }
    if (emailEnabled && !emailAllowed(cleanEmail)) return invalid("Cette adresse n’est pas autorisée sur cette instance.");
    if ((cleanDiscord || discordEnabled) && !discordWebhook(cleanDiscord)) return invalid("Saisissez une URL de webhook discord.com valide.");
    saveSettings(profile, { email: cleanEmail, discord: cleanDiscord, emailEnabled, discordEnabled, leadDays });
  } else {
    return invalid("Action inconnue.");
  }
  const response = NextResponse.json(getPreferences(profile), { headers: PRIVATE });
  if (!existing) {
    const secure = new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
    response.cookies.set(COOKIE, profile, { httpOnly: true, sameSite: "lax", path: "/", secure, maxAge: 31_536_000 });
  }
  return response;
}
