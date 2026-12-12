"""Light-novel sources for Mayoi, served over a small HTTP API.

Wraps lightnovel-crawler (https://github.com/lncrawl/lightnovel-crawler, GPL-3.0-or-later) as a separate
service: the Worker calls it, so none of its code is part of the site. Search, novel details, chapter list and
chapter text are asked of a source's own crawler; nothing is stored.

  POST /search   { query, limit? }        -> { results: [{ title, url, info, source }] }
  POST /novel    { url }                  -> { title, cover, author, synopsis, tags, chapters: [{ id, title, url }] }
  POST /chapter  { url, novel }           -> { title, paragraphs: [string] }
  GET  /                                  -> { ok: true }
Every POST needs the x-proxy-key header (NOVELS_KEY). Only hosts lncrawl has a crawler for are fetched.
"""

import hmac
import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

KEY = os.environ.get("NOVELS_KEY", "")
# Sources searched, by host. Kept short: every search asks all of them at once, and a slow one costs time.
# Sources that answered a search when tried (a source that is down or behind a challenge just adds nothing).
DEFAULT_HOSTS = "royalroad.com,webnovel.com,freewebnovel.com,novelfull.com,readnovelfull.com,novelfire.net,novelbuddy.com,lightnovelpub.org"
SEARCH_HOSTS = [h.strip() for h in os.environ.get("NOVELS_SEARCH_HOSTS", DEFAULT_HOSTS).split(",") if h.strip()]
SEARCH_TIMEOUT = float(os.environ.get("NOVELS_SEARCH_TIMEOUT", "12"))

_ready = threading.Lock()
_booted = False
_cache: dict = {}  # key -> (expires, value); novels and chapters are asked for again and again
CACHE_MAX = 300


def boot():
    """Starts lncrawl's source index (no database, no accounts)."""
    global _booted
    with _ready:
        if _booted:
            return
        from lncrawl.context import ctx

        ctx.logger.setup(None)
        ctx.config.load(None)
        ctx.config.crawler.generic_fallback = False  # never guess at a site lncrawl has no crawler for
        ctx.sources.load(False)
        _booted = True


def remembered(key, ttl, make):
    hit = _cache.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    value = make()
    if len(_cache) >= CACHE_MAX:
        _cache.pop(next(iter(_cache)))
    _cache[key] = (time.time() + ttl, value)
    return value


def crawler_for(url):
    from lncrawl.context import ctx

    if urlsplit(url).scheme != "https":
        raise ValueError("https only")
    return ctx.sources.init_crawler(url, timeout=20)


def search_source(host, query):
    crawler = crawler_for(f"https://{host}/")
    try:
        out = []
        for item in crawler.search(query):
            r = dict(item) if not hasattr(item, "get_original") else item.get_original()
            if r.get("url") and r.get("title"):
                out.append({"title": str(r["title"]).strip(), "url": str(r["url"]), "info": str(r.get("info") or "").strip(), "source": host})
            if len(out) >= 8:
                break
        return out
    finally:
        crawler.close()


def search(query, limit):
    boot()
    hosts = SEARCH_HOSTS
    if not hosts:
        return []
    results, seen = [], set()
    pool = ThreadPoolExecutor(max_workers=min(8, len(hosts)))
    futures = [pool.submit(search_source, h, query) for h in hosts]
    try:
        for f in as_completed(futures, timeout=SEARCH_TIMEOUT):
            try:
                for r in f.result():
                    key = re.sub(r"\W+", "", r["title"].lower())
                    if key not in seen:
                        seen.add(key)
                        results.append(r)
            except Exception:
                pass
    except Exception:
        pass  # sources that hadn't answered in time are left out
    pool.shutdown(wait=False, cancel_futures=True)
    return results[:limit]


def novel(url):
    boot()
    from lncrawl.core import Novel

    def make():
        crawler = crawler_for(url)
        try:
            n = Novel(url=url)
            crawler.read_novel(n)
            return {
                "title": str(n.title or "").strip(),
                "cover": str(n.cover_url or "") or None,
                "author": str(n.author or "").strip() or None,
                "synopsis": str(n.synopsis or "").strip() or None,
                "tags": [str(t) for t in (n.tags or [])][:20],
                "chapters": [{"id": int(c.id), "title": str(c.title or "").strip(), "url": str(c.url)} for c in n.chapters if c.url],
            }
        finally:
            crawler.close()

    return remembered(("novel", url), 900, make)


# Some sources serve curly quotes in a charset lncrawl reads wrongly: every one arrives as U+FFFD. The common cases
# are put back (an apostrophe inside a word, an opening or closing quote, a dash between spaces).
CHROME = {"translate to", "previous", "next", "prev", "report", "prev chapter", "next chapter"}


def tidy(paragraphs):
    out = []
    for t in paragraphs:
        t = re.sub(r"(?<=\w)�(?=\w)", "’", t)
        t = re.sub(r"(?<=\s)�(?=\S)|^�(?=\S)", "“", t)
        t = re.sub(r"(?<=\S)�(?=\s|$|[.,;:!?])", "”", t)
        t = re.sub(r"\s�\s", " — ", t).replace("�", "'")
        out.append(t)
    # Page controls the crawler's selector caught at either end.
    while out and out[0].lower() in CHROME:
        out.pop(0)
    while out and out[-1].lower() in CHROME:
        out.pop()
    return out


def chapter(url, novel_url):
    boot()
    from lncrawl.core import Chapter

    # The chapter is read by the crawler of its own host (a site can move its chapters to a sister domain, as
    # novelbuddy.com does to novelbuddy.me). Only hosts lncrawl has a crawler for are ever fetched: with no
    # generic fallback, an address it doesn't know is refused, so a caller can't point the service elsewhere.
    def make():
        crawler = crawler_for(url)
        try:
            c = Chapter(id=1, url=url)
            crawler.download_chapter(c)
            body = c.body or ""
        finally:
            crawler.close()
        # The body is HTML: paragraphs, with <br> as line breaks.
        parts = re.findall(r"<p[^>]*>(.*?)</p>", body, flags=re.S | re.I) or re.split(r"<br\s*/?>", body)
        text = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", p)).strip() for p in parts]
        text = [re.sub(r"&nbsp;", " ", re.sub(r"&amp;", "&", t)) for t in text if t]
        return {"title": str(c.title or "").strip() or None, "paragraphs": tidy(text)}

    return remembered(("chapter", url), 3600, make)


class Handler(BaseHTTPRequestHandler):
    def send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.send(200, {"ok": True, "service": "mayoi-novels", "booted": _booted})

    def do_POST(self):
        if not KEY or not hmac.compare_digest(self.headers.get("x-proxy-key", ""), KEY):
            return self.send(401, {"error": "Unauthorized"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            ask = json.loads(self.rfile.read(min(size, 20_000)) or b"{}")
            if self.path == "/search":
                q = str(ask.get("query", "")).strip()[:100]
                if len(q) < 2:
                    return self.send(400, {"error": "Query too short"})
                return self.send(200, {"results": search(q, min(int(ask.get("limit", 20)), 40))})
            if self.path == "/novel":
                return self.send(200, novel(str(ask.get("url", ""))))
            if self.path == "/chapter":
                return self.send(200, chapter(str(ask.get("url", "")), str(ask.get("novel", ""))))
            return self.send(404, {"error": "Not found"})
        except Exception as e:  # a source that is down or changed its pages
            return self.send(502, {"error": str(e)[:200]})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8190"))
    threading.Thread(target=boot, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
