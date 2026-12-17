// Which manga image addresses are covers. /api/manga/image keeps covers in Redis for the next visitor;
// chapter pages are most of what that route serves and are read about once, so they skip Redis
// (kept there for a month, they filled the picture databases).

/** Each source's cover host and path prefix; its chapter pages live elsewhere (noted after each). */
const COVERS: [RegExp, string][] = [
  [/^rx\.[a-z0-9-]+\.[a-z]{2,6}$/, "/covers/"], // MangaBuddy (pages: /r/p/)
  [/(^|\.)mangakatana\.com$/, "/imgs/"], // MangaKatana (pages: i<n>.mangakatana.com/token/)
  [/^cdn\.readdetectiveconan\.com$/, "/file/mangapill/i/"], // MangaPill (pages: /file/mangap/)
  [/^(cdn\.)?atsu\.moe$/, "/static/posters/"], // Atsumaru (pages: /static/pages/)
  [/^s\.mfcdn\.nl$/, "/"], // MangaFire (pages: mfcdn<n>.xyz)
  [/(^|\.)sags2mobile\.com$/, "/thumb/"], // MangaBuddy UK (pages: /<title>/<chapter>/)
  [/(^|\.)compsci88\.com$/, "/cover/"], // WeebCentral (pages: other hosts)
];

export function isMangaCover(url: string): boolean {
  try {
    const u = new URL(url);
    return COVERS.some(([host, path]) => host.test(u.hostname) && u.pathname.startsWith(path));
  } catch {
    return false;
  }
}
