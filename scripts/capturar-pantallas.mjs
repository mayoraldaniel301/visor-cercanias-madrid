import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = "https://visor-cercanias-madrid.mayoraldaniel301.workers.dev";
const OUT_DIR = path.resolve("docs/capturas");
fs.mkdirSync(OUT_DIR, { recursive: true });

const nocache = Date.now();
const browser = await chromium.launch({ headless: true });

try {
  // 1 & 2: Escritorio 1280x800 (oscuro y claro)
  const ctxDesk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageDesk = await ctxDesk.newPage();
  await pageDesk.goto(`${BASE}/?tema=oscuro&nocache=${nocache}`, { waitUntil: "load" });
  await pageDesk.waitForSelector('[data-testid="departures-list"]');
  await pageDesk.waitForTimeout(1200);
  await pageDesk.screenshot({ path: path.join(OUT_DIR, "escritorio-oscuro-1280x800.png") });

  await pageDesk.getByTestId("theme-toggle").click();
  await pageDesk.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light");
  await pageDesk.waitForTimeout(300);
  await pageDesk.screenshot({ path: path.join(OUT_DIR, "escritorio-claro-1280x800.png") });
  await ctxDesk.close();

  // 3 & 4: Móvil 390x844 (claro y oscuro)
  const ctxMob = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageMob = await ctxMob.newPage();
  await pageMob.goto(`${BASE}/?tema=claro&nocache=${nocache + 1}`, { waitUntil: "load" });
  await pageMob.waitForSelector('[data-testid="departures-list"]');
  await pageMob.waitForTimeout(1200);
  await pageMob.screenshot({ path: path.join(OUT_DIR, "movil-claro-390x844.png") });

  await pageMob.getByTestId("theme-toggle").click();
  await pageMob.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "dark");
  await pageMob.waitForTimeout(300);
  await pageMob.screenshot({ path: path.join(OUT_DIR, "movil-oscuro-390x844.png") });
  await ctxMob.close();
} finally {
  await browser.close();
}

console.log("4 capturas guardadas en", OUT_DIR);
