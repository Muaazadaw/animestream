"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import Menu, { Icon, MenuItem } from "@/components/Menu";
import CommunityComments, { TIMESTAMP_EVENT } from "@/components/CommunityComments";
import { getPlayerKind, PLAYER_EVENT, PLAYERS, setPlayerKind, type PlayerKind } from "@/lib/player-choice";
import { getUpscaleMode, UPSCALE_EVENT, type UpscaleMode } from "@/lib/anime4k";
import ListStatusButton from "@/components/ListStatusButton";
import { EpisodeDots, EpisodeSave, EpisodeSheet } from "@/components/Save";
import { SideTabs, type SideMedia } from "@/components/SideMediaList";
import { useSheet } from "@/components/useSheet";
import type { EpisodeMeta } from "@/lib/extras";
import { markFinished, savedId } from "@/lib/saved";
import type { ProviderEpisodes } from "@/lib/sources";
import type { EpisodeInfo, Stream } from "@/lib/sources/types";
import LogoFill from "@/components/LogoFill";
import { COVER_START } from "@/components/PlayerCover";
import { SHELL_FILL } from "@/components/ShellFill";
import {
  continueFrom,
  getHistory,
  getLists,
  getPosition,
  getPrefs,
  isWatched,
  onPrefsChange,
  saveProgress,
  setPrefs,
  STORAGE_EVENT,
  type Audio,
  type SavedAnime,
  type MediaId,
} from "@/lib/storage";

import { BRIGHTNESS, brightnessKey, setBrightness, useBrightness } from "@/lib/brightness";
import { followFullscreenOrientation } from "@/lib/orientation";
import type { Season, WireProvider } from "@/lib/watch-data";

// The players carry hls.js / Plyr and are the page's heaviest scripts. Each is
// fetched only when a stream is actually about to play (WatchGate starts the one the viewer picked
// while the page's shell is on screen), so opening the page paints immediately.
const Player = dynamic(() => import("@/components/Player"), { ssr: false, loading: PlayerPending });
const EmbedPlayer = dynamic(() => import("@/components/EmbedPlayer"), { ssr: false, loading: PlayerPending });

function PlayerPending() {
  return <div className="player player--placeholder" aria-busy="true" />;
}

export type { Season, WireProvider };

type Props = {
  anime: SavedAnime & {
    banner: string | null;
    season: string | null;
    seasonYear: number | null;
    /** The next episode to air, if the show is airing. */
    nextAiring?: { episode: number; airingAt: number } | null;
  };
  related: SideMedia[];
  recommendations: SideMedia[];
  providers: WireProvider[];
  /** Some servers are still answering: their episodes are added shortly. */
  moreComing: boolean;
  meta: Record<number, EpisodeMeta>;
  /** The show's wide backdrop and English title logo (TMDB / TVDB), for the loading screen and spoiler cover. */
  art: { backdrop: string | null; logo: string | null };
  seasons: Season[];
  initialEp: number | null;
  initialSource: string | null;
  initialAudio: Audio | null;
};

const CHUNK = 100;
/** How long a server gets to find the stream before the next one is tried. */
const STREAM_WAIT_MS = 16_000;
/** How long a found stream gets to start loading before the next server is tried. */
const START_WAIT_MS = 15_000;
/** Servers that are slow to start but play fine once going (Reanime's proxy builds playlists slowly). */
const SLOW_START_MS: Record<string, number> = { reanime: 35_000, "reanime-hsub": 35_000 };
/** With no other server left to try, a slow one gets longer before the page gives up on it. */
const LAST_START_WAIT_MS = 45_000;
/** From this far into an episode the next one's stream is looked up, so it starts without that wait. */
const LOOK_AHEAD_AT = 0.8;
/** How long a stream looked up ahead can still be used (its links expire). */
const AHEAD_KEPT_MS = 10 * 60_000;
/** Anything shorter than this is a host's placeholder clip, not an episode. */
const PLACEHOLDER_MAX_S = 30;

function formatDate(d?: string) {
  if (!d) return "";
  const date = new Date(d);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function WatchClient({ anime, related, recommendations, providers: wire, moreComing, meta, art, seasons, initialEp, initialSource, initialAudio }: Props) {
  const providers = useMemo<ProviderEpisodes[]>(
    () =>
      wire.map((p) => {
        const dubs = new Set(p.dubs ?? []);
        return {
          id: p.id,
          name: p.name,
          audio: p.audio,
          tags: p.tags,
          episodes: p.numbers.map((n) => (dubs.has(n) ? { number: n, dub: true } : { number: n })),
        };
      }),
    [wire],
  );
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [upscale, setUpscale] = useState<UpscaleMode>("off");
  const brightness = useBrightness();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? "") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (brightnessKey(e)) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const [playerKind, setPlayerKindState] = useState<PlayerKind>("plyr");
  useEffect(() => {
    const sync = () => setPlayerKindState(getPlayerKind());
    sync();
    window.addEventListener(PLAYER_EVENT, sync);
    return () => window.removeEventListener(PLAYER_EVENT, sync);
  }, []);
  useEffect(() => {
    const sync = () => setUpscale(getUpscaleMode());
    sync();
    window.addEventListener(UPSCALE_EVENT, sync);
    return () => window.removeEventListener(UPSCALE_EVENT, sync);
  }, []);
  const [mounted, setMounted] = useState(false);
  const [sourceId, setSourceId] = useState(
    providers.find((p) => p.id === initialSource)?.id ?? providers[0].id,
  );
  const [audio, setAudio] = useState<Audio>(initialAudio ?? "sub");
  const [ep, setEp] = useState<number>(initialEp ?? providers[0].episodes[0].number);
  const [stream, setStream] = useState<Stream | null>(null);
  // Server picked within a provider that offers several (e.g. HD-1 / H-SUB), by label;
  // kept across episodes and used whenever the new episode has a server of that name.
  const [server, setServer] = useState<string | null>(null);
  const [startAt, setStartAt] = useState<number | undefined>();
  // The episode the loaded video belongs to. Right after an episode change the old video still reports its time
  // (and once more as it's torn down); those reports must not be saved as the new episode's position.
  const streamEp = useRef<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The next episode's stream, looked up while this one is ending.
  const ahead = useRef<{ url: string; at: number; data: Promise<Stream | null> } | null>(null);
  const streamUrl = (n: number) => `/api/stream?id=${anime.id}&ep=${n}&source=${encodeURIComponent(sourceId)}&audio=${audio}`;
  const [prefs, setPrefsState] = useState({ autoplay: true, autoStart: true, autoSkip: false, hideSpoilers: true, hideComments: false });
  // The show's backdrop (never an episode still) for the loading screen and the spoiler cover.
  const coverArt = art.backdrop ?? anime.banner;
  // With spoilers hidden, the player shows that cover instead of the episode's still and waits
  // for a click rather than starting by itself.
  const spoilerSafe = prefs.hideSpoilers;
  // The loading screen's logo fill while a server looks up the stream: there's nothing to measure,
  // so it eases towards where the cover's buffering fill takes over.
  const [findFill, setFindFill] = useState(SHELL_FILL);
  const [filter, setFilter] = useState("");
  const [chunk, setChunk] = useState(0);
  const [desc, setDesc] = useState(false);
  const [view, setView] = useState<"list" | "grid">("list");
  const [, bump] = useState(0);
  const activeRef = useRef<HTMLButtonElement>(null);

  const provider = providers.find((p) => p.id === sourceId) ?? providers[0];
  const episodes = provider.episodes;
  const idx = episodes.findIndex((e) => e.number === ep);
  const current = episodes[idx];
  // Not `current` itself: that is a new object when a late server is added, which must not restart the video.
  const listed = !!current;
  const hasAudio = (p: ProviderEpisodes, a: Audio) => p.audio.includes(a);
  // For an episode that isn't out yet: the newest one before it that any server has.
  const newest = Math.max(...providers.filter((p) => hasAudio(p, audio)).flatMap((p) => p.episodes.map((e) => e.number)).filter((n) => n < ep));
  const prev = idx > 0 ? episodes[idx - 1] : idx < 0 && newest > 0 ? { number: newest } : null;
  // The next one here, or on another server when this one stops short (the page then moves to that server).
  const next =
    idx >= 0 && idx < episodes.length - 1
      ? episodes[idx + 1]
      : providers.some((p) => hasAudio(p, audio) && p.episodes.some((e) => e.number === ep + 1))
        ? { number: ep + 1 }
        : null;
  // Dub is greyed out until some server has this episode dubbed; it lights up when one does.
  const dubAnywhere = providers.some((p) => hasAudio(p, "dub") && p.episodes.some((e) => e.number === ep && (e.dub || !hasAudio(p, "sub"))));
  // For the show card: how many episodes are out subbed / dubbed across the servers.
  const subCount = Math.max(0, ...providers.filter((p) => hasAudio(p, "sub")).map((p) => p.episodes.length));
  const dubCount = Math.max(
    0,
    ...providers.map((p) => p.episodes.filter((e) => e.dub || (hasAudio(p, "dub") && !hasAudio(p, "sub"))).length),
  );

  // On first mount: restore prefs, preferred server/audio and last-watched episode.
  useEffect(() => {
    const p = getPrefs();
    setPrefsState({ autoplay: p.autoplay, autoStart: p.autoStart, autoSkip: p.autoSkip, hideSpoilers: p.hideSpoilers, hideComments: p.hideComments });
    const a = initialAudio ?? p.audio ?? "sub";
    setAudio(a);
    // This show's own server choice first, then the preferred server from Settings.
    if (!initialSource) {
      const wanted = [p.sourceFor[anime.id], p.preferredSource].filter(Boolean);
      const saved = wanted.map((id) => providers.find((x) => x.id === id && hasAudio(x, a))).find(Boolean);
      if (saved) setSourceId(saved.id);
    }
    if (!initialEp) {
      const h = getHistory().find((x) => x.id === anime.id);
      const on = h && continueFrom(h)?.episode;
      // A finished episode carries on with the next one, once a server has it.
      if (h) setEp(on && providers.some((p) => p.episodes.some((e) => e.number === on)) ? on : h.episode);
    }
    if (p.episodeLayout === "grid" || (p.episodeLayout === "auto" && providers[0].episodes.length > CHUNK)) setView("grid");
    setMounted(true);
    const sync = () => bump((n) => n + 1);
    window.addEventListener(STORAGE_EVENT, sync);
    const stopOrientation = followFullscreenOrientation();
    return () => {
      window.removeEventListener(STORAGE_EVENT, sync);
      stopOrientation();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A number before the first episode opens the first one. One that is merely missing here is on another server,
  // or not out yet: both are handled where servers are switched below.
  useEffect(() => {
    const first = Math.min(...providers.flatMap((p) => p.episodes.map((e) => e.number)));
    if (ep < first && Number.isFinite(first)) setEp(first);
  }, [providers, ep]);

  // Keep the visible episode range on the current episode.
  useEffect(() => {
    if (idx >= 0) setChunk(Math.floor(idx / CHUNK));
  }, [idx]);

  // The sidebar's episode list is as tall as the player (--player-h on the page). The column around the player is
  // watched, not the player: that one is swapped as it loads, and the old one measures 0. Measured once right away,
  // before the list scrolls to the current episode below.
  useEffect(() => {
    const main = document.querySelector<HTMLElement>(".watch__main");
    if (!main) return;
    const fit = () => {
      const height = main.querySelector<HTMLElement>(".player")?.offsetHeight;
      if (height) main.parentElement?.style.setProperty("--player-h", `${height}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(main);
    return () => ro.disconnect();
  }, []);

  // Scroll the sidebar to the current episode.
  useEffect(() => {
    // Scroll the list itself, never the page (scrollIntoView also moves the page when the list is part of it, as on a phone held sideways).
    const el = activeRef.current;
    let box = el?.parentElement ?? null;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (el && box && box !== document.documentElement && box !== document.body) {
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - el.clientHeight) / 2;
    }
  }, [ep, mounted, view]);

  // Phones: the episode list opens as a sheet from the bottom (the Episodes button), and
  // closes on picking an episode, tapping outside, Esc or pulling it down.
  const [sheet, setSheet] = useState(false);
  const { sheet: list, backdrop, grab, dismiss } = useSheet(() => setSheet(false));
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheet(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);
  // Clicking a time in a comment (5:05) jumps the player there, unless that's turned off in Settings.
  // Embedded players (an iframe) can't be steered from here, so for those nothing happens.
  useEffect(() => {
    const onTimestamp = (e: Event) => {
      if (!getPrefs().commentSeek) return;
      const time = (e as CustomEvent<{ time: number }>).detail?.time;
      const video = document.querySelector<HTMLVideoElement>(".player video");
      if (!video || !Number.isFinite(time)) return;
      const go = () => {
        video.currentTime = video.duration ? Math.min(time, Math.max(0, video.duration - 0.5)) : time;
        video.play().catch(() => {});
      };
      if (video.readyState >= 1) go();
      else video.addEventListener("loadedmetadata", go, { once: true });
      document.querySelector(".player-wrap, .player")?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener(TIMESTAMP_EVENT, onTimestamp);
    return () => window.removeEventListener(TIMESTAMP_EVENT, onTimestamp);
  }, []);

  const openEpisodes = () => {
    // Held sideways, a phone has the list on the page, under the player.
    const inPage = window.matchMedia("(min-width: 761px), (max-height: 560px) and (orientation: landscape)").matches;
    if (!inPage) setSheet(true);
    else document.querySelector(".side")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pickEp = (n: number) => {
    setEp(n);
    if (sheet) dismiss();
  };
  // "Episode 11 in 6d 22h · Dec 5 at 18:30" under the list, while a show is airing.
  const nextAir = mounted && anime.nextAiring ? anime.nextAiring : null;
  const nextAirText = (() => {
    if (!nextAir) return null;
    const at = new Date(nextAir.airingAt * 1000);
    const mins = Math.max(0, Math.round((at.getTime() - Date.now()) / 60000));
    const left = mins >= 1440 ? `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h` : mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
    const when = at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", " at");
    return { episode: nextAir.episode, left, when };
  })();

  // Automatic server switching: a server that can't load this episode, takes too long to
  // answer, errors, never shows a picture, plays a placeholder clip, or sits buffering is
  // swapped for the next one below it on the Provider list (wrapping round to the top) that
  // has the episode in this audio, and so on until one plays (non-English servers last). Each
  // server is tried once per episode. Where it lands becomes this show's server next time
  // (unless one was picked by hand).
  const tried = useRef(new Set<string>());
  // The same servers as state, so the Provider list greys out the ones that just failed.
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const manual = useRef(false);
  // Whether any server failed for a reason other than "doesn't have it (yet)" or "too slow".
  const brokenSeen = useRef(false);
  const [switchNote, setSwitchNote] = useState<string | null>(null);
  // Bumped by "Try again" once every server has failed.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    tried.current = new Set();
    brokenSeen.current = false;
    setFailedIds([]);
    manual.current = false;
  }, [ep, audio, attempt]);
  useEffect(() => {
    if (!switchNote) return;
    const t = setTimeout(() => setSwitchNote(null), 8000);
    return () => clearTimeout(t);
  }, [switchNote]);

  /** The next untried server below this one that has this episode. */
  function nextServer(): ProviderEpisodes | undefined {
    const at = providers.findIndex((p) => p.id === sourceId);
    const below = [...providers.slice(at + 1), ...providers.slice(0, Math.max(at, 0))];
    // Servers in other languages ("AnimeSaturn (ITA)") only once every English one has failed.
    const foreign = (p: ProviderEpisodes) => /\((?:ESP|ITA)\)/.test(p.name);
    const order = [...below.filter((p) => !foreign(p)), ...below.filter(foreign)];
    return order.find((p) => p.id !== sourceId && !tried.current.has(p.id) && hasAudio(p, audio) && p.episodes.some((e) => e.number === ep));
  }

  /** Moves to that server. False if there's none left. */
  function failOver(why: string): boolean {
    tried.current.add(sourceId);
    setFailedIds((f) => (f.includes(sourceId) ? f : [...f, sourceId]));
    const alt = nextServer();
    if (!alt) return false;
    setSwitchNote(`${provider.name} ${why}, so it switched to ${alt.name}.`);
    setSourceId(alt.id);
    return true;
  }

  /** No server left: put the message and its "Try again" button where the player was. */
  function giveUp(message: string) {
    setStream(null);
    setLoading(false);
    setError(message);
  }

  // The chosen server doesn't list this episode (its list came back empty or short this time):
  // move on to one that does, rather than wait for a stream that will never be asked for.
  useEffect(() => {
    if (!mounted || current) return;
    if (failOver("doesn't have this episode")) return;
    giveUp(NOT_OUT_YET);
    // Some servers haven't answered yet, and this runs again when they do: keep loading until then.
    if (moreComing) {
      setError(null);
      setLoading(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, current, sourceId, ep, providers, moreComing]);

  // Watch the player: no picture within 15 s, a player error, a clip far too short to be an
  // episode (some hosts answer with a few-second "watch it on our site" video), or 20 s of
  // buffering mid-play.
  useEffect(() => {
    if (!stream) return;
    const started = Date.now();
    let ok = false;
    let waitingSince = 0;
    const timer = setInterval(() => {
      const video = document.querySelector<HTMLVideoElement>(".watch__main .player__host video");
      const failed = !!document.querySelector(".watch__main .player__error");
      const duration = video?.duration ?? NaN;
      if (Number.isFinite(duration) && duration > 0 && duration < PLACEHOLDER_MAX_S && anime.format !== "TV_SHORT") {
        clearInterval(timer);
        video?.pause();
        if (!failOver("played a placeholder instead of the episode")) giveUp(NOT_OUT_YET);
        return;
      }
      // Metadata is enough to know the stream works: a player waiting behind its cover has no picture yet.
      // An embedded player (strm.cx) says so itself once its video is ready.
      const embedReady = !!document.querySelector(".watch__main .player--embed[data-ready]");
      if (!ok && ((video && video.readyState >= 1) || embedReady)) {
        ok = true;
        // Landed on a working server after a switch: start here next time.
        if (tried.current.size && !manual.current) setPrefs({ sourceFor: { ...getPrefs().sourceFor, [anime.id]: sourceId } });
      }
      const patience = Math.max(SLOW_START_MS[sourceId] ?? START_WAIT_MS, nextServer() ? 0 : LAST_START_WAIT_MS);
      if (failed || (!ok && Date.now() - started > patience)) {
        clearInterval(timer);
        if (!failOver(failed ? "couldn't play this episode" : "wasn't loading")) giveUp("This episode wouldn't play. Every server for it has been tried.");
        return;
      }
      if (ok && video && !video.paused && video.readyState < 3) {
        waitingSince ||= Date.now();
        if (Date.now() - waitingSince > 20000) {
          clearInterval(timer);
          failOver("kept buffering");
        }
      } else waitingSince = 0;
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream]);

  // Load the stream whenever episode, server or audio changes.
  useEffect(() => {
    if (!mounted || !listed) return;
    const url = `/watch/${anime.id}?ep=${ep}&source=${sourceId}${audio === "dub" ? "&audio=dub" : ""}`;
    window.history.replaceState(window.history.state, "", url);

    const ctrl = new AbortController();
    let slow = false;
    let left = false; // this episode or server was moved on from
    const timer = setTimeout(() => ((slow = true), ctrl.abort()), STREAM_WAIT_MS);
    setLoading(true);
    setError(null);
    streamEp.current = null;
    setStream(null);
    setStartAt(resumePoint(anime.id, ep));
    const ask = streamUrl(ep);
    const early = ahead.current?.url === ask && Date.now() - ahead.current.at < AHEAD_KEPT_MS ? ahead.current.data : null;
    ahead.current = null; // once only: "Try again" must really ask again
    Promise.resolve(early)
      .then(async (found) => {
        if (found) return found;
        const r = await fetch(ask, { signal: ctrl.signal });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error ?? "Could not load stream");
        return data as Stream;
      })
      .then((data) => {
        if (left) return;
        streamEp.current = ep;
        setStream({ ...data, captionsOff: audio === "dub" });
        setLoading(false);
      })
      .catch((e: Error) => {
        if (left) return;
        const message = slow ? "This server took too long to answer" : e.name === "TypeError" ? "Couldn't reach the server" : e.message;
        // "Not available" and "No dub on this server" mean the episode or audio isn't there, not that the server is down.
        if (!slow && !/not available|^No (sub|dub) on this server/i.test(e.message)) brokenSeen.current = true;
        if (!failOver(slow ? "took too long" : "couldn't load this episode")) {
          // A new episode is often on no server for the first hours; say so instead of blaming the last one tried.
          setError(
            brokenSeen.current
              ? `${message}. Every server for this episode has been tried.`
              : audio === "dub"
                ? "No server has the dub of this episode yet. Dubs can show up a few hours after they air."
                : NOT_OUT_YET,
          );
          setLoading(false);
        }
      })
      .finally(() => clearTimeout(timer));
    return () => {
      left = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [mounted, anime.id, ep, sourceId, audio, listed, attempt]);

  useEffect(() => {
    if (!loading) return;
    setFindFill(SHELL_FILL);
    const t = setInterval(() => setFindFill((p) => p + (COVER_START - p) * 0.06), 200);
    return () => clearInterval(t);
  }, [loading]);

  function updatePrefs(p: Partial<typeof prefs>) {
    setPrefsState((s) => ({ ...s, ...p }));
    setPrefs(p);
  }

  // Changes made in Settings (or another tab) apply straight away.
  useEffect(
    () =>
      onPrefsChange(() => {
        const p = getPrefs();
        setPrefsState({ autoplay: p.autoplay, autoStart: p.autoStart, autoSkip: p.autoSkip, hideSpoilers: p.hideSpoilers, hideComments: p.hideComments });
        if (p.episodeLayout !== "auto") setView(p.episodeLayout);
      }),
    [],
  );

  // A provider's own servers for this episode (only those it actually returned).
  const servers = stream && stream.sources.filter((s) => s.label).length > 1 ? stream.sources : [];
  const serverIdx = Math.max(0, servers.findIndex((s) => s.label === server));
  // What the player gets: the chosen server first, then the others of the same kind as
  // fallbacks (a soft-sub server never falls back to a hard-sub one, or the reverse).
  // Hard-subbed video hides the separate subtitle tracks.
  const playing = useMemo(() => {
    if (!stream || servers.length === 0) return stream;
    const pick = servers[serverIdx];
    const rest = servers.filter((s, i) => i !== serverIdx && !!s.hardSub === !!pick.hardSub);
    return { ...stream, sources: [pick, ...rest], subtitles: pick.hardSub ? [] : stream.subtitles };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream, serverIdx]);

  // Saves this episode's position, only from the video that belongs to it (see streamEp).
  function saveHere(time: number, duration: number) {
    if (streamEp.current !== ep) return;
    if (next && next === episodes[idx + 1] && !ahead.current && time / duration > LOOK_AHEAD_AT) {
      const url = streamUrl(next.number);
      const data = fetch(url, { signal: AbortSignal.timeout(STREAM_WAIT_MS) }).then((r) => (r.ok ? (r.json() as Promise<Stream>) : null), () => null);
      ahead.current = { url, at: Date.now(), data };
    }
    // Out: a server has it, or it aired and the servers are only behind.
    const airing = anime.nextAiring;
    const nextAt = next || (airing && airing.episode > ep + 1) ? 0 : airing?.episode === ep + 1 ? airing.airingAt * 1000 : null;
    saveProgress({
      id: anime.id,
      title: anime.title,
      cover: anime.cover,
      banner: anime.banner,
      format: anime.format,
      episodes: anime.episodes,
      episode: ep,
      time,
      duration,
      // Continue Watching moves on to the next episode once it's out.
      nextAt,
    });
    if (isWatched(time, duration)) markFinished(savedId("episode", anime.id, String(ep)));
  }

  function pickServer(label: string) {
    setStartAt(resumePoint(anime.id, ep)); // carry on from where the other server was
    setServer(label);
  }

  const [downloading, setDownloading] = useState(false);
  // For the download sheet: every episode any server has.
  const everyEpisode = useMemo(
    () => [...new Set(wire.flatMap((p) => p.numbers))].sort((a, b) => a - b).map((number) => ({ number, title: meta[number]?.title ?? null })),
    [wire, meta],
  );

  // The Provider list: only servers that offer the chosen audio (a Sub list never shows dub-only
  // servers, and the reverse). Ones that work come first in the usual order, then ones missing this
  // episode, then ones that just failed, greyed out; other-language servers go last in each group.
  const providerMenu = useMemo(() => {
    const foreign = (p: ProviderEpisodes) => /\((?:ESP|ITA)\)/.test(p.name);
    const rank = { ok: 0, missing: 1, failed: 2 } as const;
    return providers
      .filter((p) => hasAudio(p, audio))
      .map((p) => {
        const hasEp = p.episodes.some((e) => e.number === ep && (audio === "sub" || e.dub || !hasAudio(p, "sub")));
        const state: keyof typeof rank = failedIds.includes(p.id) ? "failed" : hasEp ? "ok" : "missing";
        return { p, state };
      })
      .sort((a, b) => rank[a.state] - rank[b.state] || Number(foreign(a.p)) - Number(foreign(b.p)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers, audio, ep, failedIds]);

  function pickSource(id: string) {
    manual.current = true;
    setSourceId(id);
    setPrefs({ sourceFor: { ...getPrefs().sourceFor, [anime.id]: id } });
  }

  function pickAudio(a: Audio) {
    setAudio(a);
    // Switch to a server that has this audio, if the current one doesn't.
    if (!hasAudio(provider, a)) {
      const alt = providers.find((p) => hasAudio(p, a) && p.episodes.some((e) => e.number === ep));
      if (alt) setSourceId(alt.id);
    }
  }

  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    let list: EpisodeInfo[];
    if (f) {
      list = episodes.filter((e) => {
        const t = (meta[e.number]?.title ?? e.title ?? "").toLowerCase();
        return String(e.number).startsWith(f) || t.includes(f);
      });
    } else list = episodes.slice(chunk * CHUNK, chunk * CHUNK + CHUNK);
    return desc ? [...list].reverse() : list;
  }, [episodes, filter, chunk, desc, meta]);

  // Episodes past what the viewer has reached get their stills and synopses hidden.
  const listProgress = mounted ? getLists()[anime.id]?.progress ?? 0 : 0;
  const reached = Math.max(ep, listProgress);
  const isSpoiler = (n: number) => prefs.hideSpoilers && n > reached;

  const currentMeta = meta[ep];
  const epTitle = currentMeta?.title ?? (current?.title && current.title !== `Episode ${ep}` ? current.title : null);

  return (
    <div className="watch container">
      <div className="watch__crumbs">
        <Link href="/">Home</Link> / <Link href={`/anime/${anime.id}`}>{anime.title}</Link> / Episode {ep}
      </div>

      <div className="watch__layout">
        <div className="watch__main">
          {switchNote ? (
            <button className="watch__switch" onClick={() => setSwitchNote(null)}>
              <Icon name="bolt" size={14} /> {switchNote}
            </button>
          ) : null}
          {stream ? (
            (playing ?? stream).sources[0]?.preview ? (
              <div className="player player--embed">
                <div className="player__host">
                  <iframe
                    src={(playing ?? stream).sources[0].url}
                    title={`${anime.title} preview`}
                    allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                    allowFullScreen
                    referrerPolicy="origin"
                    sandbox="allow-scripts allow-same-origin allow-presentation"
                  />
                </div>
              </div>
            ) : (playing ?? stream).sources[0]?.type === "embed" || (playerKind === "strmcx" && (playing ?? stream).sources[0]?.type !== "mp4") ? (
              // Sun's own pages, or any HLS server's stream in strm.cx's player (MP4 servers, which stream
              // whole files through this site, play in Mayoi's own player instead).
              <EmbedPlayer
                {...((playing ?? stream).sources[0]?.type === "embed"
                  ? { src: (playing ?? stream).sources[0].url }
                  : { stream: playing ?? stream })}
                title={`${anime.title} · Episode ${ep}`}
                cover={{ image: coverArt, logo: art.logo, title: anime.title }}
                poster={spoilerSafe ? coverArt ?? undefined : currentMeta?.image ?? current?.thumbnail ?? coverArt ?? undefined}
                startAt={startAt}
                autoStart={spoilerSafe ? false : prefs.autoStart}
                autoSkip={prefs.autoSkip}
                hasNext={!!next}
                autoplayNext={prefs.autoplay}
                onNext={() => next && setEp(next.number)}
                onProgress={saveHere}
              />
            ) : (
              <Player
                stream={playing ?? stream}
                poster={spoilerSafe ? coverArt ?? undefined : currentMeta?.image ?? current?.thumbnail ?? coverArt ?? undefined}
                startAt={startAt}
                autoSkip={prefs.autoSkip}
                autoplayNext={prefs.autoplay}
                autoStart={spoilerSafe ? false : prefs.autoStart}
                cover={spoilerSafe ? { image: coverArt, logo: art.logo, title: anime.title } : null}
                hasNext={!!next}
                onNext={() => next && setEp(next.number)}
                upscale={upscale}
                onProgress={saveHere}
              />
            )
          ) : (
            <div className="player player--placeholder" style={coverArt ? { backgroundImage: `url(${coverArt})` } : undefined}>
              {/* While the stream is found: the show's backdrop, and its logo filling up to where the
                  player's cover carries on once the episode starts buffering. */}
              {loading ? <LogoFill logo={art.logo} title={anime.title} progress={findFill} /> : null}
              {error ? (
                <div className="player__error">
                  {error}
                  <div>
                    {/* An episode no server lists: only loading the page again asks them for newer lists. */}
                    <button className="btn btn--sm" onClick={() => (current ? setAttempt((n) => n + 1) : window.location.reload())}>
                      Try again
                    </button>
                    {!current && prev ? (
                      <button className="btn btn--sm" onClick={() => setEp(prev.number)}>
                        Watch episode {prev.number}
                      </button>
                    ) : null}
                    {audio === "dub" ? (
                      <button className="btn btn--sm" onClick={() => pickAudio("sub")}>
                        Watch the sub instead
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Quick player settings, also in the ⋮ menu and Settings. */}
          <div className="watch__toggles">
            <WatchToggle on={prefs.autoStart} onClick={() => updatePrefs({ autoStart: !prefs.autoStart })} title="Start playing when an episode opens">
              Autoplay
            </WatchToggle>
            <WatchToggle on={prefs.autoSkip} onClick={() => updatePrefs({ autoSkip: !prefs.autoSkip })} title="Skip intros and outros">
              Auto skip
            </WatchToggle>
            <WatchToggle on={prefs.autoplay} onClick={() => updatePrefs({ autoplay: !prefs.autoplay })} title="Play the next episode when one ends">
              Auto next
            </WatchToggle>
            <button
              className="watch__toggle"
              onClick={() => setPlayerKind(PLAYERS[(PLAYERS.findIndex((p) => p.id === playerKind) + 1) % PLAYERS.length].id)}
              title="Switch player"
            >
              <Icon name="play" size={13} /> {PLAYERS.find((p) => p.id === playerKind)?.label}
            </button>
          </div>

          <div className="watch__bar">
            <div className="watch__title">
              <div className="watch__sub">
                Episode {ep}
                {currentMeta?.airDate ? ` · ${formatDate(currentMeta.airDate)}` : ""}
                {current?.filler ? <em className="chip chip--warn">Filler</em> : null}
              </div>
              <h1>{epTitle ?? anime.title}</h1>
              {epTitle ? (
                <Link className="watch__show" href={`/anime/${anime.id}`}>
                  {anime.title}
                </Link>
              ) : null}
            </div>

            <div className="watch__actions">
              <div className="watch__epnav">
                <button className="icon-btn" disabled={!prev} onClick={() => prev && setEp(prev.number)} title="Previous episode">
                  <Icon name="prev" />
                  {prev ? <span className="watch__eplabel">Ep {prev.number}</span> : null}
                </button>
                <button className="icon-btn watch__epsbtn" onClick={openEpisodes}>
                  <Icon name="list" /> Episodes
                </button>
                <button className="icon-btn" disabled={!next} onClick={() => next && setEp(next.number)} title="Next episode">
                  {next ? <span className="watch__eplabel">Ep {next.number}</span> : null}
                  <Icon name="next" />
                </button>
              </div>
              <div className="watch__menus">

              <Menu
                up
                align="right"
                heading="Audio"
                label={
                  <>
                    <Icon name={audio === "dub" ? "mic" : "cc"} />
                    <span className="menu__text">{audio === "dub" ? "Dub" : "Sub"}</span>
                    <Icon name="chevron" size={14} />
                  </>
                }
              >
                {(close) => (
                  <>
                    <MenuItem icon={<Icon name="cc" />} active={audio === "sub"} onClick={() => (pickAudio("sub"), close())}>
                      Sub
                    </MenuItem>
                    <MenuItem
                      icon={<Icon name="mic" />}
                      active={audio === "dub"}
                      disabled={!dubAnywhere}
                      title={dubAnywhere ? "" : "No dub of this episode on any server yet"}
                      onClick={() => (pickAudio("dub"), close())}
                    >
                      Dub
                    </MenuItem>
                  </>
                )}
              </Menu>

              <Menu
                up
                align="right"
                heading="Provider"
                className="menu--wide"
                label={
                  <>
                    <Icon name="bolt" />
                    <span className="menu__text">{provider.name}</span>
                    <Icon name="chevron" size={14} />
                  </>
                }
              >
                {(close) =>
                  providerMenu.map(({ p, state }) => (
                    <MenuItem
                      key={p.id}
                      icon={<Icon name="bolt" />}
                      active={p.id === sourceId}
                      disabled={state !== "ok"}
                      title={state === "missing" ? "This episode isn't on this server" : state === "failed" ? "Not working right now" : ""}
                      onClick={() => (pickSource(p.id), close())}
                      extra={
                        <>
                          {p.tags.map((t) => (
                            <span key={t} className={`tag tag--${t.replace(/[^a-z]/gi, "")}`}>
                              {t}
                            </span>
                          ))}
                          {state === "failed" ? <span className="tag tag--off">down</span> : null}
                          {state === "missing" ? <span className="tag tag--off">no ep</span> : null}
                        </>
                      }
                    >
                      {p.name}
                    </MenuItem>
                  ))
                }
              </Menu>

              {servers.length > 1 ? (
                <Menu
                  up
                  align="right"
                  heading={`${provider.name} servers`}
                  className="watch__server"
                  label={
                    <>
                      <Icon name="list" />
                      <span className="menu__text">{servers[serverIdx].label}</span>
                      <Icon name="chevron" size={14} />
                    </>
                  }
                >
                  {(close) =>
                    servers.map((s, i) => (
                      <MenuItem
                        key={s.label}
                        icon={<Icon name="list" />}
                        active={i === serverIdx}
                        onClick={() => (pickServer(s.label!), close())}
                        extra={<span className={`tag tag--${s.hardSub ? "hsub" : "ssub"}`} title={s.hardSub ? "Subtitles burned into the video" : "Subtitles you can turn on or off"}>{s.hardSub ? "h-sub" : "s-sub"}</span>}
                      >
                        {s.label}
                      </MenuItem>
                    ))
                  }
                </Menu>
              ) : null}

              <Menu up align="right" name="Download and playback settings" label={<EpisodeDots show={anime.id} ep={ep} />} className="menu--icon watch__more">
                {(close) => (
                  <>
                    <EpisodeSave show={anime.id} ep={ep} onPick={() => (setDownloading(true), close())} />
                    <div className="menu__heading">Playback</div>
                    <label className="menu__toggle">
                      Autoplay next
                      <input type="checkbox" checked={prefs.autoplay} onChange={(e) => updatePrefs({ autoplay: e.target.checked })} />
                    </label>
                    <label className="menu__toggle">
                      Auto-skip intro/outro
                      <input type="checkbox" checked={prefs.autoSkip} onChange={(e) => updatePrefs({ autoSkip: e.target.checked })} />
                    </label>
                    <label className="menu__toggle">
                      Hide spoilers
                      <input
                        type="checkbox"
                        checked={prefs.hideSpoilers}
                        onChange={(e) => updatePrefs({ hideSpoilers: e.target.checked })}
                      />
                    </label>
                    <div className="menu__range">
                      <label htmlFor="brightness">Brightness</label>
                      {brightness === BRIGHTNESS.normal ? (
                        <span>{brightness}%</span>
                      ) : (
                        <button type="button" className="link-btn" onClick={() => setBrightness(BRIGHTNESS.normal)} title="Back to 100%">
                          {brightness}% · Reset
                        </button>
                      )}
                      <input
                        id="brightness"
                        type="range"
                        min={BRIGHTNESS.min}
                        max={BRIGHTNESS.max}
                        step={BRIGHTNESS.step}
                        value={brightness}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                      />
                    </div>
                  </>
                )}
              </Menu>
              </div>
              {downloading ? (
                <EpisodeSheet
                  show={{ id: anime.id, title: anime.title, cover: anime.cover, banner: anime.banner ?? art.backdrop, format: anime.format, episodes: anime.episodes, type: "ANIME" }}
                  servers={wire}
                  episodes={everyEpisode}
                  ep={ep}
                  audio={audio}
                  onClose={() => setDownloading(false)}
                />
              ) : null}
            </div>
          </div>

          {/* The show, your list status and this episode's synopsis. */}
          <div className="watch__card">
            <div className="watch__cardtop">
              <Link href={`/anime/${anime.id}`} className="watch__cardlink">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={anime.cover ?? undefined} alt="" />
                <span>
                  <strong>{anime.title}</strong>
                  <em>
                    {anime.season || anime.seasonYear ? (
                      <span>{[anime.season ? anime.season[0] + anime.season.slice(1).toLowerCase() : null, anime.seasonYear].filter(Boolean).join(" ")}</span>
                    ) : anime.format ? (
                      <span>{anime.format.replace(/_/g, " ")}</span>
                    ) : null}
                    {subCount ? (
                      <span>
                        <Icon name="cc" size={12} /> {subCount}
                      </span>
                    ) : null}
                    {dubCount ? (
                      <span>
                        <Icon name="mic" size={12} /> {dubCount}
                      </span>
                    ) : null}
                  </em>
                </span>
              </Link>
              <ListStatusButton item={{ id: anime.id, title: anime.title, cover: anime.cover, format: anime.format, episodes: anime.episodes }} />
            </div>
            {currentMeta?.overview && !isSpoiler(ep) ? (
              <>
                <p className={`watch__synopsis ${synopsisOpen ? "is-open" : ""}`}>{currentMeta.overview}</p>
                <div className="watch__synfoot">
                  <span>Episode synopsis</span>
                  <button onClick={() => setSynopsisOpen((o) => !o)}>
                    {synopsisOpen ? "Show less" : "Show more"} <Icon name="chevron" size={13} />
                  </button>
                </div>
              </>
            ) : null}
          </div>

          {/* The Anime Community's comments for this episode (asks first when spoilers are hidden). */}
          <div className="watch__community">
            <CommunityComments anilistId={anime.id} episode={ep} askFirst={prefs.hideComments} />
          </div>
        </div>

        <aside className="side">
          {sheet ? <div ref={backdrop} className="episodes__backdrop" onClick={dismiss} /> : null}
          <div ref={list} className={`episodes ${sheet ? "is-sheet" : ""}`}>
            <div className="sheet-handle" {...grab}>
              <button aria-label="Close episodes" onClick={dismiss}>
                <span />
              </button>
            </div>
            <div className="episodes__head" {...(sheet ? grab : null)}>
              <h2 title={anime.title}>{anime.title}</h2>
              <span className="muted episodes__count">
                {idx >= 0 ? idx + 1 : "–"}/{episodes.length}
              </span>
              <button className="icon-btn icon-btn--ghost" onClick={() => setDesc((d) => !d)} title="Reverse order">
                <Icon name="sort" />
              </button>
              <button
                className={`icon-btn icon-btn--ghost ${prefs.hideSpoilers ? "is-on" : ""}`}
                onClick={() => updatePrefs({ hideSpoilers: !prefs.hideSpoilers })}
                title={prefs.hideSpoilers ? "Show spoilers" : "Hide spoilers"}
              >
                <Icon name={prefs.hideSpoilers ? "eyeOff" : "eye"} />
              </button>
              <button
                className="icon-btn icon-btn--ghost"
                onClick={() => {
                  // Remembered (Settings → Episode layout), so a refresh or the next episode keeps it.
                  const next = view === "list" ? "grid" : "list";
                  setView(next);
                  setPrefs({ episodeLayout: next });
                }}
                title={view === "list" ? "Number grid" : "Detailed list"}
              >
                <Icon name={view === "list" ? "grid" : "list"} />
              </button>
            </div>
            {episodes.length > 24 ? (
              <input
                className="episodes__filter"
                placeholder="Find episode…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            ) : null}
            {episodes.length > CHUNK && !filter ? (
              <select className="episodes__range" value={chunk} onChange={(e) => setChunk(Number(e.target.value))}>
                {Array.from({ length: Math.ceil(episodes.length / CHUNK) }, (_, i) => (
                  <option key={i} value={i}>
                    {episodes[i * CHUNK].number}–{episodes[Math.min(episodes.length, (i + 1) * CHUNK) - 1].number}
                  </option>
                ))}
              </select>
            ) : null}

            {/* Hidden until the saved layout is applied, so a reload doesn't flash the other one. */}
            <div className={`episodes__list ${view === "grid" ? "episodes__list--grid" : ""}`} style={mounted ? undefined : { visibility: "hidden" }}>
              {visible.map((e) => {
                const pos = mounted ? getPosition(anime.id, e.number) : null;
                const watched = (pos ? isWatched(pos.t, pos.d) : false) || e.number <= listProgress;
                const m = meta[e.number];
                const title = m?.title ?? e.title ?? `Episode ${e.number}`;
                const active = e.number === ep;
                const progress = pos && pos.d && !watched ? (
                  <span className="ep__progress" style={{ width: `${(pos.t / pos.d) * 100}%` }} />
                ) : null;

                if (view === "grid") {
                  return (
                    <button
                      key={e.number}
                      ref={active ? activeRef : undefined}
                      className={`ep ${active ? "is-active" : ""} ${watched ? "is-watched" : ""} ${e.filler ? "is-filler" : ""}`}
                      onClick={() => pickEp(e.number)}
                      title={isSpoiler(e.number) ? `Episode ${e.number}` : title}
                    >
                      <span className="ep__num">{e.number}</span>
                      {progress}
                    </button>
                  );
                }

                const spoiler = isSpoiler(e.number);
                const img = m?.image ?? e.thumbnail ?? anime.banner ?? anime.cover;
                return (
                  <button
                    key={e.number}
                    ref={active ? activeRef : undefined}
                    className={`epc ${active ? "is-active" : ""} ${watched ? "is-watched" : ""} ${e.filler ? "is-filler" : ""}`}
                    onClick={() => pickEp(e.number)}
                  >
                    <span className={`epc__thumb ${spoiler ? "is-hidden" : ""}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {img ? <img src={img} alt="" loading="lazy" /> : null}
                      {spoiler ? <span className="epc__spoiler">Hidden spoiler</span> : null}
                      <span className="epc__num">EP {e.number}</span>
                      {progress}
                    </span>
                    <span className="epc__body">
                      <span className="epc__title">{title}</span>
                      <span className="epc__desc">{spoiler ? "Hidden description" : m?.overview ?? ""}</span>
                      <span className="epc__foot">
                        <span className="epc__audio">
                          <Icon name="cc" size={13} />
                          {e.dub || provider.audio.includes("dub") ? <Icon name="mic" size={13} /> : null}
                          {e.filler ? <em>Filler</em> : null}
                        </span>
                        <span>{formatDate(m?.airDate)}</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {nextAirText ? (
              <p className="episodes__next">
                <Icon name="calendar" size={14} /> <strong>Episode {nextAirText.episode}</strong> in {nextAirText.left}
                <span> · {nextAirText.when}</span>
              </p>
            ) : null}
          </div>

          {seasons.length > 1 ? (
            <div className="seasons">
              <h2>
                <Icon name="layers" size={18} /> Seasons
              </h2>
              <div className="seasons__list">
                {seasons.map((s) => (
                  <Link
                    key={s.id}
                    href={`/watch/${s.id}`}
                    className={`season ${s.current ? "is-active" : ""}`}
                    title={s.title}
                  >
                    {/* An <img>, not a CSS background: a picture that fails to load is retried through /api/cover (ImageRescue). */}
                    {s.cover ? /* eslint-disable-next-line @next/next/no-img-element */ <img className="season__img" src={s.cover} alt="" loading="lazy" /> : null}
                    <span className="season__label">{s.label}</span>
                    {s.year ? <span className="season__year">{s.year}</span> : null}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <SideTabs tabs={[{ title: "Recommendations", items: recommendations }, { title: "Related", items: related }]} />
        </aside>
      </div>
    </div>
  );
}

const NOT_OUT_YET = "No server has this episode yet. New episodes can take a few hours to show up, so try again later.";

/** Where to carry on in an episode; one that was watched to the end starts over. */
function resumePoint(id: MediaId, ep: number): number | undefined {
  const pos = getPosition(id, ep);
  return pos && !(pos.d && pos.t >= pos.d - 10) ? pos.t : undefined;
}

/** A tick-box style switch in the row under the player. */
function WatchToggle({ on, onClick, title, children }: { on: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button className={`watch__toggle ${on ? "is-on" : ""}`} onClick={onClick} title={title} aria-pressed={on}>
      <span className="watch__tick" />
      {children}
    </button>
  );
}
