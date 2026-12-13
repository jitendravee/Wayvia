"""Compile the public Delhi bus GTFS into local, date-aware trip patterns. No API key."""
import csv, gzip, hashlib, io, itertools, json, pathlib, urllib.request, zipfile
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[2] / 'data/local-transit'
URL = 'https://dts-backend.transportstack.in/api/dataset/otd/download-file?agency=delhi-buses&category=static_gtfs&filename=delhi_buses_static_gtfs_v1.zip'
ROOT.joinpath('raw').mkdir(parents=True, exist_ok=True)
raw = ROOT / 'raw/delhi-buses.zip'
if not raw.exists():
    request = urllib.request.Request(URL, headers={'User-Agent': 'WayviaLocalPilot/0.1 (https://wayvia.xyz)'})
    with urllib.request.urlopen(request, timeout=90) as response:
        data = response.read(50_000_001)
    if len(data) > 50_000_000: raise ValueError('Feed too large')
    if not zipfile.is_zipfile(io.BytesIO(data)): raise ValueError('Provider returned a non-ZIP response')
    raw.write_bytes(data)

def seconds(value):
    h, m, s = map(int, value.split(':'))
    return h * 3600 + m * 60 + s

with zipfile.ZipFile(raw) as z:
    def rows(name):
        return csv.DictReader(io.TextIOWrapper(z.open(name), encoding='utf-8-sig'))
    stops = {r['stop_id']: {'name': r['stop_name'], 'lat': float(r['stop_lat']), 'lon': float(r['stop_lon'])} for r in rows('stops.txt')}
    routes = {r['route_id']: r.get('route_short_name') or r.get('route_long_name') or r['route_id'] for r in rows('routes.txt')}
    trips = {r['trip_id']: r for r in rows('trips.txt')}
    calendar = list(rows('calendar.txt'))
    exceptions = list(rows('calendar_dates.txt')) if 'calendar_dates.txt' in z.namelist() else []
    patterns = {}
    seen = set()
    for trip_id, group in itertools.groupby(rows('stop_times.txt'), lambda r: r['trip_id']):
        if trip_id in seen: raise ValueError('Non-contiguous trip rows; sort GTFS stop_times by trip and sequence first')
        seen.add(trip_id)
        trip = trips.get(trip_id)
        if not trip: continue
        entries = sorted(group, key=lambda r: int(r['stop_sequence']))
        if len(entries) < 2: continue
        first = seconds(entries[0]['departure_time'])
        points = [(r['stop_id'], seconds(r['arrival_time']) - first, seconds(r['departure_time']) - first) for r in entries]
        if any(p[0] not in stops for p in points): continue
        key = (trip['route_id'], tuple(points), trip.get('trip_headsign', ''))
        pattern = patterns.setdefault(key, {'line': routes.get(trip['route_id'], trip['route_id']), 'headsign': trip.get('trip_headsign', ''), 'stops': points, 'departures': []})
        pattern['departures'].append([first, trip['service_id']])
    result = {'source': URL, 'publisher': 'Delhi Transport Corporation / DIMTS · Delhi Transport Stack', 'retrievedAt': datetime.fromtimestamp(raw.stat().st_mtime, timezone.utc).isoformat(), 'sha256': hashlib.sha256(raw.read_bytes()).hexdigest(), 'stops': stops, 'patterns': list(patterns.values()), 'calendar': calendar, 'exceptions': exceptions}
    for pattern in result['patterns']: pattern['departures'].sort()
    target = ROOT / 'delhi-buses.json.gz'
    temp = target.with_suffix('.tmp')
    with gzip.open(temp, 'wt', encoding='utf-8') as f: json.dump(result, f, separators=(',', ':'))
    temp.replace(target)
    print(f'Indexed {len(stops)} stops, {len(patterns)} patterns and {len(seen)} trips. Published schedule, not live predictions.')
