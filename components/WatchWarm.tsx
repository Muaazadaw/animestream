"use client";

import { useEffect } from "react";
import { loadWatchData } from "@/lib/watch-client";

/**
 * Quietly asks for the watch page's data while the visitor is still on the show's page: by the
 * time they press Watch (or an episode), the player opens with everything already in hand.
 * It also starts the moment the pointer touches a watch link, for people who don't linger.
 */
export default function WatchWarm({ id }: { id: number }) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    timer = setTimeout(() => void loadWatchData(id), 900);
    const onHover = (e: Event) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="/watch/"]');
      if (link) void loadWatchData(id);
    };
    window.addEventListener("pointerover", onHover, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("pointerover", onHover);
    };
  }, [id]);
  return null;
}
