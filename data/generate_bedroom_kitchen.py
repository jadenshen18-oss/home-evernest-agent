"""Regenerate bedroom.csv and kitchen.csv: 100 visits each, Nov 1-14, 2026.

Rules (per day; a visit counts on the day it starts):
  Nov 1-12, random, every visit starts and ends that day:
    bedroom: 3-10 visits, 8-10 hours in total (any time of day)
    kitchen: 6-15 visits, 1-3 hours in total (between 06:00 and 22:00)
  Nov 13-14 (the last two days), a fixed schedule (FIXED below):
    bedroom: 2 visits, 15 hours in total
    kitchen: 2 visits, 1 hour in total
    The office takes most of Nov 13's daytime, so that night's sleep starts at 22:10 on
    Nov 13 and ends the next morning (it counts as a Nov 13 visit).
One person: no visit overlaps another visit in any room, including the existing
livingroom.csv and office.csv, and there is at least 1 minute between visits.

    python data/generate_bedroom_kitchen.py
"""
import csv
import random
from datetime import datetime, timedelta
from pathlib import Path

DATA = Path(__file__).resolve().parent
START = datetime(2026, 11, 1)
DAYS = 12          # Nov 1-12 are random; Nov 13-14 are FIXED
RECORDS = 100
# The last two days: (room, in, out), fitted around that day's office and living room visits.
FIXED = [
    ("bedroom", "2026-11-13 00:05", "2026-11-13 07:40"),   # 455 min
    ("bedroom", "2026-11-13 22:10", "2026-11-14 05:35"),   # 445 min  -> Nov 13: 900 min = 15 h
    ("kitchen", "2026-11-13 10:00", "2026-11-13 10:30"),   #  30 min
    ("kitchen", "2026-11-13 21:20", "2026-11-13 21:50"),   #  30 min  -> Nov 13: 60 min = 1 h
    ("bedroom", "2026-11-14 05:45", "2026-11-14 12:00"),   # 375 min
    ("bedroom", "2026-11-14 13:30", "2026-11-14 22:15"),   # 525 min  -> Nov 14: 900 min = 15 h
    ("kitchen", "2026-11-14 12:10", "2026-11-14 12:40"),   #  30 min
    ("kitchen", "2026-11-14 12:55", "2026-11-14 13:25"),   #  30 min  -> Nov 14: 60 min = 1 h
]
RULES = {  # room: (min visits/day, max visits/day, min minutes/day, max minutes/day, min visit, earliest, latest)
    "bedroom": (3, 10, 8 * 60, 10 * 60, 15, 0, 24 * 60),
    "kitchen": (6, 15, 1 * 60, 3 * 60, 3, 6 * 60, 22 * 60),
}
FMT = "%Y-%m-%d %H:%M"
random.seed(2026)


def counts_per_day(lo, hi, total):
    """DAYS numbers between lo and hi that add up to total."""
    c = [lo] * DAYS
    while sum(c) < total:
        i = random.randrange(DAYS)
        if c[i] < hi:
            c[i] += 1
    return c


def split(total, n, smallest):
    """n random whole-minute durations, each >= smallest, adding up to total."""
    cuts = sorted(random.sample(range(1, total - n * smallest + n), n - 1))
    parts = [b - a for a, b in zip([0] + cuts, cuts + [total - n * smallest + n])]
    return [p - 1 + smallest for p in parts]


def busy_from(name):
    """(start, end) minute pairs per day index for an existing room's visits."""
    busy = {d: [] for d in range(DAYS)}
    for r in csv.DictReader(open(DATA / f"{name}.csv")):
        a, b = datetime.strptime(r["in"], FMT), datetime.strptime(r["out"], FMT)
        for d in range(DAYS):
            day0 = START + timedelta(days=d)
            s, e = (a - day0).total_seconds() / 60, (b - day0).total_seconds() / 60
            if e > 0 and s < 24 * 60:
                busy[d].append((max(0, int(s)), min(24 * 60, int(e))))
    return busy


def place(busy, dur, lo, hi, tries=5000):
    """A start minute so [start, start+dur] fits in [lo, hi] with a 1-minute gap to everything busy."""
    for _ in range(tries):
        s = random.randint(lo, hi - dur)
        if all(s + dur + 1 <= a or s >= b + 1 for a, b in busy):
            return s
    return None


def generate():
    busy = busy_from("livingroom")
    for d, iv in busy_from("office").items():
        busy[d] += iv
    # The random days make up whatever the fixed last two days leave of the 100 visits.
    plan = {room: (counts_per_day(r[0], r[1], RECORDS - sum(f[0] == room for f in FIXED)), r)
            for room, r in RULES.items()}
    out = {room: [] for room in RULES}
    for d in range(DAYS):
        day0 = START + timedelta(days=d)
        visits = []
        for room, (counts, (_, _, tmin, tmax, smallest, lo, hi)) in plan.items():
            n = counts[d]
            total = random.randint(max(tmin, n * smallest), tmax)
            visits += [(room, m, lo, hi) for m in split(total, n, smallest)]
        visits.sort(key=lambda v: -v[1])           # longest first: they need the biggest gaps
        for room, dur, lo, hi in visits:
            s = place(busy[d], dur, lo, hi)
            if s is None:
                return None                         # didn't fit: try again with other random choices
            busy[d].append((s, s + dur))
            out[room].append((day0 + timedelta(minutes=s), dur))
    return out


if __name__ == "__main__":
    for attempt in range(200):
        result = generate()
        if result:
            break
    else:
        raise SystemExit("could not fit the visits; loosen the rules")
    for room, a, b in FIXED:
        t = datetime.strptime(a, FMT)
        result[room].append((t, int((datetime.strptime(b, FMT) - t).total_seconds() // 60)))
    for room, rows in result.items():
        rows.sort()
        with open(DATA / f"{room}.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["in", "out", "duration"])
            for t, dur in rows:
                w.writerow([t.strftime(FMT), (t + timedelta(minutes=dur)).strftime(FMT), dur])
        print(f"wrote {room}.csv: {len(rows)} visits")
