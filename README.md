# Visor Cercanías Madrid

> **Aviso legal:** Aplicación web/PWA **independiente y no oficial**, **sin relación ni vinculación alguna con Renfe ni con Adif**. No utiliza logotipos, marcas ni imágenes propiedad de Renfe o Adif.

Visor web y PWA de la red de Cercanías Madrid basado en los datos abiertos oficiales de Renfe (GTFS estático y GTFS-RT) y cartografía de OpenStreetMap.

## Principio de verdad
- Todo dato mostrado como **«en directo»** procede directamente del feed oficial de Renfe (`gtfsrt.renfe.com`), mostrando siempre la marca temporal del último dato recibido.
- Si el feed falla o queda desactualizado respecto a la hora actual, la aplicación lo indica de forma visible y **degrada a los horarios teóricos** del GTFS estático, etiquetados como **«horario, no en directo»**.
- Entre dos actualizaciones reales (~15–30 s), el movimiento sobre la vía se calcula por interpolación y se indica como **«posición estimada entre actualizaciones»**. Nunca se inventan trenes que no figuren en el feed.
- La vía (andén) solo se muestra cuando el feed la incluye explícitamente (`PLATF.(X)`); en caso contrario, no se muestra ni se estima.

## Estado del proyecto
- **Etapa 0 (actual):** Verificación empírica de fuentes (`docs/FUENTES.md`), especificación técnica y criterios de aceptación (`docs/SPEC.md`), créditos (`docs/CREDITOS.md`) y trazabilidad de origen (`ORIGEN.md`).
- **Pendiente de aprobación** antes de iniciar la programación (Etapa 1).

## Documentación
- [`docs/FUENTES.md`](docs/FUENTES.md) — Verificación real de los feeds GTFS/GTFS-RT y listado de estaciones de Renfe.
- [`docs/SPEC.md`](docs/SPEC.md) — Especificación funcional, arquitectura, privacidad y criterios de aceptación medibles.
- [`docs/CREDITOS.md`](docs/CREDITOS.md) — Atribuciones y licencias de datos y librerías.
- [`ORIGEN.md`](ORIGEN.md) — Activos reutilizados de `cercanias-sim` y commit de origen.

## Licencia
El código fuente de este repositorio se publica bajo licencia [MIT](LICENSE). Los datos ferroviarios y cartográficos mantienen sus respectivas licencias indicadas en [`docs/CREDITOS.md`](docs/CREDITOS.md).
