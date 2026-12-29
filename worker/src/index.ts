import gtfsIndexRaw from "../../shared/gtfs-madrid.json";
import {
  buildMadridLiveFeed,
  getStationDepartures,
  type GtfsMadridIndex,
  type LiveFeedResponse,
  type RawGtfsRtFeed,
} from "../../shared/gtfs-core";
export { HistoryRecorderDO } from "./history-do";

interface Env {
  HISTORY_DO: DurableObjectNamespace;
}

const GTFS_INDEX = gtfsIndexRaw as unknown as GtfsMadridIndex;

const VP_URL = "https://gtfsrt.renfe.com/vehicle_positions.json";
const TU_URL = "https://gtfsrt.renfe.com/trip_updates.json";
const AL_URL = "https://gtfsrt.renfe.com/alerts.json";
const CACHE_TTL_SEC = 20;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

async function fetchJsonSafe(url: string): Promise<RawGtfsRtFeed | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "VisorCercaniasMadrid-Worker/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    return (await res.json()) as RawGtfsRtFeed;
  } catch {
    return null;
  }
}

async function getLiveFeedCached(ctx: ExecutionContext, originUrl: string): Promise<LiveFeedResponse> {
  const cache = caches.default;
  const cacheKey = new Request(`${originUrl}/__internal/live-v1`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const data = (await cached.json()) as LiveFeedResponse;
    return { ...data, cacheHit: true };
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  const [vp, tu, al] = await Promise.all([
    fetchJsonSafe(VP_URL),
    fetchJsonSafe(TU_URL),
    fetchJsonSafe(AL_URL),
  ]);

  const payload = buildMadridLiveFeed(GTFS_INDEX, vp, tu, al, nowUnix, 120);
  const cacheRes = new Response(JSON.stringify(payload), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${CACHE_TTL_SEC}`,
    },
  });

  if (payload.status === "live") {
    ctx.waitUntil(cache.put(cacheKey, cacheRes.clone()));
  }

  return { ...payload, cacheHit: false };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const origin = url.origin;

    // Endpoints internos de Etapa 1b (grabación histórica; sin interfaz pública)
    if (url.pathname.startsWith("/api/internal/history/")) {
      const id = env.HISTORY_DO.idFromName("madrid-recorder-v1");
      const stub = env.HISTORY_DO.get(id);
      const subPath = url.pathname.replace("/api/internal/history", "");
      const doRes = await stub.fetch(new Request(`https://do.internal${subPath}`, { method: request.method }));
      const body = await doRes.text();
      return new Response(body, {
        status: doRes.status,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
      });
    }

    if (url.pathname === "/api/health") {
      return Response.json(
        {
          ok: true,
          gtfsGeneratedAt: GTFS_INDEX.generatedAt,
          stops: Object.keys(GTFS_INDEX.stops).length,
          routes: GTFS_INDEX.routes.length,
          trips: Object.keys(GTFS_INDEX.trips).length,
        },
        { headers: CORS_HEADERS }
      );
    }

    if (url.pathname === "/api/live") {
      const live = await getLiveFeedCached(ctx, origin);
      return Response.json(live, {
        headers: {
          ...CORS_HEADERS,
          "Cache-Control": `public, max-age=${CACHE_TTL_SEC}`,
          "X-Cache": live.cacheHit ? "HIT" : "MISS",
        },
      });
    }

    if (url.pathname === "/api/departures") {
      const stationId = (url.searchParams.get("station") ?? "").trim();
      const lineFilter = (url.searchParams.get("line") ?? "").trim();
      const stop = GTFS_INDEX.stops[stationId];
      if (!stop) {
        return Response.json(
          { error: "Estación no encontrada en Cercanías Madrid", stationId },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      const live = await getLiveFeedCached(ctx, origin);
      const nowUnix = Math.floor(Date.now() / 1000);
      const departures = getStationDepartures(GTFS_INDEX, live, stationId, nowUnix, {
        lineFilter: lineFilter || undefined,
        limit: 25,
      });

      return Response.json(
        {
          status: live.status,
          degradedReason: live.degradedReason,
          feedTimestamp: live.feedTimestamp,
          fetchedAt: live.fetchedAt,
          ageSec: live.ageSec,
          cacheHit: live.cacheHit,
          station: { id: stationId, ...stop },
          departures,
          meta: live.meta,
        },
        {
          headers: {
            ...CORS_HEADERS,
            "Cache-Control": `public, max-age=${CACHE_TTL_SEC}`,
            "X-Cache": live.cacheHit ? "HIT" : "MISS",
          },
        }
      );
    }

    return Response.json(
      {
        service: "visor-cercanias-madrid-api",
        endpoints: ["/api/health", "/api/live", "/api/departures?station=18000"],
      },
      { status: 200, headers: CORS_HEADERS }
    );
  },
};
