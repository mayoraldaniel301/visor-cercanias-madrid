export interface ShareableParams {
  estacion: string | null;
  linea: string | null;
  tren: string | null;
  debug: boolean;
  sim?: boolean;
}

export function parseUrlParams(search: string): ShareableParams {
  const sp = new URLSearchParams(search);
  return {
    estacion: sp.get("estacion")?.trim() || null,
    linea: sp.get("linea")?.trim() || null,
    tren: sp.get("tren")?.trim() || null,
    debug: sp.get("debug") === "1",
    sim: sp.get("sim") === "1",
  };
}

export function buildShareableUrl(origin: string, pathname: string, params: Partial<ShareableParams>): string {
  const sp = new URLSearchParams();
  if (params.estacion) sp.set("estacion", params.estacion);
  if (params.linea) sp.set("linea", params.linea);
  if (params.tren) sp.set("tren", params.tren);
  if (params.debug) sp.set("debug", "1");
  if (params.sim) sp.set("sim", "1");
  const qs = sp.toString();
  return `${origin}${pathname}${qs ? `?${qs}` : ""}`;
}
