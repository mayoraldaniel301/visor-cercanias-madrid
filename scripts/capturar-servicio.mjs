import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = "https://visor-cercanias-madrid.mayoraldaniel301.workers.dev";
const OUT_DIR = path.resolve("docs/capturas");
fs.mkdirSync(OUT_DIR, { recursive: true });

// Hora de servicio diurno (09:00 CET) con trenes de prueba claramente simulados sobre datos reales de GTFS
const SIM_TIME_ISO = "2026-12-29T09:00:00+01:00";
const SIM_UNIX = Math.floor(Date.parse(SIM_TIME_ISO) / 1000);

const MOCK_LIVE = {
  status: "live",
  feedTimestamp: SIM_UNIX - 12,
  fetchedAt: SIM_UNIX,
  ageSec: 12,
  cacheHit: true,
  trains: [],
  alerts: [],
  meta: {
    nationalVehicles: 198,
    madridVehicles: 80,
    rejectedOtherNucleos: 118,
    discrepancyCount: 0,
    discrepancies: [],
  },
};

const browser = await chromium.launch({ headless: true });
try {
  for (const [w, h] of [[390, 844], [360, 740]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    await page.clock.install({ time: new Date(SIM_TIME_ISO) });
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE }));

    await page.goto(`${BASE}/?estacion=18000&tema=claro`, { waitUntil: "load" });
    await page.waitForSelector(".dep-card");
    await page.screenshot({ path: path.join(OUT_DIR, `servicio-principal-claro-${w}x${h}.png`) });

    if (w === 390) {
      await page.locator(".dep-card").first().click();
      await page.waitForSelector(".vl-float");
      await page.screenshot({ path: path.join(OUT_DIR, `servicio-ver-llegar-claro-${w}x${h}.png`) });
      await page.locator("#btn-vl-back").click();
      await page.waitForSelector(".dep-card");
    }

    await page.getByTestId("theme-toggle").click();
    await page.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark");
    await page.screenshot({ path: path.join(OUT_DIR, `servicio-principal-oscuro-${w}x${h}.png`) });

    if (w === 390) {
      await page.locator(".dep-card").first().click();
      await page.waitForSelector(".vl-float");
      await page.screenshot({ path: path.join(OUT_DIR, `servicio-ver-llegar-oscuro-${w}x${h}.png`) });
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}

console.log("6 capturas con tarjetas en hora de servicio guardadas en", OUT_DIR);
