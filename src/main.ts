import gtfsRaw from "../shared/gtfs-madrid.json";
import {
  getNextScheduledDeparture,
  getStationDepartures,
  type GtfsMadridIndex,
  type LiveFeedResponse,
  type StationDeparture,
} from "../shared/gtfs-core";
import { buildSearchCatalog, findNearestStations, searchCatalog } from "./search";
import { buildShareableUrl, parseUrlParams } from "./url-state";
import type { CercaniasMapController } from "./map/cercanias-map";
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
  geoMessage: string | null;
  copyMessage: string | null;
  searchQuery: string;
}

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem("visor_favs");
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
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

const initialParams = parseUrlParams(window.location.search);
const initialSp = new URLSearchParams(window.location.search);
const initialStation =
  initialParams.estacion && INDEX.stops[initialParams.estacion]
    ? initialParams.estacion
    : DEFAULT_STATION_ID;

const state: AppState = {
  stationId: initialStation,
  lineFilter: initialParams.linea,
  selectedTrainId: initialParams.tren,
  view: initialSp.get("vista") === "ver-llegar" && initialParams.tren ? "ver-llegar" : "main",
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
  geoMessage: null,
  copyMessage: null,
  searchQuery: "",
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

function syncUrl(): void {
  const next = buildShareableUrl(window.location.origin, window.location.pathname, {
    estacion: state.stationId,
    linea: state.lineFilter,
    tren: state.selectedTrainId,
    debug: state.debug,
  });
  const u = new URL(next);
  if (state.view === "ver-llegar" && state.selectedTrainId) {
    u.searchParams.set("vista", "ver-llegar");
  }
  window.history.replaceState(null, "", u.toString());
}

function recomputeDepartures(): void {
  const nowUnix = Math.floor(Date.now() / 1000);
  state.departures = getStationDepartures(INDEX, state.liveFeed, state.stationId, nowUnix, {
    lineFilter: state.lineFilter ?? undefined,
    limit: 20,
  });
}

function buildSimulatedFeed(nowUnix: number): LiveFeedResponse {
  // Generador de muestra de prueba (?sim=1) para capturas fuera de hora de servicio
  const wantLines = new Set(["C1", "C2", "C3", "C4a", "C4b", "C5", "C7", "C10"]);
  const picked = new Set<string>();
  const trains: LiveFeedResponse["trains"] = [];

  for (const [tripId, compact] of Object.entries(INDEX.trips)) {
    const [routeIdx, , patternIdx, , headsignIdx, directionId] = compact;
    const route = INDEX.routes[routeIdx];
    if (!route || !wantLines.has(route.shortName)) continue;
    const key = `${route.shortName}-${directionId}`;
    if (picked.has(key)) continue;
    const pattern = INDEX.patterns[patternIdx];
    if (!pattern || pattern.stops.length < 4) continue;

    picked.add(key);
    // Colocamos algunos trenes en túnel (Sol 18101 / Recoletos 18001 / Nuevos Ministerios 18002)
    const tunnelIdx = pattern.stops.findIndex((s) => s === "18101" || s === "18001" || s === "18002");
    const stopIdx =
      tunnelIdx >= 1 && trains.length % 3 === 0
        ? tunnelIdx
        : Math.min(pattern.stops.length - 1, Math.max(1, Math.floor(pattern.stops.length / 2)));
    const stopId = pattern.stops[stopIdx];
    const stop = INDEX.stops[stopId];
    if (!stop) continue;

    const status =
      trains.length % 4 === 0
        ? "STOPPED_AT"
        : trains.length % 4 === 1
          ? "INCOMING_AT"
          : "IN_TRANSIT_TO";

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
      vehicleTimestamp: nowUnix,
      scheduleRelationship: "SCHEDULED",
      nextStopId: stopId,
      nextArrivalUnix: nowUnix + (status === "STOPPED_AT" ? 20 : 95),
      nextStopSkipped: false,
      delaySec: trains.length % 3 === 0 ? 180 : 0,
      delayDiscrepancy: false,
    });
    if (trains.length >= 14) break;
  }

  return {
    status: "live",
    degradedReason: "sim",
    feedTimestamp: nowUnix,
    fetchedAt: nowUnix,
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
  const simMode = new URLSearchParams(window.location.search).get("sim") === "1";
  if (simMode) {
    const nowUnix = Math.floor(Date.now() / 1000);
    state.loading = false;
    state.offline = false;
    state.liveFeed = buildSimulatedFeed(nowUnix);
    recomputeDepartures();
    render();
    void mapController?.setTrains(state.liveFeed.trains, nowUnix, true);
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
    state.liveFeed = (await res.json()) as LiveFeedResponse;
  } catch (err) {
    state.liveFeed = {
      status: "degraded",
      degradedReason: err instanceof Error ? err.message : "Error de conexión",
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
  }
  state.loading = false;
  recomputeDepartures();
  render();
  if (state.liveFeed) {
    void mapController?.setTrains(
      state.liveFeed.trains,
      state.liveFeed.feedTimestamp ?? Math.floor(Date.now() / 1000),
      isSimMode()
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
  return state.liveFeed?.degradedReason === "sim";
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
      <span class="tabular">SIMULACIÓN · Datos de prueba (hora de servicio)</span>
    </div>`;
  }
  const isLive = live?.status === "live" && !state.offline;
  const lastTimeStr = live?.feedTimestamp ? formatClock(live.feedTimestamp) : "—";
  if (isLive) {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon live" aria-hidden="true">●</span>
      <span class="tabular">En directo · Último dato: ${lastTimeStr}</span>
    </div>`;
  }
  const reason = state.offline
    ? "Sin conexión a internet"
    : `${live?.degradedReason ?? "Feed no disponible"}`;
  return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
    <span class="status-icon ${state.offline ? "offline" : "degraded"}" aria-hidden="true">◷</span>
    <span>Horario, no en directo · ${reason}</span>
  </div>`;
}

function renderVerLlegar(): string {
  const tripId = state.selectedTrainId ?? "";
  const compact = INDEX.trips[tripId];
  const liveTrain = state.liveFeed?.trains.find((t) => t.tripId === tripId);
  const dep = state.departures.find((d) => d.tripId === tripId);
  const stop = INDEX.stops[state.stationId];
  const isFav = state.favorites.includes(state.stationId);

  if (!compact) {
    state.view = "main";
    return "";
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

  const nextStopName =
    (liveTrain?.nextStopId && INDEX.stops[liveTrain.nextStopId]?.name) ||
    INDEX.stops[pattern.stops[Math.min(targetIdx, Math.max(0, nextIdx))]]?.name ||
    stop?.name ||
    "—";

  const delayInfo = dep ? formatDelayInfo(dep) : null;
  const etaText = dep?.canceled
    ? "Cancelado"
    : dep
      ? `Llega en ${dep.minutesAway} min`
      : "En seguimiento";

  let tabBody = "";
  if (state.vlTab === "mapa") {
    tabBody = `
      <div class="vl-map-area">
        <svg viewBox="0 0 390 480" preserveAspectRatio="xMidYMid slice" style="width:100%;height:100%" aria-hidden="true">
          <rect width="390" height="480" fill="var(--map-bg)"/>
          <rect x="20" y="30" width="90" height="65" rx="6" fill="var(--map-block)"/>
          <rect x="240" y="40" width="120" height="80" rx="6" fill="var(--map-block)"/>
          <rect x="260" y="150" width="100" height="90" rx="6" fill="var(--map-park)"/>
          <rect x="25" y="190" width="110" height="110" rx="6" fill="var(--map-block)"/>
          <path d="M0,130 L390,175 M140,0 L110,480 M230,0 L250,480" stroke="var(--map-street)" stroke-width="10"/>
          <line x1="20" y1="50" x2="150" y2="155" stroke="var(--tunnel-band)" stroke-width="22" stroke-dasharray="10 6"/>
          <line x1="20" y1="50" x2="360" y2="325" stroke="#94a3b8" stroke-width="8"/>
          <line x1="20" y1="50" x2="360" y2="325" stroke="${lc.bg}" stroke-width="3"/>
          <path d="M136,172 L164,138" stroke="var(--text)" stroke-width="6" stroke-linecap="round"/>
          <g transform="translate(175, 175) rotate(38.9)">
            <g opacity="0.35">
              <rect x="-86" y="-11" width="54" height="22" rx="4" fill="#f8fafc" stroke="${lc.bg}" stroke-width="2"/>
              <rect x="-78" y="-7" width="12" height="14" rx="2" fill="#334155"/>
              <rect x="-60" y="-7" width="12" height="14" rx="2" fill="#334155"/>
            </g>
            <path d="M-28,-11 L32,-11 Q48,-11 52,0 Q48,11 32,11 L-28,11 Z" fill="#ffffff" stroke="${lc.bg}" stroke-width="2.2"/>
            <rect x="-20" y="-7" width="14" height="14" rx="2" fill="#334155"/>
            <rect x="0" y="-7" width="14" height="14" rx="2" fill="#334155"/>
            <path d="M26,-8 L42,-6 Q46,0 42,6 L26,8 Z" fill="#0f172a"/>
            <line x1="-28" y1="0" x2="32" y2="0" stroke="${lc.bg}" stroke-width="2.5"/>
          </g>
          <circle cx="290" cy="268" r="9" fill="${lc.bg}" stroke="#ffffff" stroke-width="2.5"/>
        </svg>
        <div class="map-badge" style="top:12px;bottom:auto;left:12px">Ilustración provisional · Mapa en vivo en Etapa 2</div>
        <div class="vl-float">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <span class="line-badge" style="background:${lc.bg};color:${lc.fg};margin:0">${route.shortName}</span>
            <span class="sub">hacia ${headsign}</span>
          </div>
          <div class="vl-eta tabular">${etaText}</div>
          <div class="sub">Próxima parada: ${nextStopName}</div>
          <div class="prog-endpoints">
            <span>Desde ${originName}</span>
            <span>A ${stop?.name ?? state.stationId}</span>
          </div>
          <div class="prog-track">
            <div class="prog-fill" style="width:${progressPct}%"></div>
            <div class="prog-dot" style="left:${progressPct}%"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:0.84rem;font-weight:700">
            ${delayInfo ? `<span class="${delayInfo.cls} tabular">${delayInfo.text}</span>` : `<span class="sub">Horario teórico</span>`}
            ${dep?.platform ? `<span>Vía ${dep.platform}</span>` : `<span></span>`}
          </div>
          <div class="est-pill">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
            <span>${
              isSimMode()
                ? "Simulación · Posición de prueba sobre la vía"
                : liveTrain
                  ? "Posición estimada entre reportes de Renfe"
                  : "Horario, no en directo (sin reporte en vivo)"
            }</span>
          </div>
        </div>
      </div>
    `;
  } else if (state.vlTab === "paradas") {
    const nowParts = new Date();
    const baseDaySec = Math.floor(
      Date.UTC(nowParts.getUTCFullYear(), nowParts.getUTCMonth(), nowParts.getUTCDate(), 0, 0, 0) / 1000
    );
    tabBody = `
      <div class="vl-list-panel">
        ${pattern.stops
          .map((sid, idx) => {
            const stName = INDEX.stops[sid]?.name ?? sid;
            const sec = startSec + pattern.offsets[idx];
            const hh = String(Math.floor(sec / 3600) % 24).padStart(2, "0");
            const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
            const isTarget = sid === state.stationId;
            const isNext = sid === liveTrain?.nextStopId;
            return `<div class="stop-row ${isTarget ? "highlight" : ""}" data-base="${baseDaySec}">
              <div>
                <strong>${stName}</strong>
                ${isTarget ? `<div class="sub">Tu estación</div>` : isNext ? `<div class="sub">Próxima parada del tren</div>` : ""}
              </div>
              <span class="tabular" style="font-weight:700">${hh}:${mm}</span>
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
        <div class="stop-row"><span>${isSimMode() ? "Estado (simulación)" : "Estado en directo"}</span><strong>${
          liveTrain
            ? liveTrain.currentStatus
            : isSimMode()
              ? "Simulación de horario"
              : "Sin señal en directo"
        }</strong></div>
        <div class="stop-row"><span>Último paquete</span><strong class="tabular">${state.liveFeed?.feedTimestamp ? formatClock(state.liveFeed.feedTimestamp) : "—"}</strong></div>
      </div>
    `;
  }

  return `
    <div class="vl-shell">
      <header class="vl-header">
        <div class="vl-title">
          <button id="btn-vl-back" class="icon-btn" type="button" aria-label="Volver a estación">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
          </button>
          <span>Ver llegar</span>
        </div>
        <button id="btn-fav" class="icon-btn ${isFav ? "fav-active" : ""}" type="button" aria-label="Guardar estación favorita">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="${isFav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
        </button>
      </header>
      <div class="vl-tabs" role="tablist">
        <button class="vl-tab ${state.vlTab === "mapa" ? "active" : ""}" data-vltab="mapa" type="button" role="tab">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/></svg>
          <span>Mapa</span>
        </button>
        <button class="vl-tab ${state.vlTab === "paradas" ? "active" : ""}" data-vltab="paradas" type="button" role="tab">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          <span>Paradas</span>
        </button>
        <button class="vl-tab ${state.vlTab === "detalle" ? "active" : ""}" data-vltab="detalle" type="button" role="tab">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>
          <span>Detalle</span>
        </button>
      </div>
      <main class="vl-body">${tabBody}</main>
      <footer class="legal">
        App independiente, sin relación con Renfe ni Adif · Datos ferroviarios: Renfe/Adif (CC BY 4.0) ·
        Cartografía: © OpenStreetMap contributors (ODbL)
      </footer>
    </div>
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
          <div id="map-container" data-testid="map-container"></div>
        </aside>
        <div id="left-col" class="left-col"></div>
      </div>
      <div id="vl-host"></div>
    `;
    shell = document.getElementById("main-shell")!;
    leftCol = document.getElementById("left-col")!;
    vlHost = document.getElementById("vl-host")!;
    const mapContainer = document.getElementById("map-container")!;
    // Carga diferida de MapLibre + PMTiles para mantener el bundle inicial ligero
    void import("./map/cercanias-map").then(({ CercaniasMapController: MapCtrl }) => {
      mapController = new MapCtrl(mapContainer, INDEX, {
        theme: state.theme,
        stationId: state.stationId,
        lineFilter: state.lineFilter,
        onSelectStation: (stationId) => {
          state.stationId = stationId;
          state.lineFilter = null;
          syncUrl();
          recomputeDepartures();
          render();
        },
        onSelectTrain: (tripId) => {
          if (INDEX.trips[tripId]) {
            state.selectedTrainId = tripId;
            state.view = "ver-llegar";
            state.vlTab = "mapa";
            syncUrl();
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

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const { shell, leftCol, vlHost } = ensureShell(root);

  if (state.view === "ver-llegar" && state.selectedTrainId && INDEX.trips[state.selectedTrainId]) {
    shell.style.display = "none";
    vlHost.style.display = "block";
    vlHost.innerHTML = renderVerLlegar();
    document.getElementById("btn-vl-back")?.addEventListener("click", () => {
      state.view = "main";
      syncUrl();
      render();
      mapController?.resize();
    });
    document.getElementById("btn-fav")?.addEventListener("click", () => {
      toggleFavorite(state.stationId);
      render();
    });
    vlHost.querySelectorAll<HTMLButtonElement>("[data-vltab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.vlTab = (btn.dataset.vltab as VlTab) || "mapa";
        render();
      });
    });
    return;
  }

  vlHost.style.display = "none";
  shell.style.display = "";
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
            <h1>Visor Cercanías Madrid</h1>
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
                    <button class="chip ${!state.lineFilter ? "active" : ""}" style="background:var(--text);color:var(--bg)" data-line="" type="button">Todas</button>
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
              <h2 data-testid="station-title">${stop?.name ?? state.stationId}</h2>
              <div class="sub tabular">${state.stationId}</div>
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
            App independiente, sin relación con Renfe ni Adif · Datos abiertos Renfe (CC BY 4.0) ·
            Cartografía © OpenStreetMap contributors (ODbL) · Privacidad: sin cuentas ni seguimiento.
          </footer>
        </section>
  `;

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
          syncUrl();
          recomputeDepartures();
        }
        render();
      },
      () => {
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
      state.lineFilter = btn.dataset.line || null;
      syncUrl();
      recomputeDepartures();
      render();
    });
  });

  leftCol.querySelectorAll<HTMLElement>("[data-trip]").forEach((card) => {
    card.addEventListener("click", () => {
      state.selectedTrainId = card.dataset.trip || null;
      state.view = "ver-llegar";
      state.vlTab = "mapa";
      syncUrl();
      render();
    });
  });

  document.getElementById("btn-share")?.addEventListener("click", async () => {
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

recomputeDepartures();
render();
void refreshLiveFeed(true);
if (document.visibilityState !== "hidden") {
  startPolling();
}
