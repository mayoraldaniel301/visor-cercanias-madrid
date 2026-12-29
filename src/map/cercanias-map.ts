import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol, type RangeResponse, type Source } from "pmtiles";
import type { GtfsMadridIndex, MadridTrain } from "../../shared/gtfs-core";
import { getGeoClient } from "./geo-client";
import {
  projectMadridTrains,
  samplePolylineAtCumDist,
  TrackLineIndex,
  type ProjectedTrain,
  type TrainTrackerState,
  type ViasGeoJson,
} from "./train-projector";

let protocolRegistered = false;

const PRIMARY_HUB_IDS = new Set([
  "18000", // Madrid-Atocha Cercanías
  "17000", // Madrid-Chamartín-Clara Campoamor
  "18002", // Nuevos Ministerios
  "10000", // Madrid-Príncipe Pío
  "18101", // Sol
  "18001", // Madrid-Recoletos
]);

const HUB_IDS = new Set([
  ...PRIMARY_HUB_IDS,
  "18003", // Méndez Álvaro
  "35600", // Embajadores
]);

class CachedRangeFallbackSource implements Source {
  private fullBufferPromise: Promise<ArrayBuffer> | null = null;
  constructor(private url: string) {}

  getKey(): string {
    return this.url;
  }

  private loadFullWithBrowserCache(signal?: AbortSignal): Promise<ArrayBuffer> {
    if (this.fullBufferPromise) return this.fullBufferPromise;
    this.fullBufferPromise = (async () => {
      if (typeof caches !== "undefined") {
        try {
          const cache = await caches.open("visor-pmtiles-v1");
          const hit = await cache.match(this.url);
          if (hit) {
            (window as unknown as Record<string, unknown>).__pmtilesCacheHit = true;
            return await hit.arrayBuffer();
          }
          const netRes = await fetch(this.url, { signal });
          if (netRes.ok) {
            void cache.put(this.url, netRes.clone());
            (window as unknown as Record<string, unknown>).__pmtilesCacheHit = false;
            return await netRes.arrayBuffer();
          }
        } catch {
          // fallback a fetch directo
        }
      }
      const res = await fetch(this.url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} al cargar PMTiles`);
      return await res.arrayBuffer();
    })();
    return this.fullBufferPromise;
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal): Promise<RangeResponse> {
    if (this.fullBufferPromise) {
      const buf = await this.fullBufferPromise;
      return { data: buf.slice(offset, offset + length) };
    }
    const res = await fetch(this.url, {
      headers: { Range: `bytes=${offset}-${offset + length - 1}` },
      signal,
    });
    if (res.status === 206) {
      return { data: await res.arrayBuffer(), etag: res.headers.get("ETag") ?? undefined };
    }
    if (res.status === 200) {
      const buf = await this.loadFullWithBrowserCache(signal);
      return { data: buf.slice(offset, offset + length), etag: res.headers.get("ETag") ?? undefined };
    }
    throw new Error(`HTTP ${res.status} al cargar PMTiles`);
  }
}

function ensurePmtilesProtocol(pmtilesUrl: string): void {
  if (protocolRegistered) return;
  maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");
  const protocol = new Protocol();
  protocol.add(new PMTiles(new CachedRangeFallbackSource(pmtilesUrl)));
  maplibregl.addProtocol("pmtiles", protocol.tile);
  protocolRegistered = true;
}

const LINE_COLORS: Record<string, string> = {
  C1: "#DC2626",
  C2: "#1D4ED8",
  C2c: "#1E40AF",
  C3: "#7E22CE",
  C4: "#FACC15",
  C4a: "#F97316",
  C4b: "#BE185D",
  C5: "#15803D",
  C7: "#0F766E",
  C8a: "#334155",
  C8b: "#475569",
  C9: "#B45309",
  C10: "#4D7C0F",
};

const LINE_COLOR_MATCH: unknown[] = [
  "match",
  ["get", "shortName"],
  ...Object.entries(LINE_COLORS).flat(),
  "#0D9488",
];

function getTrainSpriteKey(line: string): string {
  return LINE_COLORS[line] ? line : "default";
}

function buildStationsGeoJson(index: GtfsMadridIndex): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: Object.entries(index.stops).map(([id, s]) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
      properties: {
        id,
        name: s.name,
        isHub: HUB_IDS.has(id) ? 1 : 0,
        hubRank: PRIMARY_HUB_IDS.has(id) ? 1 : HUB_IDS.has(id) ? 2 : 3,
      },
    })),
  };
}

function buildMapStyle(
  origin: string,
  theme: "light" | "dark",
  stationsData: GeoJSON.FeatureCollection,
  selectedStationId: string,
  lineFilter: string | null,
  selectedTrainId: string | null = null
): StyleSpecification {
  const isDark = theme === "dark";
  const bg = isDark ? "#071118" : "#f1f5f7";
  const urban = isDark ? "#0a1721" : "#e8eef2";
  const water = isDark ? "#092538" : "#bde0f5";
  const park = isDark ? "#0c2822" : "#d3f0d9";
  const building = isDark ? "#112433" : "#dde5ec";
  const roadMinor = isDark ? "#132838" : "#ffffff";
  const roadMed = isDark ? "#183347" : "#ffffff";
  const roadMajor = isDark ? "#20435c" : "#f8fafc";
  const roadMajorCasing = isDark ? "#091620" : "#cbd5e1";
  const labelColor = isDark ? "#e2e8f0" : "#1e293b";
  const haloColor = isDark ? "#071118" : "#ffffff";
  const trackCasing = isDark ? "#071118" : "#ffffff";
  const tunnelCasing = isDark ? "rgba(241, 245, 249, 0.24)" : "rgba(15, 23, 42, 0.22)";
  const accent = isDark ? "#14b8a6" : "#0d9488";

  const lineOpacityExpr = lineFilter
    ? (["case", ["==", ["get", "shortName"], lineFilter], 1.0, 0.16] as maplibregl.ExpressionSpecification)
    : 0.95;

  const tunnelOpacityExpr = lineFilter
    ? (["case", ["==", ["get", "shortName"], lineFilter], 0.88, 0.12] as maplibregl.ExpressionSpecification)
    : 0.72;

  return {
    version: 8,
    glyphs: `${origin}/glyphs/{fontstack}/{range}.pbf`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${origin}/data/madrid.pmtiles`,
        attribution: "© OpenStreetMap contributors (ODbL)",
      },
      vias: {
        type: "geojson",
        data: `${origin}/data/vias-madrid-render.geojson`,
      },
      stations: {
        type: "geojson",
        data: stationsData,
      },
      trains: {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      },
      "trains-trails": {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      },
      "trains-clusters": {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        cluster: true,
        clusterMaxZoom: 10,
        clusterRadius: 36,
      },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": bg } },
      {
        id: "landuse-urban",
        type: "fill",
        source: "protomaps",
        "source-layer": "landuse",
        filter: ["in", ["get", "kind"], ["literal", ["residential", "commercial", "industrial", "urban_area"]]],
        paint: { "fill-color": urban, "fill-opacity": 0.65 },
      },
      {
        id: "parks",
        type: "fill",
        source: "protomaps",
        "source-layer": "landuse",
        filter: ["in", ["get", "kind"], ["literal", ["park", "forest", "garden", "grass", "recreation_ground", "wood"]]],
        paint: { "fill-color": park, "fill-opacity": 0.8 },
      },
      {
        id: "water",
        type: "fill",
        source: "protomaps",
        "source-layer": "water",
        paint: { "fill-color": water },
      },
      {
        id: "buildings",
        type: "fill",
        source: "protomaps",
        "source-layer": "buildings",
        minzoom: 11.5,
        paint: { "fill-color": building, "fill-opacity": 0.78 },
      },
      {
        id: "roads-minor",
        type: "line",
        source: "protomaps",
        "source-layer": "roads",
        filter: ["in", ["get", "kind"], ["literal", ["minor_road", "other", "service"]]],
        minzoom: 10.5,
        paint: {
          "line-color": roadMinor,
          "line-width": ["interpolate", ["linear"], ["zoom"], 10.5, 0.5, 16, 3.2],
        },
      },
      {
        id: "roads-medium",
        type: "line",
        source: "protomaps",
        "source-layer": "roads",
        filter: ["==", ["get", "kind"], "medium_road"],
        minzoom: 8.5,
        paint: {
          "line-color": roadMed,
          "line-width": ["interpolate", ["linear"], ["zoom"], 8.5, 0.7, 15, 4.5],
        },
      },
      {
        id: "roads-major-casing",
        type: "line",
        source: "protomaps",
        "source-layer": "roads",
        filter: ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
        minzoom: 6,
        paint: {
          "line-color": roadMajorCasing,
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.0, 15, 7],
        },
      },
      {
        id: "roads-major",
        type: "line",
        source: "protomaps",
        "source-layer": "roads",
        filter: ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
        minzoom: 6,
        paint: {
          "line-color": roadMajor,
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 15, 5],
        },
      },
      {
        id: "tracks-tunnel-casing",
        type: "line",
        source: "vias",
        filter: ["==", ["get", "tunnel"], true],
        paint: {
          "line-color": tunnelCasing,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 4.5, 15, 10],
          "line-opacity": tunnelOpacityExpr,
        },
      },
      {
        id: "tracks-tunnel",
        type: "line",
        source: "vias",
        filter: ["==", ["get", "tunnel"], true],
        paint: {
          "line-color": LINE_COLOR_MATCH as maplibregl.ExpressionSpecification,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2.2, 15, 4.8],
          "line-dasharray": [3, 2],
          "line-opacity": tunnelOpacityExpr,
        },
      },
      {
        id: "tracks-surface-casing",
        type: "line",
        source: "vias",
        filter: ["!", ["get", "tunnel"]],
        paint: {
          "line-color": trackCasing,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 3.8, 15, 8],
          "line-opacity": lineOpacityExpr,
        },
      },
      {
        id: "tracks-surface",
        type: "line",
        source: "vias",
        filter: ["!", ["get", "tunnel"]],
        paint: {
          "line-color": LINE_COLOR_MATCH as maplibregl.ExpressionSpecification,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2.4, 15, 5.2],
          "line-opacity": lineOpacityExpr,
        },
      },
      {
        id: "tracks-label",
        type: "symbol",
        source: "vias",
        minzoom: 10.8,
        layout: {
          "symbol-placement": "line",
          "symbol-spacing": 320,
          "text-field": ["get", "shortName"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 10.5,
          "text-rotation-alignment": "viewport",
        },
        paint: {
          "text-color": labelColor,
          "text-halo-color": haloColor,
          "text-halo-width": 2,
          "text-opacity": lineOpacityExpr,
        },
      },
      {
        id: "stations-circle",
        type: "circle",
        source: "stations",
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            ["case", ["==", ["get", "id"], selectedStationId], 7, ["==", ["get", "isHub"], 1], 4.2, 2.8],
            15,
            ["case", ["==", ["get", "id"], selectedStationId], 10, ["==", ["get", "isHub"], 1], 7, 5.5],
          ],
          "circle-color": ["case", ["==", ["get", "id"], selectedStationId], accent, "#ffffff"],
          "circle-stroke-color": ["case", ["==", ["get", "id"], selectedStationId], "#ffffff", "#0b1b36"],
          "circle-stroke-width": ["case", ["==", ["get", "id"], selectedStationId], 2.8, 1.5],
        },
      },
      {
        id: "stations-label-hubs",
        type: "symbol",
        source: "stations",
        filter: ["any", ["==", ["get", "isHub"], 1], ["==", ["get", "id"], selectedStationId]],
        minzoom: 10.2,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11.5,
          "text-offset": [0, 1.15],
          "text-anchor": "top",
          "text-allow-overlap": false,
          "symbol-sort-key": ["case", ["==", ["get", "id"], selectedStationId], 0, ["get", "hubRank"]],
        },
        paint: {
          "text-color": labelColor,
          "text-halo-color": haloColor,
          "text-halo-width": 1.8,
        },
      },
      {
        id: "stations-label-all",
        type: "symbol",
        source: "stations",
        filter: ["all", ["!=", ["get", "isHub"], 1], ["!=", ["get", "id"], selectedStationId]],
        minzoom: 12.6,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 10.5,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": labelColor,
          "text-halo-color": haloColor,
          "text-halo-width": 1.5,
        },
      },
      {
        id: "trains-selected",
        type: "circle",
        source: "trains",
        minzoom: 10.2,
        filter: ["==", ["get", "tripId"], selectedTrainId ?? ""],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10.2, 16, 15, 24],
          "circle-color": "transparent",
          "circle-stroke-color": accent,
          "circle-stroke-width": 3.5,
          "circle-stroke-opacity": 0.95,
        },
      },
      {
        id: "trains-trail",
        type: "line",
        source: "trains-trails",
        minzoom: 10.2,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": ["get", "color"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 10.2, 2.5, 15, 5.5],
          "line-opacity": [
            "*",
            ["case", ["get", "inTunnel"], 0.16, 0.48],
            lineFilter
              ? ["case", ["==", ["get", "line"], lineFilter], 1, 0.18]
              : 1,
          ],
        },
      },
      {
        id: "trains-halo",
        type: "circle",
        source: "trains",
        minzoom: 10.2,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10.2, 10, 15, 17],
          "circle-color": ["get", "color"],
          "circle-opacity": [
            "*",
            ["case", ["get", "inTunnel"], 0.14, 0.28],
            lineFilter
              ? ["case", ["==", ["get", "line"], lineFilter], 1, 0.2]
              : 1,
          ],
        },
      },
      {
        id: "trains-sprite",
        type: "symbol",
        source: "trains",
        minzoom: 10.2,
        layout: {
          "icon-image": ["concat", "train-sprite-", ["get", "spriteKey"]],
          "icon-size": ["interpolate", ["linear"], ["zoom"], 10.2, 0.54, 15, 0.92],
          "icon-rotate": ["get", "bearingDeg"],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: {
          "icon-opacity": [
            "*",
            ["case", ["get", "inTunnel"], 0.45, 1],
            lineFilter
              ? ["case", ["==", ["get", "line"], lineFilter], 1, 0.25]
              : 1,
          ],
        },
      },
      {
        id: "trains-cluster-circle",
        type: "circle",
        source: "trains-clusters",
        maxzoom: 10.2,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": accent,
          "circle-radius": ["step", ["get", "point_count"], 14, 8, 17, 20, 21],
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#ffffff",
          "circle-opacity": 0.94,
        },
      },
      {
        id: "trains-cluster-count",
        type: "symbol",
        source: "trains-clusters",
        maxzoom: 10.2,
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 11.5,
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": "#ffffff",
        },
      },
      {
        id: "trains-unclustered-dot",
        type: "circle",
        source: "trains-clusters",
        maxzoom: 10.2,
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": 6,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
          "circle-opacity": ["case", ["get", "inTunnel"], 0.45, 1],
        },
      },
    ],
  };
}

interface TrailPoint {
  lon: number;
  lat: number;
  tMs: number;
}

interface AnimatedTrain {
  curLat: number;
  curLon: number;
  curBearing: number;
  curCumDistM: number;
  targetLat: number;
  targetLon: number;
  targetBearing: number;
  targetCumDistM: number;
  lastUpdateMs: number;
  trail: TrailPoint[];
  meta: ProjectedTrain;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const diff = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

function escapePopupHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export class CercaniasMapController {
  private map: maplibregl.Map | null = null;
  private resizeObs: ResizeObserver | null = null;
  private stationsData: GeoJSON.FeatureCollection;
  private currentTheme: "light" | "dark";
  private currentStationId: string;
  private currentLineFilter: string | null;
  private currentSelectedTrainId: string | null = null;
  private previousCamera: { center: [number, number]; zoom: number } | null = null;
  private onSelectStation: (stationId: string) => void;
  private onSelectTrain?: (tripId: string) => void;
  private trackIndexPromise: Promise<TrackLineIndex> | null = null;
  private resolvedTrackIndex: TrackLineIndex | null = null;
  private trackers = new Map<string, TrainTrackerState>();
  private animTrains = new Map<string, AnimatedTrain>();
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private activePopup: maplibregl.Popup | null = null;
  private pendingTrains: { trains: MadridTrain[]; nowUnix: number; simMode: boolean; stale: boolean } | null = null;
  private currentSimMode = false;
  private currentStale = false;

  constructor(
    container: HTMLElement,
    private index: GtfsMadridIndex,
    opts: {
      theme: "light" | "dark";
      stationId: string;
      lineFilter: string | null;
      onSelectStation: (stationId: string) => void;
      onSelectTrain?: (tripId: string) => void;
    }
  ) {
    const origin = window.location.origin;
    ensurePmtilesProtocol(`${origin}/data/madrid.pmtiles`);
    this.stationsData = buildStationsGeoJson(index);
    this.currentTheme = opts.theme;
    this.currentStationId = opts.stationId;
    this.currentLineFilter = opts.lineFilter;
    this.onSelectStation = opts.onSelectStation;
    this.onSelectTrain = opts.onSelectTrain;

    const stop = index.stops[opts.stationId] ?? { lat: 40.4065, lon: -3.6887 };

    this.map = new maplibregl.Map({
      container,
      style: buildMapStyle(origin, opts.theme, this.stationsData, opts.stationId, opts.lineFilter),
      center: [stop.lon, stop.lat],
      zoom: 11.8,
      attributionControl: false,
    });

    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

    if (typeof Worker !== "undefined") {
      void getGeoClient()
        .ping()
        .then((res) => {
          (window as unknown as Record<string, unknown>).__visorGeoWasm = {
            ready: true,
            initMs: Number(res.durationMs.toFixed(2)),
          };
        })
        .catch((err) => {
          (window as unknown as Record<string, unknown>).__visorGeoWasm = {
            ready: false,
            error: err instanceof Error ? err.message : String(err),
          };
        });
    }

    this.map.on("click", "stations-circle", (e: maplibregl.MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      const id = feat?.properties?.id;
      if (typeof id === "string" && this.index.stops[id]) {
        this.onSelectStation(id);
      }
    });

    this.map.on("mouseenter", "stations-circle", () => {
      if (this.map) this.map.getCanvas().style.cursor = "pointer";
    });
    this.map.on("mouseleave", "stations-circle", () => {
      if (this.map) this.map.getCanvas().style.cursor = "";
    });

    const openTrainPopup = (e: maplibregl.MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      const props = feat?.properties;
      if (!props || !this.map) return;
      const tripId = String(props.tripId ?? "");
      const line = String(props.line ?? "");
      const headsign = String(props.headsign ?? "");
      const estimatedLabel = String(props.estimatedLabel ?? "Posición estimada");
      const inTunnel = Boolean(props.inTunnel);
      const delayMin =
        typeof props.delaySec === "number" ? Math.round(props.delaySec / 60) : null;
      const delayText =
        delayMin === null
          ? ""
          : delayMin > 0
            ? `+${delayMin} min`
            : delayMin < 0
              ? `${delayMin} min`
              : "En hora";
      const platform = props.platform ? ` · Vía ${escapePopupHtml(String(props.platform))}` : "";
      const coords =
        feat.geometry.type === "Point"
          ? (feat.geometry.coordinates as [number, number])
          : [e.lngLat.lng, e.lngLat.lat];

      this.activePopup?.remove();
      const html = `
        <div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.4;min-width:170px;">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <span style="background:${escapePopupHtml(String(props.color || "#0d9488"))};color:#fff;font-weight:700;padding:1px 6px;border-radius:6px;">${escapePopupHtml(line)}</span>
            <strong>hacia ${escapePopupHtml(headsign)}</strong>
          </div>
          <div style="opacity:0.85;">${escapePopupHtml(estimatedLabel)}${inTunnel ? " · En túnel" : ""}</div>
          ${
            props.positionMode === "approximated"
              ? `<div style="font-size:11px;opacity:0.82;margin-top:2px;">El dato de Renfe llega por bloques y la posición puede variar.</div>`
              : ""
          }
          <div style="opacity:0.85;margin-top:2px;">${escapePopupHtml(delayText)}${platform}</div>
          <button type="button" data-popup-ver-llegar="${escapePopupHtml(tripId)}" style="margin-top:6px;width:100%;padding:5px 8px;border:0;border-radius:6px;background:#0d9488;color:#fff;font-weight:600;cursor:pointer;">Ver llegar</button>
        </div>`;

      this.activePopup = new maplibregl.Popup({ closeButton: true, offset: 12 })
        .setLngLat(coords as [number, number])
        .setHTML(html)
        .addTo(this.map);

      const el = this.activePopup.getElement();
      const btn = el?.querySelector<HTMLButtonElement>("[data-popup-ver-llegar]");
      btn?.addEventListener("click", () => {
        this.activePopup?.remove();
        this.onSelectTrain?.(tripId);
      });
    };

    this.map.on("click", "trains-sprite", openTrainPopup);
    this.map.on("click", "trains-unclustered-dot", openTrainPopup);
    this.map.on("click", "trains-cluster-circle", (e: maplibregl.MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      const clusterId = feat?.properties?.cluster_id;
      const src = this.map?.getSource("trains-clusters") as maplibregl.GeoJSONSource | undefined;
      if (!src || !feat || typeof clusterId !== "number" || feat.geometry.type !== "Point") return;
      const centerCoords = feat.geometry.coordinates as [number, number];
      void src.getClusterExpansionZoom(clusterId).then((zoom) => {
        this.map?.easeTo({
          center: centerCoords,
          zoom: Math.max(zoom, 10.6),
          duration: 380,
        });
      });
    });

    for (const layerId of ["trains-sprite", "trains-unclustered-dot", "trains-cluster-circle"]) {
      this.map.on("mouseenter", layerId, () => {
        if (this.map) this.map.getCanvas().style.cursor = "pointer";
      });
      this.map.on("mouseleave", layerId, () => {
        if (this.map) this.map.getCanvas().style.cursor = "";
      });
    }

    this.map.on("style.load", () => {
      this.ensureTrainSprites();
      this.flushTrainsGeoJson();
      if (this.pendingTrains) {
        const pending = this.pendingTrains;
        this.pendingTrains = null;
        void this.setTrains(pending.trains, pending.nowUnix, pending.simMode, pending.stale);
      }
    });

    this.resizeObs = new ResizeObserver(() => {
      this.map?.resize();
    });
    this.resizeObs.observe(container);
    this.startAnimationLoop();
  }

  private drawTrainSprite(color: string): ImageData | null {
    const w = 44;
    const h = 76;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Sombra suave
    ctx.fillStyle = "rgba(15, 23, 42, 0.25)";
    ctx.beginPath();
    ctx.roundRect(9, 7, 26, 64, 11);
    ctx.fill();

    // Cuerpo del convoy (blanco/claro propio, sin logotipos)
    ctx.fillStyle = "#f8fafc";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(8, 5, 28, 64, 12);
    ctx.fill();
    ctx.stroke();

    // Banda superior del color de la línea
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(17, 8, 10, 56, 4);
    ctx.fill();

    // Cabina frontal oscura (apunta al norte = bearing 0°)
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(12, 16);
    ctx.quadraticCurveTo(22, 8, 32, 16);
    ctx.lineTo(29, 25);
    ctx.lineTo(15, 25);
    ctx.closePath();
    ctx.fill();

    // Faros frontales sutiles
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(14, 10, 2, 0, Math.PI * 2);
    ctx.arc(30, 10, 2, 0, Math.PI * 2);
    ctx.fill();

    // Ventanillas laterales
    ctx.fillStyle = "#334155";
    for (const y of [29, 38, 47, 56]) {
      ctx.fillRect(10.5, y, 3.2, 5.5);
      ctx.fillRect(30.3, y, 3.2, 5.5);
    }

    return ctx.getImageData(0, 0, w, h);
  }

  private ensureTrainSprites(): void {
    if (!this.map) return;
    const entries: Array<[string, string]> = [
      ...Object.entries(LINE_COLORS),
      ["default", "#0D9488"],
    ];
    for (const [key, color] of entries) {
      const id = `train-sprite-${key}`;
      if (this.map.hasImage(id)) continue;
      const img = this.drawTrainSprite(color);
      if (img) this.map.addImage(id, img, { pixelRatio: 2 });
    }
  }

  private getTrackIndex(): Promise<TrackLineIndex> {
    if (!this.trackIndexPromise) {
      this.trackIndexPromise = fetch(`${window.location.origin}/data/vias-madrid-render.geojson`)
        .then((r) => r.json() as Promise<ViasGeoJson>)
        .then((geo) => {
          this.resolvedTrackIndex = new TrackLineIndex(geo);
          return this.resolvedTrackIndex;
        });
    }
    return this.trackIndexPromise;
  }

  async setTrains(trains: MadridTrain[], nowUnix: number, simMode = false, stale = false): Promise<void> {
    if (!this.map) return;
    this.currentSimMode = simMode;
    this.currentStale = stale;
    if (!this.map.isStyleLoaded()) {
      this.pendingTrains = { trains, nowUnix, simMode, stale };
    }
    try {
      const trackIndex = await this.getTrackIndex();
      const projected = await projectMadridTrains(
        trains,
        this.index,
        trackIndex,
        getGeoClient(),
        this.trackers,
        nowUnix
      );
      const nowMs = performance.now();
      const seen = new Set<string>();
      for (const p of projected) {
        seen.add(p.tripId);
        const existing = this.animTrains.get(p.tripId);
        if (existing) {
          if (p.jumpExceeds160Kmh || existing.meta.polyLineName !== p.polyLineName) {
            // Salto > 160 km/h o cambio de línea: no animar como movimiento real y limpiar estela
            existing.curLat = p.lat;
            existing.curLon = p.lon;
            existing.curBearing = p.bearingDeg;
            existing.curCumDistM = p.cumDistM;
            existing.trail = [{ lon: p.lon, lat: p.lat, tMs: nowMs }];
          } else {
            const lastPt = existing.trail[existing.trail.length - 1];
            const distApproxM = lastPt
              ? Math.hypot((p.lat - lastPt.lat) * 111_320, (p.lon - lastPt.lon) * 85_000)
              : 999;
            if (distApproxM > 8 || !lastPt || nowMs - lastPt.tMs > 4000) {
              existing.trail.push({ lon: p.lon, lat: p.lat, tMs: nowMs });
            }
            const cutoff = nowMs - 45_000;
            existing.trail = existing.trail.filter((pt) => pt.tMs >= cutoff).slice(-24);
          }
          existing.targetLat = p.lat;
          existing.targetLon = p.lon;
          existing.targetBearing = p.bearingDeg;
          existing.targetCumDistM = p.cumDistM;
          existing.lastUpdateMs = nowMs;
          existing.meta = p;
        } else {
          this.animTrains.set(p.tripId, {
            curLat: p.lat,
            curLon: p.lon,
            curBearing: p.bearingDeg,
            curCumDistM: p.cumDistM,
            targetLat: p.lat,
            targetLon: p.lon,
            targetBearing: p.bearingDeg,
            targetCumDistM: p.cumDistM,
            lastUpdateMs: nowMs,
            trail: [{ lon: p.lon, lat: p.lat, tMs: nowMs }],
            meta: p,
          });
        }
      }
      for (const key of this.animTrains.keys()) {
        if (!seen.has(key)) this.animTrains.delete(key);
      }

      const maxDistM = projected.reduce((m, p) => Math.max(m, p.distToTrackM), 0);
      (window as unknown as Record<string, unknown>).__visorProjectedTrains = {
        count: projected.length,
        maxDistM: Number(maxDistM.toFixed(2)),
        inTunnelCount: projected.filter((p) => p.inTunnel).length,
        estimatedCount: projected.filter((p) => p.positionMode === "estimated").length,
      };
      this.flushTrainsGeoJson();
      if (this.currentSelectedTrainId) {
        this.focusTrain(this.currentSelectedTrainId);
      }
    } catch {
      // Si falla la proyección en segundo plano, no bloquear el mapa
    }
  }

  private flushTrainsGeoJson(): void {
    if (!this.map || !this.map.isStyleLoaded()) return;
    const src = this.map.getSource("trains") as maplibregl.GeoJSONSource | undefined;
    const trailsSrc = this.map.getSource("trains-trails") as maplibregl.GeoJSONSource | undefined;
    const clustersSrc = this.map.getSource("trains-clusters") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const nowMs = performance.now();
    const cutoff = nowMs - 45_000;
    const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
    const trailFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];

    for (const t of this.animTrains.values()) {
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [t.curLon, t.curLat],
        },
        properties: {
          tripId: t.meta.tripId,
          line: t.meta.line,
          spriteKey: getTrainSpriteKey(t.meta.line),
          color: t.meta.color,
          headsign: t.meta.headsign,
          platform: t.meta.platform,
          delaySec: t.meta.delaySec,
          estimatedLabel: this.currentSimMode
            ? `Simulación · ${t.meta.positionMode === "gps" ? "Posición de prueba" : t.meta.estimatedLabel}`
            : t.meta.estimatedLabel,
          positionMode: t.meta.positionMode,
          inTunnel: t.meta.inTunnel,
          bearingDeg: t.curBearing,
        },
      });

      if (!reducedMotion && !t.meta.jumpExceeds160Kmh) {
        const recent = t.trail.filter((pt) => pt.tMs >= cutoff);
        const coords = recent.map((pt) => [pt.lon, pt.lat] as [number, number]);
        const last = coords[coords.length - 1];
        if (!last || Math.abs(last[0] - t.curLon) > 1e-6 || Math.abs(last[1] - t.curLat) > 1e-6) {
          coords.push([t.curLon, t.curLat]);
        }
        if (coords.length >= 2) {
          trailFeatures.push({
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: coords,
            },
            properties: {
              tripId: t.meta.tripId,
              line: t.meta.line,
              color: t.meta.color,
              inTunnel: t.meta.inTunnel,
            },
          });
        }
      }
    }

    const fc: GeoJSON.FeatureCollection<GeoJSON.Point> = { type: "FeatureCollection", features };
    src.setData(fc);
    trailsSrc?.setData({ type: "FeatureCollection", features: trailFeatures });
    clustersSrc?.setData(fc);

    const prevStats = (window as unknown as Record<string, Record<string, unknown>>).__visorProjectedTrains ?? {};
    (window as unknown as Record<string, unknown>).__visorProjectedTrains = {
      ...prevStats,
      trailCount: trailFeatures.length,
      spritesLoaded: this.map.hasImage("train-sprite-C1"),
    };
  }

  private startAnimationLoop(): void {
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.lastFrameMs = performance.now();

    const tick = (nowMs: number) => {
      const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      if (this.animTrains.size > 0 && !reducedMotion) {
        let dirty = false;
        const alpha = 1 - Math.exp(-dt * 5.5);
        for (const t of this.animTrains.values()) {
          const lineData = this.resolvedTrackIndex?.getLine(t.meta.polyLineName);
          // Avance suave estimado a lo largo de la polilínea (desactivado si dato desactualizado > 2 min o salto > 160 km/h)
          const ageSec = (nowMs - t.lastUpdateMs) / 1000;
          if (!this.currentStale && !t.meta.jumpExceeds160Kmh && t.meta.speedMps > 0 && ageSec > 0.8 && ageSec < 20) {
            const stepM = t.meta.speedMps * dt * 0.35;
            if (lineData && t.targetCumDistM >= 0) {
              t.targetCumDistM += stepM;
            }
          }

          if (lineData && Math.abs(t.targetCumDistM - t.curCumDistM) > 0.4) {
            t.curCumDistM += (t.targetCumDistM - t.curCumDistM) * alpha;
            const pt = samplePolylineAtCumDist(lineData, t.curCumDistM);
            if (pt) {
              t.curLat = pt.lat;
              t.curLon = pt.lon;
              t.curBearing = lerpAngleDeg(t.curBearing, pt.bearingDeg, alpha);
              const lastTrail = t.trail[t.trail.length - 1];
              if (!lastTrail || nowMs - lastTrail.tMs >= 2500) {
                t.trail.push({ lon: pt.lon, lat: pt.lat, tMs: nowMs });
                if (t.trail.length > 24) t.trail.shift();
              }
              dirty = true;
              continue;
            }
          }

          const dLat = t.targetLat - t.curLat;
          const dLon = t.targetLon - t.curLon;
          if (Math.abs(dLat) > 1e-7 || Math.abs(dLon) > 1e-7) {
            t.curLat += dLat * alpha;
            t.curLon += dLon * alpha;
            t.curBearing = lerpAngleDeg(t.curBearing, t.targetBearing, alpha);
            dirty = true;
          }
        }
        if (dirty) {
          this.flushTrainsGeoJson();
        }
      } else if (reducedMotion && this.animTrains.size > 0) {
        let dirty = false;
        for (const t of this.animTrains.values()) {
          if (t.curLat !== t.targetLat || t.curLon !== t.targetLon) {
            t.curLat = t.targetLat;
            t.curLon = t.targetLon;
            t.curBearing = t.targetBearing;
            dirty = true;
          }
        }
        if (dirty) this.flushTrainsGeoJson();
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  update(opts: { theme: "light" | "dark"; stationId: string; lineFilter: string | null }): void {
    if (!this.map) return;
    const themeChanged = opts.theme !== this.currentTheme;
    const stationChanged = opts.stationId !== this.currentStationId;
    const lineChanged = opts.lineFilter !== this.currentLineFilter;

    this.currentTheme = opts.theme;
    this.currentStationId = opts.stationId;
    this.currentLineFilter = opts.lineFilter;

    if (themeChanged || lineChanged) {
      this.map.setStyle(
        buildMapStyle(
          window.location.origin,
          opts.theme,
          this.stationsData,
          opts.stationId,
          opts.lineFilter,
          this.currentSelectedTrainId
        )
      );
    } else if (stationChanged && this.map.isStyleLoaded()) {
      const accent = opts.theme === "dark" ? "#14b8a6" : "#0d9488";
      this.map.setPaintProperty("stations-circle", "circle-radius", [
        "interpolate",
        ["linear"],
        ["zoom"],
        9,
        ["case", ["==", ["get", "id"], opts.stationId], 7, ["==", ["get", "isHub"], 1], 4.2, 2.8],
        15,
        ["case", ["==", ["get", "id"], opts.stationId], 10, ["==", ["get", "isHub"], 1], 7, 5.5],
      ]);
      this.map.setPaintProperty("stations-circle", "circle-color", [
        "case",
        ["==", ["get", "id"], opts.stationId],
        accent,
        "#ffffff",
      ]);
    }

    if (stationChanged) {
      const stop = this.index.stops[opts.stationId];
      if (stop) {
        this.map.easeTo({ center: [stop.lon, stop.lat], duration: 450 });
      }
    }
  }

  focusTrain(tripId: string | null): void {
    if (!this.map) return;
    if (tripId === null) {
      this.currentSelectedTrainId = null;
      if (this.map.isStyleLoaded() && this.map.getLayer("trains-selected")) {
        this.map.setFilter("trains-selected", ["==", ["get", "tripId"], ""]);
      }
      if (this.previousCamera) {
        this.map.easeTo({
          center: this.previousCamera.center,
          zoom: this.previousCamera.zoom,
          duration: 450,
        });
        this.previousCamera = null;
      }
      (window as unknown as Record<string, unknown>).__visorFocusedTrain = null;
      return;
    }

    if (!this.previousCamera) {
      const c = this.map.getCenter();
      this.previousCamera = { center: [c.lng, c.lat], zoom: this.map.getZoom() };
    }
    this.currentSelectedTrainId = tripId;
    if (this.map.isStyleLoaded() && this.map.getLayer("trains-selected")) {
      this.map.setFilter("trains-selected", ["==", ["get", "tripId"], tripId]);
    }
    const anim = this.animTrains.get(tripId);
    if (anim) {
      this.map.easeTo({
        center: [anim.curLon, anim.curLat],
        zoom: Math.max(this.map.getZoom(), 13.2),
        duration: 500,
      });
    }
    (window as unknown as Record<string, unknown>).__visorFocusedTrain = {
      tripId,
      hasAnim: Boolean(anim),
    };
  }

  getProjectedTrain(tripId: string): ProjectedTrain | null {
    return this.animTrains.get(tripId)?.meta ?? null;
  }

  resize(): void {
    this.map?.resize();
  }

  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.activePopup?.remove();
    this.resizeObs?.disconnect();
    this.map?.remove();
    this.map = null;
  }
}
