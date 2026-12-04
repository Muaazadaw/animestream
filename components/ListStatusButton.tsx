"use client";

import { useEffect, useState } from "react";
import { getLists, STORAGE_EVENT, type ListEntry, type SavedAnime } from "@/lib/storage";
import { isManga, type ListStatus } from "@/lib/state";
import { openListEditor } from "@/lib/list-editor";
import { Icon } from "./Menu";

/** List statuses with their label (anime or manga wording), icon and colour class. */
export function listStatuses(manga: boolean): { id: ListStatus; label: string; icon: string }[] {
  return [
    { id: "CURRENT", label: manga ? "Reading" : "Watching", icon: manga ? "book" : "eye" },
    { id: "PLANNING", label: manga ? "Plan to read" : "Planning", icon: "calendar" },
    { id: "COMPLETED", label: "Completed", icon: "check" },
    { id: "REPEATING", label: manga ? "Re-reading" : "Rewatching", icon: "rewatch" },
    { id: "PAUSED", label: "Paused", icon: "pause" },
    { id: "DROPPED", label: "Dropped", icon: "dropped" },
  ];
}

/** "Watching ▾" / "Reading ▾": the list status, or "Add to List"; pressing it opens the list editor. */
export default function ListStatusButton({ item, className = "" }: { item: SavedAnime; className?: string }) {
  const [entry, setEntry] = useState<ListEntry | null>(null);
  useEffect(() => {
    const sync = () => setEntry(getLists()[item.id] ?? null);
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    return () => window.removeEventListener(STORAGE_EVENT, sync);
  }, [item.id]);
  const status = listStatuses(isManga(item)).find((s) => s.id === entry?.status);

  return (
    <button
      className={`lstatus ${status ? `lst--${status.id.toLowerCase()}` : "lst--none"} ${className}`}
      onClick={() => openListEditor(item)}
      aria-haspopup="dialog"
    >
      <Icon name={status?.icon ?? "plus"} size={15} /> {status?.label ?? "Add to List"} <Icon name="chevron" size={14} />
    </button>
  );
}
