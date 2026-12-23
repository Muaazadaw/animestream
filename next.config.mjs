import fs from "node:fs";

/**
 * Cloudflare's secrets live in .dev.vars, which only Wrangler reads. `next build` prerenders the
 * home page on this machine, and without the same TMDB key the Worker has it bakes every hero
 * slide with AniList's banner and a plain text title instead of TMDB's backdrop and title logo.
 * Load the file for the build (and for dev) so prerendering sees what the Worker sees.
 */
function loadDevVars() {
  let text;
  try {
    text = fs.readFileSync(".dev.vars", "utf8");
  } catch {
    return; // No .dev.vars (CI or a fresh clone): use whatever the environment already provides.
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const at = trimmed.indexOf("=");
    if (at < 1) continue;
    const name = trimmed.slice(0, at).trim();
    const value = trimmed.slice(at + 1).trim().replace(/^(['"])([\s\S]*)\1$/, "$2");
    // A real environment variable (Wrangler, CI) always wins over the file.
    if (name && process.env[name] === undefined) process.env[name] = value;
  }
}

loadDevVars();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
};

export default nextConfig;

// Only for `next dev`. A build runs this file in several processes at once, and each one started its own local
// Cloudflare runtime on the same files, which now and then failed the whole deploy ("database is locked").
if (process.env.NODE_ENV === "development") import("@opennextjs/cloudflare").then((m) => m.initOpenNextCloudflareForDev());
