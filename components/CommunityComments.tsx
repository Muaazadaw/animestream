"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./Menu";

// Comments from The Anime Community (https://theanimecommunity.com): one comment section per
// episode, hosted by them, with their own sign-up and log-in (separate from Mayoi's). It's the same
// embed their `embed.js` builds: an iframe on /embed-widget that is handed the show and episode
// over postMessage and reports its height back. Done here directly so their script doesn't run on
// Mayoi's pages; the iframe is cross-origin, so it can't see or touch the rest of the page.

const ORIGIN = "https://theanimecommunity.com";
const WIDGET = `${ORIGIN}/embed-widget`;
/** Space kept for the widget before it reports how tall it is. */
const PLACEHOLDER_PX = 160;

type Props = {
  /** AniList id of the show. */
  anilistId: number | string;
  /** Episode (or chapter) number. */
  episode: number;
  type?: "anime" | "manga";
  /** Comments can spoil: when set, they load only after the viewer asks. */
  askFirst?: boolean;
};

export default function CommunityComments({ anilistId, episode, type = "anime", askFirst = false }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [asked, setAsked] = useState(false);
  const show = !askFirst || asked;

  // A new episode asks again, so one episode's thread doesn't open ahead of the next.
  useEffect(() => setAsked(false), [anilistId, episode]);
  useEffect(() => setHeight(null), [anilistId, episode, show]);

  useEffect(() => {
    if (!show) return;
    const el = frame.current;
    if (!el) return;
    const config = { AniList_ID: String(anilistId), episodeChapterNumber: String(episode), mediaType: type };
    const send = () => el.contentWindow?.postMessage({ type: "anime-community:init", config }, ORIGIN);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== ORIGIN || e.source !== el.contentWindow) return;
      const data = (e.data ?? {}) as { type?: string; height?: unknown };
      if (data.type === "anime-community:ready") send();
      if (data.type === "anime-community:resize") {
        const h = Number(data.height);
        if (Number.isFinite(h) && h >= 0) setHeight(Math.min(h, 20_000));
      }
    };
    window.addEventListener("message", onMessage);
    el.addEventListener("load", send);
    return () => {
      window.removeEventListener("message", onMessage);
      el.removeEventListener("load", send);
    };
  }, [anilistId, episode, type, show]);

  return (
    <section className="community" aria-label="Comments">
      {show ? (
        <iframe
          // A new episode is a fresh widget.
          key={`${anilistId}:${episode}:${type}`}
          ref={frame}
          src={WIDGET}
          title="The Anime Community comments"
          loading="lazy"
          referrerPolicy="origin"
          allowTransparency
          scrolling="no"
          className="community__frame"
          style={{ height: height ?? PLACEHOLDER_PX, opacity: height === null ? 0.4 : 1 }}
        />
      ) : (
        <button type="button" className="community__gate" onClick={() => setAsked(true)}>
          <Icon name="eyeOff" size={16} />
          <span>
            <strong>Comments are hidden</strong>
            <em>They can contain spoilers for episode {episode}. Show anyway</em>
          </span>
        </button>
      )}
    </section>
  );
}
