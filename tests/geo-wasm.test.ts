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
initSync({ module: wasmBytes });

describe("Motor Rust/WASM track-geo", () => {
  it("proyección secuencial monótona evita el salto de rama en lazo sintético (C7)", () => {
    // Lazo cerrado que pasa por (40.4200, -3.7000) a la ida (vértice 1) y a la vuelta (vértice 5)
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

  it("interpola a una distancia dada sobre la polilínea con rumbo coherente", () => {
    const line = encodePolylineLatLon([
      [40.4, -3.7],
      [40.41, -3.7], // ~1112 m al norte
      [40.41, -3.688], // ~1017 m al este
    ]);
    const raw = interpolate_at_distance(line, 556);
    const parsed = parseInterpolationOutput(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.lat).toBeGreaterThan(40.404);
    expect(parsed!.lat).toBeLessThan(40.406);
    expect(parsed!.bearingDeg).toBeCloseTo(0, 0);
  });

  it("mide el tiempo de proyección para 80 trenes sobre polilínea de 500 vértices", () => {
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

    const t0 = performance.now();
    const out = parseProjectBatchOutput(project_batch_f64(poly, queries));
    const elapsedMs = performance.now() - t0;

    expect(out).toHaveLength(80);
    for (const r of out) {
      expect(r.distM).toBeLessThanOrEqual(25);
    }
    expect(elapsedMs).toBeLessThan(50);
    console.info(`[WASM benchmark] 80 trenes x 500 vértices: ${elapsedMs.toFixed(3)} ms`);
  });
});
