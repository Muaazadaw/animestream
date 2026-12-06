/**
 * Loading indicator made of the show's title: a grey copy of the logo (or the title in text when
 * there's no logo) that fills with colour from left to right as `progress` goes from 0 to 100.
 */
export default function LogoFill({ logo, title, progress }: { logo: string | null; title: string; progress: number }) {
  const p = Math.max(0, Math.min(100, progress));
  const art = logo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={logo} alt="" draggable={false} />
  ) : (
    // Long titles (e.g. a romaji OVA name) are set smaller so they stay a title card, not a wall.
    <span className={`lfill__text${title.length > 48 ? " is-long" : title.length > 24 ? " is-mid" : ""}`}>{title}</span>
  );
  return (
    <span className="lfill" role="progressbar" aria-label={`Loading ${title}`} aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
      <span className="lfill__base">{art}</span>
      <span className="lfill__top" style={{ clipPath: `inset(0 ${100 - p}% 0 0)` }} aria-hidden>
        {art}
      </span>
    </span>
  );
}
