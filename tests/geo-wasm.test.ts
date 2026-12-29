import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  initSync,
  interpolate_at_distance,
  project_batch_f64,
} from "../src/wasm/track_geo.js";
import {
  encodePolylineLatLon,
  encodeProjectionQueries,
  parseInterpolationOutput,
  parseProjectBatchOutput,
} from "../src/map/geo-client";

const wasmBytes = readFileSync(
  resolve(process.cwd(), "src/wasm/track_geo_bg.wasm")
);
const tInit0 = performance.now();
initSync({ module: wasmBytes });
const wasmInitMs = performance.now() - tInit0;

function loadRealC7Polyline(): Array<[number, number]> {
  const raw = readFileSync(
    resolve(process.cwd(), "public/data/vias-madrid-render.geojson"),
    "utf8"
  );
  const geo = JSON.parse(raw) as {
    features: Array<{
      properties: { shortName?: string };
      geometry: { type: string; coordinates: Array<[number, number]> };
    }>;
  };
  const pts: Array<[number, number]> = [];
  for (const f of geo.features) {
    if (f.properties.shortName !== "C7" || f.geometry.type !== "LineString") continue;
    for (const [lon, lat] of f.geometry.coordinates) {
      const prev = pts[pts.length - 1];
      if (!prev || prev[0] !== lat || prev[1] !== lon) {
        pts.push([lat, lon]);
      }
    }
  }
  return pts;
}

describe("Motor Rust/WASM track-geo", () => {
  it("proyección secuencial monótona evita el salto de rama en lazo sintético (C7)", () => {
    const loop = encodePolylineLatLon([
      [40.415, -3.7],
      [40.42, -3.7],
      [40.425, -3.695],
      [40.425, -3.705],
      [40.42005, -3.70005],
      [40.415, -3.7],
    ]);

    const queries = encodeProjectionQueries([
      { lat: 40.42004, lon: -3.70004, minVertexIdx: 3 },
    ]);

    const results = parseProjectBatchOutput(project_batch_f64(loop, queries));
    expect(results).toHaveLength(1);
    expect(results[0].vertexIdx).toBeGreaterThanOrEqual(3);
    expect(results[0].distM).toBeLessThanOrEqual(25);
  });

  it("proyección secuencial monótona sobre la geometría REAL de C7 (<= 25 m, sin salto de rama)", () => {
    const c7Coords = loadRealC7Polyline();
    expect(c7Coords.length).toBeGreaterThan(200);
    const poly = encodePolylineLatLon(c7Coords);

    // Muestreamos 20 puntos avanzando secuencialmente por el trazado real de C7
    // con una perturbación lateral de ~10 m (0.00009 grados)
    const sampleIndices = Array.from({ length: 20 }, (_, i) =>
      Math.min(c7Coords.length - 2, Math.floor((i * (c7Coords.length - 2)) / 19))
    );

    let minVertexIdx = 0;
    for (const idx of sampleIndices) {
      const [lat, lon] = c7Coords[idx];
      const q = encodeProjectionQueries([
        { lat: lat + 0.00009, lon: lon + 0.00009, minVertexIdx },
      ]);
      const [res] = parseProjectBatchOutput(project_batch_f64(poly, q));
      expect(res.distM).toBeLessThanOrEqual(25);
      expect(res.vertexIdx).toBeGreaterThanOrEqual(minVertexIdx);
      minVertexIdx = res.vertexIdx;
    }
  });

  it("interpola a una distancia dada sobre la polilínea con rumbo coherente", () => {
    const line = encodePolylineLatLon([
      [40.4, -3.7],
      [40.41, -3.7],
      [40.41, -3.688],
    ]);
    const raw = interpolate_at_distance(line, 556);
    const parsed = parseInterpolationOutput(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.lat).toBeGreaterThan(40.404);
    expect(parsed!.lat).toBeLessThan(40.406);
    expect(parsed!.bearingDeg).toBeCloseTo(0, 0);
  });

  it("mide por separado init WASM y media de 100 ejecuciones calientes (< 5 ms para 80 trenes x 500 vértices)", () => {
    const coords: Array<[number, number]> = [];
    for (let i = 0; i < 500; i++) {
      coords.push([40.3 + i * 0.0004, -3.75 + Math.sin(i * 0.05) * 0.01]);
    }
    const poly = encodePolylineLatLon(coords);
    const queriesInput = Array.from({ length: 80 }, (_, idx) => {
      const v = Math.min(498, idx * 6);
      return {
        lat: coords[v][0] + 0.00005,
        lon: coords[v][1] + 0.00005,
        minVertexIdx: Math.max(0, v - 2),
      };
    });
    const queries = encodeProjectionQueries(queriesInput);

    // Calentamiento (JIT / Wasm tier-up)
    for (let w = 0; w < 5; w++) {
      project_batch_f64(poly, queries);
    }

    const runs = 100;
    const t0 = performance.now();
    let lastRaw: Float64Array = new Float64Array(0);
    for (let r = 0; r < runs; r++) {
      lastRaw = project_batch_f64(poly, queries);
    }
    const totalMs = performance.now() - t0;
    const meanMs = totalMs / runs;

    const out = parseProjectBatchOutput(lastRaw);
    expect(out).toHaveLength(80);
    for (const r of out) {
      expect(r.distM).toBeLessThanOrEqual(25);
    }
    expect(meanMs).toBeLessThan(5);
    console.info(
      `[WASM benchmark] init=${wasmInitMs.toFixed(3)} ms | warm_mean_100=${meanMs.toFixed(4)} ms (80 trenes x 500 vértices)`
    );
  });
});
