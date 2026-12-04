import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import NovelReader from "@/components/NovelReader";
import Reader from "@/components/Reader";
import { getManga, titleOf } from "@/lib/anilist";
import { CHAPTER_ID as ASURA_ID } from "@/lib/manga/asura";
import { CHAPTER_ID as ATSUMARU_ID, getNovelChapter, getNovelChapters, NOVEL_CHAPTER_ID } from "@/lib/manga/atsumaru";
import { getExternal, getExternalChapters, isExternalKey } from "@/lib/manga/external";
import { CHAPTER_ID as MANGABUDDY_ID } from "@/lib/manga/mangabuddy";
import { CHAPTER_ID as MANGABUDDY_UK_ID } from "@/lib/manga/mangabuddy1";
import { CHAPTER_ID as WEEBCENTRAL_ID } from "@/lib/manga/weebcentral";
import { CHAPTER_ID as MANGAKATANA_ID } from "@/lib/manga/mangakatana";
import { CHAPTER_ID as MANGAPILL_ID } from "@/lib/manga/mangapill";

type Props = { params: Promise<{ id: string; chapterId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = decodeURIComponent((await params).id);
  const title = isExternalKey(id) ? (await getExternal(id).catch(() => null))?.title : (await getManga(Number(id)).then((m) => m && titleOf(m.title)));
  return title ? { title: `Read ${title}` } : {};
}

/** A title that isn't on AniList (see lib/manga/external): its details stand in for AniList's. */
async function external(key: string, chapterId: string) {
  const e = await getExternal(key).catch(() => null);
  if (!e) notFound();
  const manga = { id: e.key, title: e.title, cover: e.cover, format: e.format, countryOfOrigin: e.countryOfOrigin, type: "MANGA" as const, chapters: null };
  if (NOVEL_CHAPTER_ID.test(chapterId)) {
    const [chapter, sources] = await Promise.all([getNovelChapter(chapterId), getExternalChapters(key)]);
    if (!chapter) notFound();
    const list = sources.atsumaru ?? [];
    const i = list.findIndex((c) => c.id === chapterId);
    const nav = (c: (typeof list)[number] | undefined) => (c ? { id: c.id, number: c.number } : null);
    return (
      <NovelReader
        manga={manga}
        number={i >= 0 ? list[i].number : chapter.number}
        title={chapter.title}
        paragraphs={chapter.paragraphs}
        prev={i > 0 ? nav(list[i - 1]) : null}
        next={i >= 0 ? nav(list[i + 1]) : null}
      />
    );
  }
  return <Reader chapterId={chapterId} manga={manga} />;
}

export default async function ReadPage({ params }: Props) {
  const { chapterId } = await params;
  const id = decodeURIComponent((await params).id);
  if (isExternalKey(id)) return external(id, chapterId);

  // Novel chapters are text: render them here, with the neighbouring chapters for navigation.
  if (NOVEL_CHAPTER_ID.test(chapterId)) {
    const m = await getManga(Number(id));
    if (!m) notFound();
    const [chapter, list] = await Promise.all([getNovelChapter(chapterId), getNovelChapters(m.title, m.startDate?.year ?? null)]);
    if (!chapter) notFound();
    const i = list.findIndex((c) => c.id === chapterId);
    const nav = (c: (typeof list)[number] | undefined) => (c ? { id: c.id, number: c.number } : null);
    return (
      <NovelReader
        manga={{ id: m.id, title: titleOf(m.title), cover: m.coverImage.large, format: m.format, type: "MANGA", chapters: m.chapters ?? null }}
        number={i >= 0 ? list[i].number : chapter.number}
        title={chapter.title}
        paragraphs={chapter.paragraphs}
        prev={i > 0 ? nav(list[i - 1]) : null}
        next={i >= 0 ? nav(list[i + 1]) : null}
      />
    );
  }

  // Chapters from sources that were removed (MangaFire "mf-…", MangaDot "md-…"), e.g. in Continue
  // reading: back to the manga's page to pick the chapter from another source.
  if (/^(?:mf|md)-\d+$/.test(chapterId)) redirect(`/manga/${encodeURIComponent(id)}`);
  if (![/^[0-9a-f-]{36}$/i, MANGAKATANA_ID, MANGAPILL_ID, ASURA_ID, MANGABUDDY_ID, MANGABUDDY_UK_ID, WEEBCENTRAL_ID, ATSUMARU_ID].some((id) => id.test(chapterId))) notFound();
  const m = await getManga(Number(id));
  if (!m) notFound();
  return (
    <Reader
      chapterId={chapterId}
      manga={{ id: m.id, title: titleOf(m.title), cover: m.coverImage.large, format: m.format, countryOfOrigin: m.countryOfOrigin ?? null, type: "MANGA", chapters: m.chapters ?? null }}
    />
  );
}
