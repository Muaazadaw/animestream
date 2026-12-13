"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Menu";

// Comments from The Anime Community (https://theanimecommunity.com): one comment section for the
// show and one per episode, hosted by them, with their own sign-up and log-in (separate from
// Mayoi's). It's the same embed their `embed.js` builds: an iframe on /embed-widget that is handed
// the show and episode over postMessage and reports its height back. Done here directly so their
// script doesn't run on Mayoi's pages; the iframe is cross-origin, so it can't see or touch the
// rest of the page.
//
// Wide screens: a card under the show details, with ANIME / EP n buttons to pick which thread.
// Phones: a slim "Comment…" card that opens the thread in a sheet from the bottom.

const ORIGIN = "https://theanimecommunity.com";
const WIDGET = `${ORIGIN}/embed-widget`;
/** Space kept for the widget before it reports how tall it is. */
const PLACEHOLDER_PX = 160;
const NARROW = "(max-width: 760px)";
/** Fired on `window` when a time in a comment is clicked: `detail.time` is the moment, in seconds. */
export const TIMESTAMP_EVENT = "comments:timestamp-click";

type Scope = "episode" | "anime";

/** A CSS colour (a variable such as `var(--text)` works) as the browser computes it, e.g. `rgb(…)`. */
function resolved(color: string): string {
  const probe = document.createElement("div");
  probe.style.color = color;
  probe.style.display = "none";
  document.documentElement.appendChild(probe);
  const out = getComputedStyle(probe).color;
  probe.remove();
  return out;
}

/** The widget's colour options, taken from the page's own theme (accent, background, text, borders). */
function themeColors() {
  const text = resolved("var(--text)");
  return {
    primaryColor: resolved("var(--accent-2)"),
    backgroundColor: resolved("var(--bg-2)"),
    strongTextColor: text,
    primaryTextColor: text,
    dropDownTextColor: text,
    secondaryTextColor: resolved("var(--muted)"),
    iconColor: resolved("var(--muted)"),
    accentColor: resolved("var(--line)"),
  };
}

type Props = {
  /** AniList id of the show. */
  anilistId: number | string;
  /** Episode (or chapter) number. */
  episode: number;
  type?: "anime" | "manga";
  /** Comments can spoil: when set, they load only after the viewer asks. */
  askFirst?: boolean;
};

/** How long the widget gets to answer before the thread is called unreachable. */
const UNREACHABLE_MS = 12_000;

/** The embedded thread: the show's own comments, or the episode's. */
function Widget({ anilistId, episode, type, scope }: { anilistId: number | string; episode: number; type: "anime" | "manga"; scope: Scope }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  // The widget never answered: their server is down, or a network blocks it (the frame then just shows the browser's error page).
  const [unreachable, setUnreachable] = useState(false);
  useEffect(() => {
    setHeight(null);
    setUnreachable(false);
    // The frame loads lazily, so the clock starts once it's near the screen, not while it's still scrolled away.
    let t: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      t = setTimeout(() => setUnreachable(true), UNREACHABLE_MS);
    }, { rootMargin: "200px" });
    if (frame.current) io.observe(frame.current);
    return () => {
      io.disconnect();
      clearTimeout(t);
    };
  }, [anilistId, episode, scope]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    // The show's own thread is "episode 0" to the widget. Its colours come from Mayoi's own theme
    // (the card's background, text and accent), and its own border and padding are dropped, so
    // the thread reads as part of the page instead of a box inside a box.
    const config = {
      AniList_ID: String(anilistId),
      mediaType: type,
      episodeChapterNumber: scope === "anime" ? "0" : String(episode),
      colorScheme: themeColors(),
      removeBorder: "true",
      removePadding: "true",
    };
    const send = () => el.contentWindow?.postMessage({ type: "anime-community:init", config }, ORIGIN);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== ORIGIN || e.source !== el.contentWindow) return;
      const data = (e.data ?? {}) as { type?: string; height?: unknown; time?: unknown };
      if (data.type === "anime-community:ready") send();
      // A time in a comment (5:05) was clicked: tell the page, which decides whether to seek.
      if (data.type === "TAC-TIMESTAMP-CLICK") {
        const time = Number(data.time);
        if (Number.isFinite(time) && time >= 0) window.dispatchEvent(new CustomEvent(TIMESTAMP_EVENT, { detail: { time } }));
      }
      if (data.type === "anime-community:resize") {
        const h = Number(data.height);
        if (Number.isFinite(h) && h >= 0) {
          setHeight(Math.min(h, 20_000));
          setUnreachable(false);
        }
      }
    };
    window.addEventListener("message", onMessage);
    el.addEventListener("load", send);
    return () => {
      window.removeEventListener("message", onMessage);
      el.removeEventListener("load", send);
    };
  }, [anilistId, episode, type, scope]);

  const down = unreachable && height === null;
  return (
    <>
      {down ? <p className="community__down">Comments can&apos;t load right now. Their server isn&apos;t reachable from your connection.</p> : null}
      <iframe
        // Another episode, or the other thread, is a fresh widget.
        key={`${anilistId}:${episode}:${type}:${scope}`}
        ref={frame}
        src={WIDGET}
        title="The Anime Community comments"
        loading="lazy"
        referrerPolicy="origin"
        allowTransparency
        scrolling="no"
        className="community__frame"
        // Never display:none while waiting: a hidden lazy frame never loads, so a slow first answer would stick as "can't load".
        style={{ height: height ?? (down ? 1 : PLACEHOLDER_PX), opacity: height === null ? (down ? 0 : 0.4) : 1 }}
      />
    </>
  );
}

export default function CommunityComments({ anilistId, episode, type = "anime", askFirst = false }: Props) {
  const [scope, setScope] = useState<Scope>("episode");
  const [asked, setAsked] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [sheet, setSheet] = useState(false);
  const touch = useRef(0);
  const unit = type === "manga" ? "Ch" : "Ep";

  // A new episode asks again, so one episode's thread doesn't open ahead of the next. The show's
  // own thread isn't about an episode, so it needs no asking.
  useEffect(() => setAsked(false), [anilistId, episode]);
  const show = !askFirst || asked || scope === "anime";

  useEffect(() => {
    const q = window.matchMedia(NARROW);
    const update = () => setNarrow(q.matches);
    update();
    q.addEventListener("change", update);
    return () => q.removeEventListener("change", update);
  }, []);

  // The sheet closes on Esc, and the page behind it doesn't scroll while it's open.
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheet(false);
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [sheet]);
  useEffect(() => {
    if (!narrow) setSheet(false);
  }, [narrow]);

  const tabs = (
    <div className="community__tabs" role="tablist">
      <button type="button" role="tab" aria-selected={scope === "anime"} className={scope === "anime" ? "is-on" : ""} onClick={() => setScope("anime")}>
        <Icon name="chat" size={13} /> Anime
      </button>
      <button type="button" role="tab" aria-selected={scope === "episode"} className={scope === "episode" ? "is-on" : ""} onClick={() => setScope("episode")}>
        <Icon name="chat" size={13} /> {unit} {episode}
      </button>
    </div>
  );

  const thread = show ? (
    <Widget anilistId={anilistId} episode={episode} type={type} scope={scope} />
  ) : (
    <button type="button" className="community__gate" onClick={() => setAsked(true)}>
      <Icon name="eyeOff" size={16} />
      <span>
        <strong>Comments are hidden</strong>
        <em>They can contain spoilers for {type === "manga" ? "chapter" : "episode"} {episode}. Show anyway</em>
      </span>
    </button>
  );

  if (narrow) {
    return (
      <section className="community community--compact" aria-label="Comments">
        <button type="button" className="community__open" onClick={() => setSheet(true)}>
          <strong>Comments</strong>
          <span>Comment…</span>
        </button>
        {sheet ? (
          <>
            <div className="community__backdrop" onClick={() => setSheet(false)} />
            <div className="community__sheet" role="dialog" aria-label="Comments">
              <div
                className="sheet-handle community__handle"
                onTouchStart={(e) => (touch.current = e.touches[0].clientY)}
                onTouchEnd={(e) => e.changedTouches[0].clientY - touch.current > 60 && setSheet(false)}
              >
                <span />
              </div>
              <div className="community__sheethead">
                {tabs}
                <button type="button" className="community__x" onClick={() => setSheet(false)} aria-label="Close comments">
                  <Icon name="close" size={16} />
                </button>
              </div>
              <div className="community__scroll">{thread}</div>
            </div>
          </>
        ) : null}
      </section>
    );
  }

  return (
    <section className="community" aria-label="Comments">
      <header className="community__head">
        <div>
          <span className="community__by">The Anime Community</span>
          <h2>Comments</h2>
        </div>
        {tabs}
      </header>
      {thread}
    </section>
  );
}
