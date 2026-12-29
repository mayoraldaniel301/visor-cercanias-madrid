import type { GeoWorkerRequest, GeoWorkerResponse } from "../workers/geo.worker";

export interface ProjectionResult {
  projLat: number;
  projLon: number;
  distM: number;
  vertexIdx: number;
  cumDistM: number;
  bearingDeg: number;
}

export interface InterpolationResult {
  lat: number;
  lon: number;
  bearingDeg: number;
  vertexIdx: number;
  cumDistM: number;
}

export interface BatchProjectionOutput {
  results: ProjectionResult[];
  durationMs: number;
}

/**
 * Convierte coordenadas `[lat, lon]` al buffer plano `Float64Array` esperado por `track-geo`.
 */
export function encodePolylineLatLon(coords: ReadonlyArray<readonly [number, number]>): Float64Array {
  const out = new Float64Array(coords.length * 2);
  for (let i = 0; i < coords.length; i++) {
    out[i * 2] = coords[i][0];
    out[i * 2 + 1] = coords[i][1];
  }
  return out;
}

/**
 * Convierte un array de consultas `{ lat, lon, minVertexIdx }` al buffer plano de tripletes.
 */
export function encodeProjectionQueries(
  queries: ReadonlyArray<{ lat: number; lon: number; minVertexIdx?: number }>
): Float64Array {
  const out = new Float64Array(queries.length * 3);
  for (let i = 0; i < queries.length; i++) {
    out[i * 3] = queries[i].lat;
    out[i * 3 + 1] = queries[i].lon;
    out[i * 3 + 2] = queries[i].minVertexIdx ?? 0;
  }
  return out;
}

export function parseProjectBatchOutput(flat: Float64Array): ProjectionResult[] {
  const count = Math.floor(flat.length / 6);
  const results: ProjectionResult[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 6;
    results[i] = {
      projLat: flat[o],
      projLon: flat[o + 1],
      distM: flat[o + 2],
      vertexIdx: flat[o + 3],
      cumDistM: flat[o + 4],
      bearingDeg: flat[o + 5],
    };
  }
  return results;
}

export function parseInterpolationOutput(flat: Float64Array): InterpolationResult | null {
  if (flat.length < 5) return null;
  return {
    lat: flat[0],
    lon: flat[1],
    bearingDeg: flat[2],
    vertexIdx: flat[3],
    cumDistM: flat[4],
  };
}

type GeoWorkerSuccess = Extract<GeoWorkerResponse, { ok: true }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface PendingCall {
  resolve: (value: GeoWorkerSuccess) => void;
  reject: (reason?: unknown) => void;
}

/**
 * Cliente RPC hacia el Web Worker que ejecuta Rust/WASM (`track-geo`) fuera del hilo principal.
 */
export class GeoWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();

  constructor(worker?: Worker) {
    this.worker =
      worker ??
      new Worker(new URL("../workers/geo.worker.ts", import.meta.url), {
        type: "module",
      });
    this.worker.addEventListener("message", (event: MessageEvent<GeoWorkerResponse>) => {
      const res = event.data;
      const entry = this.pending.get(res.id);
      if (!entry) return;
      this.pending.delete(res.id);
      if (!res.ok) {
        entry.reject(new Error(res.error));
      } else {
        entry.resolve(res);
      }
    });
    this.worker.addEventListener("error", (event) => {
      const err = new Error(event.message || "Error en geo.worker");
      for (const entry of this.pending.values()) {
        entry.reject(err);
      }
      this.pending.clear();
    });
  }

  private call(
    req: DistributiveOmit<GeoWorkerRequest, "id">,
    transfer: Transferable[] = []
  ): Promise<GeoWorkerSuccess> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...req, id } as GeoWorkerRequest, transfer);
    });
  }

  async ping(): Promise<{ durationMs: number }> {
    const res = await this.call({ type: "ping" });
    if (res.type !== "ping") throw new Error("Respuesta inesperada de ping");
    return { durationMs: res.durationMs };
  }

  async projectBatch(polyFlat: Float64Array, queriesFlat: Float64Array): Promise<BatchProjectionOutput> {
    const polyCopy = new Float64Array(polyFlat);
    const queriesCopy = new Float64Array(queriesFlat);
    const res = await this.call(
      { type: "projectBatch", polyFlat: polyCopy, queriesFlat: queriesCopy },
      [polyCopy.buffer, queriesCopy.buffer]
    );
    if (res.type !== "projectBatch") throw new Error("Respuesta inesperada de projectBatch");
    return {
      results: parseProjectBatchOutput(res.result),
      durationMs: res.durationMs,
    };
  }

  async interpolateAtDistance(
    polyFlat: Float64Array,
    targetDistM: number
  ): Promise<{ result: InterpolationResult | null; durationMs: number }> {
    const polyCopy = new Float64Array(polyFlat);
    const res = await this.call(
      { type: "interpolateAtDistance", polyFlat: polyCopy, targetDistM },
      [polyCopy.buffer]
    );
    if (res.type !== "interpolateAtDistance") {
      throw new Error("Respuesta inesperada de interpolateAtDistance");
    }
    return {
      result: parseInterpolationOutput(res.result),
      durationMs: res.durationMs,
    };
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}

let sharedClient: GeoWorkerClient | null = null;

export function getGeoClient(): GeoWorkerClient {
  if (!sharedClient) {
    sharedClient = new GeoWorkerClient();
  }
  return sharedClient;
}
