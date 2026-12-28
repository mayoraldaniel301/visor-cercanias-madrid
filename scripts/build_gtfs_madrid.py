"""Genera shared/gtfs-madrid.json compacto desde fomento_transit.zip (CC BY 4.0 Renfe)."""
import csv
import datetime
import io
import json
import os
import ssl
import urllib.request
import zipfile
from collections import defaultdict

GTFS_URL = "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_PATH = os.path.join(ROOT, "shared", "gtfs-madrid.json")
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)


def parse_hms_sec(hms: str) -> int:
    h, m, s = map(int, hms.strip().split(":"))
    return h * 3600 + m * 60 + s


def iter_csv(zf: zipfile.ZipFile, name: str):
    with zf.open(name) as f:
        for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
            yield {k.strip(): (v.strip() if v else "") for k, v in row.items() if k}


def main() -> None:
    ctx = ssl.create_default_context()
    req = urllib.request.Request(GTFS_URL, headers={"User-Agent": "VisorCercaniasMadrid/1.0"})
    with urllib.request.urlopen(req, timeout=60, context=ctx) as r:
        zdata = r.read()

    with zipfile.ZipFile(io.BytesIO(zdata)) as zf:
        # 1. Routes (prefijo 10)
        routes_list = []
        route_idx_by_id = {}
        for row in iter_csv(zf, "routes.txt"):
            rid = row["route_id"]
            if not rid.startswith("10"):
                continue
            route_idx_by_id[rid] = len(routes_list)
            routes_list.append({
                "id": rid,
                "shortName": row["route_short_name"],
                "longName": " - ".join(p.strip() for p in row["route_long_name"].split("-") if p.strip()),
                "color": (row.get("route_color") or "888888"),
            })

        # 2. Trips de Madrid
        trips_raw = {}
        used_services = set()
        for row in iter_csv(zf, "trips.txt"):
            rid = row["route_id"]
            if rid not in route_idx_by_id:
                continue
            tid = row["trip_id"]
            sid = row["service_id"]
            used_services.add(sid)
            trips_raw[tid] = (
                route_idx_by_id[rid],
                sid,
                row.get("trip_headsign", ""),
                int(row.get("direction_id", "0") or "0"),
            )

        # 3. Calendar
        services_list = []
        service_idx_by_id = {}
        for row in iter_csv(zf, "calendar.txt"):
            sid = row["service_id"]
            if sid not in used_services:
                continue
            days = 0
            for bit, col in enumerate(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]):
                if row[col] == "1":
                    days |= (1 << bit)
            service_idx_by_id[sid] = len(services_list)
            services_list.append([
                sid,
                days,
                int(row["start_date"]),
                int(row["end_date"]),
            ])

        # 4. Stop times -> agrupar por trip_id y deduplicar patrones
        trip_stops = defaultdict(list)
        used_stop_ids = set()
        for row in iter_csv(zf, "stop_times.txt"):
            tid = row["trip_id"]
            if tid not in trips_raw:
                continue
            sid = row["stop_id"]
            seq = int(row["stop_sequence"])
            arr = parse_hms_sec(row["arrival_time"])
            trip_stops[tid].append((seq, sid, arr))
            used_stop_ids.add(sid)

        # 5. Stops
        stops_raw = {}
        for row in iter_csv(zf, "stops.txt"):
            sid = row["stop_id"]
            if sid not in used_stop_ids:
                continue
            stops_raw[sid] = {
                "name": row["stop_name"],
                "lat": round(float(row["stop_lat"]), 6),
                "lon": round(float(row["stop_lon"]), 6),
                "lines": set(),
            }

        # Deduplicar patrones y headsigns
        patterns_list = []
        pattern_idx_by_key = {}
        headsigns_list = []
        headsign_idx_by_val = {}
        trips_compact = {}

        for tid, (r_idx, s_id, headsign, dir_id) in trips_raw.items():
            st_list = trip_stops.get(tid)
            if not st_list:
                continue
            st_list.sort(key=lambda x: x[0])
            start_sec = st_list[0][2]
            stop_ids = tuple(x[1] for x in st_list)
            offsets = tuple(x[2] - start_sec for x in st_list)

            line_short = routes_list[r_idx]["shortName"]
            for sid in stop_ids:
                if sid in stops_raw:
                    stops_raw[sid]["lines"].add(line_short)

            pkey = (stop_ids, offsets)
            if pkey not in pattern_idx_by_key:
                pattern_idx_by_key[pkey] = len(patterns_list)
                patterns_list.append({
                    "stops": list(stop_ids),
                    "offsets": list(offsets),
                })
            p_idx = pattern_idx_by_key[pkey]

            hs = headsign or stops_raw[stop_ids[-1]]["name"]
            if hs not in headsign_idx_by_val:
                headsign_idx_by_val[hs] = len(headsigns_list)
                headsigns_list.append(hs)
            h_idx = headsign_idx_by_val[hs]

            svc_idx = service_idx_by_id.get(s_id, -1)
            trips_compact[tid] = [r_idx, svc_idx, p_idx, start_sec, h_idx, dir_id]

        stops_out = {
            sid: {
                "name": info["name"],
                "lat": info["lat"],
                "lon": info["lon"],
                "lines": sorted(info["lines"]),
            }
            for sid, info in sorted(stops_raw.items())
        }

        out = {
            "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "stops": stops_out,
            "routes": routes_list,
            "services": services_list,
            "headsigns": headsigns_list,
            "patterns": patterns_list,
            "trips": trips_compact,
        }

        with open(OUT_PATH, "w", encoding="utf-8") as out_f:
            json.dump(out, out_f, ensure_ascii=False, separators=(",", ":"))

        size_kb = os.path.getsize(OUT_PATH) / 1024.0
        print(f"Generated {OUT_PATH}: {size_kb:.1f} KB")
        print(f"  stops={len(stops_out)}, routes={len(routes_list)}, services={len(services_list)}, patterns={len(patterns_list)}, trips={len(trips_compact)}")


if __name__ == "__main__":
    main()
