import Link from "next/link";
import ShellFill from "./ShellFill";

/**
 * The watch page's shape before its data arrives: the player box, the controls' place and the
 * episode list, so opening an episode never shows a blank screen. Used as the route's loading
 * screen and by the browser-side loader. The player box carries the show's title logo filling
 * up (no spinner or loading text), over its backdrop, once the page knows which show it is.
 */
export default function WatchShell({
  title,
  episode,
  message = "Loading episode…",
  art,
}: {
  title?: string;
  episode?: number | null;
  message?: string;
  art?: { backdrop: string | null; logo: string | null } | null;
}) {
  return (
    <div className="watch container" aria-busy="true" aria-label={message}>
      <div className="watch__crumbs">
        <Link href="/">Home</Link>
        {title ? <> / {title}</> : null}
        {episode ? <> / Episode {episode}</> : null}
      </div>
      <div className="watch__layout">
        <div className="watch__main">
          <div className="player player--placeholder" style={art?.backdrop ? { backgroundImage: `url(${art.backdrop})` } : undefined}>
            {title ? <ShellFill logo={art?.logo ?? null} title={title} /> : null}
          </div>
          <div className="watch__controls">
            <div className="watch__title">
              <div className="skel skel--title" style={{ width: 260, height: 22 }} />
              <div className="skel skel--line" style={{ width: 150, marginTop: 8 }} />
            </div>
            <div className="skel-row">
              {[96, 40, 40, 40].map((w, i) => (
                <div key={i} className="skel skel--btn" style={{ width: w }} />
              ))}
            </div>
          </div>
        </div>
        <aside className="side">
          <div className="episodes">
            <div className="episodes__head">
              <h2>{title ?? "Episodes"}</h2>
              <div className="skel skel--line" style={{ width: 54 }} />
            </div>
            <div className="episodes__list">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="skel skel--ep" />
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
