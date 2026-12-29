import type { GtfsMadridIndex, MadridTrain } from "../../shared/gtfs-core";
import {
  encodePolylineLatLon,
  encodeProjectionQueries,
  type BatchProjectionOutput,
  type InterpolationResult,
} from "./geo-client";

export interface TrackGeoExecutor {
  projectBatch(
    polyFlat: Float64Array,
    queriesFlat: Float64Array
  ): Promise<BatchProjectionOutput>;
  interpolateAtDistance(
    polyFlat: Float64Array,
    targetDistM: number
  ): Promise<{ result: InterpolationResult | null; durationMs: number }>;
}

export interface ViasGeoJson {
  features: Array<{
    properties?: {
      shortName?: string;
      tunnel?: boolean;
    };
    geometry?: {
      type: string;
      coordinates: Array<[number, number]>;
    };
  }>;
}

interface TunnelSegment {
  lat1: number;
  lon1: number;
  lat2: number;
  lon2: number;
}

export interface TrackLineData {
  shortName: string;
  polyFlat: Float64Array;
  cumDists: Float64Array;
  vertexCount: number;
  tunnelSegments: TunnelSegment[];
}

export function buildPolylineCumDists(polyFlat: Float64Array): Float64Array {
  const n = Math.floor(polyFlat.length / 2);
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cum[i] =
      cum[i - 1] +
      approxDistM(polyFlat[(i - 1) * 2], polyFlat[(i - 1) * 2 + 1], polyFlat[i * 2], polyFlat[i * 2 + 1]);
  }
  return cum;
}

export function samplePolylineAtCumDist(
  lineData: TrackLineData,
  targetDistM: number
): { lat: number; lon: number; bearingDeg: number } | null {
  const n = lineData.vertexCount;
  if (n < 2) return null;
  const cum = lineData.cumDists;
  const total = cum[n - 1];
  const d = Math.max(0, Math.min(total, targetDistM));
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  const d0 = cum[lo];
  const d1 = cum[lo + 1];
  const segLen = Math.max(1e-6, d1 - d0);
  const t = Math.max(0, Math.min(1, (d - d0) / segLen));
  const lat0 = lineData.polyFlat[lo * 2];
  const lon0 = lineData.polyFlat[lo * 2 + 1];
  const lat1 = lineData.polyFlat[(lo + 1) * 2];
  const lon1 = lineData.polyFlat[(lo + 1) * 2 + 1];
  const meanLat = ((lat0 + lat1) * 0.5) * DEG_TO_RAD;
  const y = (lon1 - lon0) * Math.cos(meanLat);
  const x = lat1 - lat0;
  const bearingDeg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return {
    lat: lat0 + (lat1 - lat0) * t,
    lon: lon0 + (lon1 - lon0) * t,
    bearingDeg,
  };
}

export type PositionMode = "gps" | "station" | "estimated" | "approximated";

export interface ProjectedTrain {
  tripId: string;
  vehicleId: string;
  line: string;
  color: string;
  headsign: string;
  platform: string | null;
  currentStatus: MadridTrain["currentStatus"];
  stopId: string;
  nextStopId: string | null;
  nextArrivalUnix: number | null;
  delaySec: number | null;
  lat: number;
  lon: number;
  bearingDeg: number;
  distToTrackM: number;
  vertexIdx: number;
  cumDistM: number;
  polyLineName: string;
  positionMode: PositionMode;
  estimatedLabel: string;
  inTunnel: boolean;
  speedMps: number;
  jumpExceeds160Kmh: boolean;
}

export interface TrainTrackerState {
  lastRawLat: number | null;
  lastRawLon: number | null;
  lastProjLat: number | null;
  lastProjLon: number | null;
  lastFeedUnix: number | null;
  lastVertexIdx: number;
  lastLine: string;
  jumpStreak: number;
}

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_M = 6_371_000;

function approxDistM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const meanLat = ((lat1 + lat2) * 0.5) * DEG_TO_RAD;
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD * Math.cos(meanLat);
  return EARTH_RADIUS_M * Math.hypot(dLat, dLon);
}

function pointToSegmentDistM(
  lat: number,
  lon: number,
  seg: TunnelSegment
): number {
  const meanLat = ((seg.lat1 + seg.lat2) * 0.5) * DEG_TO_RAD;
  const cosLat = Math.cos(meanLat);
  const bx = (seg.lon2 - seg.lon1) * DEG_TO_RAD * cosLat;
  const by = (seg.lat2 - seg.lat1) * DEG_TO_RAD;
  const px = (lon - seg.lon1) * DEG_TO_RAD * cosLat;
  const py = (lat - seg.lat1) * DEG_TO_RAD;
  const lenSq = bx * bx + by * by;
  const t = lenSq > 1e-18 ? Math.max(0, Math.min(1, (px * bx + py * by) / lenSq)) : 0;
  const dx = px - t * bx;
  const dy = py - t * by;
  return EARTH_RADIUS_M * Math.hypot(dx, dy);
}

export class TrackLineIndex {
  private byLine = new Map<string, TrackLineData>();
  private allTunnelSegments: TunnelSegment[] = [];

  constructor(geojson: ViasGeoJson) {
    const coordsByLine = new Map<string, Array<[number, number]>>();
    const tunnelsByLine = new Map<string, TunnelSegment[]>();

    for (const feat of geojson.features) {
      const shortName = feat.properties?.shortName;
      if (!shortName || feat.geometry?.type !== "LineString") continue;
      const coords = feat.geometry.coordinates;
      if (!coords || coords.length < 2) continue;

      let linePts = coordsByLine.get(shortName);
      if (!linePts) {
        linePts = [];
        coordsByLine.set(shortName, linePts);
      }

      const isTunnel = Boolean(feat.properties?.tunnel);
      let lineTunnels = tunnelsByLine.get(shortName);
      if (!lineTunnels) {
        lineTunnels = [];
        tunnelsByLine.set(shortName, lineTunnels);
      }

      for (let i = 0; i < coords.length; i++) {
        const [lon, lat] = coords[i];
        const prev = linePts[linePts.length - 1];
        if (!prev || prev[0] !== lat || prev[1] !== lon) {
          linePts.push([lat, lon]);
        }
        if (isTunnel && i > 0) {
          const [lon0, lat0] = coords[i - 1];
          const seg: TunnelSegment = { lat1: lat0, lon1: lon0, lat2: lat, lon2: lon };
          lineTunnels.push(seg);
          this.allTunnelSegments.push(seg);
        }
      }
    }

    for (const [shortName, pts] of coordsByLine.entries()) {
      const polyFlat = encodePolylineLatLon(pts);
      this.byLine.set(shortName, {
        shortName,
        polyFlat,
        cumDists: buildPolylineCumDists(polyFlat),
        vertexCount: pts.length,
        tunnelSegments: tunnelsByLine.get(shortName) ?? [],
      });
    }
  }

  getLine(shortName: string): TrackLineData | undefined {
    if (this.byLine.has(shortName)) return this.byLine.get(shortName);
    if (shortName.startsWith("C4")) return this.byLine.get("C4") ?? this.byLine.get("C4a");
    if (shortName.startsWith("C8")) return this.byLine.get("C8a") ?? this.byLine.get("C8b");
    if (shortName === "C2c") return this.byLine.get("C2");
    return undefined;
  }

  isInTunnel(shortName: string, lat: number, lon: number): boolean {
    const lineData = this.getLine(shortName);
    const segs = lineData && lineData.tunnelSegments.length > 0
      ? lineData.tunnelSegments
      : this.allTunnelSegments;
    for (const seg of segs) {
      if (pointToSegmentDistM(lat, lon, seg) <= 28) return true;
    }
    return false;
  }
}

function resolveRawTrainCandidate(
  train: MadridTrain,
  index: GtfsMadridIndex,
  tracker: TrainTrackerState | undefined,
  nowUnix: number
): {
  lat: number;
  lon: number;
  mode: PositionMode;
  speedMps: number;
  segmentEndpoints?: {
    prevLat: number;
    prevLon: number;
    nextLat: number;
    nextLon: number;
    progress: number;
  };
} | null {
  const stop = index.stops[train.stopId];
  const nextId = train.nextStopId ?? train.stopId;
  const nextStop = index.stops[nextId] ?? stop;

  let prevStop: { lat: number; lon: number } | null = null;
  let segmentSec = 180;
  const trip = index.trips[train.tripId];
  if (trip) {
    const pattern = index.patterns[trip[2]];
    if (pattern) {
      const idx = pattern.stops.indexOf(nextId);
      if (idx > 0) {
        const prevId = pattern.stops[idx - 1];
        if (index.stops[prevId]) {
          prevStop = index.stops[prevId];
          segmentSec = Math.max(45, pattern.offsets[idx] - pattern.offsets[idx - 1]);
        }
      }
    }
  }

  if (train.currentStatus === "STOPPED_AT" && stop) {
    return { lat: stop.lat, lon: stop.lon, mode: "station", speedMps: 0 };
  }

  if (train.currentStatus === "INCOMING_AT" && nextStop) {
    if (prevStop) {
      const d = Math.max(1, approxDistM(prevStop.lat, prevStop.lon, nextStop.lat, nextStop.lon));
      const frac = Math.max(0.85, 1 - 70 / d);
      return {
        lat: prevStop.lat + (nextStop.lat - prevStop.lat) * frac,
        lon: prevStop.lon + (nextStop.lon - prevStop.lon) * frac,
        mode: "estimated",
        speedMps: 6,
        segmentEndpoints: {
          prevLat: prevStop.lat,
          prevLon: prevStop.lon,
          nextLat: nextStop.lat,
          nextLon: nextStop.lon,
          progress: frac,
        },
      };
    }
    return { lat: nextStop.lat, lon: nextStop.lon, mode: "estimated", speedMps: 5 };
  }

  // IN_TRANSIT_TO o UNKNOWN: GPS si cambia respecto a la muestra anterior
  const gpsChanged =
    train.position !== null &&
    (tracker?.lastRawLat === null ||
      tracker?.lastRawLat === undefined ||
      Math.abs(train.position.lat - tracker.lastRawLat) > 0.00005 ||
      Math.abs(train.position.lon - (tracker.lastRawLon ?? 0)) > 0.00005);

  if (train.position && gpsChanged) {
    return {
      lat: train.position.lat,
      lon: train.position.lon,
      mode: "gps",
      speedMps: 14,
    };
  }

  // Sin cambio de GPS: progreso por tiempo entre parada anterior y próxima parada
  if (prevStop && nextStop && train.nextArrivalUnix !== null) {
    const remaining = Math.max(0, train.nextArrivalUnix - nowUnix);
    const progress = Math.max(0.05, Math.min(0.95, 1 - remaining / segmentSec));
    const segDist = approxDistM(prevStop.lat, prevStop.lon, nextStop.lat, nextStop.lon);
    return {
      lat: prevStop.lat + (nextStop.lat - prevStop.lat) * progress,
      lon: prevStop.lon + (nextStop.lon - prevStop.lon) * progress,
      mode: "estimated",
      speedMps: Math.min(28, Math.max(4, segDist / segmentSec)),
      segmentEndpoints: {
        prevLat: prevStop.lat,
        prevLon: prevStop.lon,
        nextLat: nextStop.lat,
        nextLon: nextStop.lon,
        progress,
      },
    };
  }

  if (train.position) {
    return {
      lat: train.position.lat,
      lon: train.position.lon,
      mode: "estimated",
      speedMps: 10,
    };
  }

  if (nextStop) {
    return { lat: nextStop.lat, lon: nextStop.lon, mode: "estimated", speedMps: 0 };
  }
  return null;
}

export function formatPositionModeLabel(mode: PositionMode): string {
  if (mode === "gps") return "GPS en directo";
  if (mode === "station") return "En estación";
  if (mode === "approximated") return "Posición aproximada";
  return "Posición estimada";
}

export async function projectMadridTrains(
  trains: MadridTrain[],
  index: GtfsMadridIndex,
  trackIndex: TrackLineIndex,
  executor: TrackGeoExecutor,
  trackers: Map<string, TrainTrackerState>,
  nowUnix: number
): Promise<ProjectedTrain[]> {
  type PendingItem = {
    train: MadridTrain;
    mode: PositionMode;
    speedMps: number;
    lat: number;
    lon: number;
    minVertexIdx: number;
    segmentEndpoints?: {
      prevLat: number;
      prevLon: number;
      nextLat: number;
      nextLon: number;
      progress: number;
    };
  };

  const byLine = new Map<string, { lineData: TrackLineData; items: PendingItem[] }>();
  const fallbackResults: ProjectedTrain[] = [];

  for (const train of trains) {
    if (train.scheduleRelationship === "CANCELED") continue;
    const key = train.vehicleId || train.tripId;
    const prevTracker = trackers.get(key);
    const cand = resolveRawTrainCandidate(train, index, prevTracker, nowUnix);
    if (!cand) continue;

    const lineData = trackIndex.getLine(train.line);
    if (!lineData) {
      fallbackResults.push({
        tripId: train.tripId,
        vehicleId: train.vehicleId,
        line: train.line,
        color: train.color,
        headsign: train.headsign,
        platform: train.platform,
        currentStatus: train.currentStatus,
        stopId: train.stopId,
        nextStopId: train.nextStopId,
        nextArrivalUnix: train.nextArrivalUnix,
        delaySec: train.delaySec,
        lat: cand.lat,
        lon: cand.lon,
        bearingDeg: 0,
        distToTrackM: 0,
        vertexIdx: 0,
        cumDistM: 0,
        polyLineName: train.line,
        positionMode: cand.mode,
        estimatedLabel: formatPositionModeLabel(cand.mode),
        inTunnel: trackIndex.isInTunnel(train.line, cand.lat, cand.lon),
        speedMps: cand.speedMps,
        jumpExceeds160Kmh: false,
      });
      continue;
    }

    const minVertexIdx =
      prevTracker && prevTracker.lastLine === lineData.shortName
        ? prevTracker.lastVertexIdx
        : 0;

    let group = byLine.get(lineData.shortName);
    if (!group) {
      group = { lineData, items: [] };
      byLine.set(lineData.shortName, group);
    }
    group.items.push({
      train,
      mode: cand.mode,
      speedMps: cand.speedMps,
      lat: cand.lat,
      lon: cand.lon,
      minVertexIdx,
      segmentEndpoints: cand.segmentEndpoints,
    });

    trackers.set(key, {
      lastRawLat: train.position?.lat ?? prevTracker?.lastRawLat ?? null,
      lastRawLon: train.position?.lon ?? prevTracker?.lastRawLon ?? null,
      lastProjLat: prevTracker?.lastProjLat ?? null,
      lastProjLon: prevTracker?.lastProjLon ?? null,
      lastFeedUnix: prevTracker?.lastFeedUnix ?? null,
      lastVertexIdx: minVertexIdx,
      lastLine: lineData.shortName,
      jumpStreak: prevTracker?.jumpStreak ?? 0,
    });
  }

  const projected: ProjectedTrain[] = [...fallbackResults];

  await Promise.all(
    Array.from(byLine.values()).map(async ({ lineData, items }) => {
      const queriesFlat = encodeProjectionQueries(
        items.map((it) => ({
          lat: it.lat,
          lon: it.lon,
          minVertexIdx: it.minVertexIdx,
        }))
      );
      const batch = await executor.projectBatch(lineData.polyFlat, queriesFlat);

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const res = batch.results[i];
        if (!res) continue;

        let finalLat = res.projLat;
        let finalLon = res.projLon;
        let finalBearing = res.bearingDeg;
        let finalDistM = res.distM;
        let finalVertexIdx = res.vertexIdx;
        let finalCumDistM = res.cumDistM;
        let finalMode: PositionMode = it.mode;

        // Si el índice monótono bloqueó el retorno en sentido contrario (dist > 250 m),
        // probamos sin restricción de vértice para evitar falsos saltos de varios km.
        if (it.minVertexIdx > 0 && finalDistM > 250) {
          const uncQ = encodeProjectionQueries([{ lat: it.lat, lon: it.lon, minVertexIdx: 0 }]);
          const uncBatch = await executor.projectBatch(lineData.polyFlat, uncQ);
          const unc = uncBatch.results[0];
          if (unc && unc.distM < finalDistM) {
            finalLat = unc.projLat;
            finalLon = unc.projLon;
            finalBearing = unc.bearingDeg;
            finalDistM = unc.distM;
            finalVertexIdx = unc.vertexIdx;
            finalCumDistM = unc.cumDistM;
          }
        }

        // Si es posición estimada entre dos paradas, interpolamos sobre la propia polilínea
        // para seguir la curva exacta de la vía (distToTrackM = 0).
        if (it.segmentEndpoints) {
          const epQueries = encodeProjectionQueries([
            { lat: it.segmentEndpoints.prevLat, lon: it.segmentEndpoints.prevLon, minVertexIdx: 0 },
            { lat: it.segmentEndpoints.nextLat, lon: it.segmentEndpoints.nextLon, minVertexIdx: 0 },
          ]);
          const epBatch = await executor.projectBatch(lineData.polyFlat, epQueries);
          const pPrev = epBatch.results[0];
          const pNext = epBatch.results[1];
          if (pPrev && pNext) {
            const targetDist =
              pPrev.cumDistM +
              (pNext.cumDistM - pPrev.cumDistM) * it.segmentEndpoints.progress;
            const interp = await executor.interpolateAtDistance(lineData.polyFlat, targetDist);
            if (interp.result) {
              finalLat = interp.result.lat;
              finalLon = interp.result.lon;
              finalBearing = interp.result.bearingDeg;
              finalVertexIdx = interp.result.vertexIdx;
              finalCumDistM = interp.result.cumDistM;
              finalDistM = 0;
            }
          }
        }

        const key = it.train.vehicleId || it.train.tripId;
        const tr = trackers.get(key);
        let jumpExceeds160Kmh = false;
        let nextJumpStreak = 0;
        if (tr && tr.lastProjLat !== null && tr.lastProjLon !== null && tr.lastFeedUnix !== null) {
          const dtSec = Math.max(1, nowUnix - tr.lastFeedUnix);
          const jumpM = approxDistM(tr.lastProjLat, tr.lastProjLon, finalLat, finalLon);
          if (jumpM / dtSec > 44.44) {
            jumpExceeds160Kmh = true;
            nextJumpStreak = tr.jumpStreak + 1;
          }
        }

        // Regla de ruido: solo marcar «Posición aproximada» si distToTrackM > 500 m
        // o si el salto > 160 km/h persiste >= 3 refrescos seguidos.
        if (finalDistM > 500 || nextJumpStreak >= 3) {
          finalMode = "approximated";
        }

        if (tr) {
          tr.lastVertexIdx = finalVertexIdx;
          tr.lastProjLat = finalLat;
          tr.lastProjLon = finalLon;
          tr.lastFeedUnix = nowUnix;
          tr.jumpStreak = nextJumpStreak;
        }

        projected.push({
          tripId: it.train.tripId,
          vehicleId: it.train.vehicleId,
          line: it.train.line,
          color: it.train.color,
          headsign: it.train.headsign,
          platform: it.train.platform,
          currentStatus: it.train.currentStatus,
          stopId: it.train.stopId,
          nextStopId: it.train.nextStopId,
          nextArrivalUnix: it.train.nextArrivalUnix,
          delaySec: it.train.delaySec,
          lat: finalLat,
          lon: finalLon,
          bearingDeg: finalBearing,
          distToTrackM: finalDistM,
          vertexIdx: finalVertexIdx,
          cumDistM: finalCumDistM,
          polyLineName: lineData.shortName,
          positionMode: finalMode,
          estimatedLabel: formatPositionModeLabel(finalMode),
          inTunnel: trackIndex.isInTunnel(it.train.line, finalLat, finalLon),
          speedMps: it.speedMps,
          jumpExceeds160Kmh,
        });
      }
    })
  );

  return projected;
}
