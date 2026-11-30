"use client";

import { ArrowDown, ArrowRight, ArrowUpRight, Bell, BellRing, CalendarDays, Check, ChevronDown, Disc3, Download,
  LibraryBig, Mail, MessageSquare, Radio, Search, Settings2, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { artistCredits, compareDiscographyDates, DEFAULT_PREFERENCES, formatDate, formatMonth, GENIUS_URL,
  isUpcoming, matchesSearch, normalize, RELEASE_TYPES, TRACKMUSIK_URL, weekToDateBounds } from "@/lib/catalog";
import type { ArtistFollow, Catalog, Preferences, ProjectDetails, Release, ReleaseArtwork } from "@/lib/catalog";

type View = "agenda" | "discographie" | "rappels";
type Period = "day" | "week" | "upcoming";
type PreferencesUpdate = { action: "watch"; id: string; enabled: boolean } | { action: "artist"; name: string; enabled: boolean } | ({ action: "settings" } & Preferences);
type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };

const navigation = [
  { id: "agenda", label: "Agenda", Icon: CalendarDays },
  { id: "discographie", label: "Discographie", Icon: LibraryBig },
  { id: "rappels", label: "Mes rappels", Icon: Bell },
] as const;
const periods = [
  { id: "day", label: "Aujourd’hui", title: "Aujourd’hui" },
  { id: "week", label: "Cette semaine", title: "Cette semaine" },
  { id: "upcoming", label: "À venir", title: "À venir" },
] as const;

function Logo({ onClick }: { onClick: () => void }) {
  return <button type="button" className="logo" onClick={onClick} aria-label="Sillon, retour à l’agenda">
    <span className="logo-mark"><Disc3 size={23} strokeWidth={2.2} /></span><span>SILLON<span className="logo-period">.</span></span>
  </button>;
}

const coverRequests = new Map<string, Promise<ReleaseArtwork | null>>();
const coverQueue: (() => void)[] = [];
let activeCoverRequests = 0;

function requestCover(id: string, fallback: boolean) {
  const key = `${id}:${fallback}`;
  const existing = coverRequests.get(key);
  if (existing) return existing;
  const request = new Promise<ReleaseArtwork | null>((resolve) => {
    const start = () => {
      activeCoverRequests++;
      const suffix = fallback ? "?fallback=1" : "";
      fetch(`/api/releases/${encodeURIComponent(id)}/cover${suffix}`)
        .then((response) => response.ok ? response.json() : null)
        .catch(() => null)
        .then(resolve)
        .finally(() => {
          activeCoverRequests--;
          coverRequests.delete(key);
          coverQueue.shift()?.();
        });
    };
    if (activeCoverRequests < 2) start();
    else coverQueue.push(start);
  });
  coverRequests.set(key, request);
  return request;
}

function useArtwork(release: Release) {
  const target = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<ReleaseArtwork | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const primary: ReleaseArtwork | undefined = release.cover ? { cover: release.cover } : undefined;
  const artwork = [primary, loaded, release.appleArtwork].find((item) => item && !broken.includes(item.cover));
  const lookup = release.source !== "selection" && !artwork;
  const fallback = Boolean(release.cover && broken.includes(release.cover));

  useEffect(() => {
    if (!lookup || !target.current) return;
    let active = true;
    const fetchCover = () => {
      void requestCover(release.id, fallback).then((result) => { if (active) setLoaded(result); });
    };
    if (typeof IntersectionObserver === "undefined") {
      fetchCover();
      return () => { active = false; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      fetchCover();
    }, { rootMargin: "160px" });
    observer.observe(target.current);
    return () => { active = false; observer.disconnect(); };
  }, [release.id, lookup, fallback]);

  return { target, artwork, markBroken: (url: string) => setBroken((urls) => [...urls, url]) };
}

function Cover({ release, state }: { release: Release; state: ReturnType<typeof useArtwork> }) {
  const cover = state.artwork?.cover;
  return <div ref={state.target} className={`cover cover-${release.artist.length % 4}`}>
    <div className="cover-placeholder" aria-hidden="true"><Disc3 size={64} strokeWidth={0.8} /></div>
    {cover && <img src={cover} alt="" loading="lazy" decoding="async" onError={() => state.markBroken(cover)} />}
  </div>;
}

function AppleMusicLink({ url }: { url?: string }) {
  if (!url) return null;
  return <a className="apple-artwork-link" href={url} target="_blank" rel="noreferrer" aria-label="Écouter sur Apple Music">
    <img src="https://tools.applemediaservices.com/api/badges/listen-on-apple-music/standard-black/fr-fr?size=250x83" alt="" width={108} height={36} loading="lazy" />
  </a>;
}

function DetailCover({ release }: { release: Release }) {
  const state = useArtwork(release);
  return <div><Cover release={release} state={state} /><AppleMusicLink url={state.artwork?.appleUrl} /></div>;
}

function upcoming(release: Release, today: string) {
  return release.date === today || isUpcoming(release.date, today) ||
    Boolean(release.announced && release.date.length < 10 && release.date.slice(0, 4) >= today.slice(0, 4));
}

function ArtistRows({ artists, followed, announcements, pending, toggle }: {
  artists: ArtistFollow[]; followed: Set<string>; announcements: Map<string, number>; pending: boolean;
  toggle: (artist: ArtistFollow) => void;
}) {
  return <ul className="artist-rows">
    {artists.map((artist) => {
      const count = announcements.get(artist.id) ?? 0;
      const active = followed.has(artist.id);
      return <li key={artist.id}>
        <UserRound size={20} />
        <div><strong>{artist.name}</strong><small>{count ? `${count} ${count === 1 ? "projet annoncé" : "projets annoncés"}` : "Aucun projet annoncé"}</small></div>
        <button className="secondary" type="button" disabled={pending} aria-pressed={active}
          aria-label={`${active ? "Ne plus suivre" : "Suivre"} ${artist.name}`} onClick={() => toggle(artist)}>
          {active ? <Check size={16} /> : <Bell size={16} />}{active ? "Suivi" : "Suivre"}
        </button>
      </li>;
    })}
  </ul>;
}

function ReleaseCard({ release, today, watched, pending, open, watch }: {
  release: Release; today: string; watched: boolean; pending: boolean; open: () => void; watch: () => void;
}) {
  const canWatch = watched || (release.date.length === 10 && release.date >= today);
  const artwork = useArtwork(release);
  return <article className="release-card">
    <button type="button" className="release-open" onClick={open} aria-label={`${release.title}, ${release.artist}`}>
      <div className="cover-wrap">
        <Cover release={release} state={artwork} /><span className="type-tag">{release.type}</span>
      </div>
      <div className="release-info">
        <span className="release-artist">{release.artist}</span>
        <h3 title={release.title}>{release.title}</h3>
        <time dateTime={release.date}><CalendarDays size={12} /> {release.announced && release.date.length === 4 ? "Date à confirmer" : formatDate(release.date)}</time>
      </div>
    </button>
    <AppleMusicLink url={artwork.artwork?.appleUrl} />
    {canWatch && <button type="button" disabled={pending} className={`card-bell icon-button ${watched ? "is-watched" : ""}`}
      onClick={watch} aria-label={`${watched ? "Retirer le rappel" : "Ajouter un rappel"} pour ${release.title}`} aria-pressed={watched}>
      {watched ? <BellRing size={17} /> : <Bell size={17} />}
    </button>}
  </article>;
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={close}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="dialog-body">
      <header className="dialog-header"><h2 id="dialog-title">{title}</h2><button className="icon-button" type="button" onClick={close} aria-label="Fermer"><X size={21} /></button></header>
      {children}
    </div>
  </dialog>;
}

function SettingsForm({ settings, submit, pending, error }: {
  settings: Preferences; submit: (value: Preferences) => void; pending: boolean; error: string;
}) {
  const [draft, setDraft] = useState(settings);
  const handle = (event: FormEvent) => { event.preventDefault(); submit(draft); };
  return <form className="settings-form" onSubmit={handle}>
    <p>Choisis comment recevoir les annonces des artistes suivis et les rappels de sortie.</p>
    <label className="field-label" htmlFor="lead">Quand envoyer le rappel ?</label>
    <div className="select-wrap"><select id="lead" value={draft.leadDays} onChange={(e) => setDraft({ ...draft, leadDays: Number(e.target.value) })}>
      <option value={0}>Le jour de la sortie</option><option value={1}>La veille</option><option value={3}>3 jours avant</option><option value={7}>7 jours avant</option>
    </select><ChevronDown size={16} /></div>
    <fieldset className="channel">
      <label className="channel-title"><Mail size={19} /> E-mail <input type="checkbox" role="switch" checked={draft.emailEnabled} onChange={(e) => setDraft({ ...draft, emailEnabled: e.target.checked })} /></label>
      {!settings.emailAvailable && <small>L’envoi par e-mail nécessite la configuration de Resend sur le serveur.</small>}
      <label className="sr-only" htmlFor="email">Adresse e-mail</label>
      <input id="email" type="email" required={draft.emailEnabled} value={draft.email} placeholder="ton-adresse@exemple.fr" onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
    </fieldset>
    <fieldset className="channel">
      <label className="channel-title"><MessageSquare size={19} /> Webhook Discord <input type="checkbox" role="switch" checked={draft.discordEnabled} onChange={(e) => setDraft({ ...draft, discordEnabled: e.target.checked })} /></label>
      <label className="sr-only" htmlFor="discord">URL du webhook Discord</label>
      <input id="discord" type="password" required={draft.discordEnabled} autoComplete="off" value={draft.discord} placeholder="https://discord.com/api/webhooks/…" onChange={(e) => setDraft({ ...draft, discord: e.target.value })} />
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary" type="submit" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer"}<Check size={16} /></button>
  </form>;
}

export function Sillon({ initial }: { initial: Catalog }) {
  const [catalog, setCatalog] = useState(initial);
  const [prefs, setPrefs] = useState(DEFAULT_PREFERENCES);
  const [view, setView] = useState<View>("agenda");
  const [period, setPeriod] = useState<Period>("week");
  const [query, setQuery] = useState("");
  const [year, setYear] = useState("");
  const [type, setType] = useState("");
  const [limit, setLimit] = useState(12);
  const [selected, setSelected] = useState<Release | null>(null);
  const [project, setProject] = useState<{ id: string; details: ProjectDetails | null } | null>(null);
  const [artistName, setArtistName] = useState("");
  const [settings, setSettings] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [pending, setPending] = useState(false);
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLElement>(null);
  const preferencesChanged = useRef(false);

  useEffect(() => {
    const refresh = () => {
      setOnline(navigator.onLine);
      fetch("/api/catalog").then((response) => response.ok ? response.json() : null)
        .then((data: Catalog | null) => { if (data) setCatalog(data); }).catch(() => {});
    };
    refresh();
    const getPreferences = () => fetch("/api/preferences").then((response) => response.ok ? response.json() : null)
      .then((data: Preferences | null) => { if (data && !preferencesChanged.current) setPrefs(data); }).catch(() => {});
    getPreferences();
    const checkVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    const timer = window.setInterval(checkVisibility, 60_000);
    const offline = () => setOnline(false);
    const ready = (e: Event) => { e.preventDefault(); setInstallPrompt(e as InstallPrompt); };
    const appInstalled = () => { setInstalled(true); setInstallPrompt(null); };
    const keys = (e: KeyboardEvent) => {
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !document.querySelector("dialog[open]") &&
          !(e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]"))) {
        e.preventDefault(); search.current?.focus();
      }
    };
    setInstalled(window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", appInstalled);
    window.addEventListener("offline", offline);
    window.addEventListener("online", refresh);
    window.addEventListener("online", getPreferences);
    document.addEventListener("visibilitychange", checkVisibility);
    window.addEventListener("keydown", keys);
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(({ active }) => {
        const urls = performance.getEntriesByType("resource").map(({ name }) => name);
        active?.postMessage({ type: "CACHE_ASSETS", urls });
      }).catch(() => {});
    }
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("beforeinstallprompt", ready);
      window.removeEventListener("appinstalled", appInstalled);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", refresh);
      window.removeEventListener("online", getPreferences);
      document.removeEventListener("visibilitychange", checkVisibility);
      window.removeEventListener("keydown", keys);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!selected || selected.source !== "genius") return;
    const controller = new AbortController();
    const { id } = selected;
    fetch(`/api/releases/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((details: ProjectDetails | null) => {
        if (controller.signal.aborted) return;
        setProject({ id, details });
        if (details?.cover) setCatalog((current) => ({ ...current, releases: current.releases.map((release) =>
          release.id === id ? { ...release, cover: details.cover } : release) }));
      }).catch(() => { if (!controller.signal.aborted) setProject({ id, details: null }); });
    return () => controller.abort();
  }, [selected]);

  async function update(value: PreferencesUpdate) {
    if (pending) return;
    setError(""); setPending(true); preferencesChanged.current = true;
    try {
      const response = await fetch("/api/preferences", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setPrefs(data);
      if (value.action === "settings") { setSettings(false); setNotice("Préférences enregistrées"); }
      else if (value.action === "artist") { setNotice(value.enabled ? `${value.name} est suivi` : `Suivi retiré pour ${value.name}`); }
      else setNotice(value.enabled ? "Rappel ajouté" : "Rappel retiré");
      return true;
    } catch (problem) {
      preferencesChanged.current = false;
      const message = problem instanceof Error ? problem.message : "Enregistrement impossible.";
      if (value.action === "settings") setError(online ? message : "Une connexion est nécessaire pour enregistrer les réglages.");
      else setNotice(online ? message : "Une connexion est nécessaire pour modifier les rappels.");
    } finally { setPending(false); }
  }

  const go = (next: View, nextPeriod: Period = "week", jump = false) => {
    setView(next); setPeriod(nextPeriod); setQuery(""); setYear(""); setType(""); setLimit(12);
    if (jump) requestAnimationFrame(() => results.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    else window.scrollTo({ top: 0 });
  };

  const openSettings = () => { setSelected(null); setError(""); setSettings(true); };
  const watched = useMemo(() => new Set(prefs.watching), [prefs.watching]);
  const followed = useMemo(() => new Set(prefs.artists.map(({ id }) => id)), [prefs.artists]);
  const { artists, announcements } = useMemo(() => {
    const artists = new Map<string, ArtistFollow>();
    const announcements = new Map<string, number>();
    for (const release of catalog.releases) {
      for (const artist of artistCredits(release.artist)) {
        if (!artists.has(artist.id)) artists.set(artist.id, artist);
        if (upcoming(release, catalog.today)) announcements.set(artist.id, (announcements.get(artist.id) ?? 0) + 1);
      }
    }
    return { artists, announcements };
  }, [catalog]);
  const years = useMemo(() => [...new Set(catalog.releases.map((release) => release.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a)), [catalog.releases]);
  const [weekStart, weekEnd] = weekToDateBounds(catalog.today);
  const searchActive = query.trim().length > 0;
  const artistQuery = normalize(query);
  const matchingArtists = artistQuery ? [...artists.values()].filter(({ id }) => id.includes(artistQuery))
    .sort((a, b) => Number(b.id === artistQuery) - Number(a.id === artistQuery) || a.name.localeCompare(b.name, "fr")).slice(0, 4) : [];
  const visible = useMemo(() => catalog.releases.filter((release) => {
    if (searchActive) return matchesSearch(release, query) && (!year || release.date.startsWith(year)) && (!type || release.type === type);
    if (view === "rappels") return watched.has(release.id) ||
      (upcoming(release, catalog.today) && artistCredits(release.artist).some(({ id }) => followed.has(id)));
    if (view === "discographie") return (!year || release.date.startsWith(year)) && (!type || release.type === type);
    if (period === "upcoming") return isUpcoming(release.date, catalog.today) ||
      (release.announced && release.date.length < 10 && release.date.slice(0, 4) >= catalog.today.slice(0, 4));
    if (period === "day") return release.date === catalog.today;
    return release.date.length === 10 && release.date >= weekStart && release.date <= weekEnd;
  }).sort((a, b) => {
    const artwork = Number(Boolean(b.cover)) - Number(Boolean(a.cover));
    if (view === "agenda" && !searchActive && period === "upcoming") {
      return Number(b.date.length === 10) - Number(a.date.length === 10) || a.date.localeCompare(b.date) || artwork;
    }
    if (view === "discographie") return compareDiscographyDates(a.date, b.date) || artwork;
    return b.date.localeCompare(a.date) || artwork;
  }),
  [catalog, searchActive, query, year, type, view, watched, followed, period, weekStart, weekEnd]);
  if (artistQuery && !matchingArtists.length && !visible.length && query.trim().length <= 160) {
    matchingArtists.push(prefs.artists.find(({ id }) => id === artistQuery) ?? { id: artistQuery, name: query.trim() });
  }

  const archive = searchActive || view === "discographie";
  const pageLimit = view === "agenda" && !searchActive ? Math.max(4, limit - 8) : limit;
  const groups = new Map<string, Map<string, Release[]>>();
  for (const release of visible.slice(0, pageLimit)) {
    const group = archive ? release.date.slice(0, 4) : "";
    const month = view === "discographie" ? release.date.slice(0, 7) : "";
    const months = groups.get(group) ?? new Map<string, Release[]>();
    const rows = months.get(month) ?? [];
    rows.push(release);
    months.set(month, rows);
    groups.set(group, months);
  }
  const activePeriod = periods.find((item) => item.id === period)!;
  const sectionTitle = searchActive ? "Résultats" : view === "discographie" ? "Discographie" : view === "rappels" ? "Mes rappels" : activePeriod.title;
  const SectionIcon = searchActive ? Search : view === "rappels" ? Bell : archive ? LibraryBig : CalendarDays;
  const countLabel = `${visible.length} ${visible.length === 1 ? "sortie" : "sorties"}`;
  const dates = period === "week" && weekStart !== weekEnd
    ? `Du ${formatDate(weekStart)} au ${formatDate(weekEnd)}` : formatDate(catalog.today, true);
  const detailWatched = selected && watched.has(selected.id);
  const details = project?.id === selected?.id ? project?.details : undefined;
  const selectedArtist = selected ? artistCredits(selected.artist)[0] : undefined;
  const activeChannel = prefs.discordEnabled || (prefs.emailEnabled && prefs.emailAvailable);
  const newWatch = (release: Release) => update({ action: "watch", id: release.id, enabled: !watched.has(release.id) });
  const toggleArtist = (artist: ArtistFollow) => update({ action: "artist", name: artist.name, enabled: !followed.has(artist.id) });
  const addArtist = async (event: FormEvent) => {
    event.preventDefault();
    const name = artistName.trim();
    const id = normalize(name);
    if (id && await update({ action: "artist", name: artists.get(id)?.name ?? name, enabled: true })) setArtistName("");
  };

  const install = async () => {
    if (!installPrompt) { setInstallHelp(true); return; }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") setInstalled(true);
    setInstallPrompt(null);
  };

  return <>
    <header className="site-header">
      <div className="frame header-inner">
        <Logo onClick={() => go("agenda")} />
        <nav className="main-nav" aria-label="Navigation principale">
          {navigation.map(({ id, label, Icon }) => <button type="button" key={id} className={view === id ? "active" : ""}
            aria-current={view === id ? "page" : undefined} onClick={() => go(id)}><Icon size={16} />{label}</button>)}
        </nav>
        <button type="button" onClick={openSettings} className="settings-button" aria-label="Réglages"><Settings2 size={17} /><span>Réglages</span></button>
      </div>
    </header>

    <main className="frame">
      {view === "agenda" && <section className="hero" aria-labelledby="hero-title">
        <div className="hero-content">
          <p className="overline"><span className="signal-dot" /> Le calendrier du rap francophone</p>
          <h1 id="hero-title">SORTIES<br /><em>RAP FR.</em></h1>
          <p className="hero-copy">Retrouve les dernières sorties, explore les archives et programme tes rappels.</p>
          <button type="button" className="primary" onClick={() => go("agenda", "upcoming", true)}>Voir les prochaines sorties <ArrowUpRight size={17} /></button>
        </div>
        <div className="hero-index" aria-hidden="true"><span /><span /><span /><span /><span /></div>
      </section>}

      <div className="search-row">
        <form className="search" role="search" onSubmit={(event) => { event.preventDefault(); results.current?.scrollIntoView({ behavior: "smooth" }); }}>
          <Search size={20} aria-hidden="true" />
          <input type="search" ref={search} aria-label="Rechercher un artiste ou un album" placeholder="Rechercher un artiste, un album…"
            value={query} onChange={(e) => { setQuery(e.target.value); setLimit(12); }} />
          {query ? <button className="icon-button clear-search" type="button" aria-label="Effacer la recherche" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={17} /></button> : <kbd>/</kbd>}
        </form>
        {view === "agenda" && !searchActive && <button className="secondary archive-link" type="button" onClick={() => go("discographie")}><LibraryBig size={17} /> Explorer les archives <ArrowRight size={16} /></button>}
      </div>

      <section className="results" ref={results} aria-labelledby="results-title">
        <div className="section-top">
          <div className="section-heading">
            <span className="section-icon"><SectionIcon size={24} /></span>
            <div>
              {view === "agenda" && !searchActive ? <h2 id="results-title">{sectionTitle}</h2> : <h1 id="results-title">{sectionTitle}</h1>}
              <p>{view === "agenda" && !searchActive && period !== "upcoming" ? <>{dates} <span>·</span> </> : null}{countLabel}</p>
            </div>
          </div>
          {view === "agenda" && !searchActive && <div className="tabs" role="group" aria-label="Période du récapitulatif">
            {periods.map((item) => <button key={item.id} type="button" aria-pressed={period === item.id} onClick={() => { setPeriod(item.id); setLimit(12); }}>{item.label}</button>)}
          </div>}
          {archive && <div className="filters">
            <label className="select-wrap"><span className="sr-only">Année</span><select value={year} onChange={(e) => { setYear(e.target.value); setLimit(12); }}>
              <option value="">Toutes les années</option>{years.map((value) => <option key={value}>{value}</option>)}
            </select><ChevronDown size={15} /></label>
            <label className="select-wrap"><span className="sr-only">Type de sortie</span><select value={type} onChange={(e) => { setType(e.target.value); setLimit(12); }}>
              <option value="">Tous les formats</option>{RELEASE_TYPES.map((value) => <option key={value}>{value}</option>)}
            </select><ChevronDown size={15} /></label>
          </div>}
          {view === "rappels" && !searchActive && <button className="secondary" type="button" onClick={openSettings}><Settings2 size={17} /> Configurer les rappels</button>}
        </div>

        {searchActive && matchingArtists.length > 0 && <div className="artist-panel">
          <h2>Artistes</h2>
          <ArtistRows artists={matchingArtists} followed={followed} announcements={announcements} pending={pending} toggle={toggleArtist} />
        </div>}

        {view === "rappels" && !searchActive && <div className="artist-panel">
          <h2>Artistes suivis</h2>
          <p>Suis un artiste dès maintenant pour recevoir ses prochaines annonces.</p>
          <form className="artist-form" onSubmit={addArtist}>
            <input type="text" value={artistName} aria-label="Nom de l’artiste" placeholder="Nom de l’artiste" maxLength={160} required
              onChange={(event) => setArtistName(event.target.value)} />
            <button type="submit" className="primary" disabled={pending || !normalize(artistName)}><Bell size={16} /> Suivre l’artiste</button>
          </form>
          <ArtistRows artists={prefs.artists} followed={followed} announcements={announcements} pending={pending} toggle={toggleArtist} />
          {!activeChannel && prefs.artists.length > 0 && <p><button className="text-button" type="button" onClick={openSettings}>Configurer un canal</button> pour recevoir les annonces.</p>}
        </div>}

        {groups.size === 0 && <div className="empty">
          <SectionIcon size={30} strokeWidth={1.5} />
          <p>{searchActive ? "Aucune sortie pour cette recherche." : view === "rappels" ? "Aucune sortie suivie ou annoncée par tes artistes." :
            view === "discographie" ? "Aucune sortie pour ces filtres." : period === "upcoming" ? "Aucune sortie annoncée dans le catalogue." : "Aucune sortie pour cette période."}</p>
          {view === "rappels" && !searchActive && <button className="secondary" type="button" onClick={() => go("agenda", "upcoming")}>Voir les prochaines sorties <ArrowRight size={15} /></button>}
          {view === "agenda" && !searchActive && period === "day" && <button className="secondary" type="button" onClick={() => setPeriod("week")}>Voir la semaine <ArrowRight size={15} /></button>}
        </div>}

        {[...groups].map(([group, months]) => <div className="year-group" key={group}>
          {group && <h2 className="year-label">{group}</h2>}
          {[...months].map(([month, releases]) => <div className={month ? "month-group" : undefined} key={month}>
            {month && <h3 className="month-label">{month.length === 7 ? formatMonth(month) : "Mois non précisé"}</h3>}
            <div className="grid">
              {releases.map((release) => <ReleaseCard key={release.id} release={release} today={catalog.today} watched={watched.has(release.id)}
                pending={pending} open={() => setSelected(release)} watch={() => newWatch(release)} />)}
            </div>
          </div>)}
        </div>)}
        {visible.length > pageLimit && <button className="secondary more" type="button" onClick={() => setLimit((n) => n + 12)}>Afficher plus de sorties <ArrowDown size={16} /></button>}
      </section>

      {view === "agenda" && period === "week" && !searchActive && <div className="upcoming-callout">
        <div><BellRing size={23} /><span><strong>Les prochaines sorties</strong><small>Ajoute un rappel pour les projets que tu attends.</small></span></div>
        <button className="secondary" type="button" onClick={() => go("agenda", "upcoming", true)}>Voir les annonces <ArrowRight size={17} /></button>
      </div>}
    </main>

    <footer className="site-footer frame">
      <div className="source-status">
        <Radio size={16} />
        <span>{!online ? "Mode hors ligne" : !catalog.syncedAt ? "Sélection de démonstration" :
          `${catalog.source === "mixed" ? "Mise à jour du" : catalog.source === "trackmusik" ? "Import TrackMusik du" : "Import Genius du"} ${new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "medium" }).format(new Date(catalog.syncedAt))}`}</span>
        {catalog.source !== "trackmusik" && <a href={GENIUS_URL} target="_blank" rel="noreferrer">Source Genius <ArrowUpRight size={13} /></a>}
        {(catalog.source === "trackmusik" || catalog.source === "mixed") && <a href={TRACKMUSIK_URL} target="_blank" rel="noreferrer">Source TrackMusik <ArrowUpRight size={13} /></a>}
      </div>
      {!installed && <button className="install-button" type="button" onClick={install}><Download size={16} /> Installer l’app</button>}
    </footer>

    <div className="toast-area" aria-live="polite">{notice && <div className="toast">{notice}</div>}</div>

    {selected && <Dialog title="Détail de la sortie" close={() => setSelected(null)}>
      <div className="release-detail">
        <DetailCover key={selected.id} release={details?.cover ? { ...selected, cover: details.cover } : selected} />
        <div><span className="detail-type">{selected.type}</span><h3 title={selected.title}>{selected.title}</h3><p>{selected.artist}</p>
          <time dateTime={selected.date}><CalendarDays size={15} /> {selected.announced && selected.date.length === 4 ? "Date à confirmer" : formatDate(selected.date, true)}</time>
        </div>
      </div>
      <div className="detail-actions">
        <a className="secondary" href={details?.url ?? selected.url} target="_blank" rel="noreferrer">{selected.source === "genius" ? "Voir sur Genius" : selected.source === "trackmusik" ? "Voir sur TrackMusik" : "Voir la source"}<ArrowUpRight size={16} /></a>
        {(detailWatched || (selected.date.length === 10 && selected.date >= catalog.today)) && <button className="primary" type="button" disabled={pending}
          onClick={() => newWatch(selected)}>{detailWatched ? <BellRing size={17} /> : <Bell size={17} />}{detailWatched ? "Retirer le rappel" : "Me rappeler"}</button>}
      </div>
      {detailWatched && <p className="detail-note">{selected.source === "selection" ? "L’envoi sera disponible pour cette sortie après son import dans le catalogue." : !activeChannel ? "Configure un canal pour recevoir ce rappel." : `Rappel prévu ${prefs.leadDays === 0 ? "le jour de la sortie" : `${prefs.leadDays} ${prefs.leadDays === 1 ? "jour" : "jours"} avant la sortie`}.`} <button type="button" onClick={openSettings}>Réglages</button></p>}
      {selectedArtist && <button className="text-button detail-artist" type="button" disabled={pending} aria-pressed={followed.has(selectedArtist.id)}
        onClick={() => toggleArtist(selectedArtist)}>{followed.has(selectedArtist.id) ? `Ne plus suivre ${selectedArtist.name}` : `Suivre ${selectedArtist.name}`}</button>}
      {selected.source === "genius" && <section className="project-tracks" aria-label="Titres du projet" aria-busy={details === undefined}>
        <h4>Titres</h4>
        {details === undefined ? <p role="status">Chargement des titres…</p> : details?.tracks.length ?
          <ol>{details.tracks.map(({ title, url }, index) => <li key={`${index}-${title}`}>
            {url ? <a href={url} target="_blank" rel="noreferrer">{title}<ArrowUpRight size={14} /></a> : <span>{title}</span>}
          </li>)}</ol> : <p>Liste de titres indisponible sur Genius.</p>}
      </section>}
    </Dialog>}
    {settings && <Dialog title="Réglages des rappels" close={() => setSettings(false)}><SettingsForm settings={prefs} pending={pending} error={error}
      submit={(value) => void update({ ...value, action: "settings" })} /></Dialog>}
    {installHelp && <Dialog title="Installer Sillon" close={() => setInstallHelp(false)}><p className="install-help">Ouvre le menu de ton navigateur et choisis « Installer » ou « Ajouter à l’écran d’accueil ». Sur Safari iOS, cette option se trouve dans le menu Partager.</p></Dialog>}
  </>;
}
