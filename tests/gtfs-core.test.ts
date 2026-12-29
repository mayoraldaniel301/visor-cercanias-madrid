import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import gtfsRaw from "../shared/gtfs-madrid.json";
import {
  buildMadridLiveFeed,
  computeDelayWithValidation,
  getNextScheduledDeparture,
  getStationDepartures,
  parsePlatformLabel,
  resolveLiveFeedWithGrace,
  scheduledUnixFromServiceDate,
  type GtfsMadridIndex,
  type RawGtfsRtFeed,
} from "../shared/gtfs-core";

const INDEX = gtfsRaw as unknown as GtfsMadridIndex;

describe("parsePlatformLabel", () => {
  it("extrae vía numérica y descarta PLATF.(AP), PLATF.(-) y ausentes", () => {
    expect(parsePlatformLabel("C4b-20516-PLATF.(2)")).toBe("2");
    expect(parsePlatformLabel("C10-75168-PLATF.(12)")).toBe("12");
    expect(parsePlatformLabel("C5-19780-PLATF.(AP)")).toBeNull();
    expect(parsePlatformLabel("C2-75640-PLATF.(-)")).toBeNull();
    expect(parsePlatformLabel("C2-75640")).toBeNull();
    expect(parsePlatformLabel(null)).toBeNull();
  });
});

describe("buildMadridLiveFeed: filtro de núcleo y degradación", () => {
  it("rechaza vehículos de otros núcleos (Sevilla/Barcelona) y conserva solo Madrid", () => {
    const now = 1798495221;
    const vp: RawGtfsRtFeed = {
      header: { timestamp: String(now) },
      entity: [
        {
          id: "VP_C4-23667",
          vehicle: {
            trip: { tripId: "3061L23667C4" }, // Sevilla
            position: { latitude: 37.377792, longitude: -5.9795485 },
            currentStatus: "INCOMING_AT",
            stopId: "51100",
            vehicle: { id: "23667", label: "C4-23667-PLATF.(1)" },
          },
        },
        {
          id: "VP_C4b-20516",
          vehicle: {
            trip: { tripId: "1061L20516C4b" }, // Madrid
            position: { latitude: 40.471325, longitude: -3.6833096 },
            currentStatus: "STOPPED_AT",
            stopId: "17000",
            vehicle: { id: "20516", label: "C4b-20516-PLATF.(2)" },
          },
        },
      ],
    };

    const res = buildMadridLiveFeed(INDEX, vp, null, null, now);
    expect(res.status).toBe("live");
    expect(res.meta.nationalVehicles).toBe(2);
    expect(res.meta.madridVehicles).toBe(1);
    expect(res.meta.rejectedOtherNucleos).toBe(1);
    expect(res.trains[0].tripId).toBe("1061L20516C4b");
    expect(res.trains[0].platform).toBe("2");
  });

  it("degrada a horario teórico si el feed cae o supera 90 s de antigüedad", () => {
    const down = buildMadridLiveFeed(INDEX, null, null, null, 1798495221);
    expect(down.status).toBe("degraded");

    const stale = buildMadridLiveFeed(
      INDEX,
      { header: { timestamp: "1798495000" }, entity: [] },
      null,
      null,
      1798495200
    );
    expect(stale.status).toBe("degraded");
    expect(stale.ageSec).toBe(200);

    // En modo degradado, getStationDepartures devuelve solo "scheduled"
    const deps = getStationDepartures(INDEX, stale, "18000", 1798494000, { limit: 5 });
    expect(deps.length).toBeGreaterThan(0);
    expect(deps.every((d) => d.source === "scheduled")).toBe(true);
  });
});

describe("Cálculo de retraso: regla principal y validación cruzada", () => {
  it("calcula +9 min aunque el feed traiga delay = 0 cuando arrival.time es +9 min", () => {
    // 2026-12-28 22:58:00 CET = 1798495080; +9 min = 23:07:00 CET = 1798495620
    const tripId = "1061L75168C10";
    const vp: RawGtfsRtFeed = {
      header: { timestamp: "1798495221" },
      entity: [
        {
          id: "VP_C10-75168",
          vehicle: {
            trip: { tripId },
            currentStatus: "INCOMING_AT",
            stopId: "18004",
            vehicle: { id: "75168", label: "C10-75168-PLATF.(1)" },
          },
        },
      ],
    };
    const tu: RawGtfsRtFeed = {
      header: { timestamp: "1798495221" },
      entity: [
        {
          id: "TU_1061L75168C10",
          tripUpdate: {
            trip: { tripId, scheduleRelationship: "SCHEDULED" },
            delay: 0,
            stopTimeUpdate: [
              {
                stopId: "18004",
                arrival: { time: "1798495620", delay: 0 },
              },
            ],
          },
        },
      ],
    };

    const res = buildMadridLiveFeed(INDEX, vp, tu, null, 1798495221);
    expect(res.trains[0].delaySec).toBe(540);
    expect(Math.round((res.trains[0].delaySec ?? 0) / 60)).toBe(9);
    // delay = 0 no genera discrepancia (solo se valida cuando delay != 0)
    expect(res.meta.discrepancyCount).toBe(0);
  });

  it("registra discrepancia en ?debug=1 solo cuando feed.delay != 0 y difiere > 60 s", () => {
    const tripId = "1061L75168C10";
    const vp: RawGtfsRtFeed = {
      header: { timestamp: "1798495221" },
      entity: [
        {
          id: "VP_C10-75168",
          vehicle: {
            trip: { tripId },
            currentStatus: "INCOMING_AT",
            stopId: "18004",
            vehicle: { id: "75168" },
          },
        },
      ],
    };
    const tu: RawGtfsRtFeed = {
      header: { timestamp: "1798495221" },
      entity: [
        {
          id: "TU_1061L75168C10",
          tripUpdate: {
            trip: { tripId, scheduleRelationship: "SCHEDULED" },
            stopTimeUpdate: [{ stopId: "18004", arrival: { time: "1798495620", delay: 60 } }],
          },
        },
      ],
    };

    const res = buildMadridLiveFeed(INDEX, vp, tu, null, 1798495221);
    expect(res.trains[0].delaySec).toBe(540);
    expect(res.meta.discrepancyCount).toBe(1);
    expect(res.meta.discrepancies[0].diffSec).toBe(480);
  });

  it("maneja horas >= 24:00:00 y cambio de hora DST en Europe/Madrid", () => {
    // 2026-03-29 es cambio a horario de verano en España (02:00 -> 03:00 CEST)
    // Mediodía local (12:00 CEST = 10:00 UTC) - 12 h = 22:00 UTC del 28/03; +25h = 23:00 UTC del 29/03 = 01:00 CEST del 30/03
    const u = scheduledUnixFromServiceDate(20260329, 25 * 3600);
    const fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Madrid",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(u * 1000));
    expect(fmt).toBe("01:00");

    // 24:02:00 en madrugada del 2026-12-29 CET (ref 00:01 CET -> service_date 2026-12-28)
    const refMadrugada = Math.floor(Date.parse("2026-12-29T00:01:00+01:00") / 1000);
    const arrReal = Math.floor(Date.parse("2026-12-29T00:05:00+01:00") / 1000);
    const res = computeDelayWithValidation({
      arrivalTimeUnix: arrReal,
      scheduledSec: 24 * 3600 + 2 * 60,
      referenceUnix: refMadrugada,
    });
    expect(res.delaySec).toBe(180);
  });

  it("descarta desviaciones fuera de rango razonable (|retraso| > 60 min, ej. -287 min)", () => {
    const refMadrugada = Math.floor(Date.parse("2026-12-29T00:40:00+01:00") / 1000);
    const arrReal = Math.floor(Date.parse("2026-12-29T01:12:00+01:00") / 1000);
    // Programado 05:59 (21540 s) -> diferencia -287 min -> debe descartarse (null)
    const res = computeDelayWithValidation({
      arrivalTimeUnix: arrReal,
      scheduledSec: 5 * 3600 + 59 * 60,
      referenceUnix: refMadrugada,
    });
    expect(res.delaySec).toBeNull();
  });

  it("encuentra la próxima salida del día cuando no hay trenes en las próximas 2 horas", () => {
    const madrugada = Math.floor(Date.parse("2026-12-29T01:10:00+01:00") / 1000);
    const next = getNextScheduledDeparture(INDEX, "18000", madrugada);
    expect(next).not.toBeNull();
    expect(next!.scheduledUnix).toBeGreaterThan(madrugada);
  });

  it("propaga retraso a paradas siguientes y contempla CANCELED y SKIPPED", () => {
    const tripId = "1061L20516C4b";
    const compact = INDEX.trips[tripId];
    const pattern = INDEX.patterns[compact[2]];
    const nextStop = pattern.stops[1];
    const laterStop = pattern.stops[2];

    const vp: RawGtfsRtFeed = {
      header: { timestamp: "1798495221" },
      entity: [
        {
          id: "VP_1",
          vehicle: { trip: { tripId }, currentStatus: "IN_TRANSIT_TO", stopId: nextStop, vehicle: { id: "20516" } },
        },
      ],
    };
    const tu: RawGtfsRtFeed = {
      header: { timestamp: "1798495221" },
      entity: [
        {
          id: "TU_1",
          tripUpdate: {
            trip: { tripId, scheduleRelationship: "SCHEDULED" },
            stopTimeUpdate: [{ stopId: nextStop, arrival: { time: "1798495560" }, scheduleRelationship: "SKIPPED" }],
          },
        },
      ],
    };

    const live = buildMadridLiveFeed(INDEX, vp, tu, null, 1798495221);
    const atNext = getStationDepartures(INDEX, live, nextStop, 1798495221, { limit: 30 }).find(
      (d) => d.tripId === tripId
    );
    const atLater = getStationDepartures(INDEX, live, laterStop, 1798495221, { limit: 30 }).find(
      (d) => d.tripId === tripId
    );

    expect(atNext?.source).toBe("live");
    expect(atNext?.skipped).toBe(true);
    expect(atLater?.source).toBe("propagated");
  });
});

describe("Aviso de independencia, atribuciones y sistema de diseño", () => {
  it("mantiene el aviso visible y las licencias CC BY 4.0 y ODbL en el código de la app", () => {
    const mainTs = fs.readFileSync(path.resolve("src/main.ts"), "utf-8");
    expect(mainTs).toContain("App independiente, sin relación con Renfe ni Adif");
    expect(mainTs).toContain("CC BY 4.0");
    expect(mainTs).toContain("ODbL");
    expect(mainTs).toContain("Sin conexión a internet");
  });

  it("incluye modo claro/oscuro, objetivos táctiles >= 44px y prefers-reduced-motion en CSS", () => {
    const css = fs.readFileSync(path.resolve("src/style.css"), "utf-8");
    expect(css).toContain('[data-theme="light"]');
    expect(css).toContain('[data-theme="dark"]');
    expect(css).toContain("min-height: 44px");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });

  it("conserva últimos trenes válidos hasta 120 s si llega 0 trenes de Madrid y vacía si persiste", () => {
    const t0 = 1_798_540_000;
    const valid = {
      status: "live" as const,
      feedTimestamp: t0,
      fetchedAt: t0,
      ageSec: 0,
      trains: [
        {
          tripId: "T1",
          vehicleId: "V1",
          line: "C5",
          routeId: "R5",
          color: "#15803D",
          headsign: "Humanes",
          directionId: 0,
          platform: null,
          currentStatus: "STOPPED_AT" as const,
          stopId: "18000",
          position: { lat: 40.4065, lon: -3.6887 },
          vehicleTimestamp: t0,
          scheduleRelationship: "SCHEDULED" as const,
          nextStopId: "18000",
          nextArrivalUnix: t0 + 60,
          nextStopSkipped: false,
          delaySec: 0,
          delayDiscrepancy: false,
        },
      ],
      alerts: [],
      meta: { nationalVehicles: 1, madridVehicles: 1, rejectedOtherNucleos: 0, discrepancyCount: 0, discrepancies: [] },
    };
    const emptyIncoming = {
      ...valid,
      status: "degraded" as const,
      degradedReason: "Sin trenes de Madrid en el feed",
      trains: [],
      meta: { nationalVehicles: 280, madridVehicles: 0, rejectedOtherNucleos: 280, discrepancyCount: 0, discrepancies: [] },
    };

    const within120 = resolveLiveFeedWithGrace(valid, emptyIncoming, t0 + 45, 120);
    expect(within120.feed.status).toBe("degraded");
    expect(within120.feed.degradedReason).toContain("Dato desactualizado");
    expect(within120.feed.trains).toHaveLength(1);
    expect(within120.nextLastValid).not.toBeNull();

    const after120 = resolveLiveFeedWithGrace(valid, emptyIncoming, t0 + 125, 120);
    expect(after120.feed.trains).toHaveLength(0);
    expect(after120.nextLastValid).toBeNull();
  });
});
