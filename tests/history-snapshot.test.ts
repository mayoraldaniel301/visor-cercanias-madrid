import { describe, expect, it } from "vitest";
import gtfsRaw from "../shared/gtfs-madrid.json";
import { buildMadridLiveFeed, type GtfsMadridIndex, type RawGtfsRtFeed } from "../shared/gtfs-core";
import { buildHistorySnapshot, decodeSnapshotGzip, encodeSnapshotGzip } from "../shared/history-snapshot";

const INDEX = gtfsRaw as unknown as GtfsMadridIndex;

describe("Etapa 1b: snapshots históricos comprimidos (gzip)", () => {
  it("comprime y descomprime un snapshot reproduciendo exactamente las posiciones en directo", async () => {
    const now = 1798495221;
    const vp: RawGtfsRtFeed = {
      header: { timestamp: String(now) },
      entity: [
        {
          id: "VP_C4b-20516",
          vehicle: {
            trip: { tripId: "1061L20516C4b" },
            position: { latitude: 40.471325, longitude: -3.6833096 },
            currentStatus: "STOPPED_AT",
            stopId: "17000",
            vehicle: { id: "20516", label: "C4b-20516-PLATF.(2)" },
          },
        },
      ],
    };

    const live = buildMadridLiveFeed(INDEX, vp, null, null, now);
    const snap = buildHistorySnapshot(live);
    const gz = await encodeSnapshotGzip(snap);
    const decoded = await decodeSnapshotGzip(gz);

    expect(gz.byteLength).toBeGreaterThan(20);
    expect(decoded.status).toBe("live");
    expect(decoded.feedTs).toBe(now);
    expect(decoded.trains).toHaveLength(1);
    expect(decoded.trains[0]).toEqual([
      "1061L20516C4b",
      "C4b",
      0,
      40.471325,
      -3.6833096,
      "STOPPED_AT",
      "17000",
      null,
      "2",
    ]);
  });

  it("conserva los huecos del feed como estado degraded sin inventar trenes", async () => {
    const live = buildMadridLiveFeed(INDEX, null, null, null, 1798495300);
    const snap = buildHistorySnapshot(live);
    const gz = await encodeSnapshotGzip(snap);
    const decoded = await decodeSnapshotGzip(gz);

    expect(decoded.status).toBe("degraded");
    expect(decoded.trains).toEqual([]);
  });
});
