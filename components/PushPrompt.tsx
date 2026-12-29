"use client";

import { useEffect, useId, useRef, useState } from "react";
import { isIos, PUSH_BLOCKED, turnOnPush } from "@/lib/push-client";
import { followsOf, messageFor } from "@/lib/push-rules";
import { isManga } from "@/lib/state";
import { getHistory, getLists } from "@/lib/storage";
import { Icon } from "./Menu";
import { useSheet } from "./useSheet";

type Step = "ask" | "sure" | "on" | "blocked";
type Card = { id: string; title: string; body: string; cover: string | null; wide: string | null; buttons: string[] };

// Kept on one line.
const WHERE = "Settings\u00a0→\u00a0Notifications";
/** A second tap this soon after the first is the same accident, not an answer. */
const DOUBLE_TAP_MS = 600;

/** The next notification for each title this person was last busy with, written exactly as it will be sent. */
function examples(): { cards: Card[]; total: number } {
  const [lists, history] = [getLists(), getHistory()];
  const { anime, manga } = followsOf({ lists, history });
  const cards = [...anime, ...manga]
    .map((id) => ({ id, entry: lists[id], played: history.find((h) => String(h.id) === id) }))
    .sort((a, b) => (b.entry ?? b.played!).updatedAt - (a.entry ?? a.played!).updatedAt)
    .flatMap(({ id, entry, played }) => {
      const item = entry ?? played!;
      const n = Math.floor(Math.max(entry?.progress ?? 0, entry?.lastChapter ?? 0, played?.episode ?? 0)) + 1;
      const m = messageFor({ lists, history, seen: {} }, { kind: isManga(item) ? "chapter" : "episode", id, n });
      if (!m?.icon || (item.episodes && n > item.episodes)) return [];
      return [{ id, title: m.title, body: m.body, cover: m.icon, wide: item.banner ?? null, buttons: (m.buttons ?? []).map((b) => b.title) }];
    });
  return { cards, total: anime.length + manga.length };
}

const PLAIN: Card[] = [
  { id: "show", title: "A show you're watching", body: "A new episode is out", cover: null, wide: null, buttons: [] },
  { id: "manga", title: "A manga you're reading", body: "A new chapter is out", cover: null, wide: null, buttons: [] },
];

/**
 * Asked once, when someone comes in: turn on notifications? "Not now" asks once more, in case it was a slip, and says
 * where to find them later. In Safari on iPhone, where only Home Screen apps can have them, it shows how to add Mayoi.
 */
export default function PushPrompt({ state, siteKey, onDone }: { state: "off" | "install"; siteKey: string; onDone: (no: boolean) => void }) {
  const sureAt = useRef(0);
  const no = useRef(false);
  const answered = useRef(false);
  const titleId = useId();
  const [step, setStep] = useState<Step>("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [{ cards, total }] = useState(examples);
  const ios = isIos();
  const install = state === "install";

  // Pulled down, it answers like "Not now": the first time it comes back up to ask once more.
  const { sheet: dialog, grab, dismiss } = useSheet<HTMLDialogElement>(close, stay);
  useEffect(() => dialog.current?.showModal(), [dialog]);

  // Saved right here: the dialog's own "close" event waits for the next frame, which a page in the background never draws.
  function close() {
    answered.current = true;
    dialog.current?.close();
    onDone(no.current);
  }
  function askAgain() {
    sureAt.current = Date.now();
    setStep("sure");
  }
  /** Back or Escape before the first tap: browsers then close a dialog without letting the page object. It still counts as one "Not now". */
  function forcedShut() {
    if (answered.current) return;
    if (step === "ask") {
      dialog.current?.showModal();
      return askAgain();
    }
    no.current = step === "sure";
    close();
  }
  /** "Not now": true while there is still something to ask. */
  function stay() {
    if (step === "ask") askAgain();
    if (step === "ask" || (step === "sure" && Date.now() - sureAt.current < DOUBLE_TAP_MS)) return true;
    no.current = step === "sure";
    return false;
  }
  const notNow = () => void (stay() || dismiss());
  async function turnOn() {
    if (install) return step === "sure" ? setStep("ask") : dismiss();
    setBusy(true);
    setError(null);
    try {
      await turnOnPush(siteKey);
      // Closing the phone's own question without an answer counts as "Not now".
      if (Notification.permission === "default") askAgain();
      else setStep(Notification.permission === "granted" ? "on" : "blocked");
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const device = /iphone|ipod/i.test(navigator.userAgent) ? "iPhone" : "iPad";
  const text = {
    ask: install
      ? [`Get notifications on your ${device}`, "Apple only allows them for apps on the Home Screen, so Mayoi has to be there first."]
      : [
          "Turn on notifications?",
          total > 1
            ? `Find out when any of the ${total} titles you're watching or reading has something new, even with Mayoi closed.`
            : "Find out when a show you're watching or a manga you're reading has something new, even with Mayoi closed.",
        ],
    sure: install
      ? ["Skip this for now?", `Tapped it by accident? Go back to the steps. You can always find them in ${WHERE}.`]
      : ["Leave them off?", `Tapped it by accident? Turn them on here. You can always turn them on later in ${WHERE}.`],
    on: ["Notifications are on", `The first one is on its way. You can change this any time in ${WHERE}.`],
    blocked: ["Your device said no", PUSH_BLOCKED],
  }[step];
  const asking = step === "ask" || step === "sure";
  // Android and computers show wide artwork, so a title that has some leads there.
  const lead = (!ios && cards.find((c) => c.wide)) || cards[0];
  const shown = lead ? [lead, ...cards.filter((c) => c !== lead)] : PLAIN;
  const wide = !ios && shown[0].wide;

  return (
    <dialog
      ref={dialog}
      className="pask"
      data-step={step}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // When it can't be stopped the dialog closes right after this, and forcedShut answers: one press, one answer.
        if (!e.cancelable) return;
        e.preventDefault();
        notNow();
      }}
      onClose={forcedShut}
      onClick={(e) => e.target === e.currentTarget && notNow()}
    >
      <div className="pask__box">
        <div className="sheet-handle" {...grab}>
          <span />
        </div>
        <div className="pask__scene" aria-hidden {...grab}>
          {shown[0].cover ? <img className="pask__bg" src={shown[0].cover} alt="" /> : null}
          <ul className="pask__stack">
            {shown.slice(0, wide || install ? 1 : 2).map((c, i) => (
              <li key={c.id} className="pask__card" style={{ animationDelay: `${0.12 + i * 0.13}s` }}>
                <div className="pask__line">
                  <img src={ios ? "/apple-icon.png" : "/icons/icon-192.png"} alt="" width={36} height={36} />
                  <div>
                    <b>{c.title}</b>
                    {/* iPhones have only the text to show, so there it is shown in full. */}
                    <span>{ios ? c.body : c.body.split("\n")[0]}</span>
                  </div>
                  {!ios && !wide && c.cover ? <img className="pask__cover" src={c.cover} alt="" /> : <small>now</small>}
                </div>
                {wide ? (
                  <>
                    <img className="pask__wide" src={wide} alt="" />
                    <div className="pask__acts">{c.buttons.map((b) => <span key={b}>{b}</span>)}</div>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
        <div className="pask__text" aria-live="polite">
          <h2 id={titleId}>{text[0]}</h2>
          <p>{text[1]}</p>
          {install && step === "ask" ? (
            <ol className="pask__steps">
              <li>
                <ShareIcon /> <span>In Safari, tap <b>Share</b></span>
              </li>
              <li>
                <Icon name="plus" size={18} /> <span>Tap <b>Add to Home Screen</b></span>
              </li>
              <li>
                <Icon name="moon" size={18} /> <span>Open Mayoi from there and sign in</span>
              </li>
            </ol>
          ) : null}
          {!install && step === "ask" ? <p className="pask__hint">Your device will ask too. Choose Allow.</p> : null}
          {error ? <p className="form__error" role="alert">{error}</p> : null}
        </div>
        <div className="pask__btns">
          {asking ? (
            <>
              <button className="btn btn--primary" onClick={turnOn} disabled={busy}>
                {install ? (step === "sure" ? "Show me the steps" : "Got it") : busy ? "Turning on…" : error ? "Try again" : "Turn on"}
              </button>
              {/* Never locked: a browser may leave its own question unanswered for good. */}
              <button className="btn pask__no" onClick={notNow}>
                {step === "ask" ? "Not now" : install ? "Skip" : "Leave them off"}
              </button>
            </>
          ) : (
            <button className="btn btn--primary" onClick={dismiss}>{step === "on" ? "Done" : "Got it"}</button>
          )}
        </div>
      </div>
    </dialog>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </svg>
  );
}
