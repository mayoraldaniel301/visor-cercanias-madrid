import gtfsRaw from "../shared/gtfs-madrid.json";
import {
  getStationDepartures,
  type GtfsMadridIndex,
  type LiveFeedResponse,
  type StationDeparture,
} from "../shared/gtfs-core";
import { buildSearchCatalog, findNearestStations, searchCatalog } from "./search";
import { buildShareableUrl, parseUrlParams } from "./url-state";
import "./style.css";

const INDEX = gtfsRaw as unknown as GtfsMadridIndex;
const CATALOG = buildSearchCatalog(INDEX);
const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE ||
  "https://visor-cercanias-madrid-api.mayoraldaniel301.workers.dev";

const DEFAULT_STATION_ID = "18000"; // Madrid-Atocha Cercanías
const MIN_POLL_INTERVAL_MS = 20_000;

const LINE_PALETTE: Record<string, { bg: string; fg: string }> = {
  C1: { bg: "#DC2626", fg: "#FFFFFF" },
  C2: { bg: "#1D4ED8", fg: "#FFFFFF" },
  C2c: { bg: "#1E40AF", fg: "#FFFFFF" },
  C3: { bg: "#7E22CE", fg: "#FFFFFF" },
  C4: { bg: "#FACC15", fg: "#0B1B36" },
  C4a: { bg: "#F97316", fg: "#0B1B36" },
  C4b: { bg: "#BE185D", fg: "#FFFFFF" },
  C5: { bg: "#15803D", fg: "#FFFFFF" },
  C7: { bg: "#0F766E", fg: "#FFFFFF" },
  C8a: { bg: "#334155", fg: "#FFFFFF" },
  C8b: { bg: "#475569", fg: "#FFFFFF" },
  C9: { bg: "#B45309", fg: "#FFFFFF" },
  C10: { bg: "#4D7C0F", fg: "#FFFFFF" },
};

let lastFetchMs = 0;
let pollTimer: number | null = null;

type ThemeMode = "light" | "dark";

interface AppState {
  stationId: string;
  lineFilter: string | null;
  selectedTrainId: string | null;
  debug: boolean;
  theme: ThemeMode;
  loading: boolean;
  offline: boolean;
  liveFeed: LiveFeedResponse | null;
  departures: StationDeparture[];
  nearest: Array<{ id: string; name: string; distanceM: number; lines: string[] }>;
  geoMessage: string | null;
  copyMessage: string | null;
  searchQuery: string;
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
const initialStation =
  initialParams.estacion && INDEX.stops[initialParams.estacion]
    ? initialParams.estacion
    : DEFAULT_STATION_ID;

const state: AppState = {
  stationId: initialStation,
  lineFilter: initialParams.linea,
  selectedTrainId: initialParams.tren,
  debug: initialParams.debug,
  theme: resolveInitialTheme(),
  loading: true,
  offline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  liveFeed: null,
  departures: [],
  nearest: [],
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
  window.history.replaceState(null, "", next);
}

function recomputeDepartures(): void {
  const nowUnix = Math.floor(Date.now() / 1000);
  state.departures = getStationDepartures(INDEX, state.liveFeed, state.stationId, nowUnix, {
    lineFilter: state.lineFilter ?? undefined,
    limit: 20,
  });
}

async function refreshLiveFeed(force = false): Promise<void> {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return;
  }
  const nowMs = Date.now();
  if (!force && lastFetchMs > 0 && nowMs - lastFetchMs < MIN_POLL_INTERVAL_MS) {
    return;
  }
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
}

function formatDelayInfo(dep: StationDeparture): { cls: string; text: string } | null {
  if (dep.canceled || dep.skipped || dep.delaySec === null) return null;
  const min = Math.round(dep.delaySec / 60);
  if (min > 0) return { cls: "dep-delay-warn", text: `▲ +${min} min` };
  if (min < 0) return { cls: "dep-delay-early", text: `▼ ${min} min` };
  return { cls: "dep-delay-early", text: "✓ En hora" };
}

function sourceBadge(dep: StationDeparture): { cls: string; text: string } {
  if (dep.canceled) return { cls: "canceled", text: "✕ Cancelado" };
  if (dep.skipped) return { cls: "canceled", text: "⊘ Sin parada" };
  if (dep.source === "live") return { cls: "live", text: "● En directo" };
  if (dep.source === "propagated") return { cls: "propagated", text: "⏱ Retraso propagado (estimado)" };
  return { cls: "scheduled", text: "◷ Horario, no en directo" };
}

function lineColors(line: string, fallbackHex: string): { bg: string; fg: string } {
  return LINE_PALETTE[line] ?? { bg: `#${fallbackHex || "334155"}`, fg: "#FFFFFF" };
}

function renderStatusPill(): string {
  if (state.loading) {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon degraded" aria-hidden="true">◷</span>
      <span>Consultando datos en directo de Renfe...</span>
    </div>`;
  }
  const live = state.liveFeed;
  const isLive = live?.status === "live" && !state.offline;
  const lastTimeStr = live?.feedTimestamp ? formatClock(live.feedTimestamp) : "—";
  if (isLive) {
    return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
      <span class="status-icon live" aria-hidden="true">●</span>
      <span class="tabular">En directo · Último dato: ${lastTimeStr}</span>
    </div>`;
  }
  const reason = state.offline
    ? "Sin conexión a internet (datos teóricos locales)"
    : `${live?.degradedReason ?? "Feed no disponible"} — mostrando horario teórico`;
  return `<div class="status-pill" data-testid="feed-status" aria-live="polite">
    <span class="status-icon ${state.offline ? "offline" : "degraded"}" aria-hidden="true">◷</span>
    <span>Horario, no en directo · ${reason}</span>
  </div>`;
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const stop = INDEX.stops[state.stationId];
  const live = state.liveFeed;
  const acResults = state.searchQuery ? searchCatalog(CATALOG, state.searchQuery, 8) : [];

  root.innerHTML = `
    <div class="notice-bar">
      <strong>App independiente, sin relación con Renfe ni Adif.</strong>
      Datos abiertos Renfe (CC BY 4.0) · Cartografía OSM (ODbL).
    </div>

    <main class="container">
      <header class="hero">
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
        ${renderStatusPill()}
      </header>

      <section class="search-box" aria-label="Buscador de estaciones y líneas">
        <div class="search-row">
          <input
            id="station-search"
            type="search"
            placeholder="Buscar estación o línea (ej. Atocha, Chamartin, C4a)..."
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
                      `<button class="chip ${n.id === state.stationId ? "active" : ""}" data-near-id="${n.id}" type="button">${n.name} (${n.distanceM} m)</button>`
                  )
                  .join("")}
              </div>`
            : ""
        }
      </section>

      <section class="station-header">
        <div>
          <h2 data-testid="station-title">${stop?.name ?? state.stationId}</h2>
          <div class="sub">Código ${state.stationId} · Líneas: ${stop?.lines.join(", ") ?? "—"}</div>
        </div>
        <button id="btn-share" class="btn" type="button" aria-label="Copiar enlace compartible">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          <span>${state.copyMessage ?? "Copiar enlace"}</span>
        </button>
      </section>

      ${
        stop && stop.lines.length > 0
          ? `<div class="chips-wrap">
              <div class="line-chips" role="group" aria-label="Filtrar por línea">
                <button class="chip ${!state.lineFilter ? "active" : ""}" data-line="" type="button">Todas</button>
                ${stop.lines
                  .map(
                    (ln) =>
                      `<button class="chip ${state.lineFilter === ln ? "active" : ""}" data-line="${ln}" type="button">${ln}</button>`
                  )
                  .join("")}
              </div>
            </div>`
          : ""
      }

      <section class="departures" data-testid="departures-list" aria-label="Próximos trenes">
        ${
          state.departures.length === 0
            ? `<div class="dep-card"><div>Sin salidas previstas en las próximas 2 horas para este filtro.</div></div>`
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
        App independiente, sin relación con Renfe ni Adif · Datos ferroviarios: Renfe/Adif (CC BY 4.0) ·
        Cartografía: © OpenStreetMap contributors (ODbL) · Privacidad: sin cuentas, sin seguimiento; ubicación solo local.
      </footer>
    </main>
  `;

  document.getElementById("btn-theme")?.addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme(state.theme);
    render();
  });

  const bindAutocompleteClicks = () => {
    root.querySelectorAll<HTMLButtonElement>(".autocomplete-item").forEach((btn) => {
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

  root.querySelectorAll<HTMLButtonElement>("[data-near-id]").forEach((btn) => {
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

  root.querySelectorAll<HTMLButtonElement>("[data-line]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.lineFilter = btn.dataset.line || null;
      syncUrl();
      recomputeDepartures();
      render();
    });
  });

  root.querySelectorAll<HTMLElement>("[data-trip]").forEach((card) => {
    card.addEventListener("click", () => {
      state.selectedTrainId = card.dataset.trip || null;
      syncUrl();
      render();
    });
  });

  document.getElementById("btn-share")?.addEventListener("click", async () => {
    syncUrl();
    try {
      await navigator.clipboard.writeText(window.location.href);
      state.copyMessage = "Enlace copiado";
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
