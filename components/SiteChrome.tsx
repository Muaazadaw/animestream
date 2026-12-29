"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { canSave, INDEX } from "@/lib/saved";

// Small helpers that draw nothing of their own: account sync, picture rescue, the appearance /
// card preference, the service worker and the custom dropdown for <select>s. They used to be
// part of the layout's first script and had to hydrate on every page before anything could feel
// ready. None of them is needed for the first paint, so they now arrive once the page is idle.
// (ImageRescue scans pictures that failed before it mounted, so a cover is still rescued.)

const SyncClient = dynamic(() => import("./SyncClient"), { ssr: false });
const ImageRescue = dynamic(() => import("./ImageRescue"), { ssr: false });
const AppearanceClient = dynamic(() => import("./AppearanceClient"), { ssr: false });
const PwaClient = dynamic(() => import("./PwaClient"), { ssr: false });
const SelectMenu = dynamic(() => import("./SelectMenu"), { ssr: false });

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

export default function SiteChrome() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const w = window as IdleWindow;
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => setReady(true), { timeout: 2000 });
      return () => w.cancelIdleCallback?.(id);
    }
    // Safari (no requestIdleCallback): just after the first paint.
    const t = setTimeout(() => setReady(true), 700);
    return () => clearTimeout(t);
  }, []);

  // Downloads that weren't finished carry on, for whoever has any; the script isn't loaded for anyone else.
  useEffect(() => {
    if (!ready || !canSave()) return;
    void caches.has(INDEX).then((any) => (any ? import("@/lib/downloads").then((m) => m.startDownloads()) : undefined)).catch(() => {});
  }, [ready]);

  if (!ready) return null;
  return (
    <>
      <SyncClient />
      <ImageRescue />
      <AppearanceClient />
      <PwaClient />
      <SelectMenu />
    </>
  );
}
