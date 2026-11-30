import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareDiscographyDates, GENIUS_URL, matchesSearch, todayInParis, TRACKMUSIK_URL, weekToDateBounds } from "../lib/catalog.ts";
import { findYearPages, parseGeniusYear, readGeniusPage } from "../lib/genius.ts";
import { followArtist, getCatalog, getPreferences, replacePages, saveSettings, watchRelease } from "../lib/store.ts";
import { discordWebhook, sendDueReminders } from "../lib/reminders.ts";
import { fetchGeniusProject, loadProjectDetails, parseGeniusProject } from "../lib/genius-details.ts";
import { findAppleArtwork } from "../lib/apple-artwork.ts";
import { runScheduledJob } from "../lib/automatic-jobs.ts";
import { parseTrackMusik } from "../lib/trackmusik.ts";

const annual = "https://genius.com/Genius-france-discographie-rap-2026-annotated";
const albumUrl = "https://genius.com/albums/Leto/Rue-Andre-Brechet";
const cover = "https://images.genius.com/example.png";
function trackCard(title: string, artist: string, date: string, kind: "clast" | "csoon") {
  return `<div class="projet music ${kind}"><div class="release-type">ALBUM</div>
    <div class="details"><a class="title" href="/media/album">${title}</a>
    <div class="subtitle-contenu">${artist}</div></div><span class="datepublish">${date}</span></div>`;
}
const albumHtml = `<meta property="og:url" content="${albumUrl}"><meta property="og:image" content="${cover}">
  <a href="/Leto-exemple-lyrics"><h3 class="chart_row-content-title">Exemple <span class="chart_row-content-title-subtitle">Lyrics</span></h3></a>`;
const page = `
  <div data-lyrics-container="true">
    <div data-exclude-from-selection="true">Discographie — Année 2026 Lyrics</div>
    <b>Novembre</b><br>
    27/11 : Leto - <a href="/albums/Leto/Rue-Andre-Brechet">Rue André Bréchet</a><br>
    27/11 : Exemple – Autre projet (EP)<br>
    Des dates — Projet sans jour<br>
    <h3>Décembre</h3>
    <div>Vendredi 4 décembre</div>
    <div><a href="/12345678/Genius-france-discographie-rap-2026/mous-k-mode-de-vie">Mous-K — Mode de vie [Album]</a></div>
    <div>XX/12 : Encore — Quelque chose</div>
    <div>31/02 : Invalide — Exemple</div>
    <div>Sorties à venir</div><div>Artiste — Projet sans date</div>
  </div>`;

test("Genius annual pages and dates preserve precision", () => {
  const links = findYearPages(`<a href="${annual}">Discographie rap - 2026</a>
    <a href="https://example.com/Discographie-2025-lyrics">Discographie 2025</a>
    <a href="/Rap-francais-discographie-2017-lyrics">Discographie rap - 2017</a>`);
  assert.deepEqual([...links.keys()], ["2026", "2017"]);
  const result = parseGeniusYear(page, annual, "2026");
  assert.deepEqual(result.map(({ date, type }) => [date, type]), [
    ["2026-11-27", "Projet"], ["2026-11-27", "EP"], ["2026-11", "Projet"],
    ["2026-12-04", "Album"], ["2026-12", "Projet"], ["2026", "Projet"],
  ]);
  assert.equal(result[0].url, "https://genius.com/albums/Leto/Rue-Andre-Brechet");
  assert.equal(result[3].artist, "Mous-K");
  assert.equal(result[3].url, "https://genius.com/12345678/Genius-france-discographie-rap-2026/mous-k-mode-de-vie");
  assert.equal(result[4].artist, "Encore");
  assert.equal(result[5].announced, true);
  assert.ok(matchesSearch(result[0], "leto brechet"));
  assert.ok(!matchesSearch(result[0], "autre projet"));
  assert.deepEqual(parseGeniusYear("<title>Just a moment</title>", GENIUS_URL, "2026"), []);
  assert.throws(() => readGeniusPage("<title>Just a moment</title>", annual, "2026"));
  const empty = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(" ")
    .map((month) => `<b>${month} :</b><br>-<br>`).join("");
  assert.equal(readGeniusPage(`<div data-lyrics-container="true">${empty}</div>`, annual, "1985").empty, true);
});

test("Genius excludes the entire unconfirmed-date section", () => {
  const html = `<div class="lyrics">
    <h3>Novembre</h3><div>27/11 : Artiste — Projet daté</div>
    <h3>[Date à confirmer :]</h3>
    <div>Artiste — Projet incertain</div><div>2/12 : Artiste — Autre projet incertain</div>
    <div>Artiste — Projet daté</div>
    <h3>Décembre</h3><div>4/12 : Artiste — Projet confirmé</div>
  </div>`;
  const result = readGeniusPage(html, annual, "2026");
  assert.deepEqual(result.releases.map(({ title }) => title), ["Projet daté", "Projet confirmé"]);
  assert.deepEqual(result.excludedIds, ["artiste:projet-incertain", "artiste:autre-projet-incertain"]);
});

test("Paris week recap runs from Monday through today, including across a year boundary", () => {
  assert.equal(todayInParis(new Date("2026-10-24T22:20:00Z")), "2026-10-25");
  assert.deepEqual(weekToDateBounds("2027-01-01"), ["2026-12-28", "2027-01-01"]);
  assert.deepEqual(weekToDateBounds("2026-11-30"), ["2026-11-30", "2026-11-30"]);
});

test("discography sorts month-only releases first within their month", () => {
  const dates = ["2026-12-01", "2025-12", "2026-11-30", "2026", "2026-12-31", "2026-12", "2026-11"];
  assert.deepEqual(dates.sort(compareDiscographyDates), [
    "2026-12", "2026-12-31", "2026-12-01", "2026-11", "2026-11-30", "2026", "2025-12",
  ]);
});

test("TrackMusik reads release dates from recent and upcoming cards", () => {
  const recent = trackCard("Terrain", "Artiste", "27 novembre 2026", "clast");
  const upcoming = trackCard("Demain - Album", "Nouvel artiste", "1er janvier 2027", "csoon");
  assert.deepEqual(parseTrackMusik(recent + upcoming).map(({ title, date, source }) => [title, date, source]), [
    ["Terrain", "2026-11-27", "trackmusik"], ["Demain", "2027-01-01", "trackmusik"],
  ]);
  assert.throws(() => parseTrackMusik(recent + trackCard("Invalide", "Artiste", "31 février 2027", "csoon")));
});

test("only valid Discord webhook destinations are accepted", () => {
  const url = `https://discord.com/api/webhooks/123456789012345678/${"a".repeat(40)}`;
  assert.equal(discordWebhook(url), url);
  assert.equal(discordWebhook(url.replace("discord.com", "discord.com.example")), null);
  assert.equal(discordWebhook(`${url}?wait=1`), null);
});

test("Genius project details use the album or the exact discography annotation", () => {
  assert.deepEqual(parseGeniusProject(albumHtml, albumUrl), {
    url: albumUrl, cover, tracks: [{ title: "Exemple", url: "https://genius.com/Leto-exemple-lyrics" }],
  });
  const annotation = "https://genius.com/12345678/Genius-france-discographie-rap-2026/example";
  const html = `<meta property="og:url" content="${annotation}"><meta property="og:type" content="rap_genius:annotation">
    <meta property="og:image" content="${cover}"><meta property="og:description" content="Titre&#10;&#10;Morceaux :&#10;&#10;1. Premier&#10;2. Second&#10;&#10;Détails">`;
  assert.deepEqual(parseGeniusProject(html, annotation), { url: annotation, cover, tracks: [{ title: "Premier" }, { title: "Second" }] });
  assert.equal(parseGeniusProject(html, annual), null);
});

test("Genius resolves country-qualified artists and annotations redirected to the yearly page", async () => {
  const annotation = "https://genius.com/42561800/Genius-france-discographie-rap-2026/27-11-linlin-disco-inferno-afterparty";
  const album = "https://genius.com/albums/Linlin-fra/Disco-inferno-afterparty";
  const release = { id: "linlin:disco-inferno-afterparty", artist: "LinLin", title: "DISCO INFERNO : AFTERPARTY", date: "2026-11-27", url: annotation };
  const searchHit = { name: release.title, primary_artist_names: "LinLin (FRA)", url: album, release_date_components: { year: 2026 } };
  const found = await fetchGeniusProject(release, async (input) => {
    if (new URL(String(input)).pathname === "/api/search/album") {
      return Response.json({ response: { sections: [{ hits: [{ result: searchHit }] }] } });
    }
    assert.equal(String(input), album);
    return new Response(`<meta property="og:url" content="${album}"><meta property="og:image" content="${cover}">
      <a href="/Linlin-fra-afterparty-lyrics"><h3 class="chart_row-content-title">AFTERPARTY</h3></a>`);
  });
  assert.equal(found.details?.cover, cover);

  const html = `<meta property="og:url" content="${annotation}"><meta property="og:type" content="rap_genius:annotation">
    <meta property="og:image" content="${cover}"><meta property="og:description" content="Morceaux :&#10;&#10;AFTERPARTY&#10;&#10;DIGITAL JAM&#10;Crédits :&#10;LinLin">`;
  const redirected = `${annual}?referent_id=42561800#note-42561800`;
  assert.deepEqual(parseGeniusProject(html, redirected, annotation)?.tracks, [{ title: "AFTERPARTY" }, { title: "DIGITAL JAM" }]);
  assert.equal(parseGeniusProject(html, redirected, annotation.replace("42561800", "12345678")), null);
});

test("Apple artwork lookup selects the corresponding album over a single or a reissue", async () => {
  const cover = "https://is1-ssl.mzstatic.com/image/thumb/Music211/artwork/100x100bb.jpg";
  const appleUrl = "https://music.apple.com/fr/album/projet/12345";
  const entry = { artistName: "Artiste", collectionName: "Projet", releaseDate: "2026-11-27", artworkUrl100: cover, collectionViewUrl: appleUrl };
  const result = await findAppleArtwork({ artist: "Artiste", title: "Projet", date: "2026-11-27", type: "Album" }, async (input) => {
    assert.equal(new URL(String(input)).searchParams.get("country"), "FR");
    return Response.json({ results: [
      { ...entry, collectionName: "Projet - Single", collectionViewUrl: `${appleUrl}6` },
      { ...entry, releaseDate: "2025-11-27", collectionViewUrl: `${appleUrl}7` },
      entry,
    ] });
  });
  assert.deepEqual(result, { cover, appleUrl });
  const fromTrackMusik = await findAppleArtwork({
    artist: "Artiste", title: "Projet", date: "2026-11-27", type: "Album",
    source: "trackmusik", url: "https://www.trackmusik.fr/media/album",
  }, async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "www.trackmusik.fr") return new Response(`<a href="${appleUrl}">Écouter</a>`);
    assert.equal(url.pathname, "/lookup");
    assert.equal(url.searchParams.get("id"), "12345");
    return Response.json({ results: [entry] });
  });
  assert.deepEqual(fromTrackMusik, { cover, appleUrl });
});

test("imports keep the last successful data and reminders deduplicate by channel and date", async () => {
  const folder = mkdtempSync(join(tmpdir(), "sillon-test-"));
  process.env.SILLON_DB_PATH = join(folder, "catalog.sqlite");
  process.env.RESEND_API_KEY = "test";
  process.env.REMINDER_FROM = "Sillon <test@example.com>";
  try {
    assert.equal(getCatalog().source, "selection");
    replacePages([{ page: annual, releases: parseGeniusYear(page, annual, "2026") }], new Date("2026-11-28T08:00:00Z"));
    replacePages([{ page: annual, releases: [] }]);
    const { releases, source } = getCatalog();
    assert.equal(source, "genius");
    const release = releases.find((item) => item.artist === "Mous-K")!;
    const discord = `https://discord.com/api/webhooks/123456789012345678/${"a".repeat(40)}`;
    watchRelease("profile", release.id, true);
    assert.ok(followArtist("profile", { id: "mous k", name: "Mous-K" }, true, new Date("2026-12-01T08:00:00Z")));
    saveSettings("profile", { discord, discordEnabled: true, email: "test@example.com", emailEnabled: true, leadDays: 1 });
    const calls: { input: string; body: Record<string, unknown> }[] = [];
    const send: typeof fetch = async (input, init) => {
      calls.push({ input: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(null, { status: 204 });
    };
    assert.deepEqual(await sendDueReminders(new Date("2026-12-02T12:00:00Z"), send), { sent: 0, failed: 0 });
    const now = new Date("2026-12-03T08:00:00Z");
    assert.deepEqual(await sendDueReminders(now, send), { sent: 2, failed: 0 });
    assert.deepEqual(await sendDueReminders(now, send), { sent: 0, failed: 0 });
    assert.equal(calls[0].input, "https://api.resend.com/emails");
    assert.deepEqual(calls[0].body.to, ["test@example.com"]);
    assert.equal(calls[1].input, discord);
    assert.deepEqual(calls[1].body.allowed_mentions, { parse: [] });

    const emptyArtist = { id: "nouvel artiste", name: "Nouvel Artiste" };
    const followedAt = new Date("2026-12-05T08:00:00Z");
    assert.ok(followArtist("profile", emptyArtist, true, followedAt));
    assert.deepEqual(getPreferences("profile").artists.find(({ id }) => id === emptyArtist.id), emptyArtist);
    const added = new Date("2026-12-06T08:00:00Z");
    const announced = parseGeniusYear('<div class="lyrics">Prochainement:<br>Nouvel Artiste &amp; Quelqu’un — Projet</div>', annual, "2026");
    replacePages([{ page: annual, releases: [...releases, ...announced] }], added);
    assert.deepEqual(await sendDueReminders(added, send), { sent: 2, failed: 0 });
    assert.match(String(calls.at(-1)?.body.content), /Nouveau projet annoncé[\s\S]+Date de sortie à confirmer/);
    assert.deepEqual(await sendDueReminders(added, send), { sent: 0, failed: 0 });
    const dated = { ...announced[0], date: "2026-12-08" };
    const reminderDate = new Date("2026-12-07T08:00:00Z");
    replacePages([{ page: annual, releases: [...releases, dated] }], reminderDate);
    watchRelease("profile", dated.id, true);
    assert.deepEqual(await sendDueReminders(reminderDate, send), { sent: 2, failed: 0 });
    assert.doesNotMatch(String(calls.at(-1)?.body.content), /Nouveau projet/);
    followArtist("profile", emptyArtist, false);
    assert.equal(getPreferences("profile").artists.some(({ id }) => id === emptyArtist.id), false);

    let downloads = 0;
    const request: typeof fetch = async (url) => {
      assert.equal(String(url), albumUrl);
      downloads++;
      return new Response(albumHtml);
    };
    const album = releases.find(({ artist }) => artist === "Leto")!;
    assert.equal((await loadProjectDetails(album.id, request, reminderDate))?.tracks.length, 1);
    assert.equal((await loadProjectDetails(album.id, request, reminderDate))?.cover, cover);
    assert.equal(downloads, 1);

    let jobRuns = 0;
    let clock = reminderDate.getTime();
    const work = async () => { jobRuns++; return true; };
    assert.deepEqual(await Promise.all([runScheduledJob("test", 60_000, work, () => clock),
      runScheduledJob("test", 60_000, work, () => clock)]), [true, false]);
    clock += 60_000;
    assert.ok(await runScheduledJob("test", 60_000, work, () => clock));
    assert.equal(jobRuns, 2);

    const observed = trackCard("Projet paru", "TrackMusik test", "28 novembre 2026", "clast");
    const future = trackCard("Projet annoncé", "TrackMusik test", "1er janvier 2027", "csoon");
    const existing = trackCard("Rue André Bréchet", "Leto", "28 novembre 2026", "clast");
    replacePages([{ page: TRACKMUSIK_URL, releases: parseTrackMusik(observed + future + existing), rolling: true }], added);
    assert.equal(getCatalog().source, "mixed");
    assert.equal(getCatalog().releases.find((item) => item.title === "Rue André Bréchet")?.date, "2026-11-27");
    assert.ok(getCatalog().releases.some((item) => item.title === "Projet annoncé" && item.source === "trackmusik"));

    const next = trackCard("Autre projet", "TrackMusik test", "5 janvier 2027", "csoon");
    replacePages([{ page: TRACKMUSIK_URL, releases: parseTrackMusik(next), rolling: true }], added);
    const updated = getCatalog().releases;
    assert.ok(updated.some((item) => item.title === "Projet paru"));
    assert.ok(updated.some((item) => item.title === "Autre projet"));
    assert.ok(!updated.some((item) => item.title === "Projet annoncé"));

    const unconfirmed = readGeniusPage('<div class="lyrics">Dates à confirmer:<br>Nouvel Artiste &amp; Quelqu’un — Projet</div>', annual, "2026");
    assert.equal(unconfirmed.releases.length, 0);
    replacePages([unconfirmed], reminderDate);
    assert.ok(!getCatalog().releases.some((item) => item.id === dated.id));
    assert.ok(getCatalog().releases.some((item) => item.id === release.id));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
