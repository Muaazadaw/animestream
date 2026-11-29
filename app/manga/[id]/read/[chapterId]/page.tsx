import type { Metadata } from "next";
import { notFound } from "next/navigation";
import NovelReader from "@/components/NovelReader";
import Reader from "@/components/Reader";
import { getManga, titleOf } from "@/lib/anilist";
import { CHAPTER_ID as ASURA_ID } from "@/lib/manga/asura";
import { CHAPTER_ID as ATSUMARU_ID, getNovelChapter, getNovelChapters, NOVEL_CHAPTER_ID } from "@/lib/manga/atsumaru";
import { CHAPTER_ID as MANGABALL_ID } from "@/lib/manga/mangaball";
import { CHAPTER_ID as MANGAFIRE_ID } from "@/lib/manga/mangafire";
import { CHAPTER_ID as MANGAKATANA_ID } from "@/lib/manga/mangakatana";
import { CHAPTER_ID as MANGAPILL_ID } from "@/lib/manga/mangapill";

type Props = { params: Promise<{ id: string; chapterId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const m = await getManga(Number((await params).id));
  return m ? { title: `Read ${titleOf(m.title)}` } : {};
}

export default async function ReadPage({ params }: Props) {
  const { id, chapterId } = await params;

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

  if (![/^[0-9a-f-]{36}$/i, MANGAKATANA_ID, MANGAPILL_ID, ASURA_ID, MANGAFIRE_ID, MANGABALL_ID, ATSUMARU_ID].some((id) => id.test(chapterId))) notFound();
  const m = await getManga(Number(id));
  if (!m) notFound();
  return (
    <Reader
      chapterId={chapterId}
      manga={{ id: m.id, title: titleOf(m.title), cover: m.coverImage.large, format: m.format, countryOfOrigin: m.countryOfOrigin ?? null, type: "MANGA", chapters: m.chapters ?? null }}
    />
  );
}
