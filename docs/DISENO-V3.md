# Rediseño v3 — Especificación visual y plan por fases

> Referencia visual guardada en [`docs/diseno/v3/`](diseno/v3/).  
> Los datos mostrados en las maquetas (horas, minutos, retrasos y vías) son **de ejemplo**; en la app real proceden del feed GTFS-RT y GTFS estático de Renfe bajo el **Principio de Verdad**.

## 0. Imágenes de referencia recibidas
1. [`docs/diseno/v3/splash.jpg`](diseno/v3/splash.jpg) — Portada inicial (*Visor Cercanías Madrid · App independiente*).
2. [`docs/diseno/v3/onboarding-1.jpg`](diseno/v3/onboarding-1.jpg) — Incorporación 1 de 3 (*Cercanías, más fácil de consultar* + insignia *Datos abiertos de Renfe*).
3. [`docs/diseno/v3/onboarding-2.jpg`](diseno/v3/onboarding-2.jpg) — Incorporación 2 de 3 (*Encuentra estaciones cerca de ti* + permiso explícito de ubicación).
4. [`docs/diseno/v3/onboarding-3.jpg`](diseno/v3/onboarding-3.jpg) — Incorporación 3 de 3 (*Recibe avisos cuando los necesites* + toggles locales).
5. [`docs/diseno/v3/inicio-claro.jpg`](diseno/v3/inicio-claro.jpg) — Pantalla **Inicio** en tema claro (mapa + hoja *Cerca de ti* + favoritas rápidas + barra inferior).
6. [`docs/diseno/v3/inicio-oscuro.jpg`](diseno/v3/inicio-oscuro.jpg) — Pantalla **Inicio** en tema oscuro (mapa con bocas de túnel y trenes + hoja *Cerca de ti* + barra inferior).

*(Nota: las pantallas adicionales mencionadas —estado de líneas, favoritas, ficha del tren, fichas de estación, ajustes, estado vacío y sin conexión— no venían en este lote de 6 imágenes; se diseñarán con los mismos tokens de v3 o se incorporarán si se adjuntan sus capturas).*

---

## (a) Lista de pantallas y novedades respecto a la app actual (Fase 2d)

| Pantalla / Elemento | Qué hay de nuevo respecto a la app actual |
| :--- | :--- |
| **Barra de navegación inferior** (`Inicio`, `Cerca`, `Favoritas`, `Ajustes`) | **Nuevo.** Sustituye la navegación dispersa por 4 secciones fijas en móvil (y navegación lateral compacta en escritorio). |
| **Inicio** (`inicio-claro.jpg`, `inicio-oscuro.jpg`) | **Rediseño.** Hoja inferior *Cerca de ti* más compacta con estación actual, 2–3 próximas salidas en fila limpia (línea, destino, minutos, retraso, vía **solo si el feed la da**), accesos rápidos a **Favoritas** (`Casa`, `Trabajo`, etc.) y pie legal fijo. |
| **Splash / Incorporación (3 pasos)** (`splash.jpg`, `onboarding-1..3.jpg`) | **Nuevo.** Flujo de primera apertura (`localStorage` para no repetir tras *Empezar* o *Saltar*): 1) datos abiertos de Renfe, 2) permiso explícito de ubicación local, 3) preferencias locales de avisos (sin servidor ni datos personales). |
| **Cerca** | Vista dedicada a estaciones cercanas (ordenadas por distancia con GPS local) y estado de líneas C1–C10. |
| **Favoritas** | **Ampliado.** Gestión de estaciones favoritas con etiquetas rápidas (`Casa`, `Trabajo` u otras guardadas en `localStorage`) y acceso en 1 toque. |
| **Ficha del tren / Fichas de estación** | Misma arquitectura conectada al mapa de la Fase 2d, adaptada a los nuevos bordes, cabecera y barra de navegación v3. |
| **Ajustes** | **Nuevo.** Selector de tema (claro/oscuro/sistema), gestión de ubicación local, preferencias de avisos locales y tarjeta **«Acerca de los datos»** con atribución Renfe/Adif CC BY 4.0, OpenStreetMap ODbL y aviso de independencia. |
| **Estado vacío y sin conexión** | Estados dedicados con el mismo estilo visual v3, próxima salida del día y degradación explícita a `Horario, no en directo`. |

---

## (b) Diferencias entre la referencia v3 y lo ya implementado

1. **Navegación**: la app actual (Fase 2d) solo tiene panel flotante/hoja única; v3 introduce barra inferior de 4 pestañas (`Inicio`, `Cerca`, `Favoritas`, `Ajustes`).
2. **Incorporación (onboarding)**: no existe todavía flujo de bienvenida ni solicitud guiada de ubicación en 3 pasos.
3. **Favoritas rápidas**: hoy solo existe un botón `☆` por estación; v3 añade tarjetas rápidas (`Casa`, `Trabajo`) en la hoja de Inicio y una pestaña dedicada.
4. **Ajustes + «Acerca de los datos»**: hoy el cambio de tema está en la cabecera y el texto legal en el pie; v3 añade una pantalla de Ajustes con tarjeta explícita de procedencia de datos y privacidad.
5. **Iconografía y texto de marca**:
   - Se mantiene el subtítulo **«Trenes de Cercanías Renfe en Madrid»** en el splash y en el inicio, usando siempre **nombre y logotipo propios** (sin logotipo ni imagen oficial de Renfe) junto al pie legal obligatorio: `Datos abiertos de Renfe Cercanías/Adif (CC BY 4.0) · © OpenStreetMap contributors · App independiente, sin relación con Renfe ni Adif`.
6. **Marcadores de tren en el mapa**:
   - La referencia muestra trenes alargados orientados sobre la vía y bocas de túnel marcadas. El marcador actual (`circle` + flecha `train-arrow`) es **provisional**; el sprite definitivo llegará en la fase de sprites manteniendo la proyección `<= 25 m` y la atenuación en túnel.

---

## (c) Tokens nuevos respecto a [`docs/DISENO.md`](DISENO.md)

Se mantienen todos los colores de línea `C1`–`C10` (incluidas `C4a`, `C4b`, `C8a`, `C8b` con sus identificadores no cromáticos y contraste **WCAG AA**), más estos tokens adicionales:

- `--nav-height: 64px` (+ `env(safe-area-inset-bottom)` en móvil).
- `--nav-bg-light: rgba(255, 255, 255, 0.96)` / `--nav-bg-dark: rgba(11, 25, 36, 0.96)`.
- `--nav-active: #0F766E` (claro, contraste >= 4.5:1 sobre blanco) / `#2DD4BF` (oscuro).
- `--fav-card-bg`: `var(--surface-card)` con radio `14px` y chip circular de icono `32px` (`--accent-soft`).
- `--onboarding-cta-bg: #0D7A72` (texto `#FFFFFF`, contraste `5.1:1 >= AA`), `--onboarding-cta-radius: 14px`.
- `--toggle-track-off: #CBD5E1` / `--toggle-track-on: #0D9488`.
- **Pie legal fijo (v3)**:  
  `Datos abiertos de Renfe Cercanías/Adif (CC BY 4.0) · © OpenStreetMap contributors · App independiente, sin relación con Renfe ni Adif`

---

## (d) Plan de implementación por fases pequeñas (sin código hasta aprobación)

> **Prioridad operativa:** Mañana a partir de las **06:00 CET** (en cuanto haya circulación real) se ejecuta primero la prueba en directo de la Fase 2c/2d (capturas reales sobre la vía, reporte de datos viejos, saltos de posición y trenes sin proyección) y se corrige cualquier fallo antes de avanzar.

1. **Fase v3-A — Inicio (`Cerca de ti` + favoritas rápidas) + Barra inferior (`Inicio / Cerca / Favoritas / Ajustes`)**
   - Navegación por 4 pestañas, nueva hoja compacta de Inicio con favoritas rápidas (`Casa` / `Trabajo` en `localStorage`), filas de salidas con retraso y vía solo si el feed la da, y el pie legal v3.
   - **Entrega:** Vitest + Playwright (claro/oscuro + `axe-core` AA) + 4 capturas reales (`1280×800` y `390×844`, claro y oscuro).
2. **Fase v3-B — Incorporación (Splash + 3 pasos)**
   - Flujo inicial de 3 pantallas (con ilustraciones SVG propias sin marcas de Renfe), botón *Saltar*, permiso opcional de ubicación en paso 2 y preferencias locales en paso 3 (`localStorage`), más opción «Ver introducción de nuevo» en Ajustes.
   - **Entrega:** Tests E2E del flujo completo (Saltar, Permitir/Ahora no, Empezar) + `axe-core` AA + capturas.
3. **Fase v3-C y v3-D** *(en espera de las maquetas de Canva para estado de líneas, favoritas, ficha del tren, fichas de estación, ajustes, estado vacío y sin conexión; no se implementan hasta recibirlas y aprobarlas)*.
4. **Fase de Sprites (marcadores definitivos de tren sobre la vía)**
   - Sustitución del marcador provisional (`circle` + `train-arrow`) por sprite/silueta propia en perspectiva cenital inspirada en `inicio-claro.jpg` / `inicio-oscuro.jpg` (sin logotipos de Renfe), orientada por `bearingDeg` y atenuada en túneles.
   - **Entrega:** Tests de distancia `<= 25 m` y tangente + capturas en directo + medición de rendimiento.
5. **Fase v3-E — Tren 3D y llegada a estación** *(después de `v3-D` y de Sprites; no se implementa hasta aprobación)*
   - **Modelo glTF/GLB genérico**: modelo propio o de licencia libre (por verificar al elegir el modelo; cuando se seleccione, registrar autor, URL y licencia en `docs/CREDITOS.md` y mostrar la atribución en la app si es `CC-BY`), sin logotipos ni libreas oficiales de Renfe, nunca presentado como serie/material oficial, y con etiqueta visible **«Representación»**.
   - **Activación y capa 3D en MapLibre**: se activa con un botón **«Ver en 3D»** dentro de la ficha del tren (no con una pestaña nueva), usando `three.js` (`CustomLayerInterface`) para 1 tren en la vista de llegada (y evaluación técnica de `deck.gl` `ScenegraphLayer` / instancing para múltiples trenes), orientado por la tangente (`bearingDeg`) de la polilínea y atenuado dentro de túneles.
   - **Cámara de seguimiento**: transición con `pitch` y `easeTo` siguiendo al tren hasta el andén, **desactivable** por el usuario en cualquier momento y respetando `prefers-reduced-motion: reduce` (sin animación continua ni inclinación forzada).
   - **Edificios y estaciones en 3D**: capa `fill-extrusion` condicional únicamente si la capa `buildings` de `madrid.pmtiles` tiene geometrías disponibles al nivel de zoom activo.
   - **Reglas de verdad**: etiqueta «Posición estimada» siempre que se interpole entre actualizaciones, «Simulación» en `?sim=1`, y nunca mostrar «llegando» si el estado real del feed (`INCOMING_AT` / `arrival.time`) no lo respalda.
   - **Presupuesto y modo opcional**: `<= 5.000` triángulos por tren; medición real de FPS durante 60 s en móvil de gama media con `100+` trenes (SwiftShader no cuenta como GPU). Si no se mantienen `>= 30 FPS` en móvil (o `>= 55 FPS` en PC), el 3D queda como **modo opcional** en Ajustes con alternativa 2D (sprites) por defecto.
