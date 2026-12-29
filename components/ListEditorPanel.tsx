"use client";

import { useEffect, useState } from "react";
import { isManga, type ListStatus, type SavedAnime } from "@/lib/state";
import { dayKey, getCustomLists, getLists, isFavorite, setListEntry, setListStatus, toggleFavorite, toggleInCustomList, type CustomList } from "@/lib/storage";
import { DateField, StatusField } from "./ListEditorFields";
import { Icon } from "./Menu";
import { LiquidHeart } from "./Motion";
import { useSheet } from "./useSheet";

type Item = SavedAnime & { banner?: string | null };

const today = () => dayKey();

/**
 * The editor itself, loaded when an entry is actually opened (see ListEditor): status, progress,
 * score, dates, rewatches and notes. Saving updates the list here and, when AniList is linked,
 * on AniList too (every list change is pushed there).
 */
export default function ListEditorPanel({ item, onClose }: { item: Item; onClose: () => void }) {
  const { sheet, backdrop, grab, dismiss } = useSheet(onClose);
  const cur = getLists()[item.id];
  const [status, setStatus] = useState<ListStatus | "">(cur?.status ?? "");
  const [progress, setProgress] = useState(cur?.progress ? String(cur.progress) : "");
  const [score, setScore] = useState(cur?.score ? String(cur.score / 10) : "");
  const [start, setStart] = useState(cur?.startedAt ?? "");
  const [end, setEnd] = useState(cur?.completedAt ?? "");
  const [repeat, setRepeat] = useState(cur?.repeat ? String(cur.repeat) : "");
  const [notes, setNotes] = useState(cur?.notes ?? "");
  const [fav, setFav] = useState(() => isFavorite(item.id));
  const [had] = useState(!!cur);
  const [custom, setCustom] = useState<CustomList[]>(() => getCustomLists());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const manga = isManga(item);
  const total = (manga ? item.chapters : item.episodes) ?? null;
  const unit = manga ? "Chapters" : "Eps";

  function save() {
    if (!status) {
      // "Not set" takes it off the list.
      if (had) setListStatus(item, null);
      return dismiss();
    }
    const current = getLists()[item.id];
    let n = Math.max(0, Math.floor(Number(progress) || 0));
    if (total) n = Math.min(n, total);
    // Like AniList: completing fills progress and the end date; starting fills the start date.
    if (status === "COMPLETED" && total) n = total;
    // 1 is the lowest rating there is (0 or empty is "not rated"): see fixScores.
    const s = Number(score) > 0 ? Math.min(10, Math.max(1, Number(score))) : 0;
    setListEntry({
      ...item,
      ...(manga ? { type: "MANGA" as const } : {}),
      status,
      progress: n,
      score: Math.round(s * 10),
      startedAt: start || (status === "CURRENT" && !current?.startedAt ? today() : null),
      completedAt: end || (status === "COMPLETED" && !current?.completedAt ? today() : null),
      repeat: Math.max(0, Math.floor(Number(repeat) || 0)),
      notes: notes.trim() || null,
      from: current?.from ?? "site",
    });
    dismiss();
  }

  return (
    <div className="ledit-bg">
      <div ref={backdrop} className="sheet-dim" onClick={dismiss} />
      <div ref={sheet} className="ledit" role="dialog" aria-modal aria-label={`Edit ${item.title}`}>
        <div className="ledit__art" style={{ backgroundImage: item.cover ? `url(${item.cover})` : undefined }} {...grab}>
          <div className="sheet-handle">
            <span />
          </div>
        </div>
        <div className="ledit__body">
          <div className="ledit__head" {...grab}>
            <h2>{item.title}</h2>
            <button
              className={`ledit__fav ${fav ? "is-on" : ""}`}
              onClick={() => setFav(toggleFavorite(item))}
              aria-label={fav ? "Unfavourite" : "Favourite"}
              title={fav ? "Unfavourite" : "Favourite"}
            >
              <LiquidHeart on={fav} size={18} />
            </button>
          </div>

          <div className="ledit__grid">
            <div className="ledit__field">
              <span>Status</span>
              <StatusField value={status} onChange={setStatus} manga={manga} />
            </div>
            <label>
              <span>
                {unit} progress{total ? ` / ${total}` : ""}
              </span>
              <input type="number" min={0} max={total ?? undefined} inputMode="numeric" placeholder="0" value={progress} onChange={(e) => setProgress(e.target.value)} />
            </label>
            <label>
              <span>Score (0–10)</span>
              <input type="number" min={0} max={10} step={0.5} inputMode="decimal" placeholder="Not rated" value={score} onChange={(e) => setScore(e.target.value)} />
            </label>
            <div className="ledit__field">
              <span>Start date</span>
              <DateField value={start} onChange={setStart} />
            </div>
            <div className="ledit__field">
              <span>End date</span>
              <DateField value={end} onChange={setEnd} />
            </div>
            <label>
              <span>Total {manga ? "rereads" : "rewatches"}</span>
              <input type="number" min={0} inputMode="numeric" placeholder="0" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            </label>
            <label className="ledit__notes">
              <span>Notes</span>
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
            </label>
          </div>

          {custom.length ? (
            <div className="ledit__custom">
              <span>Custom lists</span>
              <div>
                {custom.map((c) => (
                  <button
                    key={c.id}
                    className={c.items.some((a) => a.id === item.id) ? "is-on" : ""}
                    onClick={() => (toggleInCustomList(c.id, item), setCustom(getCustomLists()))}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="ledit__foot">
            {had ? (
              <button className="ledit__btn ledit__btn--danger" onClick={() => (setListStatus(item, null), dismiss())}>
                <Icon name="trash" size={15} /> Delete
              </button>
            ) : null}
            <span className="ledit__spacer" />
            <button className="ledit__btn ledit__btn--ghost" onClick={dismiss}>
              Cancel
            </button>
            <button className="ledit__btn ledit__btn--primary" onClick={save}>
              <Icon name="check" size={15} /> Save changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
