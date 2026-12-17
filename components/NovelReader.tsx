"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { backToManga } from "@/lib/nav";
import { markChapterRead, type SavedAnime } from "@/lib/storage";
import { Icon } from "./Menu";

type Nav = { id: string; number: string } | null;

/** A novel chapter as text: title, paragraphs, and previous / next chapter links. */
export default function NovelReader({
  manga,
  number,
  title,
  paragraphs,
  prev,
  next,
}: {
  manga: SavedAnime;
  number: string;
  title: string | null;
  paragraphs: string[];
  prev: Nav;
  next: Nav;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  // Reaching the end of the chapter counts it as read, like the manga reader: once you've used the
  // page (a key, wheel, tap or drag), so restoring a tab doesn't mark it.
  useEffect(() => {
    const el = endRef.current;
    if (!el) return;
    let done = false;
    let atEnd = false;
    let acted = false;
    const fire = () => {
      if (done || !atEnd || !acted) return;
      done = true;
      markChapterRead(manga, parseFloat(number));
    };
    const io = new IntersectionObserver((e) => ((atEnd = !!e[0]?.isIntersecting), fire()));
    io.observe(el);
    const use = () => ((acted = true), fire());
    const evs = ["keydown", "wheel", "touchstart", "pointerdown"] as const;
    for (const e of evs) window.addEventListener(e, use, { passive: true });
    return () => {
      io.disconnect();
      evs.forEach((e) => window.removeEventListener(e, use));
    };
  }, [manga, number]);

  const navBtn = (c: Nav, label: string, primary = false) =>
    c ? (
      <Link href={`/manga/${manga.id}/read/${c.id}`} replace className={`btn ${primary ? "btn--primary" : ""}`}>
        {label}
      </Link>
    ) : null;

  return (
    <article className="novel">
      <header className="novel__head">
        <Link
          href={`/manga/${manga.id}`}
          className="novel__back"
          aria-label="Back to the novel"
          onClick={(e) => (e.preventDefault(), backToManga(router, manga.id))}
        >
          <Icon name="prev" size={18} />
        </Link>
        <div>
          <strong>{manga.title}</strong>
          <span>
            Chapter {number}
            {title ? ` · ${title}` : ""}
          </span>
        </div>
      </header>

      <div className="novel__text">
        {title ? <h1>{title}</h1> : null}
        {paragraphs.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>

      <div className="novel__nav" ref={endRef}>
        {navBtn(prev, `← Ch. ${prev?.number}`)}
        {navBtn(next, `Next: Ch. ${next?.number} →`, true)}
        {!next ? (
          <Link href={`/manga/${manga.id}`} className="btn">
            Back to the novel
          </Link>
        ) : null}
      </div>
    </article>
  );
}
