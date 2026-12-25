"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { answeredPush, clearPushCount, isIos, keepPush, pushOffer } from "@/lib/push-client";
import { LogoMark } from "./Logo";
import { Icon } from "./Menu";

// Only for someone who hasn't answered it yet, so it isn't loaded with every page.
const PushPrompt = dynamic(() => import("./PushPrompt"), { ssr: false });

const DISMISS_KEY = "as:install-dismissed";
/** Long enough for the page someone just entered to be there before the question is. */
const ASK_AFTER_MS = 900;

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Registers the service worker (so Mayoi can be installed as an app), asks once whether to turn on
 * notifications, and after that shows Android phones a small, dismissible "Install Mayoi" card.
 * (On iPhone the question itself has the Home Screen steps, since notifications need them.)
 */
export default function PwaClient() {
  const pathname = usePathname();
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [show, setShow] = useState(false);
  // undefined until it's known whether there is something to ask
  const [offer, setOffer] = useState<Awaited<ReturnType<typeof pushOffer>>>();

  // Not on the sign-in screens, and only once someone's in.
  const inside = !/^\/(gate|admin|settings\/anilist)/.test(pathname);
  // Nobody is asked in the middle of an episode, a chapter or their Wrapped story.
  const asking = inside && !/^\/(watch\/|wrapped|manga\/[^/]+\/read)/.test(pathname);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").then(() => (inside ? keepPush() : undefined), () => {});
    }
  }, [inside]);

  useEffect(() => {
    if (!asking) return;
    let live = true;
    const t = setTimeout(() => {
      pushOffer().then(
        (o) => live && setOffer(o),
        () => live && setOffer(null),
      );
    }, ASK_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [asking]);

  useEffect(() => {
    const seen = () => document.visibilityState === "visible" && clearPushCount();
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);

  useEffect(() => {
    if (isStandalone()) return;
    let dismissed = false;
    try {
      dismissed = !!localStorage.getItem(DISMISS_KEY);
    } catch {}
    if (dismissed) return;

    // Phones and tablets only; on a computer the browser's own install icon is enough.
    if (isIos() || !/android|mobile/i.test(navigator.userAgent)) return;

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
      setShow(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  function dismiss() {
    setShow(false);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
  }

  if (offer && asking) {
    return <PushPrompt state={offer.state} siteKey={offer.key} onDone={(no) => (answeredPush(offer.state, no), setOffer(null))} />;
  }
  // The question comes first, so the two never sit on top of each other.
  if (!show || !inside || offer !== null) return null;

  return (
    <div className="install" role="dialog" aria-label="Install Mayoi">
      <LogoMark size={40} />
      <div className="install__text">
        <strong>Install Mayoi</strong>
        <span>Add it to your home screen. It opens full screen, like an app.</span>
      </div>
      {prompt ? (
        <button
          className="install__btn"
          onClick={async () => {
            await prompt.prompt();
            const { outcome } = await prompt.userChoice;
            if (outcome === "accepted") setShow(false);
            setPrompt(null);
          }}
        >
          Install
        </button>
      ) : null}
      <button className="install__close" onClick={dismiss} aria-label="Not now">
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
