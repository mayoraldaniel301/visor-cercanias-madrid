import { normalizeSearchText, type GtfsMadridIndex } from "../shared/gtfs-core";

export interface SearchItem {
  kind: "station" | "line";
  id: string;
  label: string;
  sublabel: string;
  norm: string;
}

export function buildSearchCatalog(index: GtfsMadridIndex): SearchItem[] {
  const items: SearchItem[] = [];
  for (const [id, stop] of Object.entries(index.stops)) {
    const linesStr = stop.lines.join(" · ");
    items.push({
      kind: "station",
      id,
      label: stop.name,
      sublabel: linesStr || "Cercanías Madrid",
      norm: normalizeSearchText(`${stop.name} ${id} ${linesStr}`),
    });
  }

  const seenLines = new Set<string>();
  for (const r of index.routes) {
    if (seenLines.has(r.shortName)) continue;
    seenLines.add(r.shortName);
    items.push({
      kind: "line",
      id: r.shortName,
      label: `Línea ${r.shortName}`,
      sublabel: r.longName,
      norm: normalizeSearchText(`linea ${r.shortName} ${r.longName}`),
    });
  }

  return items;
}

export function searchCatalog(catalog: SearchItem[], query: string, limit = 10): SearchItem[] {
  const q = normalizeSearchText(query);
  if (!q) return [];
  const starts: SearchItem[] = [];
  const contains: SearchItem[] = [];
  for (const item of catalog) {
    const labelNorm = normalizeSearchText(item.label);
    const idNorm = normalizeSearchText(item.id);
    if (labelNorm.startsWith(q) || (item.kind === "line" && idNorm.startsWith(q))) {
      starts.push(item);
    } else if (item.norm.includes(q)) {
      contains.push(item);
    }
  }
  return [...starts, ...contains].slice(0, limit);
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function findNearestStations(
  index: GtfsMadridIndex,
  lat: number,
  lon: number,
  limit = 5
): Array<{ id: string; name: string; distanceM: number; lines: string[] }> {
  return Object.entries(index.stops)
    .map(([id, stop]) => ({
      id,
      name: stop.name,
      distanceM: Math.round(haversineMeters(lat, lon, stop.lat, stop.lon)),
      lines: stop.lines,
    }))
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, limit);
}
