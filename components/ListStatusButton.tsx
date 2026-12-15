"use client";

import { useEffect, useState } from "react";
import { getLists, STORAGE_EVENT, type ListEntry, type SavedAnime } from "@/lib/storage";
import { isManga, type ListStatus } from "@/lib/state";
import { openListEditor } from "@/lib/list-editor";
import { titleOf, type MediaCard } from "@/lib/anilist";
import { Icon } from "./Menu";

/** List statuses with their label (anime or manga wording), icon and colour class. */
export function listStatuses(manga: boolean): { id: ListStatus; label: string; icon: string }[] {
  return [
    { id: "CURRENT", label: manga ? "Reading" : "Watching", icon: manga ? "book" : "eye" },
    { id: "PLANNING", label: manga ? "Plan to read" : "Planning", icon: "clock" },
    { id: "COMPLETED", label: "Completed", icon: "check" },
    { id: "REPEATING", label: manga ? "Re-reading" : "Rewatching", icon: "rewatch" },
    { id: "PAUSED", label: "Paused", icon: "pause" },
    { id: "DROPPED", label: "Dropped", icon: "dropped" },
  ];
}

/** The item's list entry, kept up to date as lists change. */
function useListEntry(id: SavedAnime["id"]) {
  const [entry, setEntry] = useState<ListEntry | null>(null);
  useEffect(() => {
    const sync = () => setEntry(getLists()[id] ?? null);
    sync();
    window.addEventListener(STORAGE_EVENT, sync);
    return () => window.removeEventListener(STORAGE_EVENT, sync);
  }, [id]);
  return entry;
}

/** The "+" in a poster card's corner (or the status icon once listed); opens the list editor. Goes inside the card's link. */
export function CardListButton({ media: m }: { media: MediaCard }) {
  const item: SavedAnime = {
    id: m.id,
    title: titleOf(m.title),
    cover: m.coverImage.large,
    banner: m.bannerImage,
    format: m.format,
    episodes: m.episodes,
    type: m.type === "MANGA" ? "MANGA" : "ANIME",
    chapters: m.chapters,
    countryOfOrigin: m.countryOfOrigin,
  };
  const entry = useListEntry(item.id);
  const status = listStatuses(isManga(item)).find((s) => s.id === entry?.status);
  return (
    <button
      type="button"
      className={`pcard__add ${status ? `is-on lst--${status.id.toLowerCase()}` : ""}`}
      aria-label={status ? `${status.label}: edit list entry` : "Add to My List"}
      title={status ? `${status.label}: edit` : "Add to My List"}
      onClick={(e) => {
        // Inside the card's link: the click mustn't also open the title.
        e.preventDefault();
        e.stopPropagation();
        openListEditor(item);
      }}
    >
      <Icon name={status?.icon ?? "plus"} size={15} />
    </button>
  );
}

/** "Watching ▾" / "Reading ▾": the list status, or "Add to List"; pressing it opens the list editor. */
export default function ListStatusButton({ item, className = "" }: { item: SavedAnime; className?: string }) {
  const entry = useListEntry(item.id);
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
