"use client";

import { useEffect } from "react";
import { loadWatchData, loadWatchServers } from "@/lib/watch-client";

/**
 * Quietly asks for the watch page's data while the visitor is still on the show's page: by the
 * time they press Watch (or an episode), the player opens with everything already in hand.
 * It also starts the moment the pointer touches a watch link, for people who don't linger, and
 * asks once more if some servers were still answering the first time.
 */
export default function WatchWarm({ id }: { id: number }) {
  useEffect(() => {
    let alive = true;
    let start: ReturnType<typeof setTimeout> | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;

    const warm = async () => {
      const result = await loadWatchData(id);
      if (!alive || !result.ok || !result.data.partial) return;
      again = setTimeout(() => {
        if (alive) void loadWatchServers(id);
      }, 3500);
    };

    start = setTimeout(() => void warm(), 900);
    const onHover = (e: Event) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="/watch/"]');
      if (link) void loadWatchData(id);
    };
    window.addEventListener("pointerover", onHover, { passive: true });
    return () => {
      alive = false;
      if (start) clearTimeout(start);
      if (again) clearTimeout(again);
      window.removeEventListener("pointerover", onHover);
    };
  }, [id]);
  return null;
}
