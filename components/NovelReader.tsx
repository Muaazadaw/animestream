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

  // Reaching the end of the chapter counts it as read, like the manga reader.
  useEffect(() => {
    const el = endRef.current;
    if (!el) return;
    let done = false;
    const io = new IntersectionObserver((e) => {
      if (done || !e[0]?.isIntersecting) return;
      done = true;
      markChapterRead(manga, parseFloat(number));
    });
    io.observe(el);
    return () => io.disconnect();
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
