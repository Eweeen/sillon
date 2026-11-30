export function geniusEnabled() {
  return process.env.NODE_ENV !== "production";
}

export function geniusLink(href: string | undefined, base = "https://genius.com/") {
  if (!href) return undefined;
  try {
    const url = new URL(href, base);
    if (!["https://genius.com", "https://www.genius.com"].includes(url.origin) || url.username || url.password) return undefined;
    url.hostname = "genius.com";
    url.search = "";
    url.hash = "";
    return url.href;
  } catch { return undefined; }
}

export class GeniusHttpError extends Error {
  status: number;

  constructor(status: number) {
    super(`Genius a refusé la requête (HTTP ${status}).`);
    this.status = status;
  }
}

export async function geniusResponse(url: URL | string, accept = "text/html", request = fetch) {
  if (!geniusEnabled()) throw new Error("Les requêtes Genius sont réservées au développement.");
  let target = new URL(url);
  const signal = AbortSignal.timeout(15_000);
  for (let hop = 0; hop < 4; hop++) {
    if (!geniusLink(target.href)) throw new Error("URL Genius invalide.");
    const response = await request(target, { cache: "no-store", redirect: "manual", signal,
      headers: { Accept: accept, "User-Agent": "Sillon/0.1 (rap release catalog)" } });
    if (response.headers.get("cf-mitigated") === "challenge") {
      await response.body?.cancel();
      throw new GeniusHttpError(response.status);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new GeniusHttpError(response.status);
      target = new URL(location, target);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new GeniusHttpError(response.status);
    }
    return { response, url: target.href };
  }
  throw new Error("Trop de redirections depuis Genius.");
}
