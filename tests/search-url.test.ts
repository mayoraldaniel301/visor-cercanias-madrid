import { describe, expect, it } from "vitest";
import gtfsRaw from "../shared/gtfs-madrid.json";
import type { GtfsMadridIndex } from "../shared/gtfs-core";
import { buildSearchCatalog, searchCatalog } from "../src/search";
import { buildShareableUrl, parseUrlParams } from "../src/url-state";

const INDEX = gtfsRaw as unknown as GtfsMadridIndex;
const CATALOG = buildSearchCatalog(INDEX);

describe("Buscador sin tildes ni mayúsculas", () => {
  it("encuentra estaciones y líneas ignorando tildes y mayúsculas", () => {
    const resPio = searchCatalog(CATALOG, "principe pio");
    expect(resPio.some((r) => r.kind === "station" && r.id === "10000")).toBe(true);

    const resAlcala = searchCatalog(CATALOG, "ALCALA DE HENARES");
    expect(resAlcala.some((r) => r.kind === "station" && r.label.toLowerCase().includes("alcal"))).toBe(true);

    const resLine = searchCatalog(CATALOG, "c4b");
    expect(resLine.some((r) => r.kind === "line" && r.id === "C4b")).toBe(true);
  });
});

describe("Enlaces compartibles", () => {
  it("parsea y construye parámetros ?estacion=, ?linea=, ?tren=", () => {
    const parsed = parseUrlParams("?estacion=18000&linea=C4b&tren=1061L20516C4b&debug=1");
    expect(parsed).toEqual({
      estacion: "18000",
      linea: "C4b",
      tren: "1061L20516C4b",
      debug: true,
      sim: false,
    });

    const url = buildShareableUrl("https://visor.example", "/", { ...parsed, sim: true });
    expect(url).toBe("https://visor.example/?estacion=18000&linea=C4b&tren=1061L20516C4b&debug=1&sim=1");
  });
});
