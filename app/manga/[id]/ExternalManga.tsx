import Cover from "@/components/Cover";
import InfoLinks, { MoreLinks } from "@/components/InfoLinks";
import { ChapterList, MangaActions, ReadMore } from "@/components/MangaDetail";
import TagCloud from "@/components/TagCloud";
import { prettyEnum, withoutCredit } from "@/lib/anilist";
import type { ExternalManga as Manga } from "@/lib/manga/external";

const FORMAT: Record<string, string> = { MANGA: "Manga", MANHWA: "Manhwa", MANHUA: "Manhua", NOVEL: "Light Novel" };

/** The page of a title that isn't on AniList: what its source says about it, and its chapters. */
export default function ExternalManga({ m }: { m: Manga }) {
  const saved = { id: m.key, title: m.title, cover: m.cover, format: m.format, countryOfOrigin: m.countryOfOrigin, type: "MANGA" as const, chapters: null };
  const format = FORMAT[m.format] ?? "Manga";
  const facts: [string, string | number | null][] = [
    ["Type", format],
    ["Status", m.status ? prettyEnum(m.status) : null],
    ["Published", m.year],
    ["Author", m.authors.join(", ") || null],
    ["Source", m.sourceName],
  ];
  const tags = m.tags.filter((t) => !m.genres.includes(t));
  // Plain text: descriptions can carry HTML or markdown links.
  const description = withoutCredit(
    (m.description ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .trim(),
  );

  return (
    <div className="detail manga-detail">
      <div className="detail__banner" style={{ backgroundImage: m.cover ? `url(${m.cover})` : undefined }} data-blur="" />
      <div className="container detail__main">
        <Cover className="detail__cover" src={m.cover} title={m.title} />
        <div className="detail__info">
          <div className="hero__chips mchips">
            <span>{format}</span>
            {m.status ? <span>{prettyEnum(m.status)}</span> : null}
            {m.year ? <span>{m.year}</span> : null}
          </div>
          <h1>{m.title}</h1>
          {m.altNames.length ? <div className="detail__native">{m.altNames.slice(0, 4).join(" · ")}</div> : null}
          <MangaActions manga={saved} />
          {m.genres.length ? (
            <div className="hero__genres">
              {m.genres.map((g) => (
                <span key={g} className="chip">
                  {g}
                </span>
              ))}
            </div>
          ) : null}
          {description ? <ReadMore text={description} /> : null}
          {tags.length ? <TagCloud tags={tags} /> : null}
          <InfoLinks kind="manga" id={null} title={m.title} ids={{}} more={m.links} />
        </div>
        <aside className="facts">
          {facts
            .filter(([, v]) => v !== null && v !== "")
            .map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                <strong>{v}</strong>
              </div>
            ))}
          <MoreLinks kind="manga" id={null} title={m.title} ids={{}} more={m.links} />
        </aside>
      </div>

      <div className="container">
        <ChapterList manga={saved} novel={m.format === "NOVEL"} />
      </div>
    </div>
  );
}
