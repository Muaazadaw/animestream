// Deadline helpers for third-party calls made while a page renders.
//
// Some sources (manga scrapers especially) occasionally stall for minutes. A
// page must not wait that long: the static build gives each page 60 seconds,
// and a visitor shouldn't wait either. `orFallback` resolves with a sensible
// empty value instead, so the rest of the page still renders.

/** Resolve with `fallback` if `p` rejects or takes longer than `ms`. */
export function orFallback<T>(p: Promise<T>, ms: number, fallback: T, label?: string): Promise<T> {
  return new Promise<T>((resolve) => {
    let done = false;
    const finish = (value: T, why?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (why && label) console.warn(`[timeout] ${label}: ${why} after ${ms}ms`);
      resolve(value);
    };
    const timer = setTimeout(() => finish(fallback, "no answer"), ms);
    p.then(
      (value) => finish(value),
      (error) => finish(fallback, String(error).slice(0, 120)),
    );
  });
}

/** `promise`, or a rejection ("<label> timed out after <ms>ms") if it takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * `promise`'s answer, or `null` if it rejects or takes longer than `ms`. Used where a page
 * would rather render a fallback quickly than keep a visitor waiting on a busy upstream.
 */
export function raceTimeout<T>(promise: Promise<T>, ms: number, label?: string): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    let done = false;
    const finish = (value: T | null, why?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (why && label) console.warn(`[timeout] ${label}: ${why} after ${ms}ms`);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null, "no answer"), ms);
    promise.then(
      (value) => finish(value),
      (error) => finish(null, String(error).slice(0, 120)),
    );
  });
}
