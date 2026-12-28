# Sistema de Diseño v2 (`docs/DISENO.md`)

> **Identidad propia:** Diseño original basado en las maquetas de referencia en [`docs/diseno/`](diseno/) ([principal clara](diseno/referencia-principal-claro.jpg), [principal oscura](diseno/referencia-principal-oscuro.jpg) y [«Ver llegar»](diseno/referencia-ver-llegar.jpg)). No copia Trayecto Madrid, Mi Tren, Raíltrack ni Renfe. Cero logotipos de Renfe.
> **Nota de datos:** Los minutos, retrasos y vías mostrados en las maquetas son de ejemplo; en la app proceden siempre del feed real o GTFS teórico etiquetado.

---

## 1. Tokens extraídos de las maquetas de referencia

### 1.1 Paleta de colores (Claro y Oscuro)

| Token | Modo Claro (`[data-theme="light"]`) | Modo Oscuro (`[data-theme="dark"]`) | Uso |
| :--- | :--- | :--- | :--- |
| `--bg` | `#F8FAFC` | `#071118` | Fondo general / lienzo del mapa |
| `--surface` | `#FFFFFF` | `#0E1A24` | Bottom sheet y tarjeta «Ver llegar» |
| `--surface-card` | `#FFFFFF` | `#11212E` | Tarjeta de salida individual |
| `--surface-float` | `#FFFFFF` | `#0D1B26` | Barra de búsqueda y píldoras flotantes |
| `--border` | `#E2E8F0` | `#1E3547` | Bordes de tarjetas y chips |
| `--text` | `#0B1B36` | `#F1F5F9` | Títulos, minutos y destino |
| `--muted` | `#64748B` | `#94A3B8` | Código de estación, «hacia», «programado» |
| `--brand-teal` | `#0D9488` | `#14B8A6` | Píldora «En directo», barra de progreso, foco activo |
| `--info-bg` / `--info-fg` | `#E6F7F5` / `#0F766E` | `#112E36` / `#5EEAD4` | Banner «Posición estimada» |
| `--live-bg` / `--live-fg` | `#DCFCE7` / `#15803D` | `#0F3830` / `#5EEAD4` | Insignia «En directo» |
| `--sched-bg` / `--sched-fg` | `#F1F5F9` / `#475569` | `#1A2B38` / `#CBD5E1` | Insignia «Horario, no en directo» |
| `--delay-warn` | `#EA580C` | `#FB923C` | Retraso positivo (`+7 min`, `+2 min`) |
| `--delay-early` | `#16A34A` | `#4ADE80` | Adelanto (`-1 min`) |

### 1.2 Paleta de línea `C1–C10` (incluyendo ramales `C4a`, `C4b`, `C8a`, `C8b`)
Colores propios inspirados en la convención cromática de Cercanías Madrid (`routes.txt` de Renfe CC BY 4.0) y **ajustados para garantizar contraste >= WCAG AA (>= 4,5:1)** entre fondo y texto de la insignia. Para no depender nunca solo del color (especialmente entre `C4` / `C4a` / `C4b` y `C8a` / `C8b`), cada insignia lleva **identificador textual explícito** (`C4a`, `C4b`, `C8a`, `C8b`) y un **segundo identificador no cromático** (borde/marca de ramal y sub-etiqueta de destino/corredor):

| Línea | Fondo (`badge-bg`) | Texto (`badge-fg`) | Contraste aprox. | Segundo identificador no cromático | Origen del color |
| :--- | :---: | :---: | :---: | :--- | :--- |
| `C1` | `#DC2626` | `#FFFFFF` | `4,83:1` (AA) | Código `C1` + barra sólida | Propio (ajustado AA) |
| `C2` | `#1D4ED8` | `#FFFFFF` | `6,70:1` (AA) | Código `C2` + barra sólida | Propio (ajustado AA) |
| `C2c` | `#1E40AF` | `#FFFFFF` | `8,72:1` (AAA) | Código `C2c` + etiqueta `CIVIS` | Propio (ajustado AA) |
| `C3` | `#7E22CE` | `#FFFFFF` | `7,48:1` (AAA) | Código `C3` + barra sólida | Propio (ajustado AA) |
| `C4` | `#FACC15` | `#0B1B36` | `11,8:1` (AAA) | Código `C4` + barra sólida | Propio (ajustado AA) |
| `C4a` | `#F97316` | `#0B1B36` | `6,20:1` (AA) | Código `C4a` + borde discontinuo / `Alcobendas` | Propio (naranja vivo, legible en claro y oscuro) |
| `C4b` | `#BE185D` | `#FFFFFF` | `5,61:1` (AA) | Código `C4b` + doble borde / `Colmenar` | Propio (distinguible de `C4`/`C4a`) |
| `C5` | `#15803D` | `#FFFFFF` | `5,13:1` (AA) | Código `C5` + barra sólida | Propio (ajustado AA) |
| `C7` | `#0F766E` | `#FFFFFF` | `5,45:1` (AA) | Código `C7` + barra sólida | Propio (ajustado AA) |
| `C8a` | `#334155` | `#FFFFFF` | `10,3:1` (AAA) | Código `C8a` + marca `El Escorial` | Propio (distinguible de `C8b`) |
| `C8b` | `#475569` | `#FFFFFF` | `7,54:1` (AAA) | Código `C8b` + marca `Cercedilla` | Propio (distinguible de `C8a`) |
| `C9` | `#B45309` | `#FFFFFF` | `5,02:1` (AA) | Código `C9` + marca `Cotos` | Propio (ajustado AA) |
| `C10` | `#4D7C0F` | `#FFFFFF` | `5,06:1` (AA) | Código `C10` + barra sólida | Propio (ajustado AA) |

### 1.3 Tipografía, espaciado, radios y sombras
- **Tipografía:** `Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` con `font-variant-numeric: tabular-nums`.
  - Minutos grandes (`0 min`, `Llega en 3 min`): `34px–40px` peso `800`, tracking `-0.02em`.
  - Título de estación / cabecera: `20px` peso `700`.
  - Destino y metadatos: `14px` / `12px`.
- **Espaciado:** escala `4px`, `8px`, `12px`, `16px`, `20px`.
- **Radios:**
  - Buscador flotante y chips: `999px` (píldora).
  - Bottom sheet: `24px 24px 0 0`.
  - Tarjetas de tren y tarjeta «Ver llegar»: `16px`–`20px`.
  - Insignias de línea: `8px`.
- **Sombras:**
  - `--shadow-float`: `0 8px 24px rgba(15, 23, 42, 0.10)` (oscuro: `0 8px 24px rgba(0, 0, 0, 0.45)`).
  - `--shadow-sheet`: `0 -8px 28px rgba(15, 23, 42, 0.10)` (oscuro: `0 -8px 28px rgba(0, 0, 0, 0.55)`).
  - `--shadow-card`: `0 2px 10px rgba(15, 23, 42, 0.06)` (oscuro: `none` con borde `#1E3547`).

---

## 2. Adaptación a `390x844` y `360x740` y accesibilidad
- **Móvil vertical (`390x844` y `360x740`):**
  - Buscador flotante + «Cerca de mí» arriba (`top: 12px`), píldora de estado y fila horizontal deslizable de chips `Todas / C1..C10` debajo.
  - Área de mapa en la mitad superior (~38–42 % de alto en `360x740` y ~42–46 % en `390x844`).
  - Bottom sheet fijo abajo con las próximas salidas, sin botones circulares vacíos ni solapamientos, objetivos táctiles `>= 44 px`.
- **Accesibilidad:** Contraste >= WCAG AA, iconos + texto en retrasos/estados, `prefers-reduced-motion: reduce`, etiquetas ARIA.

---

## 3. Prototipo unificado (Rediseño v2)
- [`docs/diseno/prototipo-v2.html`](diseno/prototipo-v2.html) — Prototipo unificado con tema claro y oscuro, selector `390×844` / `360×740` y vistas **Principal** y **Ver llegar**.
- Capturas reales verificadas en [`docs/diseno/capturas/`](diseno/capturas/).

---

## 4. Especificación del tren 3D y mapa (Etapas 2–3)
- Modelo genérico propio (`<= 5.000` triángulos/tren, instancing, LOD a sprite/cápsula en zoom bajo, alternativa 2D si no alcanza FPS), sin serie inventada ni logotipos de Renfe. Como silueta provisional previa al 3D/sprites se usa una vista cenital reconocible de tren (cabina y ventanillas) orientada por la tangente de la vía; el punto de «posición estimada» representa la coordenada calculada sobre la polilínea entre reportes reales.
- Cada coche sigue la polilínea con su posición y tangente a escala real; túneles con banda discontinua, bocas y tren atenuado.
- Medición de FPS en 3 dispositivos (`60 s`, con y sin 3D; SwiftShader no cuenta como GPU).
