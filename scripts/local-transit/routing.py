"""Prepare and start regional MOTIS instances using downloaded, validated GTFS versions."""
import argparse, hashlib, json, os, platform, shutil, subprocess, tarfile, time, urllib.request, signal
from datetime import datetime,timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
HOME=ROOT/"data/infrastructure/motis"

def download(url,target,limit):
    if target.exists(): return
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"Wayvaya/1.0"}),timeout=90) as r:
        data=r.read(limit+1)
    if len(data)>limit: raise ValueError("Download limit exceeded")
    target.parent.mkdir(parents=True,exist_ok=True);temp=target.with_suffix(target.suffix+".tmp");temp.write_bytes(data);os.replace(temp,target)

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--region");parser.add_argument("--serve",action="store_true");parser.add_argument("--force",action="store_true");args=parser.parse_args()
    regions=json.loads((ROOT/"data/transit/routing-regions.json").read_text())["regions"]
    HOME.mkdir(parents=True,exist_ok=True);binary=HOME/"motis"
    if not binary.exists():
        architecture={"x86_64":"amd64","aarch64":"arm64"}.get(platform.machine())
        if platform.system()!="Linux" or not architecture: raise ValueError("This bootstrap supports Linux; install MOTIS manually on other systems")
        release=json.load(urllib.request.urlopen("https://api.github.com/repos/motis-project/motis/releases/latest",timeout=30));name=f"motis-linux-{architecture}.tar.bz2";asset=next(a for a in release["assets"] if a["name"]==name)
        archive=HOME/"motis.tar.bz2";download(asset["browser_download_url"],archive,150_000_000)
        digest=asset.get("digest","")
        if digest.startswith("sha256:") and hashlib.sha256(archive.read_bytes()).hexdigest()!=digest[7:]:raise ValueError("MOTIS checksum mismatch")
        with tarfile.open(archive) as t:t.extractall(HOME,filter="data")
        binary.chmod(0o755);(HOME/"release.json").write_text(json.dumps({"version":release["tag_name"],"asset":asset["browser_download_url"]}))
    registry=HOME/"regions.json"
    previous=json.loads(registry.read_text())["regions"] if registry.exists() else []
    ready=[]; retired=[]
    for region in regions:
        if args.region and args.region!=region["id"]:continue
        meta=json.loads((ROOT/"data/local-transit/metadata"/(region["feedId"]+".json")).read_text())
        if not meta.get("rawFile"):raise ValueError("Ingest validated GTFS before preparing the router")
        # Build into an immutable version directory. Existing servers keep their working version.
        version=meta["sha256"][:12]+"-"+datetime.now(timezone.utc).strftime("%Y%m")
        folder=HOME/region["name"]/version;folder.mkdir(parents=True,exist_ok=True)
        current=next((r for r in previous if r["id"]==region["id"]),None)
        port=region["port"] if not current else (int(current["baseUrl"].rsplit(":",1)[1]) if current.get("routingVersion")==version else (region["port"]+100 if int(current["baseUrl"].rsplit(":",1)[1])==region["port"] else region["port"]))
        osm=HOME/region["name"]/"osm.pbf";extract=region["extract"]
        download(f"https://download.bbbike.org/osm/bbbike/{extract}/{extract}.osm.pbf",osm,120_000_000)
        shutil.copyfile(ROOT/meta["rawFile"],folder/"gtfs.zip")
        realtime=json.loads((ROOT/"data/transit/realtime.json").read_text())["sources"]
        updates=[]
        for item in realtime:
            if item.get("enabled") and item.get("scheduleSourceId")==region["feedId"]:
                updates.append({"url":item["url"],"headers":{header:os.environ[name] for header,name in item.get("headerEnv",{}).items()}})
        rt=("      rt: "+json.dumps(updates)+"\n") if updates else ""
        config=f'''server:
  host: 127.0.0.1
  port: {port}
  n_threads: 2
osm: {osm}
street_routing: true
osr_footpath: true
geocoding: false
reverse_geocoding: false
timetable:
  first_day: TODAY
  num_days: 90
  datasets:
    {region["feedId"]}:
      path: gtfs.zip
      extend_calendar: false
{rt}'''
        (folder/"config.yml").write_text(config);(folder/"config.yml").chmod(0o600)
        marker=folder/"imported.json"
        if args.force or not marker.exists():
            print("Importing",region["id"],flush=True)
            with open(folder/"import.log","w") as log:subprocess.run([str(binary),"import"],cwd=folder,stdout=log,stderr=log,check=True)
            marker.write_text(json.dumps({"feedVersion":meta["sha256"],"importedAt":time.time(),"osmSha256":hashlib.sha256(osm.read_bytes()).hexdigest()}))
        if args.serve:
            url=f'http://127.0.0.1:{port}'
            process_id=current.get("pid") if current and current.get("routingVersion")==version else None
            try:urllib.request.urlopen(url+"/api/v1/health",timeout=2)
            except Exception:
                log=open(folder/"server.log","a");process=subprocess.Popen([str(binary),"server"],cwd=folder,stdout=log,stderr=log,start_new_session=True);process_id=process.pid;(folder/"server.pid").write_text(str(process.pid));log.close()
                for _ in range(30):
                    try:urllib.request.urlopen(url+"/api/v1/health",timeout=1);break
                    except Exception:time.sleep(1)
                else:raise ValueError("Router did not become healthy; inspect server.log")
            if current and current.get("baseUrl")!=url:retired.append(current)
            ready.append({"id":region["id"],"baseUrl":url,"pid":process_id,"folder":str(folder),"routingVersion":version,"bbox":region["bbox"],"feedVersion":meta["sha256"],"sourceUrl":meta["url"],"publisher":meta["publisher"],"accuracy":meta["accuracy"],"attribution":"OpenStreetMap contributors / BBBike extracts / original GTFS publishers"})
    if ready:
        target=HOME/"regions.json"
        active=[r for r in previous if r["id"] not in {r["id"] for r in ready}]+ready
        temp=target.with_suffix(".tmp");temp.write_text(json.dumps({"regions":active}));os.replace(temp,target)
    for old in retired:
        pid=old.get("pid")
        if pid:
            try:
                if Path(f"/proc/{pid}/cwd").resolve()==Path(old.get("folder","")).resolve() and Path(f"/proc/{pid}/exe").resolve()==binary.resolve():os.kill(pid,signal.SIGTERM)
            except (OSError,ValueError):pass
    print("Regional routing ready",flush=True)
if __name__=="__main__":main()
