import { setTimeout } from "node:timers/promises";
import { findAppleArtwork } from "./apple-artwork.ts";
import type { ReleaseArtwork } from "./catalog.ts";
import { loadProjectDetails } from "./genius-details.ts";
import { geniusEnabled } from "./genius-http.ts";
import { getAppleArtwork, getImportedRelease, getProjectDetails, saveAppleArtwork } from "./store.ts";

const pendingApple = new Map<string, Promise<ReleaseArtwork | null>>();
const hour = 3_600_000;
let nextAppleRequest = 0;

export async function loadReleaseArtwork(id: string, fallback = false): Promise<ReleaseArtwork | null> {
  const release = getImportedRelease(id);
  if (!release) return null;
  if (!fallback) {
    const stored = getProjectDetails(id).details?.cover ?? release.cover;
    if (stored) return { cover: stored };
  }
  const cached = getAppleArtwork(id);
  if (cached.artwork) return cached.artwork;
  if (!fallback && release.source === "genius" && geniusEnabled()) {
    const details = await loadProjectDetails(id);
    if (details?.cover) return { cover: details.cover };
  }
  if (cached.retryAt > Date.now()) return null;

  const pending = pendingApple.get(id);
  if (pending) return pending;
  const start = Math.max(Date.now(), nextAppleRequest);
  const delay = start - Date.now();
  if (delay > 15_000) return null;
  nextAppleRequest = start + 3100;

  const lookup = (async () => {
    if (delay > 0) await setTimeout(delay);
    let artwork: ReleaseArtwork | null;
    try {
      artwork = await findAppleArtwork(release);
    } catch {
      saveAppleArtwork(id, null, Date.now() + hour / 4);
      return null;
    }
    saveAppleArtwork(id, artwork, Date.now() + 24 * hour);
    return artwork;
  })().finally(() => pendingApple.delete(id));
  pendingApple.set(id, lookup);
  return lookup;
}
