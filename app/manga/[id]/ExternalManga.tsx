import Cover from "@/components/Cover";
import InfoLinks, { MoreLinks } from "@/components/InfoLinks";
import MangaAbout, { MangaMeta, otherNames } from "@/components/MangaAbout";
import { ChapterList, MangaActions, Synopsis } from "@/components/MangaDetail";
import TagCloud from "@/components/TagCloud";
import { withoutCredit } from "@/lib/anilist";
import type { ExternalManga as Manga } from "@/lib/manga/external";

const FORMAT: Record<string, string> = { MANGA: "Manga", MANHWA: "Manhwa", MANHUA: "Manhua", NOVEL: "Light Novel" };

/** The page of a title that isn't on AniList: what its source says about it, and its chapters. */
export default function ExternalManga({ m }: { m: Manga }) {
  const saved = { id: m.key, title: m.title, cover: m.cover, format: m.format, countryOfOrigin: m.countryOfOrigin, type: "MANGA" as const, chapters: null };
  const format = FORMAT[m.format] ?? "Manga";
  const alt = otherNames(m.title, m.altNames);
  const rows: [string, string | number | null][] = [
    ["Published", m.year],
    ["Author", m.authors.join(", ") || null],
    ["Source", m.sourceName],
    ["Also called", alt.slice(2, 4).join(", ") || null],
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
          <h1>{m.title}</h1>
          {alt.length ? <div className="detail__native">{alt.slice(0, 2).join(" · ")}</div> : null}
          <MangaMeta status={m.status} format={format} year={m.year} />
          <MangaActions manga={saved}>
            <InfoLinks kind="manga" id={null} title={m.title} ids={{}} more={m.links} />
          </MangaActions>
          <Synopsis text={description} />
        </div>
      </div>

      <div className="container">
        <div className="dabout">
          <MangaAbout rows={rows} genres={m.genres}>
            {tags.length ? <TagCloud tags={tags} /> : null}
            <MoreLinks kind="manga" id={null} title={m.title} ids={{}} more={m.links} />
          </MangaAbout>
          <ChapterList manga={saved} novel={m.format === "NOVEL"} />
        </div>
      </div>
    </div>
  );
}
