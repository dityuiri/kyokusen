"""キョクセン: rank songs inside each group, then put the groups against each other."""
import hashlib
import json
import os
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import scan

HERE = Path(__file__).parent
DATA = Path(os.environ.get("KYOKUSEN_DATA", HERE.parent / "data"))
MEDIA = DATA / "media"
MEDIA.mkdir(parents=True, exist_ok=True)
COLORS = ["#e91e63", "#3f51b5", "#009688", "#ff9800", "#9c27b0", "#03a9f4", "#f44336", "#8bc34a", "#795548", "#607d8b"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS groups (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT, icon_url TEXT,
  apple TEXT NOT NULL DEFAULT '[]', page TEXT, scanned TEXT);
CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL REFERENCES groups(slug) ON DELETE CASCADE,
  title TEXT NOT NULL, release TEXT NOT NULL, type TEXT NOT NULL, date TEXT NOT NULL, jacket TEXT, preview TEXT);
CREATE INDEX IF NOT EXISTS songs_slug ON songs(slug);
CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
"""


def connect():
    db = sqlite3.connect(DATA / "kyokusen.db", timeout=20)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return closing(db)


with connect() as db:
    new = not db.execute("SELECT 1 FROM sqlite_master WHERE name = 'groups'").fetchone()
    db.executescript(SCHEMA)
    if new:
        for g in json.loads((HERE / "seed.json").read_text()):
            db.execute("INSERT INTO groups (slug, name, color, icon_url, apple, page) VALUES (?,?,?,?,?,?)",
                       (g["slug"], g["name"], g["color"], f"https://pbs.twimg.com/profile_images/{g['icon']}_400x400.jpg", json.dumps(g["apple"]), g["page"]))
    db.commit()

app = FastAPI(title="キョクセン", docs_url=None, redoc_url=None, openapi_url=None)
# There is no login, so only this computer may talk to it, and only from its own page.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])


@app.middleware("http")
async def same_origin(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD") and origin and urlsplit(origin).netloc != request.headers.get("host"):
        return JSONResponse({"error": "origin"}, 403)
    response = await call_next(request)
    if not request.url.path.startswith("/media/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.exception_handler(scan.ScanError)
def scan_failed(_, e):
    return JSONResponse({"error": e.code}, 400)


def group_or_404(db, slug):
    g = db.execute("SELECT * FROM groups WHERE slug = ?", (slug,)).fetchone()
    if not g:
        raise scan.ScanError("no_group")
    return g


def moved_ids(gone, songs):
    """{old id: new id} for songs that came back under another id (same title, same day if possible)."""
    out = {}
    for old in gone:
        same = [s for s in songs if scan.norm(s["t"]) == scan.norm(old["title"])]
        if same:
            out[old["id"]] = min(same, key=lambda s: (s["d"] != old["date"], s["d"]))["id"]
    return out


def rename_ids(value, ids):
    """The saved state with song ids replaced, wherever they are used (rankings, VS picks, choices)."""
    if isinstance(value, dict):
        return {ids.get(k, k): rename_ids(v, ids) for k, v in value.items()}
    if isinstance(value, list):
        return [rename_ids(v, ids) for v in value]
    return ids.get(value, value) if isinstance(value, str) else value


def store(slug, found):
    """Save a finished fetch. Everything slow has happened already."""
    jackets = scan.save_pictures([s["art"] for s in found["songs"] if s["art"]], MEDIA, 480)
    with connect() as db:
        g = group_or_404(db, slug)
        fresh = {s["id"] for s in found["songs"]}
        gone = [r for r in db.execute("SELECT * FROM songs WHERE slug = ?", (slug,)) if r["id"] not in fresh]
        icon = g["icon"] or scan.save_picture(g["icon_url"] or found["picture"], MEDIA, 200) or next((j for j in jackets.values() if j), None)
        db.execute("UPDATE groups SET apple = ?, icon = ?, scanned = ? WHERE slug = ?", (json.dumps(found["apple"]), icon, date.today().isoformat(), slug))
        for s in found["songs"]:
            db.execute("""INSERT INTO songs VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, release = excluded.release,
                          type = excluded.type, date = excluded.date, jacket = COALESCE(excluded.jacket, jacket), preview = excluded.preview""",
                       (s["id"], slug, s["t"], s["rel"], s["type"], s["d"], jackets.get(s["art"]), s["p"]))
        row = db.execute("SELECT json FROM state").fetchone()
        ids = moved_ids(gone, found["songs"])
        if row and ids:
            db.execute("UPDATE state SET json = ?", (json.dumps(rename_ids(json.loads(row["json"]), ids), ensure_ascii=False),))
        # A song that vanished for good stays, so a ranking never loses an entry by itself.
        db.executemany("DELETE FROM songs WHERE id = ?", [(i,) for i in ids])
        db.commit()


class Link(BaseModel):
    link: str = Field(max_length=500)


class GroupEdit(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")


class State(BaseModel):
    state: dict[str, Any]


@app.get("/api/data")
def data():
    with connect() as db:
        groups = db.execute("SELECT * FROM groups ORDER BY rowid").fetchall()
        songs = db.execute("SELECT * FROM songs ORDER BY date, id").fetchall()
        row = db.execute("SELECT json FROM state").fetchone()
    return dict(
        groups=[dict(slug=g["slug"], name=g["name"], color=g["color"], img=g["icon"], scanned=g["scanned"]) for g in groups],
        songs=[dict(id=s["id"], g=s["slug"], t=s["title"], rel=s["release"], type=s["type"], d=s["date"], j=s["jacket"], p=s["preview"]) for s in songs],
        state=json.loads(row["json"]) if row else None)


@app.put("/api/state")
def put_state(body: State):
    with connect() as db:
        db.execute("INSERT INTO state VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json", (json.dumps(body.state, ensure_ascii=False),))
        db.commit()
    return {"ok": True}


@app.post("/api/groups")
def add_group(body: Link):
    page, apple_id = scan.parse_link(body.link)
    found = scan.fetch(page, [apple_id] if apple_id else [])
    with connect() as db:
        rows = db.execute("SELECT apple, page FROM groups").fetchall()
        if any((page and r["page"] == page) or set(json.loads(r["apple"])) & set(found["apple"]) for r in rows):
            raise scan.ScanError("already")
        slug = f"a{found['apple'][0]}" if found["apple"] else "t" + hashlib.sha1(page.encode()).hexdigest()[:12]
        db.execute("INSERT INTO groups (slug, name, color, apple, page) VALUES (?,?,?,?,?)",
                   (slug, found["name"] or page, COLORS[len(rows) % len(COLORS)], json.dumps(found["apple"]), page))
        db.commit()
    store(slug, found)
    return {"slug": slug}


@app.post("/api/groups/{slug}/scan")
def scan_group(slug: str):
    with connect() as db:
        g = group_or_404(db, slug)
    store(slug, scan.fetch(g["page"], json.loads(g["apple"])))
    return {"ok": True}


@app.post("/api/groups/{slug}/links")
def add_page(slug: str, body: Link):
    """Another artist page of the same group: Apple Music sometimes splits one act in two."""
    page, apple_id = scan.parse_link(body.link)
    if page:
        apple_id = scan.tunecore(page)[3]
    with connect() as db:
        g = group_or_404(db, slug)
        if page and not g["page"]:
            db.execute("UPDATE groups SET page = ? WHERE slug = ?", (page, slug))
        elif not apple_id:
            raise scan.ScanError("no_songs")
        elif any(apple_id in json.loads(r["apple"]) for r in db.execute("SELECT apple FROM groups")):
            raise scan.ScanError("already_page")
        ids = json.loads(g["apple"])
        found = scan.fetch(page if page and not g["page"] else g["page"], ids + [apple_id] if apple_id and apple_id not in ids else ids)
        db.commit()
    store(slug, found)
    return {"ok": True}


@app.put("/api/groups/{slug}")
def edit_group(slug: str, body: GroupEdit):
    with connect() as db:
        group_or_404(db, slug)
        db.execute("UPDATE groups SET name = ?, color = ? WHERE slug = ?", (body.name.strip() or slug, body.color, slug))
        db.commit()
    return {"ok": True}


@app.delete("/api/groups/{slug}")
def delete_group(slug: str):
    with connect() as db:
        group_or_404(db, slug)
        db.execute("DELETE FROM groups WHERE slug = ?", (slug,))
        db.commit()
    return {"ok": True}


@app.get("/")
def index():
    return FileResponse(HERE / "static" / "index.html")


app.mount("/media", StaticFiles(directory=MEDIA), name="media")
app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
