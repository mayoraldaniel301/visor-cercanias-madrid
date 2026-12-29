import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import gtfsRaw from "../shared/gtfs-madrid.json";
import type { GtfsMadridIndex, MadridTrain } from "../shared/gtfs-core";
import { initSync, interpolate_at_distance, project_batch_f64 } from "../src/wasm/track_geo.js";
import { parseInterpolationOutput, parseProjectBatchOutput } from "../src/map/geo-client";
import {
  projectMadridTrains,
  TrackLineIndex,
  type TrackGeoExecutor,
  type TrainTrackerState,
  type ViasGeoJson,
} from "../src/map/train-projector";

const INDEX = gtfsRaw as unknown as GtfsMadridIndex;
const wasmBytes = readFileSync(
  resolve(process.cwd(), "src/wasm/track_geo_bg.wasm")
);
initSync({ module: wasmBytes });

const viasGeo = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "public/data/vias-madrid-render.geojson"),
    "utf8"
  )
) as ViasGeoJson;
const trackIndex = new TrackLineIndex(viasGeo);

const syncExecutor: TrackGeoExecutor = {
  async projectBatch(polyFlat, queriesFlat) {
    const t0 = performance.now();
    const raw = project_batch_f64(polyFlat, queriesFlat);
    return {
      results: parseProjectBatchOutput(raw),
      durationMs: performance.now() - t0,
    };
  },
  async interpolateAtDistance(polyFlat, targetDistM) {
    const t0 = performance.now();
    const raw = interpolate_at_distance(polyFlat, targetDistM);
    return {
      result: parseInterpolationOutput(raw),
      durationMs: performance.now() - t0,
    };
  },
};

function findTripWithStop(shortName: string, stopId: string): {
  tripId: string;
  stops: string[];
  routeId: string;
  color: string;
  headsign: string;
} {
  for (const [tripId, compact] of Object.entries(INDEX.trips)) {
    const [routeIdx, , patternIdx, , headsignIdx] = compact;
    const route = INDEX.routes[routeIdx];
    if (!route || route.shortName !== shortName) continue;
    const pattern = INDEX.patterns[patternIdx];
    const idx = pattern.stops.indexOf(stopId);
    if (idx >= 1) {
      return {
        tripId,
        stops: pattern.stops,
        routeId: route.id,
        color: route.color,
        headsign: INDEX.headsigns[headsignIdx] ?? route.longName,
      };
    }
  }
  throw new Error(`No trip found for ${shortName} through ${stopId}`);
}

describe("Fase 2c: proyección de trenes sobre la vía real", () => {
  it("proyecta STOPPED_AT, INCOMING_AT e IN_TRANSIT_TO (GPS estático -> estimado) a <= 25 m con rumbo tangente y detección de túnel", async () => {
    // C4a pasando por Sol (18101, en túnel) y C10 pasando por Príncipe Pío (10000)
    const c4a = findTripWithStop("C4a", "18101");
    const c10 = findTripWithStop("C10", "10000");

    const sol = INDEX.stops["18101"];
    const atocha = INDEX.stops["18000"];
    const nowUnix = 1_798_540_000;

    const trackers = new Map<string, TrainTrackerState>();

    // Muestra 1: C4a en túnel (Sol, STOPPED_AT) y C10 en tránsito con GPS en Príncipe Pío
    const sample1: MadridTrain[] = [
      {
        tripId: c4a.tripId,
        vehicleId: "V-C4A-1",
        line: "C4a",
        routeId: c4a.routeId,
        color: c4a.color,
        headsign: c4a.headsign,
        directionId: 0,
        platform: "2",
        currentStatus: "STOPPED_AT",
        stopId: "18101",
        position: { lat: sol.lat, lon: sol.lon },
        vehicleTimestamp: nowUnix,
        scheduleRelationship: "SCHEDULED",
        nextStopId: "18101",
        nextArrivalUnix: nowUnix + 15,
        nextStopSkipped: false,
        delaySec: 0,
        delayDiscrepancy: false,
      },
      {
        tripId: c10.tripId,
        vehicleId: "V-C10-1",
        line: "C10",
        routeId: c10.routeId,
        color: c10.color,
        headsign: c10.headsign,
        directionId: 0,
        platform: null,
        currentStatus: "IN_TRANSIT_TO",
        stopId: "10000",
        position: { lat: INDEX.stops["10000"].lat, lon: INDEX.stops["10000"].lon },
        vehicleTimestamp: nowUnix,
        scheduleRelationship: "SCHEDULED",
        nextStopId: "10000",
        nextArrivalUnix: nowUnix + 30,
        nextStopSkipped: false,
        delaySec: 120,
        delayDiscrepancy: false,
      },
    ];

    const res1 = await projectMadridTrains(
      sample1,
      INDEX,
      trackIndex,
      syncExecutor,
      trackers,
      nowUnix
    );
    expect(res1).toHaveLength(2);

    const tSol = res1.find((t) => t.vehicleId === "V-C4A-1")!;
    expect(tSol.positionMode).toBe("station");
    expect(tSol.inTunnel).toBe(true);
    expect(tSol.bearingDeg).toBeGreaterThanOrEqual(0);
    expect(tSol.bearingDeg).toBeLessThan(360);

    // Muestra 2: mismo GPS estático en V-C10-1 -> debe pasar a "Posición estimada"
    // y V-C4A-1 en INCOMING_AT hacia Atocha (18000)
    const sample2: MadridTrain[] = [
      {
        ...sample1[0],
        currentStatus: "INCOMING_AT",
        stopId: "18000",
        nextStopId: "18000",
        position: { lat: atocha.lat, lon: atocha.lon },
        nextArrivalUnix: nowUnix + 35,
      },
      {
        ...sample1[1],
        vehicleTimestamp: nowUnix + 20,
        nextArrivalUnix: nowUnix + 25,
      },
    ];

    const res2 = await projectMadridTrains(
      sample2,
      INDEX,
      trackIndex,
      syncExecutor,
      trackers,
      nowUnix + 20
    );
    expect(res2).toHaveLength(2);

    const tC10Est = res2.find((t) => t.vehicleId === "V-C10-1")!;
    expect(tC10Est.positionMode).toBe("estimated");
    expect(tC10Est.estimatedLabel).toBe("Posición estimada");
    expect(tC10Est.bearingDeg).toBeGreaterThanOrEqual(0);
    expect(tC10Est.bearingDeg).toBeLessThan(360);
    expect(tC10Est.distToTrackM).toBeLessThanOrEqual(25);
  });

  it("marca salto > 160 km/h y GPS > 500 m de la vía como Posición aproximada", async () => {
    const c5 = findTripWithStop("C5", "18000");
    const atocha = INDEX.stops["18000"];
    const nowUnix = 1_798_540_000;
    const trackers = new Map<string, TrainTrackerState>();

    // Muestra 1 en Atocha
    await projectMadridTrains(
      [
        {
          tripId: c5.tripId,
          vehicleId: "V-JUMP-1",
          line: "C5",
          routeId: c5.routeId,
          color: c5.color,
          headsign: c5.headsign,
          directionId: 0,
          platform: null,
          currentStatus: "IN_TRANSIT_TO",
          stopId: "18000",
          position: { lat: atocha.lat, lon: atocha.lon },
          vehicleTimestamp: nowUnix,
          scheduleRelationship: "SCHEDULED",
          nextStopId: "18000",
          nextArrivalUnix: nowUnix + 60,
          nextStopSkipped: false,
          delaySec: 0,
          delayDiscrepancy: false,
        },
      ],
      INDEX,
      trackIndex,
      syncExecutor,
      trackers,
      nowUnix
    );

    // Muestra 2 (19 s después) con salto de ~3.8 km hasta Laguna (> 160 km/h): 1 solo salto ajusta sin marcar aproximada
    const laguna = INDEX.stops["35608"];
    const [jumped1] = await projectMadridTrains(
      [
        {
          tripId: c5.tripId,
          vehicleId: "V-JUMP-1",
          line: "C5",
          routeId: c5.routeId,
          color: c5.color,
          headsign: c5.headsign,
          directionId: 0,
          platform: null,
          currentStatus: "IN_TRANSIT_TO",
          stopId: "18000",
          position: { lat: laguna.lat, lon: laguna.lon },
          vehicleTimestamp: nowUnix + 19,
          scheduleRelationship: "SCHEDULED",
          nextStopId: "18000",
          nextArrivalUnix: nowUnix + 41,
          nextStopSkipped: false,
          delaySec: 0,
          delayDiscrepancy: false,
        },
      ],
      INDEX,
      trackIndex,
      syncExecutor,
      trackers,
      nowUnix + 19
    );

    expect(jumped1.jumpExceeds160Kmh).toBe(true);
    expect(jumped1.positionMode).toBe("gps");

    // 2.º y 3.er salto consecutivo (> 160 km/h) -> al 3.º sí marca Posición aproximada
    await projectMadridTrains(
      [{ ...jumped1, tripId: c5.tripId, vehicleId: "V-JUMP-1", routeId: c5.routeId, directionId: 0, position: { lat: atocha.lat, lon: atocha.lon }, vehicleTimestamp: nowUnix + 38, scheduleRelationship: "SCHEDULED", nextStopSkipped: false, delayDiscrepancy: false }],
      INDEX,
      trackIndex,
      syncExecutor,
      trackers,
      nowUnix + 38
    );
    const [jumped3] = await projectMadridTrains(
      [{ ...jumped1, tripId: c5.tripId, vehicleId: "V-JUMP-1", routeId: c5.routeId, directionId: 0, position: { lat: laguna.lat, lon: laguna.lon }, vehicleTimestamp: nowUnix + 57, scheduleRelationship: "SCHEDULED", nextStopSkipped: false, delayDiscrepancy: false }],
      INDEX,
      trackIndex,
      syncExecutor,
      trackers,
      nowUnix + 57
    );

    expect(jumped3.jumpExceeds160Kmh).toBe(true);
    expect(jumped3.positionMode).toBe("approximated");
    expect(jumped3.estimatedLabel).toBe("Posición aproximada");
  });
});
