import gtfsRaw from "../shared/gtfs-madrid.json";
import {
  getMadridDateParts,
  getNextScheduledDeparture,
  getStationDepartures,
  resolveLiveFeedWithGrace,
  scheduledUnixFromServiceDate,
  type GtfsMadridIndex,
  type LiveFeedResponse,
  type StationDeparture,
} from "../shared/gtfs-core";
import { buildSearchCatalog, findNearestStations, searchCatalog } from "./search";
import { buildShareableUrl, parseUrlParams } from "./url-state";
import type { CercaniasMapController } from "./map/cercanias-map";
import {
  isOnboardingDone,
  loadOnboardingPrefs,
  markOnboardingDone,
  renderOnboardingHtml,
  saveOnboardingPrefs,
  type OnboardingPrefs,
} from "./onboarding";
import "./style.css";

const INDEX = gtfsRaw as unknown as GtfsMadridIndex;
const CATALOG = buildSearchCatalog(INDEX);
const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE ||
  "https://visor-cercanias-madrid-api.mayoraldaniel301.workers.dev";

const DEFAULT_STATION_ID = "18000"; // Madrid-Atocha Cercanías
const MIN_POLL_INTERVAL_MS = 20_000;

const LINE_PALETTE: Record<string, { bg: string; fg: string; ramal?: "a" | "b" }> = {
  C1: { bg: "#DC2626", fg: "#FFFFFF" },
  C2: { bg: "#1D4ED8", fg: "#FFFFFF" },
  C2c: { bg: "#1E40AF", fg: "#FFFFFF" },
  C3: { bg: "#7E22CE", fg: "#FFFFFF" },
  C4: { bg: "#FACC15", fg: "#0B1B36" },
  C4a: { bg: "#F97316", fg: "#0B1B36", ramal: "a" },
  C4b: { bg: "#BE185D", fg: "#FFFFFF", ramal: "b" },
  C5: { bg: "#15803D", fg: "#FFFFFF" },
  C7: { bg: "#0F766E", fg: "#FFFFFF" },
  C8a: { bg: "#334155", fg: "#FFFFFF", ramal: "a" },
  C8b: { bg: "#475569", fg: "#FFFFFF", ramal: "b" },
  C9: { bg: "#B45309", fg: "#FFFFFF" },
  C10: { bg: "#4D7C0F", fg: "#FFFFFF" },
};

let lastFetchMs = 0;
let pollTimer: number | null = null;
let mapController: CercaniasMapController | null = null;
let lastValidLiveFeed: LiveFeedResponse | null = null;

type ThemeMode = "light" | "dark";
type ViewMode = "main" | "ver-llegar";
type VlTab = "mapa" | "paradas" | "detalle";
type SheetSnap = "collapsed" | "half" | "expanded";

interface AppState {
  stationId: string;
  lineFilter: string | null;
  selectedTrainId: string | null;
  view: ViewMode;
  vlTab: VlTab;
  sheetSnap: SheetSnap;
  debug: boolean;
  theme: ThemeMode;
  loading: boolean;
  offline: boolean;
  liveFeed: LiveFeedResponse | null;
  departures: StationDeparture[];
  nearest: Array<{ id: string; name: string; distanceM: number; lines: string[] }>;
  favorites: string[];
  geoGranted: boolean;
  geoMessage: string | null;
  copyMessage: string | null;
  searchQuery: string;
  onboardingStep: 0 | 1 | 2 | 3 | null;
  onboardingPrefs: OnboardingPrefs;
}

interface QuickFavs {
  casa: string | null;
  trabajo: string | null;
}

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem("visor_favs");
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function loadQuickFavs(): QuickFavs {
  try {
    const raw = localStorage.getItem("visor_quick_favs");
    if (raw) return JSON.parse(raw) as QuickFavs;
  } catch {
    // ignorar
  }
  return { casa: null, trabajo: null };
}

function saveQuickFav(slot: "casa" | "trabajo", stationId: string): void {
  const next = loadQuickFavs();
  next[slot] = stationId;
  try {
    localStorage.setItem("visor_quick_favs", JSON.stringify(next));
  } catch {
    // ignorar
  }
}

function toggleFavorite(stationId: string): void {
  const idx = state.favorites.indexOf(stationId);
  if (idx >= 0) {
    state.favorites.splice(idx, 1);
  } else {
    state.favorites.push(stationId);
  }
  try {
    localStorage.setItem("visor_favs", JSON.stringify(state.favorites));
  } catch {
    // ignorar
  }
}

function resolveInitialTheme(): ThemeMode {
  const sp = new URLSearchParams(window.location.search);
  const qTema = sp.get("tema");
  if (qTema === "claro" || qTema === "light") return "light";
  if (qTema === "oscuro" || qTema === "dark") return "dark";
  try {
    const saved = localStorage.getItem("visor_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // localStorage no disponible
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function applyTheme(theme: ThemeMode): void {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("visor_theme", theme);
  } catch {
    // ignorar
  }
}

function getInitialMotionReduced(): boolean {
  try {
    const saved = localStorage.getItem("visor_motion_reduced");
    if (saved === "1") return true;
    if (saved === "0") return false;
  } catch {
    // ignorar
  }
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function applyMotionPreference(reduced: boolean): void {
  document.documentElement.setAttribute("data-motion", reduced ? "reduced" : "normal");
  try {
    localStorage.setItem("visor_motion_reduced", reduced ? "1" : "0");
  } catch {
    // ignorar
  }
}

function triggerHaptic(ms = 10): void {
  if (getInitialMotionReduced()) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch {
    // ignorar si el navegador bloquea vibración sin gesto
  }
}

function formatUpdatedAgo(feedTimestamp: number | null, simMode: boolean, offline: boolean): string {
  if (simMode) return "Simulación · hora punta";
  if (offline) return "Sin conexión · horario teórico";
  if (!feedTimestamp) return "Horario teórico GTFS";
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - feedTimestamp);
  if (diffSec < 3) return "Actualizado ahora";
  if (diffSec < 60) return `Actualizado hace ${diffSec} s`;
  const min = Math.floor(diffSec / 60);
  return `Actualizado hace ${min} min`;
}

applyMotionPreference(getInitialMotionReduced());

const initialParams = parseUrlParams(window.location.search);
const invalidStationParam =
  initialParams.estacion && !INDEX.stops[initialParams.estacion]
    ? initialParams.estacion
    : null;
const initialStation =
  initialParams.estacion && INDEX.stops[initialParams.estacion]
    ? initialParams.estacion
    : DEFAULT_STATION_ID;

const hasExplicitQuery =
  typeof window !== "undefined" && window.location.search.length > 1;
const forceIntro =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("intro") === "1";

const state: AppState = {
  stationId: initialStation,
  lineFilter: initialParams.linea,
  selectedTrainId: initialParams.tren,
  view: initialParams.tren ? "ver-llegar" : "main",
  vlTab: "mapa",
  sheetSnap: "half",
  debug: initialParams.debug,
  theme: resolveInitialTheme(),
  loading: true,
  offline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  liveFeed: null,
  departures: [],
  nearest: [],
  favorites: loadFavorites(),
  geoGranted: false,
  geoMessage: invalidStationParam
    ? `Estación no encontrada («${invalidStationParam}») · Mostrando ${INDEX.stops[DEFAULT_STATION_ID]?.name ?? DEFAULT_STATION_ID}`
    : null,
  copyMessage: null,
  searchQuery: "",
  onboardingStep: forceIntro || (!isOnboardingDone() && !hasExplicitQuery) ? 0 : null,
  onboardingPrefs: loadOnboardingPrefs(),
};

applyTheme(state.theme);

function formatClock(unixSec: number): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(unixSec * 1000));
}

function formatHm(unixSec: number): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(unixSec * 1000));
}

function syncUrl(push = false): void {
  const next = buildShareableUrl(window.location.origin, window.location.pathname, {
    estacion: state.stationId,
    linea: state.lineFilter,
    tren: state.selectedTrainId,
    debug: state.debug,
    sim: Boolean(initialParams.sim),
  });
  const u = new URL(next);
  if (state.view === "ver-llegar" && state.selectedTrainId) {
    u.searchParams.set("vista", "ver-llegar");
  }
  if (push) {
    window.history.pushState({ view: state.view, selectedTrainId: state.selectedTrainId }, "", u.toString());
  } else {
    window.history.replaceState(null, "", u.toString());
  }
}

const SIM_START_MS = Date.now();

function getSimNowUnix(): number {
  const today = getMadridDateParts(Math.floor(SIM_START_MS / 1000)).yyyymmdd;
  const base0830 = scheduledUnixFromServiceDate(today, 8 * 3600 + 30 * 60);
  const elapsedSec = Math.floor((Date.now() - SIM_START_MS) / 1000);
  return base0830 + elapsedSec;
}

function recomputeDepartures(): void {
  const nowUnix = isSimMode() ? getSimNowUnix() : Math.floor(Date.now() / 1000);
  state.departures = getStationDepartures(INDEX, state.liveFeed, state.stationId, nowUnix, {
    lineFilter: state.lineFilter ?? undefined,
    limit: 20,
  });
}

function buildSimulatedFeed(simNowUnix: number): LiveFeedResponse {
  // Reloj simulado en hora punta (08:30+ Europe/Madrid) usando viajes reales del GTFS activos a esa hora
  const today = getMadridDateParts(simNowUnix).yyyymmdd;
  const trains: LiveFeedResponse["trains"] = [];

  for (const [tripId, compact] of Object.entries(INDEX.trips)) {
    const [routeIdx, , patternIdx, startSec, headsignIdx, directionId] = compact;
    const route = INDEX.routes[routeIdx];
    const pattern = INDEX.patterns[patternIdx];
    if (!route || !pattern || pattern.stops.length < 3) continue;

    const tripStartUnix = scheduledUnixFromServiceDate(today, startSec);
    const lastOffset = pattern.offsets[pattern.offsets.length - 1] ?? 0;
    const tripEndUnix = tripStartUnix + lastOffset;
    if (simNowUnix < tripStartUnix || simNowUnix > tripEndUnix) continue;

    // Localizar la próxima parada real según el reloj simulado
    let nextIdx = pattern.offsets.findIndex((off) => tripStartUnix + off >= simNowUnix);
    if (nextIdx < 0) nextIdx = pattern.stops.length - 1;
    const stopId = pattern.stops[nextIdx];
    const stop = INDEX.stops[stopId];
    if (!stop) continue;

    const nextArrUnix = tripStartUnix + pattern.offsets[nextIdx];
    const secToNext = nextArrUnix - simNowUnix;
    const status =
      secToNext <= 20 ? "STOPPED_AT" : secToNext <= 60 ? "INCOMING_AT" : "IN_TRANSIT_TO";

    trains.push({
      tripId,
      vehicleId: `SIM-${route.shortName}-${trains.length + 1}`,
      line: route.shortName,
      routeId: route.id,
      color: lineColors(route.shortName, route.color).bg,
      headsign: INDEX.headsigns[headsignIdx] ?? route.longName,
      directionId,
      platform: status === "STOPPED_AT" ? String((trains.length % 8) + 1) : null,
      currentStatus: status,
      stopId,
      position: { lat: stop.lat, lon: stop.lon },
      vehicleTimestamp: simNowUnix,
      scheduleRelationship: "SCHEDULED",
      nextStopId: stopId,
      nextArrivalUnix: nextArrUnix,
      nextStopSkipped: false,
      delaySec: trains.length % 5 === 0 ? 180 : 0,
      delayDiscrepancy: false,
    });
    if (trains.length >= 85) break;
  }

  return {
    status: "live",
    degradedReason: "sim",
    feedTimestamp: simNowUnix,
    fetchedAt: simNowUnix,
    ageSec: 0,
    trains,
    alerts: [],
    meta: {
      nationalVehicles: trains.length,
      madridVehicles: trains.length,
      rejectedOtherNucleos: 0,
      discrepancyCount: 0,
      discrepancies: [],
    },
  };
}

async function refreshLiveFeed(force = false): Promise<void> {
  if (isSimMode()) {
    const simNowUnix = getSimNowUnix();
    state.loading = false;
    state.offline = false;
    state.liveFeed = buildSimulatedFeed(simNowUnix);
    recomputeDepartures();
    render();
    void mapController?.setTrains(state.liveFeed.trains, simNowUnix, true);
    return;
  }
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const nowMs = Date.now();
  if (!force && lastFetchMs > 0 && nowMs - lastFetchMs < MIN_POLL_INTERVAL_MS) return;
  lastFetchMs = nowMs;

  state.offline = typeof navigator !== "undefined" ? !navigator.onLine : false;
  if (state.offline) {
    state.loading = false;
    state.liveFeed = {
      status: "degraded",
      degradedReason: "Sin conexión a internet",
      feedTimestamp: null,
      fetchedAt: Math.floor(Date.now() / 1000),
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
    recomputeDepartures();
    render();
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/live`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const incoming = (await res.json()) as LiveFeedResponse;
    const nowUnix = Math.floor(Date.now() / 1000);
    const resolved = resolveLiveFeedWithGrace(lastValidLiveFeed, incoming, nowUnix, 120);
    state.liveFeed = resolved.feed;
    lastValidLiveFeed = resolved.nextLastValid;
  } catch (err) {
    const nowUnix = Math.floor(Date.now() / 1000);
    const fallback: LiveFeedResponse = {
      status: "degraded",
      degradedReason: err instanceof Error ? err.message : "Error de conexión",
      feedTimestamp: null,
      fetchedAt: nowUnix,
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
    const resolved = resolveLiveFeedWithGrace(lastValidLiveFeed, fallback, nowUnix, 120);
    state.liveFeed = resolved.feed;
    lastValidLiveFeed = resolved.nextLastValid;
  }
  state.loading = false;
  recomputeDepartures();
  render();
  if (state.liveFeed) {
    const isStale =
      !isSimMode() &&
      ((state.liveFeed.ageSec !== null && state.liveFeed.ageSec > 120) ||
        Boolean(state.liveFeed.degradedReason?.toLowerCase().includes("desactualizado")));
    void mapController?.setTrains(
      state.liveFeed.trains,
      state.liveFeed.feedTimestamp ?? Math.floor(Date.now() / 1000),
      isSimMode(),
      isStale
    );
  }
}

function formatDelayInfo(dep: StationDeparture): { cls: string; text: string } | null {
  if (dep.canceled || dep.skipped || dep.delaySec === null) return null;
  const min = Math.round(dep.delaySec / 60);
  if (min > 0) return { cls: "dep-delay-warn", text: `▲ +${min} min` };
  if (min < 0) return { cls: "dep-delay-early", text: `▼ ${min} min` };
  return { cls: "dep-delay-early", text: "✓ En hora" };
}

function isSimMode(): boolean {
  return Boolean(initialParams.sim) || state.liveFeed?.degradedReason === "sim";
}

function sourceBadge(dep: StationDeparture): { cls: string; text: string } {
  if (dep.canceled) return { cls: "canceled", text: "✕ Cancelado" };
  if (dep.skipped) return { cls: "canceled", text: "⊘ Sin parada" };
  if (isSimMode()) {
    if (dep.source === "live") return { cls: "propagated", text: "◈ Simulación" };
    if (dep.source === "propagated") return { cls: "propagated", text: "◈ Simulación (estimado)" };
    return { cls: "scheduled", text: "◈ Simulación (horario)" };
  }
  if (dep.source === "live") return { cls: "live", text: "● En directo" };
  if (dep.source === "propagated") return { cls: "propagated", text: "⏱ Retraso propagado (estimado)" };
  return { cls: "scheduled", text: "◷ Horario, no en directo" };
}

function lineColors(line: string, fallbackHex = "334155"): { bg: string; fg: string; ramal?: "a" | "b" } {
  return LINE_PALETTE[line] ?? { bg: `#${fallbackHex}`, fg: "#FFFFFF" };
}

function renderStatusPill(): string {
  if (state.loading) {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon degraded" aria-hidden="true">◷</span>
      <span>Consultando datos en directo...</span>
    </div>`;
  }
  const live = state.liveFeed;
  if (live?.degradedReason === "sim") {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon degraded" aria-hidden="true">◈</span>
      <span class="tabular">Simulación · ${formatHm(getSimNowUnix())} (hora punta)</span>
    </div>`;
  }
  const lastTimeStr = live?.feedTimestamp ? formatClock(live.feedTimestamp) : "—";
  const isStale =
    !state.offline &&
    live !== null &&
    ((live.ageSec !== null && live.ageSec > 120) ||
      Boolean(live.degradedReason?.toLowerCase().includes("desactualizado")));
  if (isStale) {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon degraded" aria-hidden="true">◷</span>
      <span class="tabular">Dato desactualizado · Último dato: ${lastTimeStr}</span>
    </div>`;
  }
  const isLive = live?.status === "live" && !state.offline && (live.trains?.length ?? 0) > 0;
  if (isLive) {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon live" aria-hidden="true">●</span>
      <span class="tabular">En directo · Último dato: ${lastTimeStr}</span>
    </div>`;
  }
  if (!state.offline && state.departures.length === 0 && (live?.trains?.length ?? 0) === 0) {
    const nextDep = getNextScheduledDeparture(
      INDEX,
      state.stationId,
      Math.floor(Date.now() / 1000),
      state.lineFilter ?? undefined
    );
    if (nextDep) {
      return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
        <span class="status-icon degraded" aria-hidden="true">◷</span>
        <span class="tabular">Primer tren a las ${formatHm(nextDep.scheduledUnix)} · Horario · no en directo</span>
      </div>`;
    }
  }
  const reason = state.offline
    ? "Sin conexión a internet"
    : `${live?.degradedReason ?? "Feed no disponible"}`;
  return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
    <span class="status-icon ${state.offline ? "offline" : "degraded"}" aria-hidden="true">◷</span>
    <span>Horario · no en directo · ${reason}</span>
  </div>`;
}

function renderVerLlegar(): string {
  const tripId = state.selectedTrainId ?? "";
  const compact = INDEX.trips[tripId];
  const liveTrain = state.liveFeed?.trains.find((t) => t.tripId === tripId);
  const projTrain = mapController?.getProjectedTrain(tripId) ?? null;
  const dep = state.departures.find((d) => d.tripId === tripId);
  const stop = INDEX.stops[state.stationId];

  if (!compact) {
    return `
      <div class="top-panel">
        <div class="hero-top">
          <button id="btn-vl-back" class="icon-btn" type="button" aria-label="Volver a estación">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
          </button>
          <h1>Ficha del tren</h1>
          <button id="btn-theme" class="btn" type="button">${state.theme === "dark" ? "☀ Claro" : "☾ Oscuro"}</button>
        </div>
        <div class="status-row">${renderStatusPill()}</div>
      </div>
      <section class="sheet" data-snap="expanded">
        <div class="empty-state" data-testid="train-not-found">
          <h2>Tren no encontrado</h2>
          <p class="sub">El viaje <strong class="tabular">${tripId || "—"}</strong> no figura en el catálogo de Cercanías Madrid o ya ha finalizado.</p>
          <button id="btn-train-fallback" class="btn" type="button" style="margin-top:12px;">Volver a ${stop?.name ?? "la estación"}</button>
        </div>
        <footer class="legal">
          App independiente, sin relación con Renfe ni Adif · Datos abiertos Renfe (CC BY 4.0) ·
          Cartografía © OpenStreetMap contributors (ODbL) · Privacidad: sin cuentas ni seguimiento.
        </footer>
      </section>
    `;
  }

  const [routeIdx, , patternIdx, startSec, headsignIdx] = compact;
  const route = INDEX.routes[routeIdx];
  const pattern = INDEX.patterns[patternIdx];
  const headsign = INDEX.headsigns[headsignIdx] ?? route.longName;
  const lc = lineColors(route.shortName, route.color);

  const originName = INDEX.stops[pattern.stops[0]]?.name ?? pattern.stops[0];
  const targetIdx = Math.max(0, pattern.stops.indexOf(state.stationId));
  const nextIdx = liveTrain?.nextStopId ? pattern.stops.indexOf(liveTrain.nextStopId) : -1;
  const progressPct =
    targetIdx > 0 && nextIdx >= 0
      ? Math.min(95, Math.max(10, Math.round((nextIdx / targetIdx) * 100)))
      : 50;

  const statusLabel = isSimMode()
    ? "◈ Simulación"
    : liveTrain
      ? projTrain?.estimatedLabel ??
        (liveTrain.currentStatus === "STOPPED_AT" ? "En estación" : "Posición estimada")
      : "◷ Horario, no en directo";
  const approxHint =
    !isSimMode() && projTrain?.positionMode === "approximated"
      ? `<div class="sub" data-testid="approx-explain" style="margin-top:4px;">El dato de Renfe llega por bloques y la posición puede variar.</div>`
      : "";

  const delaySec = liveTrain?.delaySec ?? dep?.delaySec ?? null;
  const delayMin = delaySec !== null && Math.abs(delaySec) <= 3600 ? Math.round(delaySec / 60) : null;
  const delayInfo =
    delayMin === null
      ? null
      : delayMin > 0
        ? { cls: "dep-delay-late", text: `▲ +${delayMin} min` }
        : delayMin < 0
          ? { cls: "dep-delay-early", text: `✓ ${delayMin} min` }
          : { cls: "dep-delay-early", text: "✓ En hora" };

  const platform = liveTrain?.platform ?? dep?.platform ?? null;

  let stateNotice = "";
  if (state.offline || state.liveFeed?.status === "degraded") {
    stateNotice = `<div class="sub" data-testid="train-error" style="margin-bottom:8px;">Feed no disponible (${state.offline ? "sin conexión" : state.liveFeed?.degradedReason ?? "error"}) · Mostrando horario teórico GTFS.</div>`;
  }

  let tabBody = "";
  if (state.loading) {
    tabBody = `
      <div data-testid="train-loading" aria-busy="true" aria-label="Consultando estado del tren">
        <div class="skeleton-summary"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
      </div>
    `;
  } else if (state.vlTab === "mapa") {
    tabBody = `
      <div class="vl-summary-card">
        <div class="vl-card-top">
          <span class="line-badge ${lc.ramal ? `ramal-${lc.ramal}` : ""}" style="background:${lc.bg};color:${lc.fg}">${route.shortName}</span>
          <strong style="flex:1;min-width:0;">hacia ${headsign}</strong>
          <span class="dep-source ${isSimMode() ? "propagated" : liveTrain ? "live" : "scheduled"}">${statusLabel}${projTrain?.inTunnel ? " · Túnel" : ""}</span>
        </div>
        <div class="vl-card-meta">
          ${delayInfo ? `<span class="${delayInfo.cls} tabular">${delayInfo.text}</span>` : `<span class="sub">Horario teórico</span>`}
          ${platform ? `<span class="tabular" style="font-weight:700">Vía ${platform}</span>` : `<span class="sub">Sin dato de vía</span>`}
        </div>
        ${approxHint}
        ${
          liveTrain || isSimMode()
            ? `<div class="vl-progress">
                <div class="vl-progress-labels">
                  <span>Desde ${originName}</span>
                  <span>A ${stop?.name ?? state.stationId}</span>
                </div>
                <div class="vl-track"><div class="vl-track-fill" style="width:${progressPct}%"></div></div>
              </div>`
            : ""
        }
      </div>
      <div class="vl-stops-heading">Línea de tiempo de paradas (${pattern.stops.length})</div>
      <div class="stops-timeline" data-testid="stops-timeline">
        ${pattern.stops
          .map((sid, idx) => {
            const stName = INDEX.stops[sid]?.name ?? sid;
            const sec = startSec + pattern.offsets[idx];
            const hh = String(Math.floor(sec / 3600) % 24).padStart(2, "0");
            const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
            const isTarget = sid === state.stationId;
            const isNext = sid === liveTrain?.nextStopId;
            const isPassed = liveTrain && nextIdx >= 0 && idx < nextIdx;
            const stateCls = [
              isPassed ? "is-passed" : "",
              isNext ? "is-next" : "",
              isTarget ? "is-target" : "",
            ]
              .filter(Boolean)
              .join(" ");
            let stopDelayBadge = "";
            if (liveTrain && nextIdx >= 0 && delayMin !== null) {
              if (idx < nextIdx) {
                stopDelayBadge = `<span class="sub">Completada</span>`;
              } else if (idx === nextIdx) {
                stopDelayBadge = `<span class="${delayInfo?.cls ?? ""} tabular">${delayInfo?.text ?? ""}</span>`;
              } else if (delayMin !== 0) {
                stopDelayBadge = `<span class="sub tabular">${delayMin > 0 ? `+${delayMin}` : delayMin} min est.</span>`;
              }
            }
            return `<div class="timeline-stop ${stateCls}">
              <span class="timeline-dot" aria-hidden="true"></span>
              <div>
                <strong>${stName}</strong>
                ${isTarget ? `<div class="sub">Tu estación</div>` : isNext ? `<div class="sub">Próxima parada</div>` : ""}
              </div>
              <div style="text-align:right">
                <div class="tabular" style="font-weight:700">${hh}:${mm}</div>
                ${stopDelayBadge}
              </div>
            </div>`;
          })
          .join("")}
      </div>
    `;
  } else {
    tabBody = `
      <div class="vl-list-panel">
        <div class="stop-row"><span>ID de viaje (GTFS)</span><strong class="tabular">${tripId}</strong></div>
        <div class="stop-row"><span>Línea y recorrido</span><strong>${route.shortName} · ${route.longName}</strong></div>
        <div class="stop-row"><span>${isSimMode() ? "Estado (simulación)" : "Estado"}</span><strong>${
          liveTrain
            ? `${statusLabel} (${liveTrain.currentStatus})`
            : isSimMode()
              ? "Simulación de horario"
              : "Horario, no en directo"
        }</strong></div>
        <div class="stop-row"><span>Vía</span><strong>${platform ? `Vía ${platform}` : "No informada por el feed"}</strong></div>
        <div class="stop-row"><span>Último paquete</span><strong class="tabular">${state.liveFeed?.feedTimestamp ? formatClock(state.liveFeed.feedTimestamp) : "—"}</strong></div>
      </div>
    `;
  }

  return `
    <div class="top-panel">
      <div class="hero-top">
        <button id="btn-vl-back" class="icon-btn" type="button" aria-label="Volver a estación">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <h1>Ficha del tren</h1>
        <div style="display:flex;gap:6px;">
          <button id="btn-share-train" class="icon-btn" type="button" aria-label="Compartir enlace del tren">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/></svg>
          </button>
          <button id="btn-theme" class="btn" type="button">${state.theme === "dark" ? "☀ Claro" : "☾ Oscuro"}</button>
        </div>
      </div>
      <div class="status-row">${renderStatusPill()}</div>
      ${state.copyMessage ? `<div class="sub">${state.copyMessage}</div>` : ""}
    </div>
    <section id="bottom-sheet" class="sheet" data-snap="${state.sheetSnap}">
      <button id="sheet-drag-zone" class="sheet-drag-zone" type="button" aria-label="Deslizar o pulsar para cambiar altura de la ficha">
        <span class="handle"></span>
      </button>
      <div class="vl-tabs" role="tablist" aria-label="Vistas de la ficha del tren">
        <button class="vl-tab ${state.vlTab === "mapa" ? "active" : ""}" data-vltab="mapa" role="tab" type="button">Resumen y paradas</button>
        <button class="vl-tab ${state.vlTab === "detalle" ? "active" : ""}" data-vltab="detalle" role="tab" type="button">Detalle técnico</button>
      </div>
      ${stateNotice}
      <div class="vl-scroll">${tabBody}</div>
      <footer class="legal">
        App independiente, sin relación con Renfe ni Adif · Datos abiertos Renfe (CC BY 4.0) ·
        Cartografía © OpenStreetMap contributors (ODbL) · Privacidad: sin cuentas ni seguimiento.
      </footer>
    </section>
  `;
}

function ensureShell(root: HTMLElement): {
  shell: HTMLElement;
  leftCol: HTMLElement;
  vlHost: HTMLElement;
} {
  let shell = document.getElementById("main-shell");
  let leftCol = document.getElementById("left-col");
  let vlHost = document.getElementById("vl-host");
  if (!shell || !leftCol || !vlHost) {
    root.innerHTML = `
      <div id="main-shell" class="app-shell">
        <aside class="map-stage" aria-label="Mapa real de la red de Cercanías Madrid">
          <div id="map-container" data-testid="map-container">
            <div id="map-loading-badge" class="map-badge" style="top:50%;left:50%;transform:translate(-50%,-50%);bottom:auto;">Cargando mapa…</div>
          </div>
        </aside>
        <div id="left-col" class="left-col"></div>
      </div>
      <div id="vl-host"></div>
      <div id="onboarding-host" class="onboarding-host" style="display:none"></div>
    `;
    shell = document.getElementById("main-shell")!;
    leftCol = document.getElementById("left-col")!;
    vlHost = document.getElementById("vl-host")!;
    const mapContainer = document.getElementById("map-container")!;
    // Carga diferida de MapLibre + PMTiles para mantener el bundle inicial ligero
    void import("./map/cercanias-map").then(({ CercaniasMapController: MapCtrl }) => {
      document.getElementById("map-loading-badge")?.remove();
      mapController = new MapCtrl(mapContainer, INDEX, {
        theme: state.theme,
        stationId: state.stationId,
        lineFilter: state.lineFilter,
        onSelectStation: (stationId) => {
          state.stationId = stationId;
          state.lineFilter = null;
          state.geoGranted = false;
          syncUrl();
          recomputeDepartures();
          render();
        },
        onSelectTrain: (tripId) => {
          if (INDEX.trips[tripId]) {
            state.selectedTrainId = tripId;
            state.view = "ver-llegar";
            state.vlTab = "mapa";
            syncUrl(true);
            render();
          }
        },
      });
      if (state.liveFeed) {
        void mapController.setTrains(
          state.liveFeed.trains,
          state.liveFeed.feedTimestamp ?? Math.floor(Date.now() / 1000),
          isSimMode()
        );
      }
    });
  }
  return { shell, leftCol, vlHost };
}

function renderOnboardingOverlay(): void {
  const host = document.getElementById("onboarding-host");
  if (!host) return;
  if (state.onboardingStep === null) {
    host.style.display = "none";
    host.innerHTML = "";
    return;
  }
  host.style.display = "flex";
  host.innerHTML = renderOnboardingHtml(state.onboardingStep, state.onboardingPrefs);

  const finishOnboarding = () => {
    saveOnboardingPrefs(state.onboardingPrefs);
    markOnboardingDone();
    state.onboardingStep = null;
    renderOnboardingOverlay();
  };

  document.getElementById("ob-next")?.addEventListener("click", () => {
    if (state.onboardingStep === 0) state.onboardingStep = 1;
    else if (state.onboardingStep === 1) state.onboardingStep = 2;
    else if (state.onboardingStep === 2) state.onboardingStep = 3;
    renderOnboardingOverlay();
  });

  document.getElementById("ob-skip")?.addEventListener("click", finishOnboarding);
  document.getElementById("ob-finish")?.addEventListener("click", finishOnboarding);

  document.getElementById("ob-toggle-inc")?.addEventListener("change", (e) => {
    state.onboardingPrefs.alertIncidencias = (e.target as HTMLInputElement).checked;
    saveOnboardingPrefs(state.onboardingPrefs);
  });
  document.getElementById("ob-toggle-fav")?.addEventListener("change", (e) => {
    state.onboardingPrefs.alertFavoritas = (e.target as HTMLInputElement).checked;
    saveOnboardingPrefs(state.onboardingPrefs);
  });

  document.getElementById("ob-geo")?.addEventListener("click", () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.nearest = findNearestStations(INDEX, pos.coords.latitude, pos.coords.longitude, 5);
          if (state.nearest[0]) {
            state.stationId = state.nearest[0].id;
            state.geoGranted = true;
            recomputeDepartures();
          }
          state.onboardingStep = 3;
          render();
        },
        () => {
          state.onboardingStep = 3;
          renderOnboardingOverlay();
        },
        { enableHighAccuracy: false, timeout: 6000 }
      );
    } else {
      state.onboardingStep = 3;
      renderOnboardingOverlay();
    }
  });
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const { shell, leftCol, vlHost } = ensureShell(root);
  renderOnboardingOverlay();

  if (state.view === "ver-llegar" && state.selectedTrainId) {
    vlHost.style.display = "none";
    shell.style.display = "";
    leftCol.innerHTML = renderVerLlegar();

    const liveForSelected = state.liveFeed?.trains.some((t) => t.tripId === state.selectedTrainId);
    if (INDEX.trips[state.selectedTrainId] && (liveForSelected || isSimMode())) {
      mapController?.focusTrain(state.selectedTrainId);
    } else {
      mapController?.focusTrain(null);
    }

    const closeTrainSheet = () => {
      state.view = "main";
      state.selectedTrainId = null;
      mapController?.focusTrain(null);
      syncUrl();
      render();
    };

    document.getElementById("btn-vl-back")?.addEventListener("click", closeTrainSheet);
    document.getElementById("btn-train-fallback")?.addEventListener("click", closeTrainSheet);
    document.getElementById("btn-theme")?.addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme(state.theme);
      mapController?.update({
        theme: state.theme,
        stationId: state.stationId,
        lineFilter: state.lineFilter,
      });
      render();
    });
    document.getElementById("btn-share-train")?.addEventListener("click", async () => {
      syncUrl();
      try {
        await navigator.clipboard.writeText(window.location.href);
        state.copyMessage = "Enlace del tren copiado";
      } catch {
        state.copyMessage = "URL actualizada";
      }
      render();
      setTimeout(() => {
        state.copyMessage = null;
        render();
      }, 2000);
    });
    document.getElementById("sheet-drag-zone")?.addEventListener("click", () => {
      const order: SheetSnap[] = ["collapsed", "half", "expanded"];
      const idx = order.indexOf(state.sheetSnap);
      state.sheetSnap = order[(idx + 1) % order.length];
      const sh = document.getElementById("bottom-sheet");
      if (sh) sh.dataset.snap = state.sheetSnap;
    });
    leftCol.querySelectorAll<HTMLButtonElement>("[data-vltab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.vlTab = (btn.dataset.vltab as VlTab) || "mapa";
        render();
      });
    });
    return;
  }

  vlHost.style.display = "none";
  shell.style.display = "";
  mapController?.focusTrain(null);
  mapController?.update({
    theme: state.theme,
    stationId: state.stationId,
    lineFilter: state.lineFilter,
  });

  const stop = INDEX.stops[state.stationId];
  const live = state.liveFeed;
  const isFav = state.favorites.includes(state.stationId);
  const acResults = state.searchQuery ? searchCatalog(CATALOG, state.searchQuery, 8) : [];

  leftCol.innerHTML = `
        <div class="top-panel">
          <div class="hero-top">
            <div>
              <h1>Visor Cercanías Madrid</h1>
              <div class="hero-subtitle">Trenes de Cercanías Renfe en Madrid</div>
            </div>
            <button
              id="btn-theme"
              class="btn"
              type="button"
              aria-label="Cambiar entre modo claro y oscuro"
              data-testid="theme-toggle"
            >
              ${state.theme === "dark" ? "☀ Claro" : "☾ Oscuro"}
            </button>
          </div>

          <section class="search-box" aria-label="Buscador de estaciones y líneas">
            <div class="search-row">
              <input
                id="station-search"
                type="search"
                placeholder="Buscar estación o línea..."
                value="${state.searchQuery.replace(/"/g, "&quot;")}"
                autocomplete="off"
                aria-label="Buscar estación o línea de Cercanías Madrid"
              />
              <button id="btn-nearby" class="btn" type="button" aria-label="Buscar estaciones cerca de mí con ubicación local">Cerca de mí</button>
            </div>
            <div id="ac-host">
              ${
                acResults.length > 0
                  ? `<div class="autocomplete" role="listbox" aria-label="Sugerencias de estaciones y líneas">
                      ${acResults
                        .map(
                          (it) => `
                        <button class="autocomplete-item" type="button" role="option" data-kind="${it.kind}" data-id="${it.id}">
                          <span>${it.label}</span>
                          <span class="sub">${it.sublabel}</span>
                        </button>`
                        )
                        .join("")}
                    </div>`
                  : state.searchQuery.trim().length > 0
                    ? `<div class="autocomplete" role="status"><div class="autocomplete-empty">Sin resultados para «${state.searchQuery.trim().replace(/</g, "&lt;")}»</div></div>`
                    : ""
              }
            </div>
            ${state.geoMessage ? `<div class="sub">${state.geoMessage}</div>` : ""}
            ${
              state.nearest.length > 0
                ? `<div class="line-chips">
                    ${state.nearest
                      .map(
                        (n) =>
                          `<button class="chip ${n.id === state.stationId ? "active" : ""}" style="background:var(--surface-2);color:var(--text)" data-near-id="${n.id}" type="button">${n.name} (${n.distanceM} m)</button>`
                      )
                      .join("")}
                  </div>`
                : ""
            }
          </section>

          <div class="status-row">${renderStatusPill()}</div>

          ${
            stop && stop.lines.length > 0
              ? `<div class="chips-wrap">
                  <div class="line-chips" role="group" aria-label="Filtrar por línea">
                    <button class="chip ${!state.lineFilter ? "active" : ""}" style="${!state.lineFilter ? "background:var(--text);color:var(--bg)" : "background:var(--surface-2);color:var(--text)"}" data-line="" type="button">Todas</button>
                    ${stop.lines
                      .map((ln) => {
                        const lc = lineColors(ln);
                        const ramalCls = lc.ramal ? `ramal-${lc.ramal}` : "";
                        return `<button class="chip ${ramalCls} ${state.lineFilter === ln ? "active" : ""}" style="background:${lc.bg};color:${lc.fg}" data-line="${ln}" type="button">${ln}</button>`;
                      })
                      .join("")}
                  </div>
                </div>`
              : ""
          }
        </div>

        <section id="bottom-sheet" class="sheet" data-snap="${state.sheetSnap}">
          <button id="sheet-drag-zone" class="sheet-drag-zone" type="button" aria-label="Deslizar o pulsar para cambiar altura de salidas">
            <span class="handle"></span>
          </button>
          <div class="station-header">
            <div>
              <div class="cerca-kicker">${state.geoGranted ? "Cerca de ti" : `Estación: ${stop?.name ?? state.stationId}`}</div>
              <h2 data-testid="station-title">${stop?.name ?? state.stationId}</h2>
              <div class="sub tabular">Código estación: ${state.stationId}</div>
              <div class="updated-ago tabular" data-testid="updated-ago">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                <span class="updated-ago-text">${formatUpdatedAgo(live?.feedTimestamp ?? null, isSimMode(), state.offline)}</span>
              </div>
              <div class="station-lines">
                ${(stop?.lines ?? [])
                  .map((ln) => {
                    const lc = lineColors(ln);
                    return `<span class="mini-badge" style="background:${lc.bg};color:${lc.fg}">${ln}</span>`;
                  })
                  .join("")}
              </div>
            </div>
            <div class="head-actions">
              <button id="btn-fav" class="icon-btn ${isFav ? "fav-active" : ""}" type="button" aria-label="Guardar estación favorita">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="${isFav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              </button>
              <button id="btn-share" class="icon-btn" type="button" aria-label="${state.copyMessage ?? "Compartir enlace de estación"}">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
              </button>
            </div>
          </div>
          ${state.copyMessage ? `<div class="sub" style="color:var(--accent);font-weight:700">${state.copyMessage}</div>` : ""}

          <section class="departures" data-testid="departures-list" aria-label="Próximos trenes">
            ${
              state.loading
                ? `<div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div>`
                : state.departures.length === 0
                  ? (() => {
                      const nextDep = getNextScheduledDeparture(
                        INDEX,
                        state.stationId,
                        Math.floor(Date.now() / 1000),
                        state.lineFilter ?? undefined
                      );
                      const nextLc = nextDep ? lineColors(nextDep.line, nextDep.color) : null;
                      return `<div class="empty-state">
                        <div>Sin salidas previstas en las próximas 2 horas.</div>
                        ${
                          nextDep && nextLc
                            ? `<div class="sub">Próxima salida del día: <span class="line-badge" style="background:${nextLc.bg};color:${nextLc.fg};margin:0 4px">${nextDep.line}</span> hacia <strong>${nextDep.headsign}</strong> a las <strong class="tabular">${formatHm(nextDep.scheduledUnix)}</strong></div>`
                            : ""
                        }
                        ${state.lineFilter ? `<button id="btn-clear-line" class="btn" type="button">Ver todas las líneas</button>` : ""}
                      </div>`;
                    })()
                  : state.departures
                      .map((dep) => {
                        const badge = sourceBadge(dep);
                        const delayInfo = formatDelayInfo(dep);
                        const lc = lineColors(dep.line, dep.color);
                        return `
                        <button
                          type="button"
                          class="dep-card ${state.selectedTrainId === dep.tripId ? "selected" : ""}"
                          style="--line-color:${lc.bg}"
                          data-trip="${dep.tripId}"
                          title="Línea ${dep.line} hacia ${dep.headsign}"
                          aria-label="Línea ${dep.line} destino ${dep.headsign}, ${dep.canceled ? "cancelado" : `en ${dep.minutesAway} minutos`}, ${badge.text}"
                        >
                          <div class="dep-top">
                            <div class="dep-left">
                              <span class="line-badge" style="background:${lc.bg};color:${lc.fg}">${dep.line}</span>
                              <div class="dep-hacia">hacia</div>
                              <div class="dep-dest">${dep.headsign}</div>
                            </div>
                            <div class="dep-mid tabular">
                              <div class="dep-min">${dep.canceled ? "—" : `${dep.minutesAway} min`}</div>
                              <div class="dep-prog">prog. ${formatHm(dep.scheduledUnix)}</div>
                            </div>
                          </div>
                          <div class="dep-bottom">
                            <span class="tag ${badge.cls}">${badge.text}</span>
                            <div class="dep-meta-right">
                              ${delayInfo ? `<span class="${delayInfo.cls} tabular">${delayInfo.text}</span>` : ""}
                              ${dep.platform ? `<span class="dep-via">Vía ${dep.platform}</span>` : ""}
                            </div>
                          </div>
                        </button>`;
                      })
                      .join("")
            }
          </section>

          ${(() => {
            const qf = loadQuickFavs();
            const casaStop = qf.casa ? INDEX.stops[qf.casa] : null;
            const trabStop = qf.trabajo ? INDEX.stops[qf.trabajo] : null;
            const sameQuickFav = Boolean(qf.casa && qf.trabajo && qf.casa === qf.trabajo);
            return `
            <section id="quick-favs-section" class="quick-favs" aria-label="Estaciones favoritas rápidas">
              <div class="quick-favs-title">Favoritas</div>
              ${sameQuickFav ? `<div class="sub" data-testid="same-fav-warn">Casa y Trabajo apuntan a la misma estación. Pulsa «Reasignar» en otra estación.</div>` : ""}
              <div class="quick-favs-grid">
                <button class="quick-fav-card" type="button" data-quick-fav="casa" aria-label="${casaStop ? `Ir a Casa: ${casaStop.name}` : `Guardar ${stop?.name ?? "esta estación"} como Casa`}">
                  <span class="quick-fav-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
                  </span>
                  <span class="quick-fav-text">
                    <strong>Casa</strong>
                    <span class="sub">${casaStop ? casaStop.name : "Fijar actual"}</span>
                  </span>
                </button>
                <button class="quick-fav-card" type="button" data-quick-fav="trabajo" aria-label="${trabStop ? `Ir a Trabajo: ${trabStop.name}` : `Guardar ${stop?.name ?? "esta estación"} como Trabajo`}">
                  <span class="quick-fav-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>
                  </span>
                  <span class="quick-fav-text">
                    <strong>Trabajo</strong>
                    <span class="sub">${trabStop ? trabStop.name : "Fijar actual"}</span>
                  </span>
                </button>
              </div>
              ${
                (qf.casa && qf.casa !== state.stationId) || (qf.trabajo && qf.trabajo !== state.stationId)
                  ? `<div style="display:flex;gap:8px;margin-top:2px;">
                      ${qf.casa && qf.casa !== state.stationId ? `<button class="btn" type="button" data-reassign-fav="casa" style="font-size:0.72rem;min-height:44px;flex:1;">Reasignar Casa aquí</button>` : ""}
                      ${qf.trabajo && qf.trabajo !== state.stationId ? `<button class="btn" type="button" data-reassign-fav="trabajo" style="font-size:0.72rem;min-height:44px;flex:1;">Reasignar Trabajo aquí</button>` : ""}
                    </div>`
                  : ""
              }
            </section>`;
          })()}

          ${
            state.debug && live
              ? `<pre class="debug-panel" data-testid="debug-panel">${JSON.stringify(
                  {
                    status: live.status,
                    feedTimestamp: live.feedTimestamp,
                    ageSec: live.ageSec,
                    cacheHit: live.cacheHit,
                    meta: live.meta,
                  },
                  null,
                  2
                )}</pre>`
              : ""
          }
          <footer class="legal">
            Datos abiertos de Renfe Cercanías/Adif (CC BY 4.0) · © OpenStreetMap contributors · App independiente, sin relación con Renfe ni Adif
          </footer>
        </section>

        <nav class="bottom-nav" data-testid="bottom-nav" aria-label="Navegación principal">
          <button class="bottom-nav-item active" type="button" data-nav="inicio" aria-current="page">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            <span>Inicio</span>
          </button>
          <button class="bottom-nav-item" type="button" data-nav="favoritas">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            <span>Favoritas</span>
          </button>
        </nav>
  `;

  leftCol.querySelectorAll<HTMLButtonElement>("[data-quick-fav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slot = btn.dataset.quickFav as "casa" | "trabajo";
      const qf = loadQuickFavs();
      const targetId = qf[slot];
      if (targetId && INDEX.stops[targetId] && targetId !== state.stationId) {
        state.stationId = targetId;
        state.lineFilter = null;
        syncUrl();
        recomputeDepartures();
        render();
      } else {
        saveQuickFav(slot, state.stationId);
        state.copyMessage = `Guardada como ${slot === "casa" ? "Casa" : "Trabajo"}`;
        render();
        setTimeout(() => {
          state.copyMessage = null;
          render();
        }, 2000);
      }
    });
  });

  leftCol.querySelectorAll<HTMLButtonElement>("[data-reassign-fav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slot = btn.dataset.reassignFav as "casa" | "trabajo";
      saveQuickFav(slot, state.stationId);
      state.copyMessage = `Reasignada ${slot === "casa" ? "Casa" : "Trabajo"} a ${INDEX.stops[state.stationId]?.name ?? state.stationId}`;
      render();
      setTimeout(() => {
        state.copyMessage = null;
        render();
      }, 2000);
    });
  });

  leftCol.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nav = btn.dataset.nav;
      if (nav === "favoritas") {
        const sh = document.getElementById("bottom-sheet");
        if (sh && sh.dataset.snap === "collapsed") {
          state.sheetSnap = "half";
          sh.dataset.snap = "half";
        }
        document.getElementById("quick-favs-section")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  });

  leftCol.querySelector(".chip.active")?.scrollIntoView({ inline: "center", block: "nearest" });

  // Hoja inferior arrastrable y con tap para ciclar (collapsed -> half -> expanded)
  const dragZone = document.getElementById("sheet-drag-zone");
  const sheetEl = document.getElementById("bottom-sheet");
  let dragStartY = 0;
  let dragged = false;
  dragZone?.addEventListener("pointerdown", (e) => {
    dragStartY = e.clientY;
    dragged = false;
    dragZone.setPointerCapture(e.pointerId);
  });
  dragZone?.addEventListener("pointermove", (e) => {
    if (dragStartY === 0) return;
    const dy = e.clientY - dragStartY;
    if (Math.abs(dy) > 24) {
      dragged = true;
      state.sheetSnap = dy < 0 ? "expanded" : state.sheetSnap === "expanded" ? "half" : "collapsed";
      sheetEl?.setAttribute("data-snap", state.sheetSnap);
      dragStartY = 0;
    }
  });
  dragZone?.addEventListener("pointerup", () => {
    if (!dragged && dragStartY !== 0) {
      state.sheetSnap =
        state.sheetSnap === "half"
          ? "expanded"
          : state.sheetSnap === "expanded"
            ? "collapsed"
            : "half";
      sheetEl?.setAttribute("data-snap", state.sheetSnap);
    }
    dragStartY = 0;
  });

  document.getElementById("btn-theme")?.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme(state.theme);
    render();
  });

  document.getElementById("btn-fav")?.addEventListener("click", () => {
    toggleFavorite(state.stationId);
    render();
  });

  document.getElementById("btn-clear-line")?.addEventListener("click", () => {
    state.lineFilter = null;
    syncUrl();
    recomputeDepartures();
    render();
  });

  const bindAutocompleteClicks = () => {
    leftCol.querySelectorAll<HTMLButtonElement>(".autocomplete-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.kind;
        const id = btn.dataset.id ?? "";
        if (kind === "station" && INDEX.stops[id]) {
          state.stationId = id;
          state.lineFilter = null;
        } else if (kind === "line") {
          state.lineFilter = id;
        }
        state.searchQuery = "";
        syncUrl();
        recomputeDepartures();
        render();
      });
    });
  };

  const searchEl = document.getElementById("station-search") as HTMLInputElement | null;
  searchEl?.addEventListener("input", (e) => {
    state.searchQuery = (e.target as HTMLInputElement).value;
    const acHost = document.getElementById("ac-host");
    if (acHost) {
      const nextAc = state.searchQuery ? searchCatalog(CATALOG, state.searchQuery, 8) : [];
      acHost.innerHTML =
        nextAc.length > 0
          ? `<div class="autocomplete" role="listbox" aria-label="Sugerencias de estaciones y líneas">
              ${nextAc
                .map(
                  (it) => `
                <button class="autocomplete-item" type="button" role="option" data-kind="${it.kind}" data-id="${it.id}">
                  <span>${it.label}</span>
                  <span class="sub">${it.sublabel}</span>
                </button>`
                )
                .join("")}
            </div>`
          : state.searchQuery.trim().length > 0
            ? `<div class="autocomplete" role="status"><div class="autocomplete-empty">Sin resultados para «${state.searchQuery.trim().replace(/</g, "&lt;")}»</div></div>`
            : "";
      bindAutocompleteClicks();
    }
  });

  bindAutocompleteClicks();

  document.getElementById("btn-nearby")?.addEventListener("click", () => {
    if (!navigator.geolocation) {
      state.geoMessage = "Geolocalización no disponible en este navegador.";
      render();
      return;
    }
    state.geoMessage = "Solicitando ubicación local (no se envía a ningún servidor)...";
    render();
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.nearest = findNearestStations(INDEX, pos.coords.latitude, pos.coords.longitude, 5);
        state.geoMessage = null;
        if (state.nearest[0]) {
          state.stationId = state.nearest[0].id;
          state.geoGranted = true;
          syncUrl();
          recomputeDepartures();
        }
        render();
      },
      () => {
        state.geoGranted = false;
        state.geoMessage = "Permiso de ubicación denegado o no disponible.";
        render();
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  });

  leftCol.querySelectorAll<HTMLButtonElement>("[data-near-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.nearId ?? "";
      if (INDEX.stops[id]) {
        state.stationId = id;
        syncUrl();
        recomputeDepartures();
        render();
      }
    });
  });

  leftCol.querySelectorAll<HTMLButtonElement>("[data-line]").forEach((btn) => {
    btn.addEventListener("click", () => {
      triggerHaptic(8);
      state.lineFilter = btn.dataset.line || null;
      syncUrl();
      recomputeDepartures();
      render();
    });
  });

  leftCol.querySelectorAll<HTMLElement>("[data-trip]").forEach((card) => {
    card.addEventListener("click", () => {
      triggerHaptic(12);
      state.selectedTrainId = card.dataset.trip || null;
      state.view = "ver-llegar";
      state.vlTab = "mapa";
      syncUrl(true);
      render();
    });
  });

  document.getElementById("btn-share")?.addEventListener("click", async () => {
    triggerHaptic(8);
    syncUrl();
    try {
      await navigator.clipboard.writeText(window.location.href);
      state.copyMessage = "Enlace copiado al portapapeles";
    } catch {
      state.copyMessage = "URL actualizada";
    }
    render();
    setTimeout(() => {
      state.copyMessage = null;
      render();
    }, 2000);
  });
}

function startPolling(): void {
  if (pollTimer !== null) return;
  pollTimer = window.setInterval(() => {
    void refreshLiveFeed();
  }, MIN_POLL_INTERVAL_MS);
}

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    stopPolling();
  } else {
    startPolling();
    void refreshLiveFeed(false);
  }
});

window.addEventListener("online", () => void refreshLiveFeed(true));
window.addEventListener("offline", () => void refreshLiveFeed(true));
window.addEventListener("popstate", () => {
  const p = parseUrlParams(window.location.search);
  state.stationId = p.estacion && INDEX.stops[p.estacion] ? p.estacion : DEFAULT_STATION_ID;
  state.lineFilter = p.linea;
  state.selectedTrainId = p.tren;
  state.view = p.tren ? "ver-llegar" : "main";
  recomputeDepartures();
  render();
});

recomputeDepartures();
render();
void refreshLiveFeed(true);
if (document.visibilityState !== "hidden") {
  startPolling();
}

window.setInterval(() => {
  const el = document.querySelector<HTMLElement>("[data-testid='updated-ago'] .updated-ago-text");
  if (el) {
    el.textContent = formatUpdatedAgo(
      state.liveFeed?.feedTimestamp ?? null,
      isSimMode(),
      state.offline
    );
  }
}, 1000);
