# Especificación Técnica y Criterios de Aceptación (`docs/SPEC.md`)

## 1. Principios irrenunciables
1. **Independencia:** Aviso permanente y visible: *«App independiente, sin relación con Renfe ni Adif»*. Cero logotipos ni imágenes de Renfe.
2. **Principio de verdad:**
   - Todo dato etiquetado **«en directo»** proviene de `gtfsrt.renfe.com` y muestra la hora del último paquete recibido.
   - Si el feed falla (error HTTP/red, como el de la muestra `23`) o su `header.timestamp` supera el umbral de frescura (`> 90 s` respecto a la hora actual), se muestra aviso visible y se degrada a horarios teóricos del GTFS estático etiquetados **«horario, no en directo»**.
   - El feed de Renfe **no es GPS continuo**: `43,8 %` de los vehículos comparten coordenadas exactas y solo el `22,0 %` cambia de posición entre muestras consecutivas (`20 s`). Por decisión de producto, el movimiento en el mapa se calcula así:
     - `STOPPED_AT`: en la parada `stopId`.
     - `INCOMING_AT`: llegando a la parada `stopId` (a `<= 100 m` según nuestros datos), no a la anterior.
     - `IN_TRANSIT_TO`: GPS cuando cambia; si no cambia, progreso por tiempo entre la última parada y la próxima según `arrival.time`, proyectado sobre la polilínea.
     - Etiqueta visible en la interfaz: **«posición estimada»**. Criterio `<= 25 m` aplicable solo a posiciones intermedias. Nunca se crean trenes inexistentes ni se elimina un tren por una única muestra recortada.
   - **Vía/andén:** El parser aplica regex estricta `/PLATF\.\((\d+)\)/`. Tokens no numéricos como `PLATF.(AP)` o `PLATF.(-)` se tratan como **«sin vía numérica»** y no se muestran ni se estiman.
   - **Próximos trenes por estación:** Como cada `tripUpdate` trae `1` sola `stopTimeUpdate` (la próxima parada), esa parada usa retraso **«en directo»** y las paradas siguientes del viaje usan **«retraso propagado (estimado)»**. Se contemplan `trip.scheduleRelationship = CANCELED` y `stopTimeUpdate.scheduleRelationship = SKIPPED`.
3. **Privacidad:** Sin cuentas, sin analítica ni seguimiento, sin guardar ubicaciones de usuario en servidor. La geolocalización es opcional, bajo permiso explícito y procesada exclusivamente en el dispositivo.

---

## 2. Arquitectura técnica
- **Frontend:** TypeScript + Vite (PWA instalable con Service Worker para mapa de la zona y horarios teóricos sin conexión).
- **Mapa:** MapLibre GL JS + PMTiles (OSM).
  - Archivos PMTiles `<= 25 MiB` pueden servirse desde Cloudflare Pages; si algún archivo PMTiles supera los **25 MiB**, se aloja en **Cloudflare R2** con soporte de `Range` requests.
- **Cálculo pesado (Rust/WASM en Web Worker):**
  - Proyección sobre polilínea de vía, interpolación entre actualizaciones y cálculo de ETA por distancia real en metros de polilínea.
  - **Corrección previa obligatoria:** El algoritmo heredado de `cercanias-sim` fallaba en líneas con lazo (`C7`: `31–39 %` de error). Se sustituirá por **proyección secuencial por índice de vértice monótono**, revisada para todas las líneas (`C1–C10`), validada con tests en Rust y con una polilínea sintética en lazo.
- **Backend (Cloudflare Worker):**
  - Proxy CORS hacia `gtfsrt.renfe.com` (`vehicle_positions.json`, `trip_updates.json`, `alerts.json`) con **caché de `20 s`** mediante **Cloudflare Cache API**.
  - Filtrado de entidades al núcleo de Madrid enlazando `tripId` contra el índice estático de Madrid (`route_id` prefijo `10`, tras `.trim()`).
  - Cálculo de retraso: **fuente principal `arrival.time - stop_times.arrival_time`** (en `Europe/Madrid`, con horas `>= 24:00:00`, DST `mediodía - 12 h`, `calendar`/`calendar_dates`). El campo `delay` del feed se usa **solo como validación cruzada cuando sea `!= 0`**; si difiere del calculado en `> 60 s`, se registra en el contador de discrepancias expuesto en `?debug=1`.
  - **Presupuesto plan gratuito Workers y escalabilidad:** `100.000` peticiones/día y `10 ms` de CPU por invocación. El índice estático de Madrid se precompila en build-time para que el Worker ejecute en `< 2 ms` de CPU. Análisis completo de capacidad (`23` usuarios simultáneos 24 h en `/api/live` vs `latest.json` en R2 + CDN con `0` peticiones de Worker en `CF-Cache-Status: HIT`) en [`docs/DESPLIEGUE.md`](DESPLIEGUE.md).

### Almacenamiento histórico (E1): Durable Object Alarm + R2
Dado que Cron Triggers tiene un intervalo mínimo de `1 minuto`, el muestreo cada **`30 s`** se realiza mediante una **alarma de Durable Object (SQLite-backed)** que guarda **1 snapshot comprimido (JSON + gzip) por refresco en Cloudflare R2** con retención de `48 h` (en lugar de 1 fila por tren en D1, cuyo límite gratuito es de `100.000` filas/día escritas).

| Recurso | Consumo estimado (muestreo cada 30 s) | Límite plan gratuito Cloudflare | % del límite |
| :--- | :--- | :--- | :---: |
| **Durable Object: peticiones (alarmas)** | `2.880 / día` (`86.400 / mes`) | `100.000 / día` | `2,88 %` |
| **Durable Object: duración** | `~37 GB-s / día` (`2.880 × 0,1 s × 0,128 GB`) | `13.000 GB-s / día` | `0,28 %` |
| **R2: operaciones Clase A (`PUT`)** | `86.400 / mes` (`~172.800` con `DELETE` manual) | `1.000.000 / mes` | `8,6 %`–`17,3 %` |
| **R2: almacenamiento (48 h)** | `~57,6 MB` (`5.760` snapshots × `~10 KB`) | `10 GB-mes` | `0,58 %` |
| **R2: egresos** | Lectura de históricos bajo demanda | Ilimitado (gratis) | `0 %` |

- **Plan B si se supera algún límite:**
  1. Subir la alarma del DO de `30 s` a `60 s` (`1.440` alarmas/día, `43.200` `PUT`/mes).
  2. Pausar la alarma en la franja nocturna sin servicio comercial (`00:45`–`04:45` `Europe/Madrid`, `-17 %` adicional).
  3. Usar reglas de ciclo de vida de R2 para expirar objetos a las `48 h` sin consumir operaciones `DELETE` en Worker.

---

## 3. Alcance del MVP (Etapas 1–5)
1. **Inicio y buscador (Etapa 1a):** Estaciones cercanas (con permiso de ubicación) o buscador de estación y línea con autocompletado insensible a tildes y mayúsculas. Próximos trenes con minutos restantes (retraso real en próxima parada y retraso propagado etiquetado en las siguientes), destino y vía numérica (si el feed la da). Enlaces compartibles (`?estacion=`, `?linea=`, `?tren=`).
2. **Almacenamiento histórico en segundo plano (Etapa 1b):** Alarma de Durable Object cada `30 s` + snapshots comprimidos en R2 (retención `48 h`). **No se empieza 1b hasta cerrar 1a.**
3. **Mapa y ficha de tren (Etapa 2):** Trenes reales sobre la vía (`<= 25 m` de la polilínea para posiciones intermedias `IN_TRANSIT_TO` y posición proyectada/interpolada). Ficha de tren con línea, destino, todas sus paradas con hora y retraso, y posición en el mapa.
4. **«Ver llegar» + ETA (Etapa 3):** Cámara siguiendo al tren elegido hasta la estación del usuario con zoom continuo mapa -> estación -> convoy sin saltos ni deriva. Túneles con estilo propio (banda discontinua, bocas, tren atenuado). Tarjeta flotante: línea, destino, *«llega en X min»*, retraso con color por estado y vía numérica si se conoce.
5. **Estado de la red, líneas y avisos (Etapa 4):** Nº de trenes circulando ahora, cuántos llevan `>= 5 min` de retraso, avisos de `alerts` por línea, y vistas de líneas `C1–C10` (estado, estaciones, horario).
6. **Mis trayectos, móvil, PWA y rendimiento (Etapa 5):** Trayectos guardados en `localStorage`. Diseño móvil vertical primero (`390x844` y `360x740`, buscador arriba, tarjeta abajo, sin solapamientos). PWA instalable con modo offline básico (mapa + horarios teóricos).

---

## 4. Extras diferenciales (Etapa 6, uno cada vez)
- **E1. Repetición del día («máquina del tiempo»):** Reproductor play/pausa `x1/x4/x16` de las últimas `48 h` con etiqueta *«REPETICIÓN, no en directo»*, fecha/hora reales, enlaces por tramo (inicio y duración), marcadores de incidentes y huecos del feed mostrados como huecos (sin inventar trenes).
- **E2. Fiabilidad histórica pública:** Puntualidad por línea, estación, franja (laborable/fin de semana, punta/valle) y tren concreto, mostrando tamaño de muestra en días y ocultando porcentajes con `< 7` días. Página *«Cómo se calcula»* (retraso `>= 5 min`). Test con datos sintéticos.
- **E3. Clip vertical para compartir:** Botón *«Crear clip»* (canvas + `MediaRecorder`, `8–15 s` en `9:16`) con atribución Renfe CC BY 4.0 y OSM, más captura guiada si el navegador no lo soporta. Pruebas en Chromium y Safari iOS (o *«no probado»* si no hay dispositivo iOS).
- **E4. Plan B de un toque:** Alternativas de Cercanías (otros trenes/líneas desde GTFS + estado real) si el tren seguido se cancela o supera el umbral de retraso.

---

## 5. Criterios de aceptación medibles
1. **Precisión geométrica:** La posición mostrada en vía queda a **`<= 25 m`** de la polilínea de su línea y sentido para posiciones intermedias (`IN_TRANSIT_TO`) y posición proyectada/interpolada *(las coordenadas en `STOPPED_AT`/`INCOMING_AT` vienen fijadas en estación por el feed)*.
2. **Coherencia velocidad / ETA:** ETA calculada con la misma distancia en metros de polilínea que el movimiento; error entre velocidad en pantalla y velocidad calculada **`<= 5 %`** a `zoom >= 15`, medido en **3 trenes y 3 velocidades**, con tabla de resultados.
3. **Tiempo de apertura:** Desde abrir la app hasta ver los próximos trenes de una estación: **`< 3 s`** con caché (o causa documentada si se supera).
4. **Rendimiento:** Medido durante **`60 s`** en 3 dispositivos (PC con GPU, portátil con gráfica integrada, móvil medio), reportando FPS medio y p5 y condiciones exactas. Objetivo **`>= 55 FPS`** en PC y **`>= 30 FPS`** en móvil (SwiftShader no cuenta como medición GPU).
5. **Batería de tests automatizados:**
   - Filtro de núcleo (rechazo explícito de vehículos de otros núcleos).
   - Caída / desactualización del feed y degradación a GTFS teórico.
   - Parser de vía (`PLATF.(2)` numérico vs `PLATF.(AP)` / `PLATF.(-)` sin vía).
   - Interpolación sobre polilínea.
   - Cálculo de ETA y de retrasos (`delay` directo + validación cruzada contra `stop_times.txt` `<= 60 s`, `>= 24:00:00`, DST, `CANCELED`, `SKIPPED`).
   - Proyección secuencial en líneas con lazo (`C7` y polilínea sintética en lazo).
   - Enlaces compartibles (`?estacion=`, `?linea=`, `?tren=`).
   - Presencia visible de atribución CC BY 4.0 / ODbL y aviso de independencia.

---

## 6. Plan de entrega por etapas (una etapa cada vez)
- **Etapa 0 / 0b (actual):** `docs/FUENTES.md`, `docs/muestras/`, `docs/SPEC.md`, `docs/CREDITOS.md`, `ORIGEN.md`, `README.md`, `LICENSE`. **Esperar aprobación antes de programar.**
- **Etapa 1a:** Worker proxy CORS/caché (`20 s`) + filtro Madrid + buscador + próximos trenes por estación + enlaces compartibles.
- **Etapa 1b:** Alarma de Durable Object (`30 s`) + snapshots comprimidos en R2 (`48 h`) para E1.
- **Etapa 2:** Mapa MapLibre/PMTiles + Rust/WASM (corrección proyección en lazo) + trenes reales sobre la vía + ficha de tren.
- **Etapa 3:** Modo *«Ver llegar»* + cámara continua + estilos de túnel + ETA verificada.
- **Etapa 4:** Estado de la red, líneas `C1–C10` y avisos.
- **Etapa 5:** Móvil vertical (`390x844`, `360x740`), `localStorage`, PWA offline y mediciones de rendimiento.
- **Etapa 6:** Extras `E1 -> E2 -> E3 -> E4`, uno por entrega.
