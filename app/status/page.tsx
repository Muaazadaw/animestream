import type { Metadata } from "next";
import { bucketBytes, cached } from "@/lib/cache";
import { statusNow, statusState } from "@/lib/status";
import { DATABASE, lasted, mb, proxyDone } from "@/lib/status-rules";

export const metadata: Metadata = { title: "Status" };
export const dynamic = "force-dynamic";
/** Cloudflare's free storage, in GB. More than this still works, it just costs a little. */
const FREE_GB = 10;

/** GB of pictures and saved answers in the bucket, counted at most once an hour. Null without a bucket. */
async function storedGb() {
  const bytes = await cached("status:bucket-bytes", { fresh: 3600, keep: 86400, persist: (b) => b !== null }, bucketBytes).catch(() => null);
  return bytes === null ? null : bytes / 1e9;
}

/** The bar under a limit: how much of it is left. */
function Left({ part, note }: { part: number; note: string }) {
  return (
    <div className="status__proxy">
      <div className="status__bar" aria-hidden>
        <span style={{ width: `${Math.min(1, Math.max(0, part)) * 100}%` }} />
      </div>
      <p className="muted">{note}</p>
    </div>
  );
}

function Row({ up, name, says }: { up: boolean; name: string; says: string }) {
  return (
    <div className="status__row">
      <span className={`status__dot ${up ? "is-up" : "is-down"}`} />
      <strong>{name}</strong>
      <span className="muted">{says}</span>
    </div>
  );
}

const when = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export default async function StatusPage() {
  const [{ at, groups, database: people, proxy }, gb, state] = await Promise.all([statusNow(), storedGb(), statusState().catch(() => null)]);
  const all = [...groups.flatMap((g) => g.results), ...(people ? [{ name: DATABASE, why: people.why }] : [])];
  const down = all.filter((r) => r.why);
  const checked = new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const size = people && people.max > 0 ? people : null;

  return (
    <div className="container page status">
      <div className={`status__summary ${down.length ? "is-down" : ""}`}>
        <span className="status__icon" aria-hidden />
        <div>
          <h1>{down.length > 1 ? `${down.length} of ${all.length} services aren't working` : down.length ? `${down[0].name} isn't working` : "All services are online"}</h1>
          {down.length ? <p>{down.length > 1 ? down.map((r) => r.name).join(", ") : down[0].why}</p> : null}
          <p className="muted">Checked {checked} UTC · updates every minute</p>
        </div>
      </div>

      {groups.map((g) => (
        <section key={g.title} className="status__group">
          <h2>{g.title}</h2>
          {g.results.map((r) => (
            <Row key={r.name} up={!r.why} name={r.name} says={r.why ?? (r.ms ? `${r.ms} ms` : "Online")} />
          ))}
        </section>
      ))}
      {state?.recent.length ? (
        <section className="status__group">
          <h2>Recent problems</h2>
          {state.recent.map((p) => (
            <div key={p.name + p.from} className="status__row status__row--past">
              <strong>{p.name}</strong>
              <span className="muted">
                {when(p.from)} UTC, about {lasted(p.to - p.from)}
              </span>
              <p className="muted">{p.why}</p>
            </div>
          ))}
        </section>
      ) : null}
      {people || gb !== null ? (
        <section className="status__group">
          <h2>Storage</h2>
          {people ? <Row up={!people.why} name={DATABASE} says={people.why ?? (size ? `${mb(size.used / 1e6)} of ${mb(size.max / 1e6)} MB used` : "Online")} /> : null}
          {size ? <Left part={1 - size.used / size.max} note="Lists, history and sign-ins." /> : null}
          {gb !== null ? (
            <>
              <Row up={gb < FREE_GB} name="Pictures and saved pages" says={`${mb(gb)} of ${FREE_GB} GB used`} />
              <Left part={1 - gb / FREE_GB} note={`${mb(Math.max(0, FREE_GB - gb))} GB left. Counted once an hour.`} />
            </>
          ) : null}
        </section>
      ) : null}
      {proxy ? (
        <section className="status__group">
          <h2>Paid proxy</h2>
          {proxy === "unknown" ? (
            <Row up={false} name="Data left" says="No answer" />
          ) : (
            <>
              <Row
                up={!proxyDone(proxy)}
                name={proxyDone(proxy) ? "Done for today" : `${mb(proxy.limit - proxy.used)} MB left today`}
                says={`${mb(proxy.used)} of ${mb(proxy.limit)} MB used`}
              />
              <Left
                part={1 - proxy.used / proxy.limit}
                note={proxyDone(proxy) ? "New Atsumaru pages wait until 00:00 UTC. The last 5 MB are kept for chapter lists." : "Starts again at 00:00 UTC."}
              />
              {proxy.total === null ? (
                <Row up name="Left in total" says="Not entered yet (admin page)" />
              ) : (
                <Row up={proxy.total > 0} name={`${mb(Math.max(0, proxy.total))} MB left in total`} says={proxy.total > 0 ? `About ${Math.max(1, Math.floor(proxy.total / proxy.limit))} days at the daily limit` : "Empty"} />
              )}
            </>
          )}
        </section>
      ) : null}
      {/* TMDB's API terms ask for this sentence somewhere on the site: keep it. */}
      <p className="status__legal">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </div>
  );
}
