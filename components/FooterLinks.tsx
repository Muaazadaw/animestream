"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { VERSION } from "@/lib/version";

/** When the manga feed is next checked for new chapters: every quarter hour (custom-worker.ts), shown in the visitor's own time. */
const CHECK_MS = 15 * 60_000;
function NextCheck() {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    // "2 PM" on the hour, "2:15 PM" otherwise.
    const tick = () => {
      const d = new Date(Math.ceil((Date.now() + 1) / CHECK_MS) * CHECK_MS);
      setNext(d.toLocaleTimeString(undefined, d.getMinutes() === 0 ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" }));
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, []);
  // Empty until mounted: the server's clock isn't the visitor's.
  return (
    <span className="footer__clock" title="Manga Latest Updates are checked for new chapters every 15 minutes" suppressHydrationWarning>
      {next ?? " "}
    </span>
  );
}

/** The footer's links: "What's new" opens the changelog over the page; Status has its own page. */
export default function FooterLinks({ latest }: { latest: { date: string; items: string[] } | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <nav className="footer__links">
        <button type="button" onClick={() => dialog.current?.showModal()}>
          What&apos;s new
        </button>
        {/* Loading it ahead of time would run every one of its checks. */}
        <Link href="/status" prefetch={false}>Status</Link>
        <NextCheck />
      </nav>
      {/* Clicking the dimmed backdrop (the dialog itself, outside its box) closes it. */}
      <dialog ref={dialog} className="whatsnew" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="whatsnew__box">
          <h2>
            What&apos;s new <span className="whatsnew__ver">v{VERSION}</span>
          </h2>
          {/* Only the latest update's additions. */}
          <div className="whatsnew__body">
            <p className="whatsnew__date">{latest ? new Date(`${latest.date}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "long" }) : null}</p>
            <ul>
              {latest?.items.map((it) => (
                <li key={it}>{it}</li>
              ))}
            </ul>
          </div>
          <form method="dialog" className="whatsnew__foot">
            <button className="btn btn--primary">Done</button>
          </form>
        </div>
      </dialog>
    </>
  );
}
