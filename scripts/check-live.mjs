// Asks the live site what is down right now, and why. Run after every update: npm run check
// Another address: npm run check -- http://127.0.0.1:3000
import { DATABASE, GROUPS, mb, proxyDone } from "../lib/status-rules.ts";

const site = (process.argv[2] ?? "https://mayoi.co").replace(/\/$/, "");
const names = GROUPS.flatMap((g) => g.services.map((s) => s.name));

const res = await fetch(`${site}/api/health?services`, { signal: AbortSignal.timeout(45_000) }).catch((e) => e);
const said = res.ok ? await res.json().catch(() => null) : null;
if (!Array.isArray(said?.services)) {
  console.error(res.ok ? `${site} is up, but its version doesn't have these checks yet` : `DOWN  ${site} itself: ${res.status ?? res.message}`);
  process.exit(1);
}
if (said.services.length !== names.length) console.log("The live site is on another version, so the names below may be off.");

const rows = [...said.services.map((why, i) => [names[i] ?? `Service ${i + 1}`, why]), [DATABASE, said.database]];
const down = rows.filter(([, why]) => why);
for (const [name, why] of rows) console.log(`${why ? "DOWN" : "ok  "}  ${name}${why ? `: ${why}` : ""}`);

const p = said.proxy;
if (p === "unknown") console.log("Paid proxy: no answer");
else if (p) console.log(`Paid proxy: ${proxyDone(p) ? "done for today, " : ""}${mb(p.used)} of ${mb(p.limit)} MB used today, ${p.total === null ? "total left not entered on /admin yet" : `${mb(Math.max(0, p.total))} MB left in total`}`);
console.log(down.length ? `\n${down.length} of ${rows.length} ${down.length === 1 ? "isn't" : "aren't"} working` : `\nAll ${rows.length} work`);
process.exitCode = down.length ? 1 : 0;
