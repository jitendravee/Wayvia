"""Local development services without root or Docker, for Ubuntu/Debian Linux."""
import argparse,json,os,platform,shutil,socket,subprocess,time,urllib.request
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/"data/infrastructure"
RUNTIME=DATA/"runtime"

def healthy(port):
    try:
        with socket.create_connection(("127.0.0.1",port),timeout=1):return True
    except OSError:return False

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--install",action="store_true");parser.add_argument("--workers",action="store_true");args=parser.parse_args()
    DATA.mkdir(parents=True,exist_ok=True)
    if args.install:
        if platform.system()!="Linux" or not shutil.which("apt"):raise SystemExit("Use docker compose up -d --build on this operating system")
        packages=DATA/"packages";packages.mkdir(exist_ok=True)
        names=["postgresql-16","postgresql-client-16","postgresql-16-pgvector","postgresql-16-postgis-3","postgresql-16-postgis-3-scripts","redis-server","redis-tools","libjemalloc2","liblzf1"]
        subprocess.run(["apt","download",*names],cwd=packages,check=True)
        for package in packages.glob("*.deb"):subprocess.run(["dpkg-deb","-x",str(package),str(RUNTIME)],check=True)
        extensions=RUNTIME/"usr/share/postgresql/16/extension"
        for file in extensions.glob("postgis*-3.control"):
            target=extensions/file.name.replace("-3.control",".control")
            if not target.exists():target.symlink_to(file.name)
    pg=RUNTIME/"usr/lib/postgresql/16/bin"
    redis=RUNTIME/"usr/bin/redis-server"
    if not (pg/"pg_ctl").exists() or not redis.exists():raise SystemExit("Run npm run local:setup first, or use Docker Compose")
    env={**os.environ,"LD_LIBRARY_PATH":str(RUNTIME/"usr/lib/x86_64-linux-gnu")+":"+str(RUNTIME/"usr/lib/postgresql/16/lib")+":"+os.environ.get("LD_LIBRARY_PATH","")}
    cluster=DATA/"postgres"
    if not (cluster/"PG_VERSION").exists():subprocess.run([str(pg/"initdb"),"-D",str(cluster),"-U","wayvaya","-A","trust","--no-locale","-E","UTF8"],env=env,check=True)
    if not healthy(55436):subprocess.run([str(pg/"pg_ctl"),"-D",str(cluster),"-l",str(DATA/"postgres.log"),"-o","-p 55436 -h 127.0.0.1 -k /tmp","start"],env=env,check=True)
    if not healthy(56379):
        directory=DATA/"redis";directory.mkdir(exist_ok=True)
        subprocess.run([str(redis),"--port","56379","--bind","127.0.0.1","--appendonly","yes","--dir",str(directory),"--daemonize","yes","--logfile",str(DATA/"redis.log")],env=env,check=True)
    local=ROOT/".env.local";values=local.read_text() if local.exists() else ""
    defaults={"DATABASE_URL":"postgresql://wayvaya@127.0.0.1:55436/postgres","REDIS_URL":"redis://127.0.0.1:56379","LOCAL_TRANSIT_BASE_URL":"http://127.0.0.1:58081","AUTO_REFRESH_ROUTING":"1"}
    for key,value in defaults.items():
        if not any(line.startswith(key+"=") for line in values.splitlines()):values+=f"\n{key}={value}\n"
    local.write_text(values);local.chmod(0o600)
    if args.workers:
        pidfile=DATA/"worker.pid";running=False
        if pidfile.exists():
            try:running="scripts/platform/worker.ts" in Path(f"/proc/{int(pidfile.read_text())}/cmdline").read_text()
            except (OSError,ValueError):pass
        if not running:
            log=open(DATA/"worker.log","a");process=subprocess.Popen([shutil.which("node"),"--import","tsx","scripts/platform/worker.ts"],cwd=ROOT,stdout=log,stderr=log,start_new_session=True);pidfile.write_text(str(process.pid));log.close()
    print("Local PostgreSQL/PostGIS/pgvector and Redis ready on loopback. Use npm run routing:start after data ingestion.")

if __name__=="__main__":main()
