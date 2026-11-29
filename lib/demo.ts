import { releaseId } from "./catalog.ts";
import type { Release, ReleaseType } from "./catalog.ts";

const selection: [artist: string, title: string, type: ReleaseType, date: string, url: string, cover?: string][] = [
  ["Leto", "Rue André Bréchet", "Album", "2026-11-27", "https://music.apple.com/fr/album/rue-andr%C3%A9-br%C3%A9chet/6826162177", "leto"],
  ["Caballero", "Fan Service", "Album", "2026-11-27", "https://music.apple.com/fr/album/fan-service/6792798830", "caballero"],
  ["Genezio", "11/12/26", "EP", "2026-11-27", "https://music.apple.com/fr/album/11-12-26-ep/6835530174", "genezio"],
  ["Zed", "NEPHILIM", "Album", "2026-11-27", "https://music.apple.com/fr/album/nephilim/6828008046", "zed"],
  ["Moha MMZ", "Les clés de la casa", "Album", "2026-11-27", "https://music.apple.com/fr/album/les-cl%C3%A9s-de-la-casa/6832446143", "moha"],
  ["RnBoi", "Après Minuit", "Album", "2026-11-27", "https://music.apple.com/fr/album/apr%C3%A8s-minuit/6822698796", "rnboi"],
  ["Rim'K", "Soleil de minuit+", "Album", "2026-11-26", "https://music.apple.com/fr/album/soleil-de-minuit/6836003155", "rimk"],
  ["Ninho", "M.I.L.S 4 (Deluxe Edition)", "Mixtape", "2026-11-19", "https://music.apple.com/fr/album/m-i-l-s-4-deluxe-edition/6830737440"],
  ["Niro", "Mentalité", "Album", "2026-11-13", "https://music.apple.com/fr/album/mentalit%C3%A9/6832504062", "niro"],
  ["Mous-K", "Mode de vie", "Album", "2026-12-04", "https://music.apple.com/fr/album/mode-de-vie/6830218956", "mousk"],
  ["Alpha Wann", "Du pain et des jeux", "Album", "2026-12-11", "https://www.e.leclerc/fp/du-pain-et-des-jeux-3700551787302"],
  ["Orelsan", "La fuite en avant", "Album", "2025-11-07", "https://music.apple.com/fr/search?term=Orelsan%20La%20fuite%20en%20avant"],
  ["Damso", "BĒYĀH", "Album", "2025", "https://music.apple.com/fr/search?term=Damso%20B%C4%92Y%C4%80H"],
  ["SCH", "JVLIVS III : Ad Finem", "Album", "2024", "https://music.apple.com/fr/search?term=SCH%20JVLIVS%20III"],
  ["PNL", "Deux frères", "Album", "2019-04-05", "https://music.apple.com/fr/search?term=PNL%20Deux%20fr%C3%A8res"],
  ["Alpha Wann", "Une main lave l’autre", "Album", "2018", "https://music.apple.com/fr/search?term=Alpha%20Wann%20Une%20main%20lave%20l%27autre"],
  ["IAM", "L’École du micro d’argent", "Album", "1997", "https://music.apple.com/fr/search?term=IAM%20L%27%C3%89cole%20du%20micro%20d%27argent"],
];

export const demoReleases: Release[] = selection.map(([artist, title, type, date, url, cover]) => ({
  id: releaseId(artist, title), artist, title, type, date, url, cover: cover ? `/art/${cover}.webp` : undefined, source: "selection",
}));
