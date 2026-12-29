import initWasm, {
  interpolate_at_distance,
  project_batch_f64,
} from "../wasm/track_geo.js";

export type GeoWorkerRequest =
  | { id: number; type: "ping" }
  | {
      id: number;
      type: "projectBatch";
      polyFlat: Float64Array;
      queriesFlat: Float64Array;
    }
  | {
      id: number;
      type: "interpolateAtDistance";
      polyFlat: Float64Array;
      targetDistM: number;
    };

export type GeoWorkerResponse =
  | { id: number; ok: true; type: "ping"; durationMs: number }
  | {
      id: number;
      ok: true;
      type: "projectBatch";
      result: Float64Array;
      durationMs: number;
    }
  | {
      id: number;
      ok: true;
      type: "interpolateAtDistance";
      result: Float64Array;
      durationMs: number;
    }
  | { id: number; ok: false; error: string };

let wasmReady: Promise<unknown> | null = null;

function postReply(res: GeoWorkerResponse, transfer: Transferable[] = []): void {
  (
    self as unknown as {
      postMessage: (message: GeoWorkerResponse, transfer: Transferable[]) => void;
    }
  ).postMessage(res, transfer);
}

function ensureWasm(): Promise<unknown> {
  if (!wasmReady) {
    wasmReady = initWasm();
  }
  return wasmReady;
}

self.addEventListener("message", async (event: MessageEvent<GeoWorkerRequest>) => {
  const msg = event.data;
  try {
    const t0 = performance.now();
    await ensureWasm();

    if (msg.type === "ping") {
      const durationMs = performance.now() - t0;
      const res: GeoWorkerResponse = { id: msg.id, ok: true, type: "ping", durationMs };
      postReply(res);
      return;
    }

    if (msg.type === "projectBatch") {
      const tCalc0 = performance.now();
      const raw = project_batch_f64(msg.polyFlat, msg.queriesFlat);
      const durationMs = performance.now() - tCalc0;
      const copy = new Float64Array(raw);
      const res: GeoWorkerResponse = {
        id: msg.id,
        ok: true,
        type: "projectBatch",
        result: copy,
        durationMs,
      };
      postReply(res, [copy.buffer]);
      return;
    }

    if (msg.type === "interpolateAtDistance") {
      const tCalc0 = performance.now();
      const raw = interpolate_at_distance(msg.polyFlat, msg.targetDistM);
      const durationMs = performance.now() - tCalc0;
      const copy = new Float64Array(raw);
      const res: GeoWorkerResponse = {
        id: msg.id,
        ok: true,
        type: "interpolateAtDistance",
        result: copy,
        durationMs,
      };
      postReply(res, [copy.buffer]);
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const res: GeoWorkerResponse = { id: msg.id, ok: false, error };
    postReply(res);
  }
});
