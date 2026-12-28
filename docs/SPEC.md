# Especificación Técnica y Criterios de Aceptación (`docs/SPEC.md`)

## 1. Principios irrenunciables
1. **Independencia:** Aviso permanente y visible: *«App independiente, sin relación con Renfe ni Adif»*. Cero logotipos ni imágenes de Renfe.
2. **Principio de verdad:**
   - Todo dato etiquetado **«en directo»** proviene de `gtfsrt.renfe.com` y muestra la hora del último paquete recibido.
   - Si el feed falla (error HTTP/red) o su `header.timestamp` supera el umbral de frescura (p. ej. > 90 s respecto a la hora actual), se muestra aviso visible y se degrada a horarios teóricos del GTFS estático etiquetados **«horario, no en directo»**.
   - Entre dos posiciones reales (~15–30 s), el avance se interpola sobre la vía indicando **«posición estimada entre actualizaciones»**. Nunca se crean trenes inexistentes.
   - La vía/andén solo se muestra si `vehicle.label` contiene `PLATF.(X)`; nunca se estima.
3. **Privacidad:** Sin cuentas, sin analítica ni seguimiento, sin guardar ubicaciones de usuario en servidor. La geolocalización es opcional, bajo permiso explícito y procesada exclusivamente en el dispositivo.

---

## 2. Arquitectura técnica
- **Frontend:** TypeScript + Vite (PWA instalable con Service Worker para mapa de la zona y horarios teóricos sin conexión).
- **Mapa:** MapLibre GL JS + PMTiles (OSM).
  - Archivos PMTiles <= 25 MiB pueden servirse desde Cloudflare Pages; si algún archivo PMTiles supera los **25 MiB**, se aloja en **Cloudflare R2** con soporte de `Range` requests.
- **Cálculo pesado (Rust/WASM en Web Worker):**
  - Proyección sobre polilínea de vía, interpolación entre actualizaciones y cálculo de ETA por distancia real en metros de polilínea.
  - **Corrección previa obligatoria:** El algoritmo heredado de `cercanias-sim` fallaba en líneas con lazo (C7: 31–39 % de error). Se sustituirá por **proyección secuencial por índice de vértice monótono**, revisada para todas las líneas (C1–C10), validada con tests en Rust y con una polilínea sintética en lazo.
- **Backend (Cloudflare Worker):**
  - Proxy CORS hacia `gtfsrt.renfe.com` (`vehicle_positions.json`, `trip_updates.json`, `alerts.json`) con caché de **15–20 s** mediante **Cloudflare Cache API**.
  - Filtrado de entidades al núcleo de Madrid enlazando `tripId` y `stopId` contra el índice estático de Madrid (`route_id` prefijo `10`, tras `.trim()`).
  - Cálculo de retraso real por parada comparando `arrival.time` frente a `stop_times.txt` (en hora `Europe/Madrid`).
  - **Presupuesto plan gratuito Cloudflare Workers:** 100.000 peticiones/día y 10 ms de CPU por invocación. Se documentará el consumo real estimado (con caché compartida de 15–20 s y payload filtrado a Madrid) y el Plan B (incrementar TTL de caché o dividir el parseo estático en build-time para mantener el Worker < 2 ms de CPU).
  - **Almacenamiento histórico (desde Etapa 1):** Cron Trigger en el Worker guardando instantáneas compactas (deltas por tren, comprimidas, retención 48 h) en **R2 o D1** tras verificar límites del plan gratuito.

---

## 3. Alcance del MVP (Etapas 1–5)
1. **Inicio y buscador (Etapa 1):** Estaciones cercanas (con permiso de ubicación) o buscador de estación y línea con autocompletado insensible a tildes y mayúsculas. Próximos trenes con minutos restantes (retraso ya sumado), destino y vía (si el feed la da). Enlaces compartibles (`?estacion=`, `?linea=`, `?tren=`).
2. **Mapa y ficha de tren (Etapa 2):** Trenes reales sobre la vía (<= 25 m de la polilínea de su línea y sentido). Ficha de tren con línea, destino, todas sus paradas con hora y retraso, y posición en el mapa.
3. **«Ver llegar» + ETA (Etapa 3):** Cámara siguiendo al tren elegido hasta la estación del usuario con zoom continuo mapa -> estación -> convoy sin saltos ni deriva. Túneles con estilo propio (banda discontinua, bocas, tren atenuado). Tarjeta flotante: línea, destino, *«llega en X min»*, retraso con color por estado y vía si se conoce.
4. **Estado de la red, líneas y avisos (Etapa 4):** Nº de trenes circulando ahora, cuántos llevan >= 5 min de retraso, avisos de `alerts` por línea, y vistas de líneas C1–C10 (estado, estaciones, horario).
5. **Mis trayectos, móvil, PWA y rendimiento (Etapa 5):** Trayectos guardados en `localStorage`. Diseño móvil vertical primero (`390x844` y `360x740`, buscador arriba, tarjeta abajo, sin solapamientos). PWA instalable con modo offline básico (mapa + horarios teóricos).

---

## 4. Extras diferenciales (Etapa 6, uno cada vez)
- **E1. Repetición del día («máquina del tiempo»):** Reproductor play/pausa x1/x4/x16 de las últimas 48 h con etiqueta *«REPETICIÓN, no en directo»*, fecha/hora reales, enlaces por tramo (inicio y duración), marcadores de incidentes y huecos del feed mostrados como huecos (sin inventar trenes).
- **E2. Fiabilidad histórica pública:** Puntualidad por línea, estación, franja (laborable/fin de semana, punta/valle) y tren concreto, mostrando tamaño de muestra en días y ocultando porcentajes con < 7 días. Página *«Cómo se calcula»* (retraso >= 5 min). Test con datos sintéticos.
- **E3. Clip vertical para compartir:** Botón *«Crear clip»* (canvas + `MediaRecorder`, 8–15 s en 9:16) con atribución Renfe CC BY 4.0 y OSM, más captura guiada si el navegador no lo soporta. Pruebas en Chromium y Safari iOS (o *«no probado»* si no hay dispositivo iOS).
- **E4. Plan B de un toque:** Alternativas de Cercanías (otros trenes/líneas desde GTFS + estado real) si el tren seguido se cancela o supera el umbral de retraso.

---

## 5. Criterios de aceptación medibles
1. **Precisión geométrica:** La posición mostrada de cada tren real queda a **<= 25 m** de la polilínea de su línea y sentido.
2. **Coherencia velocidad / ETA:** ETA calculada con la misma distancia en metros de polilínea que el movimiento; error entre velocidad en pantalla y velocidad calculada **<= 5 %** a `zoom >= 15`, medido en **3 trenes y 3 velocidades**, con tabla de resultados.
3. **Tiempo de apertura:** Desde abrir la app hasta ver los próximos trenes de una estación: **< 3 s** con caché (o causa documentada si se supera).
4. **Rendimiento:** Medido durante **60 s** en 3 dispositivos (PC con GPU, portátil con gráfica integrada, móvil medio), reportando FPS medio y p5 y condiciones exactas. Objetivo **>= 55 FPS** en PC y **>= 30 FPS** en móvil (SwiftShader no cuenta como medición GPU).
5. **Batería de tests automatizados:**
   - Filtro de núcleo (rechazo explícito de vehículos de otros núcleos).
   - Caída / desactualización del feed y degradación a GTFS teórico.
   - Interpolación sobre polilínea.
   - Cálculo de ETA.
   - Proyección secuencial en líneas con lazo (C7 y polilínea sintética en lazo).
   - Enlaces compartibles (`?estacion=`, `?linea=`, `?tren=`).
   - Presencia visible de atribución CC BY 4.0 / ODbL y aviso de independencia.

---

## 6. Plan de entrega por etapas
- **Etapa 0 (actual):** `docs/FUENTES.md`, `docs/SPEC.md`, `docs/CREDITOS.md`, `ORIGEN.md`, `README.md`, `LICENSE` y creación del repositorio. **Esperar aprobación antes de programar.**
- **Etapa 1:** Worker CORS/caché + filtro Madrid + almacenamiento histórico E1 en segundo plano + próximos trenes por estación + buscador + enlaces compartibles.
- **Etapa 2:** Mapa MapLibre/PMTiles + Rust/WASM (corrección proyección en lazo) + trenes reales sobre la vía + ficha de tren.
- **Etapa 3:** Modo *«Ver llegar»* + cámara continua + estilos de túnel + ETA verificada.
- **Etapa 4:** Estado de la red, líneas C1–C10 y avisos.
- **Etapa 5:** Móvil vertical (`390x844`, `360x740`), `localStorage`, PWA offline y mediciones de rendimiento.
- **Etapa 6:** Extras E1 -> E2 -> E3 -> E4, uno por entrega.
