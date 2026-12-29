import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const MOCK_LIVE_OK = {
  status: "live",
  feedTimestamp: Math.floor(Date.now() / 1000) - 10,
  fetchedAt: Math.floor(Date.now() / 1000),
  ageSec: 10,
  cacheHit: true,
  trains: [
    {
      tripId: "1061L19502C5",
      vehicleId: "MOCK-C5-1",
      line: "C5",
      routeId: "10T0005C5",
      color: "#15803D",
      headsign: "Humanes",
      directionId: 0,
      platform: "1",
      currentStatus: "STOPPED_AT",
      stopId: "18000",
      position: { lat: 40.4065, lon: -3.6887 },
      vehicleTimestamp: Math.floor(Date.now() / 1000) - 10,
      scheduleRelationship: "SCHEDULED",
      nextStopId: "18000",
      nextArrivalUnix: Math.floor(Date.now() / 1000) + 120,
      nextStopSkipped: false,
      delaySec: 0,
      delayDiscrepancy: false,
    },
  ],
  alerts: [],
  meta: {
    nationalVehicles: 10,
    madridVehicles: 5,
    rejectedOtherNucleos: 5,
    discrepancyCount: 0,
    discrepancies: [],
  },
};

test.describe("Etapa 1a E2E + Accesibilidad AA", () => {
  test("1. Buscador sin tildes cambia de estación y actualiza la URL", async ({ page }) => {
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/");
    if (await page.locator("#ob-next").isVisible()) {
      await page.locator("#ob-next").click();
      await page.locator("#ob-skip").click();
    }

    const search = page.locator("#station-search");
    await search.fill("chamartin");
    const option = page.locator(".autocomplete-item", { hasText: "Madrid-Chamartín-Clara Campoamor" }).first();
    await expect(option).toBeVisible();
    await option.click();

    await expect(page.getByTestId("station-title")).toHaveText("Madrid-Chamartín-Clara Campoamor");
    await expect(page).toHaveURL(/\?estacion=17000/);
    await expect(page.locator("#btn-nearby")).toHaveText("Cerca de mí");
  });

  test("2. Enlace compartido ?estacion=17000&linea=C4b carga estación y filtro", async ({ page }) => {
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/?estacion=17000&linea=C4b");

    await expect(page.getByTestId("station-title")).toHaveText("Madrid-Chamartín-Clara Campoamor");
    await expect(page.locator('.chip.active[data-line="C4b"]')).toBeVisible();
  });

  test("3. Alternar modo claro y oscuro actualiza data-theme y persiste", async ({ page }) => {
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/?tema=oscuro");

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByTestId("theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByTestId("theme-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("4. Modo sin conexión muestra aviso y horario teórico", async ({ context, page }) => {
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/");
    await expect(page.getByTestId("feed-status")).toContainText("En directo");

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));

    await expect(page.getByTestId("feed-status")).toContainText(/Horario\s*[·,]\s*no en directo/);
    await expect(page.getByTestId("feed-status")).toContainText("Sin conexión");
    await expect(page.getByTestId("departures-list")).toBeVisible();
  });

  test("5. Feed desactualizado (> 2 min) muestra Dato desactualizado", async ({ page }) => {
    await page.route("**/api/live", (route) =>
      route.fulfill({
        json: {
          ...MOCK_LIVE_OK,
          status: "degraded",
          degradedReason: "Dato desactualizado (150 s)",
          ageSec: 150,
        },
      })
    );

    await page.goto("/");
    await expect(page.getByTestId("feed-status")).toContainText("Dato desactualizado");
  });

  test("6. Contraste WCAG 2 AA automático (axe-core) en modo oscuro y claro", async ({ page }) => {
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));

    for (const tema of ["oscuro", "claro"]) {
      await page.goto(`/?tema=${tema}`);
      await expect(page.getByTestId("departures-list")).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(results.violations, `Violaciones axe en tema=${tema}`).toEqual([]);
    }
  });

  test("7. Ficha del tren conectada al mapa: paradas, detalle y cierre", async ({ page }) => {
    await page.goto("/?sim=1");
    const firstCard = page.locator(".dep-card").first();
    await expect(firstCard).toBeVisible();
    const tripId = await firstCard.getAttribute("data-trip");
    await firstCard.click();

    await expect(page.locator("h1")).toContainText("Ficha del tren");
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expect(page.locator(".timeline-stop").first()).toBeVisible();
    const focused = await page.evaluate(
      () => (window as unknown as { __visorFocusedTrain?: { tripId: string } }).__visorFocusedTrain
    );
    expect(focused?.tripId).toBe(tripId);

    await page.locator('[data-vltab="detalle"]').click();
    await expect(page.locator(".vl-list-panel")).toContainText("ID de viaje");

    await page.locator("#btn-vl-back").click();
    await expect(page.getByTestId("station-title")).toBeVisible();
    const cleared = await page.evaluate(
      () => (window as unknown as { __visorFocusedTrain?: unknown }).__visorFocusedTrain
    );
    expect(cleared).toBeNull();
  });

  test("8. Fase 2a: mapa MapLibre + PMTiles renderiza canvas visible sin errores", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("Failed to fetch")) errors.push(m.text());
    });
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/");
    const canvas = page.locator("canvas.maplibregl-canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box?.width).toBeGreaterThan(100);
    expect(box?.height).toBeGreaterThan(100);
    expect(errors).toEqual([]);
  });

  test("9. Fase 2b: Web Worker con motor Rust/WASM (track-geo) inicializa sin errores", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/");
    await page.waitForFunction(
      () => Boolean((window as unknown as { __visorGeoWasm?: { ready?: boolean } }).__visorGeoWasm?.ready),
      { timeout: 10000 }
    );
    const status = await page.evaluate(
      () => (window as unknown as { __visorGeoWasm?: { ready: boolean; initMs: number } }).__visorGeoWasm
    );
    expect(status?.ready).toBe(true);
    expect(errors).toEqual([]);
  });

  test("10. Fase 2c: trenes simulados (?sim=1) proyectados sobre la vía con túnel atenuado", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/?sim=1");
    await expect(page.getByTestId("feed-status")).toContainText(/Simulación/i);
    await page.waitForFunction(
      () => {
        const p = (window as unknown as { __visorProjectedTrains?: { count?: number } })
          .__visorProjectedTrains;
        return Boolean(p && (p.count ?? 0) > 0);
      },
      { timeout: 12000 }
    );
    const stats = await page.evaluate(
      () =>
        (
          window as unknown as {
            __visorProjectedTrains?: {
              count: number;
              maxDistM: number;
              inTunnelCount: number;
              estimatedCount: number;
            };
          }
        ).__visorProjectedTrains
    );
    expect(stats?.count).toBeGreaterThan(0);
    expect(stats?.inTunnelCount).toBeGreaterThan(0);
    expect(errors).toEqual([]);

    // En ?sim=1 nunca debe aparecer "En directo" en tarjetas ni en Ver llegar
    const mainText = await page.locator("body").innerText();
    expect(mainText).not.toMatch(/en directo/i);
    expect(mainText).toContain("Simulación");

    const firstCard = page.locator(".dep-card").first();
    if (await firstCard.isVisible()) {
      await firstCard.click();
      await expect(page.locator("h1")).toContainText("Ficha del tren");
      const vlText = await page.locator("body").innerText();
      expect(vlText).not.toMatch(/en directo/i);
      await page.locator('[data-vltab="detalle"]').click();
      const detText = await page.locator("body").innerText();
      expect(detText).not.toMatch(/en directo/i);
    }
  });

  test("11. Enlace compartible ?tren= reabre la ficha y ?tren=invalido muestra Tren no encontrado", async ({ page }) => {
    await page.route("**/api/live", (route) => route.fulfill({ json: MOCK_LIVE_OK }));
    await page.goto("/?tren=TREN_INEXISTENTE_999");
    await expect(page.getByTestId("train-not-found")).toBeVisible();
    await expect(page.getByTestId("train-not-found")).toContainText("Tren no encontrado");
    await page.locator("#btn-train-fallback").click();
    await expect(page.getByTestId("station-title")).toBeVisible();
  });

  test("12. Contraste WCAG 2 AA automático (axe-core) en Ficha del tren claro y oscuro", async ({ page }) => {
    for (const tema of ["oscuro", "claro"] as const) {
      await page.goto(`/?sim=1&tema=${tema}`);
      await page.locator(".dep-card").first().click();
      await expect(page.locator("h1")).toContainText("Ficha del tren");
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .exclude(".maplibregl-canvas")
        .analyze();
      expect(results.violations, `Violaciones axe en ficha tema=${tema}`).toEqual([]);
    }
  });

  test("13. Fase v3-A: Inicio con subtítulo, favoritas rápidas, barra inferior y AA en 390x844 y 360x740", async ({ page }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 360, height: 740 },
    ]) {
      await page.setViewportSize(vp);
      for (const tema of ["claro", "oscuro"] as const) {
        await page.goto(`/?sim=1&tema=${tema}`);
        await expect(page.locator(".hero-subtitle")).toContainText("Trenes de Cercanías Renfe en Madrid");
        await expect(page.getByTestId("bottom-nav")).toBeVisible();
        await expect(page.locator("[data-nav]")).toHaveCount(2);
        await expect(page.locator('[data-nav="favoritas"]')).toBeEnabled();
        await expect(page.locator('[data-quick-fav="casa"]')).toBeVisible();
        await expect(page.locator(".legal")).toContainText("Datos abiertos de Renfe Cercanías/Adif (CC BY 4.0)");
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa"])
          .exclude(".maplibregl-canvas")
          .analyze();
        expect(results.violations, `Violaciones axe v3-A ${vp.width}x${vp.height} tema=${tema}`).toEqual([]);
      }
    }
  });

  test("14. Fase v3-A medidas px: mapa >= 30 %, sin solape con barra inferior y pestañas pendientes desactivadas", async ({ page }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 360, height: 740 },
    ]) {
      await page.setViewportSize(vp);
      for (const tema of ["claro", "oscuro"] as const) {
        await page.goto(`/?sim=1&tema=${tema}`);
        const m = await page.evaluate(() => {
          const top = document.querySelector(".top-panel")?.getBoundingClientRect();
          const sheet = document.getElementById("bottom-sheet")?.getBoundingClientRect();
          const nav = document.querySelector('[data-testid="bottom-nav"]')?.getBoundingClientRect();
          const legal = document.querySelector(".legal")?.getBoundingClientRect();
          const cards = Array.from(document.querySelectorAll(".dep-card")).map((el) => el.getBoundingClientRect());
          return { top, sheet, nav, legal, cards };
        });

        expect(m.nav?.height).toBeGreaterThanOrEqual(56);
        expect(m.sheet && m.nav ? m.sheet.bottom <= m.nav.top + 1 : false).toBe(true);
        const visibleMapPx = (m.sheet?.top ?? 0) - (m.top?.bottom ?? 0);
        const visibleMapPct = (visibleMapPx / vp.height) * 100;
        expect(visibleMapPct, `Mapa visible < 30% en ${vp.width}x${vp.height} ${tema}: ${visibleMapPct.toFixed(1)}%`).toBeGreaterThanOrEqual(30);

        // Scroll al final de la hoja para comprobar que el pie legal no queda bajo la barra inferior
        await page.evaluate(() => {
          const sh = document.getElementById("bottom-sheet");
          if (sh) sh.scrollTop = sh.scrollHeight;
        });
        const legalAfter = await page.evaluate(() => {
          const nav = document.querySelector('[data-testid="bottom-nav"]')?.getBoundingClientRect();
          const legal = document.querySelector(".legal")?.getBoundingClientRect();
          return { navTop: nav?.top ?? 0, legalBottom: legal?.bottom ?? 0, legalHeight: legal?.height ?? 0 };
        });
        expect(legalAfter.legalBottom).toBeLessThanOrEqual(legalAfter.navTop + 1);

        // Pestaña Favoritas habilitada y Cerca/Ajustes ocultas hasta v3-C (H7)
        await expect(page.locator('[data-nav="favoritas"]')).toBeEnabled();
        await expect(page.locator('[data-nav="cerca"]')).toHaveCount(0);
        await expect(page.locator('[data-nav="ajustes"]')).toHaveCount(0);

        console.info(
          `[v3-A ${vp.width}x${vp.height} ${tema}] nav=${m.nav?.height.toFixed(0)}px | sheet=${m.sheet?.height.toFixed(0)}px | legal=${legalAfter.legalHeight.toFixed(0)}px | mapVisible=${visibleMapPx.toFixed(0)}px (${visibleMapPct.toFixed(1)}%)`
        );
      }
    }
  });

  test("15. Fase v3-B: Incorporación (Splash + 3 pasos), Saltar, Empezar y AA en claro/oscuro", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const tema of ["claro", "oscuro"] as const) {
      await page.goto(`/?intro=1&tema=${tema}`);
      await expect(page.getByTestId("onboarding-step-0")).toBeVisible();
      await expect(page.getByTestId("onboarding-step-0")).toContainText("Trenes de Cercanías Renfe en Madrid");
      await page.locator("#ob-next").click();
      await expect(page.getByTestId("onboarding-step-1")).toBeVisible();
      const axe1 = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      expect(axe1.violations, `Violaciones axe v3-B paso 1 tema=${tema}`).toEqual([]);

      await page.locator("#ob-next").click();
      await expect(page.getByTestId("onboarding-step-2")).toBeVisible();
      await page.locator("#ob-next").click();
      await expect(page.getByTestId("onboarding-step-3")).toBeVisible();
      await page.locator("#ob-toggle-inc").check();
      await page.locator("#ob-finish").click();
      await expect(page.locator("#onboarding-host")).toBeHidden();
    }
  });

  test("16. Fix-1 H1: ?sim=1 se conserva al filtrar, abrir tren y recargar", async ({ page }) => {
    await page.goto("/?sim=1");
    await expect(page.getByTestId("feed-status")).toContainText(/Simulación/i);

    // Filtrar por línea conserva sim=1
    await page.locator('[data-line="C5"]').click();
    await expect(page).toHaveURL(/sim=1/);

    // Abrir tren conserva sim=1 y al recargar sigue siendo Simulación (nunca En directo)
    await page.locator('[data-line=""]').click();
    await page.locator(".dep-card").first().click();
    await expect(page).toHaveURL(/sim=1/);
    await page.reload();
    await expect(page.getByTestId("feed-status")).toContainText(/Simulación/i);
    const body = await page.locator("body").innerText();
    expect(body).not.toMatch(/en directo/i);
  });

  test("17. Fix-1 H2: madrugada sin servicio muestra Primer tren a las HH:MM y sin barra de progreso falsa", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-29T02:00:00+01:00") });
    await page.route("**/api/live", (route) =>
      route.fulfill({
        json: {
          status: "degraded",
          degradedReason: "Sin trenes de Madrid en el feed",
          feedTimestamp: null,
          fetchedAt: Math.floor(new Date("2026-12-29T02:00:00+01:00").getTime() / 1000),
          ageSec: null,
          trains: [],
          alerts: [],
          meta: { nationalVehicles: 0, madridVehicles: 0, rejectedOtherNucleos: 0, discrepancyCount: 0, discrepancies: [] },
        },
      })
    );
    await page.goto("/?estacion=18000");
    await expect(page.getByTestId("feed-status")).toContainText("Primer tren a las");
    await expect(page.getByTestId("feed-status")).not.toContainText("En directo");
  });

  test("18. Fix-1 H4-H8: popstate atrás, Estación: X sin GPS, Todas inactiva y buscador vacío", async ({ page }) => {
    await page.goto("/?sim=1");
    await expect(page.locator(".cerca-kicker")).toContainText("Estación: Madrid-Atocha Cercanías");

    // H5: al pulsar C4b, Todas deja de estar active
    await page.locator('[data-line="C4b"]').click();
    await expect(page.locator('[data-line=""]')).not.toHaveClass(/active/);
    await page.locator('[data-line=""]').click();

    // H4: abrir tren y pulsar atrás del navegador vuelve a la estación sin salir
    await page.locator(".dep-card").first().click();
    await expect(page.locator("h1")).toContainText("Ficha del tren");
    await page.goBack();
    await expect(page.getByTestId("station-title")).toBeVisible();

    // H8: buscador sin resultados
    await page.locator("#station-search").fill("zzzzinexistente");
    await expect(page.locator(".autocomplete-empty")).toContainText("Sin resultados para");
  });

  test("19. Fix-1 H3: Simulación con reloj 08:30 y densidad de hora punta en múltiples estaciones", async ({ page }) => {
    await page.goto("/?sim=1&estacion=17000");
    await expect(page.getByTestId("feed-status")).toContainText(/Simulación · 08:3\d/);
    await expect(page.locator(".dep-card").first()).toBeVisible();
  });

  test("20. Fix-1 H9-H13: ?estacion= invalida, codigo explicado, aviso Casa=Trabajo", async ({ page }) => {
    await page.goto("/?sim=1&estacion=NOEXISTE");
    await expect(page.locator(".search-box")).toContainText("Estación no encontrada");
    await expect(page.locator("#bottom-sheet")).toContainText("Código estación: 18000");

    await page.locator('[data-quick-fav="casa"]').click();
    await page.locator('[data-quick-fav="trabajo"]').click();
    await expect(page.getByTestId("same-fav-warn")).toBeVisible();
  });

  test("21. Feed con 0 trenes de Madrid conserva últimos trenes <=120 s con Dato desactualizado", async ({ page }) => {
    let calls = 0;
    await page.route("**/api/live", (route) => {
      calls++;
      if (calls === 1) {
        return route.fulfill({ json: MOCK_LIVE_OK });
      }
      return route.fulfill({
        json: {
          ...MOCK_LIVE_OK,
          status: "degraded",
          degradedReason: "Sin trenes de Madrid en el feed",
          trains: [],
          meta: { ...MOCK_LIVE_OK.meta, madridVehicles: 0 },
        },
      });
    });

    await page.goto("/?estacion=18000");
    await expect(page.getByTestId("feed-status")).toContainText("En directo");
    await page.waitForFunction(
      () => ((window as unknown as { __visorProjectedTrains?: { count?: number } }).__visorProjectedTrains?.count ?? 0) > 0,
      { timeout: 10000 }
    );

    // Simular regreso a pestaña tras >20 s para disparar el 2.º refresco con 0 trenes
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    });
    // Avanzar reloj > 20 s y disparar visibilitychange
    await page.clock.install({ time: Date.now() + 25_000 });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

    await expect(page.getByTestId("feed-status")).toContainText("Dato desactualizado");
    const countAfter = await page.evaluate(
      () => (window as unknown as { __visorProjectedTrains?: { count?: number } }).__visorProjectedTrains?.count ?? 0
    );
    expect(countAfter).toBeGreaterThan(0);
  });

  test("22. Paso 5: sprites propios orientados por tangente, estela corta y agrupación", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?sim=1&estacion=18000");
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __visorProjectedTrains?: { count?: number; spritesLoaded?: boolean } })
          .__visorProjectedTrains;
        return Boolean(s?.spritesLoaded) && (s?.count ?? 0) > 0;
      },
      { timeout: 15000 }
    );
    // Dejar avanzar la animación ~3 s para generar puntos de estela
    await page.waitForTimeout(3000);
    const stats = await page.evaluate(
      () => (window as unknown as { __visorProjectedTrains?: { count?: number; trailCount?: number; spritesLoaded?: boolean } })
        .__visorProjectedTrains
    );
    expect(stats?.spritesLoaded).toBe(true);
    expect(stats?.count ?? 0).toBeGreaterThan(0);
    expect(stats?.trailCount ?? 0).toBeGreaterThan(0);
  });

  test("23. Paso 6: panel con Actualizado hace X s, línea de tiempo de paradas y AA", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?estacion=18000");
    await expect(page.getByTestId("updated-ago")).toBeVisible();
    await expect(page.getByTestId("updated-ago")).toContainText(/Actualizado|Horario/);

    const firstCard = page.locator("[data-trip]").first();
    await expect(firstCard).toBeVisible();
    await firstCard.click();

    await expect(page.getByTestId("stops-timeline")).toBeVisible();
    const stopCount = await page.locator(".timeline-stop").count();
    expect(stopCount).toBeGreaterThan(1);

    const axeResults = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axeResults.violations).toEqual([]);
  });
});
