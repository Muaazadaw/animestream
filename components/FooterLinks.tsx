"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CHANGELOG } from "@/lib/changelog";
import { VERSION } from "@/lib/version";

/** The visitor's local time of day, ticking every few seconds. Empty until mounted (the server's clock isn't theirs). */
function Clock() {
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="footer__clock" suppressHydrationWarning>
      {now ?? " "}
    </span>
  );
}

/** The footer's links: "What's new" opens the changelog over the page; Status has its own page. */
export default function FooterLinks() {
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = CHANGELOG[0];
  return (
    <>
      <nav className="footer__links">
        <button type="button" onClick={() => dialog.current?.showModal()}>
          What&apos;s new
        </button>
        <Link href="/status">Status</Link>
        <Clock />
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
