import type { LiveFeedResponse, MadridTrain } from "./gtfs-core";

// [tripId, line, directionId, lat, lon, currentStatus, stopId, delaySec, platform]
export type CompactSnapshotTrain = [
  string,
  string,
  number,
  number | null,
  number | null,
  MadridTrain["currentStatus"],
  string,
  number | null,
  string | null,
];

export interface HistorySnapshot {
  v: 1;
  ts: number;
  feedTs: number | null;
  status: "live" | "degraded";
  trains: CompactSnapshotTrain[];
}

export function buildHistorySnapshot(live: LiveFeedResponse): HistorySnapshot {
  return {
    v: 1,
    ts: live.fetchedAt,
    feedTs: live.feedTimestamp,
    status: live.status,
    trains: live.trains.map((t) => [
      t.tripId,
      t.line,
      t.directionId,
      t.position ? t.position.lat : null,
      t.position ? t.position.lon : null,
      t.currentStatus,
      t.stopId,
      t.delaySec,
      t.platform,
    ]),
  };
}

export async function encodeSnapshotGzip(snapshot: HistorySnapshot): Promise<Uint8Array> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(snapshot));
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  await writer.write(jsonBytes);
  await writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function decodeSnapshotGzip(gzBytes: Uint8Array): Promise<HistorySnapshot> {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  await writer.write(gzBytes as Uint8Array<ArrayBuffer>);
  await writer.close();
  const text = await new Response(ds.readable).text();
  return JSON.parse(text) as HistorySnapshot;
}
