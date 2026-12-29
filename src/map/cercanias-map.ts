import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol, type RangeResponse, type Source } from "pmtiles";
import type { GtfsMadridIndex } from "../../shared/gtfs-core";

let protocolRegistered = false;

class RangeFallbackSource implements Source {
  private fullBufferPromise: Promise<ArrayBuffer> | null = null;
  constructor(private url: string) {}

  getKey(): string {
    return this.url;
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
      this.fullBufferPromise = res.arrayBuffer();
      const buf = await this.fullBufferPromise;
      return { data: buf.slice(offset, offset + length), etag: res.headers.get("ETag") ?? undefined };
    }
    throw new Error(`HTTP ${res.status} al cargar PMTiles`);
  }
}

function ensurePmtilesProtocol(pmtilesUrl: string): void {
  if (protocolRegistered) return;
  maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");
  const protocol = new Protocol();
  protocol.add(new PMTiles(new RangeFallbackSource(pmtilesUrl)));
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
      properties: { id, name: s.name },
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
  const bg = isDark ? "#071118" : "#eef4f6";
  const water = isDark ? "#0a2233" : "#cde6f5";
  const park = isDark ? "#0c2621" : "#dcfce7";
  const building = isDark ? "#0f212e" : "#e2e8f0";
  const road = isDark ? "#173142" : "#ffffff";
  const roadMajor = isDark ? "#1f4258" : "#cbd5e1";
  const labelColor = isDark ? "#cbd5e1" : "#334155";
  const haloColor = isDark ? "#071118" : "#ffffff";
  const tunnelCasing = isDark ? "rgba(241, 245, 249, 0.25)" : "rgba(15, 23, 42, 0.22)";
  const accent = isDark ? "#14b8a6" : "#0d9488";

  const lineFilterExpr = lineFilter
    ? (["==", ["get", "shortName"], lineFilter] as unknown[])
    : true;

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
        id: "water",
        type: "fill",
        source: "protomaps",
        "source-layer": "water",
        paint: { "fill-color": water },
      },
      {
        id: "parks",
        type: "fill",
        source: "protomaps",
        "source-layer": "landuse",
        filter: ["in", ["get", "kind"], ["literal", ["park", "forest", "garden", "grass"]]],
        paint: { "fill-color": park, "fill-opacity": 0.7 },
      },
      {
        id: "buildings",
        type: "fill",
        source: "protomaps",
        "source-layer": "buildings",
        minzoom: 13,
        paint: { "fill-color": building, "fill-opacity": 0.75 },
      },
      {
        id: "roads-minor",
        type: "line",
        source: "protomaps",
        "source-layer": "roads",
        minzoom: 11,
        paint: { "line-color": road, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.7, 16, 4] },
      },
      {
        id: "roads-major",
        type: "line",
        source: "protomaps",
        "source-layer": "roads",
        filter: ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
        paint: { "line-color": roadMajor, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 15, 3.5] },
      },
      {
        id: "tracks-tunnel-casing",
        type: "line",
        source: "vias",
        filter: ["all", ["==", ["get", "tunnel"], true], lineFilterExpr] as maplibregl.FilterSpecification,
        paint: {
          "line-color": tunnelCasing,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 4, 15, 10],
        },
      },
      {
        id: "tracks-tunnel",
        type: "line",
        source: "vias",
        filter: ["all", ["==", ["get", "tunnel"], true], lineFilterExpr] as maplibregl.FilterSpecification,
        paint: {
          "line-color": LINE_COLOR_MATCH as maplibregl.ExpressionSpecification,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2, 15, 4.5],
          "line-dasharray": [3, 2],
          "line-opacity": 0.75,
        },
      },
      {
        id: "tracks-surface",
        type: "line",
        source: "vias",
        filter: ["all", ["!", ["get", "tunnel"]], lineFilterExpr] as maplibregl.FilterSpecification,
        paint: {
          "line-color": LINE_COLOR_MATCH as maplibregl.ExpressionSpecification,
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2.2, 15, 5],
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
            ["case", ["==", ["get", "id"], selectedStationId], 6, 3.2],
            15,
            ["case", ["==", ["get", "id"], selectedStationId], 9, 6],
          ],
          "circle-color": ["case", ["==", ["get", "id"], selectedStationId], accent, "#ffffff"],
          "circle-stroke-color": ["case", ["==", ["get", "id"], selectedStationId], "#ffffff", "#0b1b36"],
          "circle-stroke-width": ["case", ["==", ["get", "id"], selectedStationId], 2.5, 1.5],
        },
      },
      {
        id: "stations-label",
        type: "symbol",
        source: "stations",
        minzoom: 11.2,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11.5,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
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
      zoom: 11.5,
      attributionControl: false,
    });

    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");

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
        ["case", ["==", ["get", "id"], opts.stationId], 6, 3.2],
        15,
        ["case", ["==", ["get", "id"], opts.stationId], 9, 6],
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
