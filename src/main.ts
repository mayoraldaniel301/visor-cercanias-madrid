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

interface AppState {
  stationId: string;
  lineFilter: string | null;
  selectedTrainId: string | null;
  debug: boolean;
  liveFeed: LiveFeedResponse | null;
  departures: StationDeparture[];
  nearest: Array<{ id: string; name: string; distanceM: number; lines: string[] }>;
  geoMessage: string | null;
  copyMessage: string | null;
  searchQuery: string;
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
  liveFeed: null,
  departures: [],
  nearest: [],
  geoMessage: null,
  copyMessage: null,
  searchQuery: "",
};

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

async function refreshLiveFeed(): Promise<void> {
  try {
    const res = await fetch(`${API_BASE}/api/live`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.liveFeed = (await res.json()) as LiveFeedResponse;
  } catch (err) {
    state.liveFeed = {
      status: "degraded",
      degradedReason: err instanceof Error ? err.message : "Error de red",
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
  recomputeDepartures();
  render();
}

function formatDelayLabel(dep: StationDeparture): string {
  if (dep.canceled) return "Cancelado";
  if (dep.skipped) return "Sin parada";
  if (dep.delaySec === null) return "";
  const min = Math.round(dep.delaySec / 60);
  if (min > 0) return `+${min} min`;
  if (min < 0) return `${min} min`;
  return "en hora";
}

function sourceBadge(dep: StationDeparture): { cls: string; text: string } {
  if (dep.canceled) return { cls: "canceled", text: "Cancelado" };
  if (dep.skipped) return { cls: "canceled", text: "Sin parada" };
  if (dep.source === "live") return { cls: "live", text: "En directo" };
  if (dep.source === "propagated") return { cls: "propagated", text: "Retraso propagado (estimado)" };
  return { cls: "scheduled", text: "Horario, no en directo" };
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const stop = INDEX.stops[state.stationId];
  const live = state.liveFeed;
  const isLive = live?.status === "live";
  const lastTimeStr = live?.feedTimestamp ? formatClock(live.feedTimestamp) : "—";
  const acResults = state.searchQuery ? searchCatalog(CATALOG, state.searchQuery, 8) : [];

  root.innerHTML = `
    <div class="notice-bar">
      <strong>App independiente, sin relación con Renfe ni Adif.</strong>
      Datos abiertos Renfe (CC BY 4.0) · Cartografía OSM (ODbL).
    </div>

    <main class="container">
      <header class="hero">
        <h1>Visor Cercanías Madrid</h1>
        <div class="status-pill" data-testid="feed-status">
          <span class="dot ${isLive ? "live" : "degraded"}"></span>
          ${
            isLive
              ? `En directo · Último dato: ${lastTimeStr}`
              : `Horario, no en directo · ${live?.degradedReason ?? "Cargando..."}`
          }
        </div>
      </header>

      <section class="search-box">
        <div class="search-row">
          <input
            id="station-search"
            type="search"
            placeholder="Buscar estación o línea (ej. Atocha, Chamartin, C4b)..."
            value="${state.searchQuery.replace(/"/g, "&quot;")}"
            autocomplete="off"
            aria-label="Buscar estación o línea"
          />
          <button id="btn-nearby" class="btn" type="button">Cercanas</button>
        </div>
        <div id="ac-host">
          ${
            acResults.length > 0
              ? `<div class="autocomplete" role="listbox">
                  ${acResults
                    .map(
                      (it) => `
                    <button class="autocomplete-item" type="button" data-kind="${it.kind}" data-id="${it.id}">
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
        <button id="btn-share" class="btn" type="button">
          ${state.copyMessage ?? "Copiar enlace"}
        </button>
      </section>

      ${
        stop && stop.lines.length > 0
          ? `<div class="line-chips">
              <button class="chip ${!state.lineFilter ? "active" : ""}" data-line="" type="button">Todas</button>
              ${stop.lines
                .map(
                  (ln) =>
                    `<button class="chip ${state.lineFilter === ln ? "active" : ""}" data-line="${ln}" type="button">${ln}</button>`
                )
                .join("")}
            </div>`
          : ""
      }

      <section class="departures" data-testid="departures-list">
        ${
          state.departures.length === 0
            ? `<div class="dep-card"><div>Sin salidas previstas en las próximas 2 horas para este filtro.</div></div>`
            : state.departures
                .map((dep) => {
                  const badge = sourceBadge(dep);
                  const delayTxt = formatDelayLabel(dep);
                  return `
                  <article class="dep-card ${state.selectedTrainId === dep.tripId ? "selected" : ""}" data-trip="${dep.tripId}">
                    <div class="line-badge" style="background:#${dep.color || "475569"}">${dep.line}</div>
                    <div class="dep-main">
                      <div class="dep-dest">${dep.headsign}</div>
                      <div class="dep-meta">
                        <span class="tag ${badge.cls}">${badge.text}</span>
                        ${dep.platform ? `<span>Vía ${dep.platform}</span>` : ""}
                        ${delayTxt && !dep.canceled && !dep.skipped ? `<span>${delayTxt}</span>` : ""}
                        <span>Prog. ${formatHm(dep.scheduledUnix)}</span>
                      </div>
                    </div>
                    <div class="dep-time">
                      <div class="dep-min">${dep.canceled ? "—" : `${dep.minutesAway} min`}</div>
                      <div class="sub">${formatHm(dep.expectedUnix)}</div>
                    </div>
                  </article>`;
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

  // Event listeners
  const searchEl = document.getElementById("station-search") as HTMLInputElement | null;
  searchEl?.addEventListener("input", (e) => {
    state.searchQuery = (e.target as HTMLInputElement).value;
    const acHost = document.getElementById("ac-host");
    if (acHost) {
      const nextAc = state.searchQuery ? searchCatalog(CATALOG, state.searchQuery, 8) : [];
      acHost.innerHTML =
        nextAc.length > 0
          ? `<div class="autocomplete" role="listbox">
              ${nextAc
                .map(
                  (it) => `
                <button class="autocomplete-item" type="button" data-kind="${it.kind}" data-id="${it.id}">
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

recomputeDepartures();
render();
void refreshLiveFeed();
setInterval(() => void refreshLiveFeed(), 20000);
