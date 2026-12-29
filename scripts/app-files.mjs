// After `next build`: lists the files the Downloads page needs to open without internet (public/app-files.json).
// lib/downloads.ts keeps them on the device once something is saved.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const read = (name) => JSON.parse(readFileSync(`.next/${name}`, "utf8"));
// Everything the finished page asks for by name. The build's own lists per page leave out what pages share, such as the error screen.
const page = [...readFileSync(".next/server/app/downloads.html", "utf8").matchAll(/static\/(?:chunks|css)\/[^"\\?]+/g)].map(([f]) => f);

// Everything loaded on demand (the player, settings…), except the upscaler: a megabyte that only strong computers use.
const lazy = Object.entries(read("react-loadable-manifest.json"))
  .filter(([key]) => !key.includes("anime4k"))
  .flatMap(([, v]) => v.files);
const files = [...new Set([...page, ...lazy])];
// The fonts those styles ask for that the pages preload.
for (const css of files.filter((f) => f.endsWith(".css")))
  for (const [, font] of readFileSync(`.next/${css}`, "utf8").matchAll(/url\([^)]*?(media\/[\w.-]+\.p\.woff2)\)/g)) if (!files.includes(`static/${font}`)) files.push(`static/${font}`);

const missing = files.filter((f) => !existsSync(`.next/${f}`));
if (missing.length) throw new Error(`app-files: not in this build: ${missing.join(", ")}`);
const list = [...files.map((f) => `/_next/${f}`), "/plyr.svg", "/icons/icon-192.png", "/apple-icon.png"];
writeFileSync("public/app-files.json", JSON.stringify({ version: readFileSync(".next/BUILD_ID", "utf8").trim(), files: list }));
const size = files.reduce((n, f) => n + readFileSync(`.next/${f}`).length, 0);
console.log(`app-files: ${list.length} files, ${(size / 1024 ** 2).toFixed(1)} MB for opening without internet`);
