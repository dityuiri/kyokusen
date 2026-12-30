# キョクセン (Kyokusen)

曲選 (picking songs) + 曲戦 (song battle). Rank a year's songs inside each group (1, 2, 3...), put the groups
against each other in VS, and save the result as images (up to 60 songs, on one image or split over up to four).

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
./run.sh                      # http://localhost:8720
```

The first time, press 「曲を取得」. Later, 「曲を更新」 picks up new releases and keeps your rankings.
If a group is missing songs, press the pencil next to its name and paste the link to its other artist page.

## How it works

- **Songs** come from the Apple Music catalogue, plus the group's TuneCore page for anything Apple does not list
  (`app/scan.py`). The starting groups are in `app/seed.json`; add others in the app with a TuneCore or Apple Music artist link.
- **Left out by default:** instrumentals, remixes, other versions, repeats, soundtracks, TV sizes and doubled MVs
  (`markAuto` in `app/static/app.js`). Any of them can be added back, for the group's ranking only or for VS too.
- **VS** keeps each group's own order, so it only asks about songs from different groups, and never what earlier picks already settle.
- **Years** each have their own ranking. 「全期間」 has one as well.
- Everything is saved in `data/` (SQLite and jackets), which git ignores. Back up that folder to keep your rankings.

There is no login: the server only answers this computer. Add one before putting it online.

## Tests

```bash
.venv/bin/python -m unittest discover tests
```

`docs/mock.html` is the design mock the app was built from. Its data file is not in git.
