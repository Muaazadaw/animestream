"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { LIST_EDITOR_EVENT } from "@/lib/list-editor";
import type { SavedAnime } from "@/lib/state";

type Item = SavedAnime & { banner?: string | null };

// The editor's fields and its two date pickers are only needed once an entry is opened, so the
// site-wide listener below stays tiny and the panel arrives with the click.
const ListEditorPanel = dynamic(() => import("./ListEditorPanel"), { ssr: false });

/**
 * Edit a list entry like on AniList. This part only listens for the open event; the panel itself
 * (status, progress, score, dates, rewatches, notes) is loaded when an entry is opened.
 */
export default function ListEditor() {
  const [item, setItem] = useState<Item | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => setItem((e as CustomEvent<Item>).detail);
    window.addEventListener(LIST_EDITOR_EVENT, onOpen);
    return () => window.removeEventListener(LIST_EDITOR_EVENT, onOpen);
  }, []);

  if (!item) return null;
  // Keyed by entry: the panel reads the entry once when it mounts, so another entry needs a fresh panel.
  return <ListEditorPanel key={item.id} item={item} onClose={() => setItem(null)} />;
}
