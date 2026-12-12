import { useId } from "react";

/** The Mayoi mark: a crescent moon with one small star in its hollow ("mayoi" = lost, wandering). */
export function LogoMark({ size = 32, tile = true }: { size?: number; tile?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden className="logo-mark">
      <defs>
        <mask id={`${id}m`}>
          <rect width="64" height="64" fill="#fff" />
          <circle cx="40" cy="23" r="20" fill="#000" />
        </mask>
      </defs>
      {tile ? <rect width="64" height="64" rx="14" fill="#0b0a10" /> : null}
      <circle cx="27" cy="34" r="24" fill="var(--accent, #d03a73)" mask={`url(#${id}m)`} />
      <circle cx="46.500" cy="20.500" r="3.500" fill="#ececf3" />
    </svg>
  );
}

/** Mark + "Mayoi" wordmark. */
export default function Logo() {
  return (
    <span className="logo">
      <LogoMark size={28} tile={false} />
      <span className="logo__word">Mayoi</span>
    </span>
  );
}
