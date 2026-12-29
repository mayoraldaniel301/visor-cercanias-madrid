import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol, type RangeResponse, type Source } from "pmtiles";
import type { GtfsMadridIndex } from "../../shared/gtfs-core";
import { getGeoClient } from "./geo-client";

let protocolRegistered = false;

const HUB_IDS = new Set([
  "18000", // Atocha
  "17000", // Chamartín
  "18101", // Sol
  "18002", // Nuevos Ministerios
  "10000", // Príncipe Pío
  "18001", // Recoletos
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

const LINE_COLOR_MATCH: unknown[] = [
  "match",
  ["get", "shortName"],
  "C1", "#DC2626",
  "C2", "#1D4ED8",
  "C2c", "#1E40AF",
  "C3", "#7E22CE",
  "C4", "#FACC15",
  "C4a", "#F97316",
  "C4b", "#BE185D",
  "C5", "#15803D",
  "C7", "#0F766E",
  "C8a", "#334155",
  "C8b", "#475569",
  "C9", "#B45309",
  "C10", "#4D7C0F",
  "#0D9488",
];

function buildStationsGeoJson(index: GtfsMadridIndex): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: Object.entries(index.stops).map(([id, s]) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
      properties: { id, name: s.name, isHub: HUB_IDS.has(id) ? 1 : 0 },
    })),
  };
}

function buildMapStyle(
  origin: string,
  theme: "light" | "dark",
  stationsData: GeoJSON.FeatureCollection,
  selectedStationId: string,
  lineFilter: string | null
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
          "symbol-sort-key": ["case", ["==", ["get", "id"], selectedStationId], 0, 1],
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
    ],
  };
}

export class CercaniasMapController {
  private map: maplibregl.Map | null = null;
  private resizeObs: ResizeObserver | null = null;
  private stationsData: GeoJSON.FeatureCollection;
  private currentTheme: "light" | "dark";
  private currentStationId: string;
  private currentLineFilter: string | null;
  private onSelectStation: (stationId: string) => void;

  constructor(
    container: HTMLElement,
    private index: GtfsMadridIndex,
    opts: {
      theme: "light" | "dark";
      stationId: string;
      lineFilter: string | null;
      onSelectStation: (stationId: string) => void;
    }
  ) {
    const origin = window.location.origin;
    ensurePmtilesProtocol(`${origin}/data/madrid.pmtiles`);
    this.stationsData = buildStationsGeoJson(index);
    this.currentTheme = opts.theme;
    this.currentStationId = opts.stationId;
    this.currentLineFilter = opts.lineFilter;
    this.onSelectStation = opts.onSelectStation;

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

    this.resizeObs = new ResizeObserver(() => {
      this.map?.resize();
    });
    this.resizeObs.observe(container);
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
          opts.lineFilter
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

  resize(): void {
    this.map?.resize();
  }

  destroy(): void {
    this.resizeObs?.disconnect();
    this.map?.remove();
    this.map = null;
  }
}
