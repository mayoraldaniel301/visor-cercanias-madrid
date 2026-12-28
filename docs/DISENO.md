# Sistema de Diseño y Especificación Visual (`docs/DISENO.md`)

> **Identidad propia:** Diseño original, sin relación con Renfe ni Adif. No reproduce la interfaz, textos, iconos, ilustraciones ni modelos de Trayecto Madrid, Mi Tren, Raíltrack ni Renfe. Cero logotipos o imágenes de Renfe.

---

## 1. Tokens de diseño

### 1.1 Paleta de colores (Modo Oscuro y Modo Claro, contraste >= WCAG AA)

| Token | Oscuro (`[data-theme="dark"]`) | Claro (`[data-theme="light"]`) | Uso |
| :--- | :--- | :--- | :--- |
| `--bg` | `#0d1117` | `#f8fafc` | Fondo principal |
| `--surface` | `#161b22` | `#ffffff` | Tarjetas y buscador |
| `--surface-2` | `#21262d` | `#f1f5f9` | Botones secundarios y autocompletado |
| `--border` | `#30363d` | `#cbd5e1` | Bordes de tarjetas y controles |
| `--text` | `#f0f6fc` | `#0f172a` | Texto principal (ratio > 12:1) |
| `--muted` | `#9ca3af` | `#475569` | Texto secundario (ratio >= 4.6:1 AA) |
| `--accent` | `#38bdf8` | `#0284c7` | Foco teclado y elemento activo |
| `--live` / `--live-bg` | `#4ade80` / `rgba(34,197,94,0.16)` | `#15803d` / `#dcfce7` | Estado «En directo» |
| `--warn` / `--warn-bg` | `#fbbf24` / `rgba(245,158,11,0.18)` | `#b45309` / `#fef3c7` | «Retraso propagado» / «Horario, no en directo» |
| `--danger` / `--danger-bg` | `#f87171` / `rgba(239,68,68,0.20)` | `#b91c1c` / `#fee2e2` | «Cancelado» / «Sin parada» / Error |

### 1.2 Colores de línea `C1–C10`
Fuente documentada: columna `route_color` de `routes.txt` en `fomento_transit.zip` (Renfe, **CC BY 4.0**), con ajuste de contraste para el texto de la insignia (`#ffffff` o `#0f172a` según luminancia):

| Línea | Hex (`route_color`) | Texto en insignia | Distinguibilidad |
| :--- | :---: | :---: | :--- |
| `C1` | `#75B6E0` | `#0f172a` | Azul claro |
| `C2` / `C2c` | `#00943D` | `#ffffff` | Verde |
| `C3` | `#952585` | `#ffffff` | Morado |
| `C4` / `C4a` / `C4b` | `#2C2A86` | `#ffffff` | Azul marino |
| `C5` | `#FECB00` | `#0f172a` | Amarillo |
| `C7` | `#D82626` | `#ffffff` | Rojo |
| `C8a` / `C8b` | `#7B7B7B` | `#ffffff` | Gris medio |
| `C9` | `#F07F13` | `#0f172a` | Naranja |
| `C10` | `#BCCF00` | `#0f172a` | Lima |

### 1.3 Tipografía, espaciado, radios, sombras y movimiento
- **Tipografía:** Pila del sistema (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`) con `font-variant-numeric: tabular-nums` en minutos y horas para evitar saltos horizontales.
- **Escala espacial:** `4px`, `8px`, `12px`, `16px`, `24px`.
- **Radios:** `--radius: 12px` en tarjetas/inputs, `--radius-sm: 8px` en insignias de línea, `999px` en píldoras y chips.
- **Sombras:** `--shadow-pop: 0 12px 30px rgba(0, 0, 0, 0.35)` en desplegable de autocompletado.
- **Movimiento:** Transiciones breves (`150ms ease`) en foco/hover; **respeto estricto de `@media (prefers-reduced-motion: reduce)`** desactivando transiciones y animaciones.

---

## 2. Disposición móvil vertical primero y accesibilidad
- **Móvil vertical (`390x844` y `360x740`):**
  - Barra legal superior permanente -> cabecera con estado + selector Claro/Oscuro -> **buscador arriba** -> cabecera de estación y filtros -> **tarjetas de trenes abajo**, sin solapamientos ni elementos tapados.
  - **Objetivos táctiles `>= 44 px`:** Todos los botones (`Cercanas`, `Claro/Oscuro`, `Copiar enlace`), chips de línea, elementos del autocompletado y tarjetas de tren tienen `min-height: 44px`.
- **Escritorio (`>= 900px`):** Contenedor centrado (`max-width: 820px` en Etapa 1a; layout mapa + panel lateral en Etapa 2).
- **Accesibilidad (WCAG AA):**
  - **Nunca solo color:** Cada estado y retraso combina **icono textual + etiqueta + color** (`● En directo`, `⏱ Retraso propagado (estimado)`, `◷ Horario, no en directo`, `✕ Cancelado`, `⊘ Sin parada`, `▲ +9 min`).
  - Etiquetas `aria-label`, `role="listbox"`, `aria-live="polite"` en el estado del feed y foco visible `:focus-visible`.

---

## 3. Estados explícitos de la interfaz
1. **Carga inicial:** Esqueleto/mensaje *«Consultando datos en directo de Renfe...»* mientras llega `/api/live`.
2. **En directo:** Píldora verde con icono `●` y texto *«En directo · Último dato: HH:MM:SS»*.
3. **Feed desactualizado (`> 90 s`) o error de red:** Píldora ámbar con icono `◷` y texto *«Horario, no en directo · Feed desactualizado / Error de conexión — mostrando horarios teóricos GTFS»*.
4. **Sin conexión (`offline`):** Aviso explícito *«Sin conexión a internet · Horario, no en directo (datos teóricos locales)»*.

---

## 4. Especificación del tren 3D y mapa (implementación en Etapas 2–3)
- **Modelo genérico propio:** Tren de Cercanías procedural (sin copia ni logotipos de Renfe) con **cabina frontal, ventanillas laterales y librea con el color de su línea**.
- **Sin datos inventados:** El feed GTFS-RT no informa de la serie ni de la composición del tren; por tanto, **nunca** se mostrará «Serie X» ni un número de coches como hecho. Si se dibuja una composición típica (p. ej. 3–6 coches), se indicará explícitamente como **ilustrativa**.
- **Licencia:** Modelo procedural propio en Three.js/WebGL o activo con licencia verificada (`CC0` / `CC-BY`) documentada en `docs/CREDITOS.md`. Prohibido usar modelos de Sketchfab sin licencia verificada y descarga habilitada.
- **Presupuesto y LOD:**
  - `<= 5.000` triángulos por tren completo.
  - **Instancing** para coches/ventanillas repetidos.
  - **LOD por zoom:** 3D solo a zoom cercano (`>= 15`); **sprite o cápsula 2D** a zoom medio/bajo; **alternativa 2D automática** si el dispositivo no alcanza el objetivo de FPS.
- **Geometría sobre vía:** Cada coche sigue la polilínea con su propia posición y tangente a escala real (metros) y con offset lateral por sentido.
- **Túneles:** Banda discontinua propia, bocas de túnel marcadas y tren atenuado visualmente al circular bajo tierra.
- **Medición de rendimiento (Etapas 3 y 5):** `60 s` en **3 dispositivos** (PC con GPU, portátil con gráfica integrada y móvil medio), con y sin 3D, reportando FPS medio y p5 y condiciones exactas (*SwiftShader no cuenta como GPU*).
