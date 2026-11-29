"use client";

import { useState } from "react";
import { prettyEnum } from "@/lib/anilist";
import type { Character } from "@/lib/extras";

const FIRST = 6;

export default function Characters({ characters, manga = false }: { characters: Character[]; manga?: boolean }) {
  const [lang, setLang] = useState<"japanese" | "english">("japanese");
  const [all, setAll] = useState(false);
  const hasEnglish = characters.some((c) => c.voiceActors.english.length);
  // Manga characters have no voice actors, so there's no second column to keep space for.
  const hasVoices = characters.some((c) => c.voiceActors.japanese.length || c.voiceActors.english.length);
  const shown = all ? characters : characters.slice(0, FIRST);

  return (
    <section className="row">
      <div className="row__head">
        <h2>Characters</h2>
        <div className="row__tools">
          <span className="muted">{characters.length}</span>
          {hasEnglish ? (
            <select className="select" value={lang} onChange={(e) => setLang(e.target.value as typeof lang)}>
              <option value="japanese">Japanese</option>
              <option value="english">English</option>
            </select>
          ) : null}
        </div>
      </div>

      <div className="cast">
        {shown.map((c) => {
          const va = c.voiceActors[lang][0];
          return (
            // Everything the character is in, on the search page, in a new tab.
            <a key={c.id} className="cast__row" href={`/search?${manga ? "type=manga&" : ""}character=${c.id}`} target="_blank" rel="noopener">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.image ?? undefined} alt="" loading="lazy" />
              <span className="cast__who">
                <strong>{c.name}</strong>
                <span>{prettyEnum(c.role)}</span>
              </span>
              {va ? (
                <span className="cast__who cast__who--va">
                  <strong>{va.name}</strong>
                  <span>{va.language}</span>
                </span>
              ) : null}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {va?.image ? <img src={va.image} alt="" loading="lazy" /> : hasVoices ? <span className="cast__blank" /> : null}
            </a>
          );
        })}
      </div>


      {characters.length > FIRST ? (
        <button className="more-btn" onClick={() => setAll((a) => !a)}>
          {all ? "Show less" : `Show all ${characters.length}`}
        </button>
      ) : null}
    </section>
  );
}
