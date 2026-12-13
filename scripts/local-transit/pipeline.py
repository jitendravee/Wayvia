"""Versioned GTFS ingestion from the reviewed regional source manifest."""
import argparse, csv, gzip, hashlib, io, json, os, tempfile, zipfile
from pathlib import Path
from datetime import date, datetime, timezone
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/local-transit"
MANIFEST = ROOT / "data/transit/sources.json"
PARSER_VERSION = 3

def atomic_json(target, value, compressed=False):
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=target.parent, prefix=target.name + ".")
    os.close(fd)
    try:
        with (gzip.open if compressed else open)(temporary, "wt", encoding="utf-8") as out:
            json.dump(value, out, separators=(",", ":"))
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)

def seconds(value):
    if len(value.split(":")) != 3: raise ValueError("Invalid GTFS time")
    h, m, s = map(int, value.split(":"))
    if not 0 <= h <= 167 or not 0 <= m < 60 or not 0 <= s < 60: raise ValueError("Invalid GTFS time")
    return h * 3600 + m * 60 + s

def compile_feed(raw, source, as_of=None):
    as_of = as_of or date.today().strftime("%Y%m%d")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if sum(f.file_size for f in z.infolist()) > 600_000_000: raise ValueError("Expanded feed exceeds limit")
        names = {Path(n).name: n for n in z.namelist() if not n.endswith("/")}
        def rows(name, required=True):
            if name not in names:
                if required: raise ValueError("Missing " + name)
                return []
            with z.open(names[name]) as f: return list(csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")))
        if {a.get("agency_timezone") for a in rows("agency.txt")} - {"Asia/Kolkata", "Asia/Calcutta"}:
            raise ValueError("Unsupported timezone; configure a timezone-aware regional engine")
        stops = {}
        for r in rows("stops.txt"):
            if not r.get("stop_lat") or not r.get("stop_lon"): continue
            lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
            if not -90 <= lat <= 90 or not -180 <= lon <= 180: raise ValueError("Invalid coordinates")
            stops[r["stop_id"]] = {"name":r["stop_name"],"lat":lat,"lon":lon,"parent":r.get("parent_station",""),"platform":r.get("platform_code",""),"wheelchair":r.get("wheelchair_boarding","0"),"locationType":r.get("location_type","0")}
        if len(stops) < 2: raise ValueError("Fewer than two positioned stops")
        routes = {r["route_id"]: r for r in rows("routes.txt")}
        trips = {r["trip_id"]: r for r in rows("trips.txt")}
        calendar, exceptions = rows("calendar.txt",False), rows("calendar_dates.txt",False)
        known_services={c["service_id"] for c in calendar}|{e["service_id"] for e in exceptions}
        if any(t["service_id"] not in known_services for t in trips.values()): raise ValueError("Broken service calendar reference")
        dates = [c["end_date"] for c in calendar]+[e["date"] for e in exceptions if e["exception_type"]=="1"]
        starts = [c["start_date"] for c in calendar]+[e["date"] for e in exceptions if e["exception_type"]=="1"]
        if not dates or max(dates)<as_of: raise ValueError("Expired feed; previous version retained")
        times = {}
        for r in rows("stop_times.txt"):
            if r["trip_id"] not in trips or r["stop_id"] not in stops: raise ValueError("Broken trip/stop reference")
            if not r.get("arrival_time") or not r.get("departure_time"): raise ValueError("Untimed stops require interpolation review")
            times.setdefault(r["trip_id"],[]).append(r)
        frequencies={}
        for row in rows("frequencies.txt",False):
            if row["trip_id"] not in trips: raise ValueError("Broken frequency trip reference")
            headway=int(row["headway_secs"])
            if headway<=0: raise ValueError("Invalid frequency headway")
            start,end=seconds(row["start_time"]),seconds(row["end_time"])
            if end<=start: raise ValueError("Invalid frequency window")
            if row.get("exact_times","0")!="1": source={**source,"accuracy":"approximate-stop-times","note":"Frequency-based services include estimated departures; confirm operating service."}
            frequencies.setdefault(row["trip_id"],[]).extend(range(start,end,headway))
            if len(frequencies[row["trip_id"]])>2000: raise ValueError("Frequency expansion exceeds limit")
        patterns = {}
        for tid, entries in times.items():
            entries.sort(key=lambda r:int(r["stop_sequence"]))
            if len(entries)<2: continue
            trip=trips[tid]
            if trip["route_id"] not in routes: raise ValueError("Broken route reference")
            first=seconds(entries[0]["departure_time"])
            points=[]; previous=-1
            for r in entries:
                arrival,departure=seconds(r["arrival_time"]),seconds(r["departure_time"])
                if departure<arrival or arrival<previous: raise ValueError("Non-monotonic stop times")
                previous=departure
                points.append((r["stop_id"],arrival-first,departure-first,r.get("pickup_type","0"),r.get("drop_off_type","0")))
            route=routes[trip["route_id"]]
            key=(trip["route_id"],tuple(points),trip.get("trip_headsign",""),trip.get("wheelchair_accessible","0"))
            mode={"0":"TRAM","1":"SUBWAY","2":"SUBURBAN","3":"BUS","4":"FERRY"}.get(route.get("route_type"),"BUS")
            pattern=patterns.setdefault(key,{"line":route.get("route_short_name") or route.get("route_long_name") or trip["route_id"],"routeId":trip["route_id"],"headsign":trip.get("trip_headsign",""),"mode":mode,"wheelchair":trip.get("wheelchair_accessible","0"),"stops":points,"departures":[]})
            for departure in frequencies.get(tid,[first]): pattern["departures"].append([departure,trip["service_id"],tid])
        for p in patterns.values(): p["departures"].sort()
        if not patterns: raise ValueError("No routable patterns")
        return {"version":2,"id":source["id"],"region":source["region"],"source":source["url"],"publisher":source["publisher"],"license":source["license"],"licenseUrl":source["licenseUrl"],"accuracy":source["accuracy"],"note":source.get("note"),"timezone":"Asia/Kolkata","sha256":hashlib.sha256(raw).hexdigest(),"retrievedAt":datetime.now(timezone.utc).isoformat(),"validFrom":min(starts),"validUntil":max(dates),"stops":stops,"patterns":list(patterns.values()),"calendar":calendar,"exceptions":exceptions,"transfers":rows("transfers.txt",False),"pathways":rows("pathways.txt",False),"levels":rows("levels.txt",False),"counts":{"stops":len(stops),"routes":len(routes),"trips":len(trips),"patterns":len(patterns)}}

def refresh(source, force=False, as_of=None):
    sid=source["id"]
    if not sid.replace("-","").isalnum(): raise ValueError("Invalid source id")
    target=DATA/"metadata"/(sid+".json")
    previous=json.loads(target.read_text()) if target.exists() else {}
    headers={"User-Agent":"Wayvaya/1.0 (+https://wayvia.xyz)","Accept":"*/*"}
    if not force and previous.get("parserVersion")==PARSER_VERSION:
        if previous.get("etag"): headers["If-None-Match"]=previous["etag"]
        if previous.get("lastModified"): headers["If-Modified-Since"]=previous["lastModified"]
    checked=datetime.now(timezone.utc).isoformat()
    try:
        try:
            with urllib.request.urlopen(urllib.request.Request(source["url"],headers=headers),timeout=60) as response:
                raw=response.read(80_000_001)
                etag,modified=response.headers.get("ETag"),response.headers.get("Last-Modified")
        except urllib.error.HTTPError as error:
            if error.code==304 and previous.get("parserVersion")==PARSER_VERSION and previous.get("activeFile") and (ROOT/previous["activeFile"]).exists():
                if previous.get("validUntil", "")<(as_of or date.today().strftime("%Y%m%d")):raise ValueError("Expired feed")
                report={**previous,"checkedAt":checked,"status":"ready"}; atomic_json(target,report); return report
            raise
        if len(raw)>80_000_000 or not zipfile.is_zipfile(io.BytesIO(raw)): raise ValueError("Response is oversized or is not a ZIP")
        feed=compile_feed(raw,source,as_of); digest=feed["sha256"]
        raw_path=DATA/"raw"/sid/(digest+".zip"); raw_path.parent.mkdir(parents=True,exist_ok=True); raw_path.write_bytes(raw)
        active=DATA/"versions"/sid/(digest+f"-p{PARSER_VERSION}.json.gz"); atomic_json(active,feed,True)
        report={**source,"parserVersion":PARSER_VERSION,"accuracy":feed["accuracy"],"note":feed.get("note"),"status":"ready","checkedAt":checked,"retrievedAt":feed["retrievedAt"],"sha256":digest,"activeFile":str(active.relative_to(ROOT)),"rawFile":str(raw_path.relative_to(ROOT)),"previousFile":previous.get("activeFile"),"etag":etag,"lastModified":modified,"validFrom":feed["validFrom"],"validUntil":feed["validUntil"],"counts":feed["counts"]}
        atomic_json(target,report); return report
    except Exception as error:
        report={**source,**previous,"status":"quarantined","checkedAt":checked,"error":str(error)[:500]}; atomic_json(target,report); return report

def main():
    parser=argparse.ArgumentParser(); parser.add_argument("--source"); parser.add_argument("--force",action="store_true"); parser.add_argument("--as-of"); args=parser.parse_args()
    sources=json.loads(MANIFEST.read_text())["sources"]
    selected=[s for s in sources if s["enabled"] and (not args.source or s["id"]==args.source)]
    if not selected: parser.error("No enabled source matches")
    DATA.mkdir(parents=True,exist_ok=True)
    import fcntl
    with open(DATA/"ingest.lock","w") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        reports=[]
        for source in selected:
            report=refresh(source,args.force,args.as_of); reports.append(report)
            print(json.dumps({k:report.get(k) for k in ["id","status","counts","error"]}),flush=True)
        atomic_json(DATA/"runs"/(datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%f")+".json"),{"completedAt":datetime.now(timezone.utc).isoformat(),"sources":reports})
        if any(r["status"]=="quarantined" for r in reports): raise SystemExit(1)

if __name__=="__main__": main()
