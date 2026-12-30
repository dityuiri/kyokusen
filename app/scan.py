"""Song lists and jackets from the web.

Two sources are merged: the Apple Music catalogue (complete, marks instrumentals,
has previews) and the TuneCore artist page (catches songs Apple does not list).
"""
import hashlib
import io
import json
import re
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, unquote

from PIL import Image

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36"}
APPLE = "https://itunes.apple.com/lookup?country=JP&lang=ja_jp&limit=200&id="


class ScanError(Exception):
    """Something the user can act on; `code` picks the message in app.js."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def get(url):
    for wait in (4, 10, None):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise ScanError("not_found")
            if e.code not in (403, 429, 503) or wait is None:
                raise ScanError("unreachable")
        except OSError:
            if wait is None:
                raise ScanError("unreachable")
        time.sleep(wait)


def parse_link(link):
    """(TuneCore page, Apple artist id) from a pasted artist link; one of them is None."""
    link = link.strip()
    if m := re.match(r"https?://(?:www\.)?tunecore\.co\.jp/artists/?\?(?:.*&)?id=(\d+)", link):
        return "?id=" + m[1], None
    if m := re.match(r"https?://(?:www\.)?tunecore\.co\.jp/artists/([^/?#]+)", link):
        return unquote(m[1]), None
    if m := re.match(r"https?://music\.apple\.com/(?:[a-z]{2}/)?artist/(?:[^/?#]+/)?(\d+)", link):
        return None, int(m[1])
    raise ScanError("bad_link")


def norm(title):
    title = unicodedata.normalize("NFKC", title or "").lower()
    return re.sub(r"[\s!?・,、。.'’\"~〜～\-_/()\[\]【】☆★♡♥♪]", "", title)


def tunecore(page):
    """(artist name, picture, songs, Apple artist id) of a TuneCore artist page."""
    path = page if page.startswith("?") else "/" + quote(page, safe="")
    html = get("https://www.tunecore.co.jp/artists" + path).decode()
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    artist = json.loads(m[1])["props"]["pageProps"].get("artist") if m else None
    if not artist:
        raise ScanError("not_found")

    def picture(img):
        return next((img[k]["url"] for k in ("large", "medium", "original", "small")
                     if isinstance((img or {}).get(k), dict) and img[k].get("url")), None)

    songs = []
    for r in artist.get("releases") or []:
        date = (r.get("releaseDate") or r.get("streetDate") or "")[:10]
        art = picture(r.get("image") or r.get("jacket") or r.get("jacketImage"))
        for s in r.get("songs") or []:
            if date and s.get("nameJa"):
                songs.append(dict(id=f"t{s['id']}", t=s["nameJa"], rel=r.get("nameJa") or "", type=r.get("type") or "", d=date, art=art, p=None))
    m = re.search(r"music\.apple\.com/[^\"\s]*?/artist/(?:[^/\"\s]*/)?(\d+)", json.dumps(artist))
    return artist.get("nameJa") or artist.get("nameEn"), picture(artist.get("mainImage") or artist.get("image")), songs, int(m[1]) if m else None


def apple(ids):
    """(artist name, songs) for Apple Music artist ids."""
    name, songs = None, []
    for i in ids:
        res = json.loads(get(f"{APPLE}{i}&entity=album"))["results"]
        name = name or next((r["artistName"] for r in res if r["wrapperType"] == "artist"), None)
        albums = [str(r["collectionId"]) for r in res if r["wrapperType"] == "collection"]
        for k in range(0, len(albums), 20):
            for t in json.loads(get(f"{APPLE}{','.join(albums[k:k + 20])}&entity=song"))["results"]:
                if t.get("kind") == "song" and t.get("releaseDate"):
                    songs.append(dict(id=str(t["trackId"]), t=t["trackName"], rel=t["collectionName"], type="song", d=t["releaseDate"][:10],
                                      art=t["artworkUrl100"].replace("100x100bb", "600x600bb"), p=t.get("previewUrl")))
    return name, songs


def fetch(page, apple_ids):
    """Everything known about a group: dict(name, picture, apple, songs)."""
    name = picture = found = None
    tc = []
    if page:
        name, picture, tc, found = tunecore(page)
    ids = apple_ids or ([found] if found else [])
    apple_name, songs = apple(ids)
    have = {norm(s["t"]) for s in songs}
    songs += [s for s in tc if norm(s["t"]) not in have]
    if not songs:
        raise ScanError("no_songs")
    return dict(name=name or apple_name, picture=picture, apple=ids, songs=list({s["id"]: s for s in songs}.values()))


def save_picture(url, folder: Path, size):
    """Download once as WebP. Returns the file name, or None when it can't be read."""
    if not url:
        return None
    # Signed addresses change on every scan; the part before "?" does not.
    name = hashlib.sha1(url.split("?")[0].encode()).hexdigest() + ".webp"
    if not (folder / name).exists():
        try:
            im = Image.open(io.BytesIO(get(url))).convert("RGBA")
        except (ScanError, OSError):
            return None
        flat = Image.new("RGB", im.size, "#fff")
        flat.paste(im, mask=im.getchannel("A"))
        flat.thumbnail((size, size))
        tmp = folder / (name + ".tmp")
        flat.save(tmp, "WEBP", quality=80)
        tmp.replace(folder / name)
    return name


def save_pictures(urls, folder, size):
    with ThreadPoolExecutor(6) as ex:
        urls = list(set(urls))
        return dict(zip(urls, ex.map(lambda u: save_picture(u, folder, size), urls)))
