export interface GtfsStop {
  name: string;
  lat: number;
  lon: number;
  lines: string[];
}

export interface GtfsRoute {
  id: string;
  shortName: string;
  longName: string;
  color: string;
}

export interface GtfsPattern {
  stops: string[];
  offsets: number[];
}

// [routeIdx, serviceIdx, patternIdx, startSec, headsignIdx, directionId]
export type CompactTrip = [number, number, number, number, number, number];

// [serviceId, daysBitmask (bit0=Mon..bit6=Sun), startDateYYYYMMDD, endDateYYYYMMDD]
export type CompactService = [string, number, number, number];

export interface GtfsMadridIndex {
  generatedAt: string;
  stops: Record<string, GtfsStop>;
  routes: GtfsRoute[];
  services: CompactService[];
  headsigns: string[];
  patterns: GtfsPattern[];
  trips: Record<string, CompactTrip>;
}

export interface RawGtfsRtFeed {
  header?: { timestamp?: string | number };
  entity?: Array<Record<string, unknown>>;
}

export interface MadridTrain {
  tripId: string;
  vehicleId: string;
  line: string;
  routeId: string;
  color: string;
  headsign: string;
  directionId: number;
  platform: string | null;
  currentStatus: "INCOMING_AT" | "IN_TRANSIT_TO" | "STOPPED_AT" | "UNKNOWN";
  stopId: string;
  position: { lat: number; lon: number } | null;
  vehicleTimestamp: number;
  scheduleRelationship: "SCHEDULED" | "CANCELED" | "ADDED";
  nextStopId: string | null;
  nextArrivalUnix: number | null;
  nextStopSkipped: boolean;
  delaySec: number | null;
  delayDiscrepancy: boolean;
}

export interface DiscrepancyDetail {
  tripId: string;
  stopId: string;
  computedDelaySec: number;
  feedDelaySec: number;
  diffSec: number;
}

export interface MadridAlert {
  id: string;
  text: string;
  routeIds: string[];
  stopIds: string[];
}

export interface LiveFeedResponse {
  status: "live" | "degraded";
  degradedReason?: string;
  feedTimestamp: number | null;
  fetchedAt: number;
  ageSec: number | null;
  cacheHit?: boolean;
  trains: MadridTrain[];
  alerts: MadridAlert[];
  meta: {
    nationalVehicles: number;
    madridVehicles: number;
    rejectedOtherNucleos: number;
    discrepancyCount: number;
    discrepancies: DiscrepancyDetail[];
  };
}

export type DepartureSource = "live" | "propagated" | "scheduled";

export interface StationDeparture {
  tripId: string;
  line: string;
  color: string;
  headsign: string;
  platform: string | null;
  scheduledUnix: number;
  expectedUnix: number;
  minutesAway: number;
  delaySec: number | null;
  source: DepartureSource;
  canceled: boolean;
  skipped: boolean;
  currentStatus?: MadridTrain["currentStatus"];
}

export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Extrae vía numérica de vehicle.label (p. ej. "C4b-20516-PLATF.(2)" -> "2").
 * Trata "PLATF.(AP)", "PLATF.(-)" o similares como sin vía numérica (null).
 */
export function parsePlatformLabel(label?: string | null): string | null {
  if (!label) return null;
  const match = /PLATF\.\((\d+)\)/.exec(label);
  return match ? match[1] : null;
}

const madridPartsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  weekday: "short",
});

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

export function getMadridDateParts(unixSec: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  yyyymmdd: number;
  weekdayBit: number;
} {
  const parts = madridPartsFmt.formatToParts(new Date(unixSec * 1000));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    yyyymmdd: year * 10000 + month * 100 + day,
    weekdayBit: WEEKDAY_MAP[map.weekday] ?? 0,
  };
}

export function addDaysYyyymmdd(yyyymmdd: number, deltaDays: number): number {
  const y = Math.floor(yyyymmdd / 10000);
  const m = Math.floor((yyyymmdd % 10000) / 100) - 1;
  const d = yyyymmdd % 100;
  const dt = new Date(Date.UTC(y, m, d + deltaDays, 12, 0, 0));
  return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
}

/**
 * Calcula el timestamp Unix exacto para una hora GTFS (en segundos desde 00:00, pudiendo ser >= 86400)
 * en un service_date YYYYMMDD de Europe/Madrid según la regla GTFS (mediodía local - 12 h).
 */
export function scheduledUnixFromServiceDate(serviceYyyymmdd: number, secFromMidnight: number): number {
  const y = Math.floor(serviceYyyymmdd / 10000);
  const m = Math.floor((serviceYyyymmdd % 10000) / 100) - 1;
  const d = serviceYyyymmdd % 100;
  // 12:00 UTC del día como punto de partida para medir el offset real de Europe/Madrid ese día
  const utcNoon = Math.floor(Date.UTC(y, m, d, 12, 0, 0) / 1000);
  const madridAtUtcNoon = getMadridDateParts(utcNoon);
  const offsetSec = (madridAtUtcNoon.hour - 12) * 3600 + madridAtUtcNoon.minute * 60 + madridAtUtcNoon.second;
  const madridNoonUnix = utcNoon - offsetSec;
  const serviceMidnightUnix = madridNoonUnix - 12 * 3600;
  return serviceMidnightUnix + secFromMidnight;
}

export function isServiceActiveOnDate(service: CompactService, yyyymmdd: number, weekdayBit: number): boolean {
  const [, daysMask, startDate, endDate] = service;
  if (yyyymmdd < startDate || yyyymmdd > endDate) return false;
  return (daysMask & (1 << weekdayBit)) !== 0;
}

export const MAX_REASONABLE_DELAY_SEC = 3600; // Descartar desviaciones > 60 min (error de emparejamiento nocturno/cambio de día)

/**
 * Regla principal de retraso:
 * - Fuente principal: arrivalTimeUnix - scheduledUnix (stop_times.txt).
 * - Descarta desviaciones fuera de rango razonable (|retraso| > 60 min).
 * - feedDelaySec: solo validación cruzada cuando sea != 0; si |feedDelaySec - computed| > 60 s -> discrepancy.
 */
export function computeDelayWithValidation(params: {
  arrivalTimeUnix: number;
  scheduledSec: number;
  referenceUnix: number;
  feedDelaySec?: number | null;
}): {
  delaySec: number | null;
  scheduledUnix: number;
  discrepancy: boolean;
  diffSec: number;
} {
  const refParts = getMadridDateParts(params.referenceUnix);
  let serviceDate = refParts.yyyymmdd;
  if (params.scheduledSec >= 86400 && refParts.hour < 6) {
    serviceDate = addDaysYyyymmdd(serviceDate, -1);
  }
  const scheduledUnix = scheduledUnixFromServiceDate(serviceDate, params.scheduledSec);
  const rawDelaySec = params.arrivalTimeUnix - scheduledUnix;
  if (Math.abs(rawDelaySec) > MAX_REASONABLE_DELAY_SEC) {
    return { delaySec: null, scheduledUnix, discrepancy: false, diffSec: 0 };
  }

  let discrepancy = false;
  let diffSec = 0;
  if (params.feedDelaySec !== undefined && params.feedDelaySec !== null && params.feedDelaySec !== 0) {
    diffSec = Math.abs(params.feedDelaySec - rawDelaySec);
    if (diffSec > 60) {
      discrepancy = true;
    }
  }
  return { delaySec: rawDelaySec, scheduledUnix, discrepancy, diffSec };
}

export function buildMadridLiveFeed(
  index: GtfsMadridIndex,
  vpFeed: RawGtfsRtFeed | null,
  tuFeed: RawGtfsRtFeed | null,
  alertsFeed: RawGtfsRtFeed | null,
  nowUnixSec: number,
  staleThresholdSec = 120
): LiveFeedResponse {
  if (!vpFeed || !Array.isArray(vpFeed.entity)) {
    return {
      status: "degraded",
      degradedReason: "Feed de posiciones no disponible",
      feedTimestamp: null,
      fetchedAt: nowUnixSec,
      ageSec: null,
      trains: [],
      alerts: [],
      meta: {
        nationalVehicles: 0,
        madridVehicles: 0,
        rejectedOtherNucleos: 0,
        discrepancyCount: 0,
        discrepancies: [],
      },
    };
  }

  const feedTs = vpFeed.header?.timestamp ? Number(vpFeed.header.timestamp) : null;
  const ageSec = feedTs ? Math.max(0, nowUnixSec - feedTs) : null;
  const isStale = feedTs === null || (ageSec !== null && ageSec > staleThresholdSec);

  // Indexar trip_updates por tripId
  const tuByTripId = new Map<string, Record<string, unknown>>();
  if (tuFeed && Array.isArray(tuFeed.entity)) {
    for (const ent of tuFeed.entity) {
      const tu = ent.tripUpdate as Record<string, unknown> | undefined;
      if (!tu) continue;
      const trip = tu.trip as Record<string, unknown> | undefined;
      const tid = String(trip?.tripId ?? "").trim();
      if (tid && tid in index.trips) {
        tuByTripId.set(tid, tu);
      }
    }
  }

  const trains: MadridTrain[] = [];
  const discrepancies: DiscrepancyDetail[] = [];
  let nationalVehicles = 0;
  let rejectedOtherNucleos = 0;

  for (const ent of vpFeed.entity) {
    const v = ent.vehicle as Record<string, unknown> | undefined;
    if (!v) continue;
    nationalVehicles++;

    const tripObj = v.trip as Record<string, unknown> | undefined;
    const tid = String(tripObj?.tripId ?? "").trim();
    const compactTrip = index.trips[tid];
    if (!compactTrip) {
      rejectedOtherNucleos++;
      continue;
    }

    const [routeIdx, , patternIdx, startSec, headsignIdx, directionId] = compactTrip;
    const route = index.routes[routeIdx];
    const pattern = index.patterns[patternIdx];
    const headsign = index.headsigns[headsignIdx] ?? route.longName;

    const vehObj = v.vehicle as Record<string, unknown> | undefined;
    const posObj = v.position as Record<string, unknown> | undefined;
    const label = typeof vehObj?.label === "string" ? vehObj.label : null;

    const tu = tuByTripId.get(tid);
    const tuTrip = tu?.trip as Record<string, unknown> | undefined;
    const schedRelRaw = String(tuTrip?.scheduleRelationship ?? "SCHEDULED");
    const scheduleRelationship: MadridTrain["scheduleRelationship"] =
      schedRelRaw === "CANCELED" ? "CANCELED" : schedRelRaw === "ADDED" ? "ADDED" : "SCHEDULED";

    const stus = (tu?.stopTimeUpdate as Array<Record<string, unknown>> | undefined) ?? [];
    const stu0 = stus[0];
    const nextStopId = stu0?.stopId ? String(stu0.stopId).trim() : null;
    const nextStopSkipped = String(stu0?.scheduleRelationship ?? "") === "SKIPPED";
    const arrivalObj = stu0?.arrival as Record<string, unknown> | undefined;
    const nextArrivalUnix = arrivalObj?.time !== undefined ? Number(arrivalObj.time) : null;

    const feedDelayRaw =
      arrivalObj?.delay !== undefined
        ? Number(arrivalObj.delay)
        : tu?.delay !== undefined
          ? Number(tu.delay)
          : null;

    let delaySec: number | null = null;
    let delayDiscrepancy = false;

    if (nextStopId && nextArrivalUnix !== null && scheduleRelationship !== "CANCELED") {
      const stopPosInPattern = pattern.stops.indexOf(nextStopId);
      if (stopPosInPattern >= 0) {
        const scheduledSec = startSec + pattern.offsets[stopPosInPattern];
        const res = computeDelayWithValidation({
          arrivalTimeUnix: nextArrivalUnix,
          scheduledSec,
          referenceUnix: nextArrivalUnix,
          feedDelaySec: feedDelayRaw,
        });
        delaySec = res.delaySec;
        delayDiscrepancy = res.discrepancy;
        if (res.discrepancy && res.delaySec !== null && feedDelayRaw !== null) {
          discrepancies.push({
            tripId: tid,
            stopId: nextStopId,
            computedDelaySec: res.delaySec,
            feedDelaySec: feedDelayRaw,
            diffSec: res.diffSec,
          });
        }
      }
    }

    const rawStatus = String(v.currentStatus ?? "UNKNOWN");
    const currentStatus: MadridTrain["currentStatus"] =
      rawStatus === "INCOMING_AT" || rawStatus === "IN_TRANSIT_TO" || rawStatus === "STOPPED_AT"
        ? rawStatus
        : "UNKNOWN";

    trains.push({
      tripId: tid,
      vehicleId: String(vehObj?.id ?? ent.id ?? tid),
      line: route.shortName,
      routeId: route.id,
      color: route.color,
      headsign,
      directionId,
      platform: parsePlatformLabel(label),
      currentStatus,
      stopId: String(v.stopId ?? "").trim(),
      position:
        posObj && posObj.latitude !== undefined && posObj.longitude !== undefined
          ? { lat: Number(posObj.latitude), lon: Number(posObj.longitude) }
          : null,
      vehicleTimestamp: Number(v.timestamp ?? feedTs ?? nowUnixSec),
      scheduleRelationship,
      nextStopId,
      nextArrivalUnix,
      nextStopSkipped,
      delaySec,
      delayDiscrepancy,
    });
  }

  // Filtrar alerts a Madrid
  const madridRouteIds = new Set(index.routes.map((r) => r.id));
  const alerts: MadridAlert[] = [];
  if (alertsFeed && Array.isArray(alertsFeed.entity)) {
    for (const ent of alertsFeed.entity) {
      const al = ent.alert as Record<string, unknown> | undefined;
      if (!al) continue;
      const ies = (al.informedEntity as Array<Record<string, unknown>> | undefined) ?? [];
      const routeIds: string[] = [];
      const stopIds: string[] = [];
      let matchesMadrid = false;
      for (const ie of ies) {
        const rid = ie.routeId ? String(ie.routeId).trim() : "";
        const sid = ie.stopId ? String(ie.stopId).trim() : "";
        if (rid && madridRouteIds.has(rid)) {
          matchesMadrid = true;
          routeIds.push(rid);
        }
        if (sid && sid in index.stops) {
          matchesMadrid = true;
          stopIds.push(sid);
        }
      }
      if (!matchesMadrid) continue;
      const desc = al.descriptionText as { translation?: Array<{ text?: string }> } | undefined;
      const text = desc?.translation?.[0]?.text?.trim() ?? "";
      if (text) {
        alerts.push({
          id: String(ent.id ?? ""),
          text,
          routeIds: Array.from(new Set(routeIds)),
          stopIds: Array.from(new Set(stopIds)),
        });
      }
    }
  }

  const noMadridTrains = trains.length === 0;
  const degraded = isStale || noMadridTrains;

  return {
    status: degraded ? "degraded" : "live",
    degradedReason: isStale
      ? `Dato desactualizado (${ageSec ?? "?"} s)`
      : noMadridTrains
        ? "Sin trenes de Madrid en el feed"
        : undefined,
    feedTimestamp: feedTs,
    fetchedAt: nowUnixSec,
    ageSec,
    trains,
    alerts,
    meta: {
      nationalVehicles,
      madridVehicles: trains.length,
      rejectedOtherNucleos,
      discrepancyCount: discrepancies.length,
      discrepancies,
    },
  };
}

export function getStationDepartures(
  index: GtfsMadridIndex,
  liveFeed: LiveFeedResponse | null,
  stationId: string,
  nowUnixSec: number,
  options?: { lineFilter?: string; limit?: number; windowSec?: number }
): StationDeparture[] {
  const limit = options?.limit ?? 20;
  const windowSec = options?.windowSec ?? 7200;
  const lineFilter = options?.lineFilter?.trim().toUpperCase();
  const results: StationDeparture[] = [];
  const seenTrips = new Set<string>();

  const nowParts = getMadridDateParts(nowUnixSec);
  const yesterdayYyyymmdd = addDaysYyyymmdd(nowParts.yyyymmdd, -1);
  const yesterdayParts = getMadridDateParts(nowUnixSec - 86400);

  // 1. Trenes en directo (si el feed está vivo y no degradado)
  if (liveFeed && liveFeed.status === "live") {
    for (const tr of liveFeed.trains) {
      if (lineFilter && tr.line.toUpperCase() !== lineFilter) continue;
      const compactTrip = index.trips[tr.tripId];
      if (!compactTrip) continue;
      const [, , patternIdx, startSec] = compactTrip;
      const pattern = index.patterns[patternIdx];
      const targetIdx = pattern.stops.indexOf(stationId);
      if (targetIdx < 0) continue;

      const nextIdx = tr.nextStopId ? pattern.stops.indexOf(tr.nextStopId) : -1;
      // Si el tren ya pasó esta estación (excepto si está parado aquí ahora mismo), omitir
      if (nextIdx >= 0 && targetIdx < nextIdx && !(tr.stopId === stationId && tr.currentStatus === "STOPPED_AT")) {
        continue;
      }

      const scheduledSec = startSec + pattern.offsets[targetIdx];
      let svcDate = nowParts.yyyymmdd;
      if (scheduledSec >= 86400 && nowParts.hour < 6) {
        svcDate = yesterdayYyyymmdd;
      }
      const scheduledUnix = scheduledUnixFromServiceDate(svcDate, scheduledSec);

      const isExactNextStop = tr.nextStopId === stationId;
      const canceled = tr.scheduleRelationship === "CANCELED";
      const skipped = isExactNextStop && tr.nextStopSkipped;

      let expectedUnix = scheduledUnix;
      let source: DepartureSource = "propagated";
      if (isExactNextStop && tr.nextArrivalUnix !== null && tr.delaySec !== null) {
        expectedUnix = tr.nextArrivalUnix;
        source = "live";
      } else if (tr.delaySec !== null && Math.abs(tr.delaySec) <= MAX_REASONABLE_DELAY_SEC) {
        expectedUnix = scheduledUnix + tr.delaySec;
        source = "propagated";
      } else {
        source = "scheduled";
      }

      if (expectedUnix < nowUnixSec - 60 || expectedUnix > nowUnixSec + windowSec) continue;

      seenTrips.add(tr.tripId);
      results.push({
        tripId: tr.tripId,
        line: tr.line,
        color: tr.color,
        headsign: tr.headsign,
        platform: isExactNextStop || tr.stopId === stationId ? tr.platform : null,
        scheduledUnix,
        expectedUnix,
        minutesAway: Math.max(0, Math.round((expectedUnix - nowUnixSec) / 60)),
        delaySec: tr.delaySec,
        source,
        canceled,
        skipped,
        currentStatus: tr.stopId === stationId ? tr.currentStatus : undefined,
      });
    }
  }

  // 2. Horarios teóricos del GTFS estático (para degradación o viajes aún no activos)
  for (const [tripId, compactTrip] of Object.entries(index.trips)) {
    if (seenTrips.has(tripId)) continue;
    const [routeIdx, serviceIdx, patternIdx, startSec, headsignIdx] = compactTrip;
    const route = index.routes[routeIdx];
    if (lineFilter && route.shortName.toUpperCase() !== lineFilter) continue;

    const pattern = index.patterns[patternIdx];
    const targetIdx = pattern.stops.indexOf(stationId);
    if (targetIdx < 0) continue;

    const service = index.services[serviceIdx];
    if (!service) continue;

    const scheduledSec = startSec + pattern.offsets[targetIdx];
    let svcDate = nowParts.yyyymmdd;
    let svcWeekday = nowParts.weekdayBit;
    if (scheduledSec >= 86400 && nowParts.hour < 6) {
      svcDate = yesterdayYyyymmdd;
      svcWeekday = yesterdayParts.weekdayBit;
    }

    if (!isServiceActiveOnDate(service, svcDate, svcWeekday)) continue;

    const scheduledUnix = scheduledUnixFromServiceDate(svcDate, scheduledSec);
    if (scheduledUnix < nowUnixSec - 60 || scheduledUnix > nowUnixSec + windowSec) continue;

    results.push({
      tripId,
      line: route.shortName,
      color: route.color,
      headsign: index.headsigns[headsignIdx] ?? route.longName,
      platform: null,
      scheduledUnix,
      expectedUnix: scheduledUnix,
      minutesAway: Math.max(0, Math.round((scheduledUnix - nowUnixSec) / 60)),
      delaySec: null,
      source: "scheduled",
      canceled: false,
      skipped: false,
    });
  }

  results.sort((a, b) => a.expectedUnix - b.expectedUnix);
  return results.slice(0, limit);
}

/**
 * Busca la próxima salida programada (hasta 12 h adelante, incluyendo el día siguiente)
 * para mostrarla en el estado vacío nocturno.
 */
export function getNextScheduledDeparture(
  index: GtfsMadridIndex,
  stationId: string,
  nowUnixSec: number,
  lineFilter?: string
): { line: string; color: string; headsign: string; scheduledUnix: number } | null {
  const filterNorm = lineFilter?.trim().toUpperCase();
  let best: { line: string; color: string; headsign: string; scheduledUnix: number } | null = null;

  for (const dayOffset of [0, 1]) {
    const refParts = getMadridDateParts(nowUnixSec + dayOffset * 86400);
    for (const compactTrip of Object.values(index.trips)) {
      const [routeIdx, serviceIdx, patternIdx, startSec, headsignIdx] = compactTrip;
      const route = index.routes[routeIdx];
      if (filterNorm && route.shortName.toUpperCase() !== filterNorm) continue;
      const pattern = index.patterns[patternIdx];
      const targetIdx = pattern.stops.indexOf(stationId);
      if (targetIdx < 0) continue;
      const service = index.services[serviceIdx];
      if (!service || !isServiceActiveOnDate(service, refParts.yyyymmdd, refParts.weekdayBit)) continue;

      const scheduledUnix = scheduledUnixFromServiceDate(
        refParts.yyyymmdd,
        startSec + pattern.offsets[targetIdx]
      );
      if (scheduledUnix <= nowUnixSec) continue;
      if (!best || scheduledUnix < best.scheduledUnix) {
        best = {
          line: route.shortName,
          color: route.color,
          headsign: index.headsigns[headsignIdx] ?? route.longName,
          scheduledUnix,
        };
      }
    }
    if (best) break;
  }

  return best;
}

/**
 * Conserva los últimos trenes válidos hasta `maxGraceSec` (120 s) cuando el feed
 * llega temporalmente vacío (0 trenes de Madrid) o degradado, evitando vaciar el mapa.
 */
export function resolveLiveFeedWithGrace(
  prevValid: LiveFeedResponse | null,
  incoming: LiveFeedResponse,
  nowUnixSec: number,
  maxGraceSec = 120
): { feed: LiveFeedResponse; nextLastValid: LiveFeedResponse | null } {
  if (incoming.status === "live" && incoming.trains.length > 0) {
    return { feed: incoming, nextLastValid: incoming };
  }
  if (prevValid && prevValid.trains.length > 0) {
    const refTs = prevValid.feedTimestamp ?? prevValid.fetchedAt;
    const elapsedSec = Math.max(0, nowUnixSec - refTs);
    if (elapsedSec <= maxGraceSec) {
      return {
        feed: {
          ...prevValid,
          status: "degraded",
          degradedReason: `Dato desactualizado (${elapsedSec} s)`,
          fetchedAt: nowUnixSec,
          ageSec: elapsedSec,
        },
        nextLastValid: prevValid,
      };
    }
  }
  return { feed: incoming, nextLastValid: null };
}
