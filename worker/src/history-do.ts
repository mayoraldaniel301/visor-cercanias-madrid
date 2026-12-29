import { DurableObject } from "cloudflare:workers";
import gtfsIndexRaw from "../../shared/gtfs-madrid.json";
import { buildMadridLiveFeed, type GtfsMadridIndex, type RawGtfsRtFeed } from "../../shared/gtfs-core";
import { buildHistorySnapshot, decodeSnapshotGzip, encodeSnapshotGzip } from "../../shared/history-snapshot";

const GTFS_INDEX = gtfsIndexRaw as unknown as GtfsMadridIndex;
const SAMPLE_INTERVAL_MS = 30_000;
const RETENTION_SEC = 48 * 3600;

async function fetchJsonSafe(url: string): Promise<RawGtfsRtFeed | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "VisorCercaniasMadrid-Recorder/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    return (await res.json()) as RawGtfsRtFeed;
  } catch {
    return null;
  }
}

export class HistoryRecorderDO extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS snapshots (
          ts INTEGER PRIMARY KEY,
          feed_ts INTEGER,
          bytes INTEGER NOT NULL,
          payload BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          alarms INTEGER NOT NULL DEFAULT 0,
          writes INTEGER NOT NULL DEFAULT 0,
          last_error TEXT
        );
        INSERT OR IGNORE INTO meta (id, alarms, writes) VALUES (1, 0, 0);
      `);
    });
  }

  async recordOnce(): Promise<{ ts: number; bytes: number; trainCount: number }> {
    const nowUnix = Math.floor(Date.now() / 1000);
    const [vp, tu, al] = await Promise.all([
      fetchJsonSafe("https://gtfsrt.renfe.com/vehicle_positions.json"),
      fetchJsonSafe("https://gtfsrt.renfe.com/trip_updates.json"),
      fetchJsonSafe("https://gtfsrt.renfe.com/alerts.json"),
    ]);

    const live = buildMadridLiveFeed(GTFS_INDEX, vp, tu, al, nowUnix, 120);
    const snap = buildHistorySnapshot(live);
    const gz = await encodeSnapshotGzip(snap);

    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO snapshots (ts, feed_ts, bytes, payload) VALUES (?, ?, ?, ?)",
      nowUnix,
      live.feedTimestamp,
      gz.byteLength,
      gz
    );
    this.ctx.storage.sql.exec("DELETE FROM snapshots WHERE ts < ?", nowUnix - RETENTION_SEC);
    this.ctx.storage.sql.exec("UPDATE meta SET writes = writes + 1, last_error = NULL WHERE id = 1");

    return { ts: nowUnix, bytes: gz.byteLength, trainCount: snap.trains.length };
  }

  async alarm(): Promise<void> {
    this.ctx.storage.sql.exec("UPDATE meta SET alarms = alarms + 1 WHERE id = 1");
    try {
      await this.recordOnce();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.ctx.storage.sql.exec("UPDATE meta SET last_error = ? WHERE id = 1", msg);
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + SAMPLE_INTERVAL_MS);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/start") {
      const existing = await this.ctx.storage.getAlarm();
      let recorded = null;
      if (existing === null) {
        recorded = await this.recordOnce();
        await this.ctx.storage.setAlarm(Date.now() + SAMPLE_INTERVAL_MS);
      }
      return Response.json({
        armed: true,
        nextAlarmAt: existing ?? Date.now() + SAMPLE_INTERVAL_MS,
        recordedNow: recorded,
      });
    }

    if (url.pathname === "/status") {
      const nextAlarm = await this.ctx.storage.getAlarm();
      const metaRow = this.ctx.storage.sql
        .exec<{ alarms: number; writes: number; last_error: string | null }>(
          "SELECT alarms, writes, last_error FROM meta WHERE id = 1"
        )
        .one();
      const agg = this.ctx.storage.sql
        .exec<{ cnt: number; total_bytes: number | null; min_ts: number | null; max_ts: number | null }>(
          "SELECT COUNT(*) AS cnt, SUM(bytes) AS total_bytes, MIN(ts) AS min_ts, MAX(ts) AS max_ts FROM snapshots"
        )
        .one();

      return Response.json({
        armed: nextAlarm !== null,
        nextAlarmAt: nextAlarm,
        storageBackend: "do-sqlite (R2 pendiente de activar en Dashboard)",
        retentionHours: 48,
        intervalSec: 30,
        alarms: metaRow.alarms,
        writes: metaRow.writes,
        lastError: metaRow.last_error,
        snapshotCount: agg.cnt,
        totalBytes: agg.total_bytes ?? 0,
        oldestTs: agg.min_ts,
        newestTs: agg.max_ts,
      });
    }

    if (url.pathname === "/latest") {
      const rows = this.ctx.storage.sql
        .exec<{ ts: number; bytes: number; payload: ArrayBuffer }>(
          "SELECT ts, bytes, payload FROM snapshots ORDER BY ts DESC LIMIT 1"
        )
        .toArray();
      if (rows.length === 0) {
        return Response.json({ error: "Sin snapshots grabados aún" }, { status: 404 });
      }
      const row = rows[0];
      const decoded = await decodeSnapshotGzip(new Uint8Array(row.payload));
      return Response.json({
        storedTs: row.ts,
        compressedBytes: row.bytes,
        snapshot: decoded,
      });
    }

    return new Response("Not found", { status: 404 });
  }
}
