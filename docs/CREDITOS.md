# Créditos y Licencias

> **Aviso:** Aplicación independiente y no oficial, **sin relación ni vinculación con Renfe ni Adif**. No incluye logotipos, marcas ni imágenes de Renfe.

## Datos ferroviarios
- **Horarios estáticos (GTFS), listado de estaciones y feeds en tiempo real (GTFS-RT):** Renfe / Adif — Datos abiertos de Renfe ([data.renfe.com](https://data.renfe.com) y `gtfsrt.renfe.com`).
  - **Licencia:** Creative Commons Atribución 4.0 Internacional (**CC BY 4.0**).
  - La atribución será visible de forma permanente en la interfaz principal, en el pie/acerca de y en los clips exportados.
  - **Nota sobre «Posición aproximada» (Acerca de los datos):** El dato de Renfe llega por bloques y la posición puede variar.

## Cartografía y trazado de vías
- **Mapa base vectorial y trazado de vías ferroviarias (`railway=rail`, `public/data/vias-madrid-render.geojson`):** © Colaboradores de OpenStreetMap ([openstreetmap.org/copyright](https://openstreetmap.org/copyright)), reutilizado desde `cercanias-sim` (ver `ORIGEN.md`), completado en el acceso subterráneo de Parla con los tramos reales de OSM `railway=rail, usage=branch, tunnel=yes` (ways `28067853` y `1409737235`), sin trazados rectos sintéticos.
  - **Licencia:** Open Database License (**ODbL 1.0**).
  - **Limitaciones conocidas del extracto OSM actual:** `Fuente de la Mora` (`C2`) queda a `~2,2 km` y `Pirámides`, `Delicias` y `Méndez Álvaro` (`C7`) quedan a `316–1.824 m` del trazado OSM incluido (sin líneas rectas sintéticas; los trenes en esos tramos se muestran como «Posición aproximada» cuando superan `500 m`).
- **Teselas vectoriales (PMTiles):** Protomaps / OpenStreetMap contributors.
- **Ortofoto satélite (en caso de activarse como capa opcional):** Plan Nacional de Ortofotografía Aérea (PNOA) © Instituto Geográfico Nacional (**IGN**), bajo licencia **CC BY 4.0**.

## Software y librerías principales
- **MapLibre GL JS:** BSD-3-Clause License.
- **PMTiles (`pmtiles`):** BSD-3-Clause License.
- **Vite / TypeScript / Rust-WASM:** Licencias MIT / Apache-2.0.
