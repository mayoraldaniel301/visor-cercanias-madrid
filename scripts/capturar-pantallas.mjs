import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = "https://visor-cercanias-madrid.mayoraldaniel301.workers.dev";
const OUT_DIR = path.resolve("docs/capturas");
fs.mkdirSync(OUT_DIR, { recursive: true });

const nocache = Date.now();
const browser = await chromium.launch({ headless: true });

try {
  // Escritorio 1280x800 (oscuro y claro)
  const ctxDesk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageDesk = await ctxDesk.newPage();
  await pageDesk.goto(`${BASE}/?tema=oscuro&nocache=${nocache}`, { waitUntil: "networkidle" });
  await pageDesk.waitForSelector('[data-testid="departures-list"]');
  await pageDesk.waitForTimeout(2000);
  await pageDesk.screenshot({ path: path.join(OUT_DIR, "escritorio-oscuro-1280x800.png") });

  await pageDesk.getByTestId("theme-toggle").click();
  await pageDesk.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light");
  await pageDesk.waitForTimeout(1500);
  await pageDesk.screenshot({ path: path.join(OUT_DIR, "escritorio-claro-1280x800.png") });
  await ctxDesk.close();

  // Móvil 390x844 y 360x740 (claro y oscuro)
  for (const [w, h] of [[390, 844], [360, 740]]) {
    const ctxMob = await browser.newContext({ viewport: { width: w, height: h } });
    const pageMob = await ctxMob.newPage();
    await pageMob.goto(`${BASE}/?tema=claro&nocache=${nocache + w}`, { waitUntil: "networkidle" });
    await pageMob.waitForSelector('[data-testid="departures-list"]');
    await pageMob.waitForTimeout(2000);
    await pageMob.screenshot({ path: path.join(OUT_DIR, `movil-claro-${w}x${h}.png`) });

    await pageMob.getByTestId("theme-toggle").click();
    await pageMob.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark");
    await pageMob.waitForTimeout(1500);
    await pageMob.screenshot({ path: path.join(OUT_DIR, `movil-oscuro-${w}x${h}.png`) });
    await ctxMob.close();
  }
} finally {
  await browser.close();
}

console.log("6 capturas reales guardadas en", OUT_DIR);
