import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PROTO_URL = pathToFileURL(path.resolve("docs/diseno/prototipo-v2.html")).href;
const OUT_DIR = path.resolve("docs/diseno/capturas");
fs.mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 460, height: 960 } });
  const cases = [
    { tema: "claro", ancho: "390", vista: "principal" },
    { tema: "claro", ancho: "390", vista: "ver-llegar" },
    { tema: "claro", ancho: "360", vista: "principal" },
    { tema: "claro", ancho: "360", vista: "ver-llegar" },
    { tema: "oscuro", ancho: "390", vista: "principal" },
    { tema: "oscuro", ancho: "390", vista: "ver-llegar" },
    { tema: "oscuro", ancho: "360", vista: "principal" },
    { tema: "oscuro", ancho: "360", vista: "ver-llegar" },
  ];

  for (const c of cases) {
    await page.goto(`${PROTO_URL}?tema=${c.tema}&ancho=${c.ancho}&vista=${c.vista}`);
    const phone = page.locator("#phone");
    await phone.screenshot({
      path: path.join(OUT_DIR, `${c.vista}-${c.tema}-${c.ancho}.png`),
    });
  }
} finally {
  await browser.close();
}

console.log("8 capturas PNG guardadas en", OUT_DIR);
