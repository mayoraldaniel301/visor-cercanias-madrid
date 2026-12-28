"""Captura 10 min (61 muestras cada 10 s) de vehicle_positions.json y trip_updates.json."""
import gzip
import os
import ssl
import sys
import time
import urllib.request

tag = sys.argv[1] if len(sys.argv) > 1 else time.strftime("%Y%m%d_%H%M")
out_dir = os.path.join(os.path.dirname(__file__), "..", "docs", "muestras", tag)
os.makedirs(out_dir, exist_ok=True)
ctx = ssl.create_default_context()

def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "CercaniasMadrid-Sampler/1.0"})
    with urllib.request.urlopen(req, timeout=15, context=ctx) as r:
        return r.read()

start = time.time()
for i in range(61):
    wait = start + i * 10.0 - time.time()
    if wait > 0:
        time.sleep(wait)
    try:
        vp = fetch("https://gtfsrt.renfe.com/vehicle_positions.json")
        with gzip.open(os.path.join(out_dir, f"vp_{i:02d}.json.gz"), "wb") as gz:
            gz.write(vp)
        if i in (0, 60):
            tu = fetch("https://gtfsrt.renfe.com/trip_updates.json")
            with gzip.open(os.path.join(out_dir, f"tu_{i:02d}.json.gz"), "wb") as gz:
                gz.write(tu)
    except Exception as exc:
        print(f"Sample {i:02d} error: {exc}", flush=True)
print(f"Done: {out_dir}")
