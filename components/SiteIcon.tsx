"use client";

/** A site's favicon; hidden when the favicon service has none (it answers 404 for small sites). */
export default function SiteIcon({ domain, size }: { domain: string; size: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://www.google.com/s2/favicons?domain=${domain}&sz=${size > 16 ? 64 : 32}`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={(e) => (e.currentTarget.style.visibility = "hidden")}
    />
  );
}
