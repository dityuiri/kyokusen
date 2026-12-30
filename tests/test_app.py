"""Run: .venv/bin/python -m unittest discover tests   (no network)"""
import os
import tempfile
import unittest
from unittest import mock

os.environ["KYOKUSEN_DATA"] = tempfile.mkdtemp()

from fastapi.testclient import TestClient  # noqa: E402

from app import main, scan  # noqa: E402

client = TestClient(main.app, base_url="http://localhost")


def song(i, title, day="2026-01-01"):
    return dict(id=i, t=title, rel=title, type="song", d=day, art=None, p=None)


def found(*songs, apple=(1,)):
    return dict(name="テスト", picture=None, apple=list(apple), songs=list(songs))


class Links(unittest.TestCase):
    def test_links(self):
        for link, want in {
            "https://www.tunecore.co.jp/artists/HBN_187?lang=en": ("HBN_187", None),
            "https://www.tunecore.co.jp/artists/UtaGe%21": ("UtaGe!", None),
            "https://www.tunecore.co.jp/artists?id=1078390": ("?id=1078390", None),
            "https://www.tunecore.co.jp/artists?lang=en&id=1078390": ("?id=1078390", None),
            "https://music.apple.com/jp/artist/hibana/1773244852": (None, 1773244852),
            "https://music.apple.com/jp/artist/1773244852": (None, 1773244852),
        }.items():
            self.assertEqual(scan.parse_link(link), want)
        for link in ("HBN_187", "http://localhost/artists/x", "https://evil.example/https://www.tunecore.co.jp/artists/x"):
            with self.assertRaises(scan.ScanError):
                scan.parse_link(link)


class Api(unittest.TestCase):
    def test_seed_has_14_groups(self):
        self.assertGreaterEqual(len(client.get("/api/data").json()["groups"]), 14)

    def test_only_this_computer(self):
        self.assertEqual(client.get("/api/data", headers={"host": "evil.example"}).status_code, 400)
        r = client.put("/api/state", json={"state": {}}, headers={"origin": "https://evil.example"})
        self.assertEqual(r.status_code, 403)

    def test_add_scan_rename_delete(self):
        with mock.patch.object(scan, "fetch", return_value=found(song("t1", "快晴"), song("t2", "消えた曲"), apple=(99,))):
            slug = client.post("/api/groups", json={"link": "https://music.apple.com/jp/artist/x/99"}).json()["slug"]
            again = client.post("/api/groups", json={"link": "https://music.apple.com/jp/artist/x/99"})
            self.assertEqual(again.json(), {"error": "already"})
        client.put("/api/state", json={"state": {"by": {"2026": {"rank": {slug: ["t2", "t1"]}, "vs": {"answers": [["t1", "5"]]}}}, "over": {"t1": "in"}}})
        # The same song comes back under a new id: the ranking follows it. The vanished one is kept.
        with mock.patch.object(scan, "fetch", return_value=found(song("77", "快晴"), apple=(99,))):
            self.assertEqual(client.post(f"/api/groups/{slug}/scan").status_code, 200)
        d = client.get("/api/data").json()
        self.assertEqual(sorted(s["id"] for s in d["songs"] if s["g"] == slug), ["77", "t2"])
        self.assertEqual(d["state"]["by"]["2026"], {"rank": {slug: ["t2", "77"]}, "vs": {"answers": [["77", "5"]]}})
        self.assertEqual(d["state"]["over"], {"77": "in"})
        # A failed scan changes nothing.
        with mock.patch.object(scan, "fetch", side_effect=scan.ScanError("unreachable")):
            self.assertEqual(client.post(f"/api/groups/{slug}/scan").status_code, 400)
        self.assertEqual(len(client.get("/api/data").json()["songs"]), len(d["songs"]))
        self.assertEqual(client.put(f"/api/groups/{slug}", json={"name": "新", "color": "red"}).status_code, 422)
        self.assertEqual(client.put(f"/api/groups/{slug}", json={"name": "新", "color": "#112233"}).status_code, 200)
        # A second artist page adds its songs and is remembered; the same page twice is refused.
        with mock.patch.object(scan, "fetch", return_value=found(song("77", "快晴"), song("88", "別ページの曲"), apple=(99, 100))) as f:
            link = {"link": "https://music.apple.com/jp/artist/x/100"}
            self.assertEqual(client.post(f"/api/groups/{slug}/links", json=link).status_code, 200)
            f.assert_called_once_with(None, [99, 100])
            self.assertEqual(client.post(f"/api/groups/{slug}/links", json=link).json(), {"error": "already_page"})
        client.delete(f"/api/groups/{slug}")
        self.assertFalse([s for s in client.get("/api/data").json()["songs"] if s["g"] == slug])


if __name__ == "__main__":
    unittest.main()
