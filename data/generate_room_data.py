"""Generate bedroom/kitchen/livingroom/office CSVs with in, out, duration (minutes).

All 400 visits sit on one timeline for one person, so no two visits overlap,
across any of the four rooms.
"""
import csv
import random
from datetime import datetime, timedelta
from pathlib import Path

random.seed(42)
OUT_DIR = Path(__file__).parent
FMT = "%Y-%m-%d %H:%M"
START = datetime(2026, 10, 1)
RECORDS = 100
GAP = (1, 30)  # minutes between leaving one room and entering the next
MAX_PER_DAY = 6  # most times one room can be entered in a single day

# room: (earliest entry hour, latest entry hour, min duration, max duration)
ROOMS = {
    "bedroom": (0, 23, 20, 540),
    "kitchen": (6, 21, 5, 90),
    "livingroom": (0, 23, 1, 4),  # under 5 min, plus one long visit (below)
    "office": (7, 18, 30, 240),
}

# 1. Pick each visit's room and duration.
visits = []
for room, (_, _, dmin, dmax) in ROOMS.items():
    durations = [random.randint(dmin, dmax) for _ in range(RECORDS)]
    if room == "livingroom":
        durations[random.randrange(RECORDS)] = random.randint(16, 20)
    visits += [(room, d) for d in durations]
random.shuffle(visits)

# 2. Lay the visits end to end, waiting for a room's entry hours if needed.
rows = {room: [] for room in ROOMS}
per_day = {}  # (room, date) -> visits entered that day
cursor = START
for room, dur in visits:
    h0, h1 = ROOMS[room][:2]
    t_in = cursor + timedelta(minutes=random.randint(*GAP))
    if not h0 <= t_in.hour <= h1:
        day = t_in.date() if t_in.hour < h0 else t_in.date() + timedelta(days=1)
        t_in = datetime.combine(day, datetime.min.time()) + timedelta(
            hours=h0, minutes=random.randrange(60))
    # Room already entered MAX_PER_DAY times today: wait for its next day.
    while per_day.get((room, t_in.date()), 0) >= MAX_PER_DAY:
        t_in = datetime.combine(t_in.date() + timedelta(days=1),
                                datetime.min.time()) + timedelta(
            hours=h0, minutes=random.randrange(60))
    per_day[(room, t_in.date())] = per_day.get((room, t_in.date()), 0) + 1
    t_out = t_in + timedelta(minutes=dur)
    rows[room].append((t_in, t_out, dur))
    cursor = t_out

# 3. Write one CSV per room.
for room, room_rows in rows.items():
    with open(OUT_DIR / f"{room}.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["in", "out", "duration"])
        for t_in, t_out, dur in room_rows:
            w.writerow([t_in.strftime(FMT), t_out.strftime(FMT), dur])
    print(f"{room}.csv: {len(room_rows)} records")
print(f"span: {START.strftime(FMT)} to {cursor.strftime(FMT)}")
