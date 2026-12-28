# Fuentes de datos verificadas (Etapa 0b)

> **Fecha de verificación empírica:** `2026-12-28` (`21:59`–`23:13` CET, día laborable).
> No se realiza scraping de `renfe.com`. Ningún agregador de terceros es imprescindible.
> Las 60 capturas brutas comprimidas de la prueba de 10 min están archivadas en [`docs/muestras/`](muestras/).

---

## 1. Frecuencia real medida (`vehicle_positions.json`)

Se ejecutó una captura cada `10 s` durante `10 min` (`61` intentos entre las `23:03:33` y `23:13:33` CET del `2026-12-28`):
- **Muestras válidas:** `60 / 61` (la muestra `23` falló con `Remote end closed connection without response`, evidenciando fallos transitorios del servidor origen).
- **Anomalía de paquete parcial:** En 2 muestras (`vp_46` y `vp_58`), el feed devolvió `108` y `105` entidades frente a una mediana de `188` (el cliente/Worker no debe dar por desaparecido un tren en una sola muestra recortada).
- **Actualización de `header.timestamp`:** `31` valores distintos en `10 min`. Intervalo entre cambios: **mediana `20,0 s`**, **p95 `24 s`** (mín `16 s`, máx `25 s`).
- **Actualización de `vehicle.timestamp` por vehículo (Madrid, `n = 2.126` transiciones):**
  - **Mediana:** **`20,0 s`**
  - **p95:** **`40 s`**
  - Media: `21,4 s` (mín `17 s`, máx `120 s`).
  - *(Nacional, `n = 5.463`: mediana `20 s`, p95 `23 s`.)*

### Decisiones fijadas con este dato
- **TTL de caché del Cloudflare Worker:** **`20 s`** (coincide con la mediana real de refresco; ante error HTTP/conexión como el de la muestra `23`, el Worker devolverá error controlado o último snapshot válido marcando la antigüedad real).
- **Texto visible de interpolación:** *«Posición estimada entre actualizaciones (refresco cada ~20 s, p95 ≤ 40 s)»*.

---

## 2. Datos en tiempo real (`gtfsrt.renfe.com`) y vínculo con GTFS

Todos los endpoints GTFS-RT de Renfe están disponibles sin clave API en **JSON** (GTFS-Realtime 2.0) y **Protocol Buffers** (`.pb`), con `Cache-Control: max-age=30`, `ETag`, `Last-Modified` y **sin cabecera `Access-Control-Allow-Origin`** (CORS ausente -> proxy obligatorio).

### 2.1 `vehicle_positions`
- **URLs:** `https://gtfsrt.renfe.com/vehicle_positions.json` (~68–81 KB) y `.pb` (~18 KB).
- **Campos reales observados:** `trip.tripId`, `position.latitude`, `position.longitude`, `currentStatus` (`INCOMING_AT`, `IN_TRANSIT_TO`, `STOPPED_AT`), `stopId`, `timestamp`, `vehicle.id`, `vehicle.label`. **No incluye `routeId`, `directionId`, `bearing` ni `speed`**.
- **Vínculo con GTFS estático de Madrid (`Sample 00`, `23:03:33` CET):**
  - `vehicle_positions` **sí trae `tripId`** en todas las entidades (ej. `"1061L20516C4b"`).
  - **Tasa de coincidencia con `trips.txt` de Madrid:** **`80 / 80` (`100,0 %`)** de los vehículos cuya `stopId` pertenece a Madrid enlazan directamente por `tripId` con `trips.txt` (`0` vehículos de Madrid sin `tripId` reconocido).
  - Ese enlace aporta `route_id` (línea) y `direction_id` (sentido), imprescindibles para proyectar sobre la vía correcta.
  - `vehicle.label` tiene formato `"{linea}-{tren}-PLATF.({via})"` (ej. `"C4b-20516-PLATF.(2)"`) o `"{linea}-{tren}"` sin vía (ej. `"C2-75640"`). **La vía solo se muestra cuando `PLATF.(...)` está presente.**

### 2.2 `trip_updates`
- **URLs:** `https://gtfsrt.renfe.com/trip_updates.json` (~76 KB) y `.pb` (~14 KB).
- **Campos reales observados:** `trip.tripId`, `trip.scheduleRelationship` (`SCHEDULED` o `CANCELED`), `stopTimeUpdate[]` (habitualmente 1 parada próxima con `stopId` y `arrival.time` en Unix segundos) y `vehicle.wheelchairAccessible` (opcional).
- **No incluye campo `delay` directo ni `departure`.**

### 2.3 `alerts`
- **URLs:** `https://gtfsrt.renfe.com/alerts.json` (~58 KB) y `.pb` (~29 KB).
- **Campos reales observados:** `activePeriod[]`, `informedEntity[]` (`stopId` y/o `routeId`), `descriptionText.translation[]`.

---

## 3. Cálculo del retraso (especificación y prueba manual)

Al no existir campo `delay` en `trip_updates.json`, el retraso se calcula así:
1. **Zona horaria:** Todas las horas teóricas de `stop_times.txt` están en **`Europe/Madrid`** (CET `UTC+1` / CEST `UTC+2`).
2. **Horas `>= 24:00:00`:** En `stop_times.txt` de Madrid hay **`4.106` registros con hora `>= 24:00:00`** (ej. `1061L19788C5` en parada `37001` a las `24:02:00`). Pertenecen al **día de servicio anterior**: si un tren circula de madrugada con `arrival_time >= 24:00:00`, su fecha base de servicio (`service_date`) es `fecha_actual - 1 día`.
3. **Cambio de hora (DST):** Según la especificación GTFS, la hora de servicio se referencia al **mediodía local del `service_date` menos 12 horas**. En días sin cambio horario equivale a las `00:00` locales; en domingos de cambio de hora (marzo/octubre), sumar `H:MM:SS` desde `mediodía_local - 12 h` mantiene el instante UTC exacto sin desvío de ±1 h.
4. **`calendar.txt` y `calendar_dates.txt`:** El ZIP actual (`fomento_transit.zip`) contiene `calendar.txt` (`68,1 KB`) y **no incluye `calendar_dates.txt`**, aunque el parser soportará ambos archivos si `calendar_dates.txt` aparece en futuras publicaciones (`exception_type=1` añade servicio, `2` suprime).
5. **Viajes cancelados y añadidos:**
   - Si `trip.scheduleRelationship === "CANCELED"`, el viaje se marca explícitamente como **Cancelado** y no se calcula retraso numérico.
   - Si apareciera `ADDED` (no observado en las muestras, pero previsto en GTFS-RT), se mostraría el `arrival.time` en directo sin comparación teórica (etiquetado sin retraso programado).

### Prueba manual con 3 viajes reales (`Sample 00`, `2026-12-28` CET `UTC+1`)

| `tripId` | Línea y recorrido | Parada (`stopId`) | `arrival.time` real (Unix -> `Europe/Madrid`) | `arrival_time` teórico (`stop_times.txt`) | Retraso calculado |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `1061L20516C4b` | `C4b` Colmenar Viejo - Parla | `18002` (Madrid-Nuevos Ministerios) | `1798495560` -> `2026-12-28 23:06:00+01:00` | `23:05:00` | **`+60 s` (`+1 min`)** |
| `1061L75168C10` | `C10` Villalba - Aeropuerto-T4 | `18004` (Delicias) | `1798495620` -> `2026-12-28 23:07:00+01:00` | `22:58:00` | **`+540 s` (`+9 min`)** |
| `1061L75264C10` | `C10` Aeropuerto-T4 - Villalba | `10200` (Villalba de Guadarrama) | `1798495620` -> `2026-12-28 23:07:00+01:00` | `23:09:00` | **`-120 s` (`-2 min`, adelanto)** |

---

## 4. Muestras por franja horaria

| Franja | Fecha / Hora | Vehículos Madrid | % con vía (`PLATF.`) | % con `trip_update` | Estado |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Noche laborable** | `2026-12-28 23:03:33` CET | `80` (de `198` nac.) | `73,8 %` (`59/80`) | `100,0 %` (`80/80`) | **Verificado** (`vp_00`/`tu_00`) |
| **Hora punta mañana** | — | — | — | — | **No probado** *(sesión ejecutada a las 23:03 CET; pendiente capturar en franja 07:30–09:30)* |
| **Hora punta tarde** | — | — | — | — | **No probado** *(sesión ejecutada a las 23:03 CET; pendiente capturar en franja 18:00–20:00)* |
| **Fin de semana** | — | — | — | — | **No probado** *(sesión ejecutada en lunes laborable; pendiente capturar en sábado/domingo)* |

---

## 5. Cifras del GTFS estático y catálogo de estaciones (`data.renfe.com`)

- **GTFS estático (`horarios-cercanias`):** `https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip` (`15.775.232` bytes, `Last-Modified: Mon, 28 Dec 2026 10:44:55 GMT`, licencia **`CC-BY-4.0`**).
- **Normalización obligatoria:** `route_id` y `route_short_name` en `routes.txt` contienen espacios finales (ej. `'10T0001C1  '`, `'C1  '`). Se aplica `.trim()` al indexar.

### ¿Qué son las 40 rutas de Madrid (`route_id` prefijo `10`)?
No son 40 líneas independientes, sino **13 denominaciones comerciales** de Cercanías Madrid desdobladas por **sentido** (ida/vuelta) y **sub-recorridos / servicios parciales** (no hay otras redes mezcladas):
- `C1` (2): Príncipe Pío <-> Aeropuerto-T4.
- `C2` (3): Guadalajara <-> Chamartín y Atocha -> Guadalajara.
- `C2c` (2): servicio CIVIS Guadalajara <-> Chamartín.
- `C3` (2): Chamartín <-> Aranjuez.
- `C4` (2), `C4a` (2), `C4b` (2): Chamartín <-> Parla, Alcobendas-S.S. de los Reyes <-> Parla, Colmenar Viejo <-> Parla.
- `C5` (4): Móstoles El Soto <-> Humanes (2) y Atocha <-> Fuenlabrada (2).
- `C7` (6): Príncipe Pío <-> Chamartín (2), Príncipe Pío <-> Atocha (2), Chamartín <-> Alcalá de Henares (2).
- `C8a` (4): El Escorial <-> Chamartín / Atocha / variantes parciales.
- `C8b` (4): Cercedilla <-> Chamartín / variantes parciales.
- `C9` (2): Cercedilla <-> Cotos.
- `C10` (5): Villalba <-> Aeropuerto-T4 (2), Torrelodones <-> Chamartín (2), Príncipe Pío -> El Escorial (1).

### Diferencia entre 93 y 95 estaciones
- El CSV oficial `estaciones-cercanias-madrid.csv` (`CC-BY-4.0`, separador `;`, coma decimal) contiene **93** filas.
- El GTFS estático (`stop_times.txt` de rutas de Madrid) y `red-madrid.json` de `cercanias-sim` contienen exactamente las mismas **95** estaciones (`93 + 4 - 2 = 95`):
  - **4 estaciones presentes en GTFS / `cercanias-sim` y ausentes en el CSV de Madrid:**
    1. `10204` — Zarzalejo (`C8a`)
    2. `10205` — Robledo de Chavela (`C8a`)
    3. `10206` — Santa María de la Alameda-Peguerinos (`C8a`)
    4. `70005` — Vallecas (código activo en GTFS)
  - **2 códigos presentes en el CSV de Madrid y no usados en `stop_times.txt` del GTFS:**
    1. `35701` — `MENDEZ ALVARO` (código duplicado/antiguo frente a los códigos activos `18003`/`35001` en GTFS)
    2. `70001` — `VALLECAS` (código antiguo sustituido por `70005` en GTFS)
