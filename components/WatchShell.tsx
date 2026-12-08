import Link from "next/link";

/**
 * The watch page's shape before its data arrives: the player box, the controls' place and the
 * episode list, so opening an episode never shows a blank screen. Used as the route's loading
 * screen and by the browser-side loader.
 */
export default function WatchShell({
  title,
  episode,
  message = "Loading episode…",
}: {
  title?: string;
  episode?: number | null;
  message?: string;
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
          <div className="player player--placeholder">
            <div className="spinner" />
            <div className="watch-shell__note muted">
              {title ? (
                <>
                  {message} <strong>{title}</strong>
                </>
              ) : (
                message
              )}
            </div>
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
