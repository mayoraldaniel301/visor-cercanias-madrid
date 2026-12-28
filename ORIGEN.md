# Origen de activos reutilizados

Este proyecto parte de un enfoque completamente distinto al de simulación/juego, pero reutiliza geometría ferroviaria y datos base validados del repositorio [`mayoraldaniel301/cercanias-sim`](https://github.com/mayoraldaniel301/cercanias-sim).

- **Repositorio de origen:** `https://github.com/mayoraldaniel301/cercanias-sim`
- **Commit de origen:** `e2cfc84a7a844c24ced93cf14521ab6e03e0a786` (`2026-12-28T21:32:31Z` — `test(fase1): add Vitest coverage for projectStationOntoPolylineMeters & buildCurveBuckets100m, plus ?clusterZoom benchmark param`)

## Qué se reutilizará (en etapas de implementación)
1. **Polilíneas de vía OSM** (`public/data/vias-madrid.geojson`, `vias-madrid-render.geojson`, `vias-madrid-low.geojson`), incluyendo las correcciones manuales y los tramos de túneles documentados en `cercanias-sim`.
2. **Catálogo de estaciones** con códigos oficiales de Renfe/Adif (`public/data/red-madrid.json`, cruzado y validado con el GTFS oficial y el CSV de `data.renfe.com`).
3. **Proyección sobre polilínea**, previa corrección obligatoria del fallo de proyección en líneas con lazo (como la C7, que presentaba 31–39 % de error por proyección global al punto más cercano), sustituyéndola por proyección secuencial por índice de vértice monótono en Rust/WASM con tests unitarios y polilínea sintética en lazo.
4. **Teselas vectoriales base** (`madrid.pmtiles` / `madrid-regional.pmtiles`, ambas < 25 MiB en el commit de origen).

## Qué NO se reutiliza (descartado)
- Modo Carrera, economía, puntuación, escenarios, logros ni mecánicas de juego.
- Logotipos de Renfe/Cercanías ni fotografías o ilustraciones de material rodante propiedad de terceros (`public/img/renfe/*`).
