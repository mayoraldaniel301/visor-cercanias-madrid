# Fuentes de datos verificadas (Etapa 0b)

> **Fecha de verificación empírica:** `2026-12-28` (`21:59`–`23:20` CET, **noche laborable**).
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

### Análisis de posiciones en Madrid (`vp_00`..`vp_60`, `4.401` observaciones)
El feed **no es un GPS continuo de alta frecuencia**: combina posiciones fijadas en estación/andén con posiciones intermedias en vía:
- **Coordenadas compartidas (`vp_00`):** `35 / 80` vehículos (`43,8 %`) comparten exactamente `(latitude, longitude)` con al menos otro vehículo (p. ej. `5` trenes simultáneos en `(40.25559, -3.8284667)` y `3` en `(40.24143, -3.769159)`).
- **Proximidad a parada GTFS según `currentStatus` (`4.401` obs.):**
  - `STOPPED_AT` (`n = 2.591`): **`100,0 %` a `<= 100 m` de parada** (`47,7 %` `<= 25 m`, `52,2 %` `25–100 m`, `0,0 %` `> 100 m`).
  - `INCOMING_AT` (`n = 583`): **`100,0 %` a `<= 100 m` de parada** (`70,7 %` `<= 25 m`, `29,3 %` `25–100 m`, `0,0 %` `> 100 m`).
  - `IN_TRANSIT_TO` (`n = 1.227`): `73,1 %` a `> 100 m` (posiciones intermedias en vía), `17,7 %` `<= 25 m`, `9,0 %` `25–100 m`.
  - *(Algunas entidades puntuales omiten el objeto `position`.)*
- **Cambio entre frames consecutivos (~20 s):** Solo `436 / 1.978` pares (`22,0 %`) cambian de `(latitude, longitude)` entre dos refrescos consecutivos en la franja nocturna.

### Decisiones fijadas con este dato
- **TTL de caché del Cloudflare Worker:** **`20 s`** (coincide con la mediana real de refresco; ante error HTTP/conexión como el de la muestra `23`, el Worker devolverá error controlado o último snapshot válido marcando la antigüedad real).
- **Texto visible de interpolación:** *«Posición estimada sobre la vía entre reportes de Renfe (refresco ~20 s, p95 ≤ 40 s; posiciones en parada fijadas en estación)»*.

---

## 2. Datos en tiempo real (`gtfsrt.renfe.com`) y vínculo con GTFS

Todos los endpoints GTFS-RT de Renfe están disponibles sin clave API en **JSON** (GTFS-Realtime 2.0) y **Protocol Buffers** (`.pb`), con `Cache-Control: max-age=30`, `ETag`, `Last-Modified` y **sin cabecera `Access-Control-Allow-Origin`** (CORS ausente -> proxy obligatorio).

### 2.1 `vehicle_positions`
- **URLs:** `https://gtfsrt.renfe.com/vehicle_positions.json` (~68–81 KB) y `.pb` (~18 KB).
- **Campos reales observados:** `trip.tripId`, `position.latitude`, `position.longitude` (opcional en casos puntuales), `currentStatus` (`INCOMING_AT`, `IN_TRANSIT_TO`, `STOPPED_AT`), `stopId`, `timestamp`, `vehicle.id`, `vehicle.label`. **No incluye `routeId`, `directionId`, `bearing` ni `speed`**.
- **Vínculo con GTFS estático de Madrid (`Sample 00`, `23:03:33` CET):**
  - `vehicle_positions` **sí trae `tripId`** en todas las entidades (ej. `"1061L20516C4b"`).
  - **Tasa de coincidencia con `trips.txt` de Madrid:** **`80 / 80` (`100,0 %`)** de los vehículos cuya `stopId` pertenece a Madrid enlazan directamente por `tripId` con `trips.txt` (`0` vehículos de Madrid sin `tripId` reconocido).
  - Ese enlace aporta `route_id` (línea) y `direction_id` (sentido), imprescindibles para proyectar sobre la vía correcta.
- **Vía (`vehicle.label`):** Formato `"{linea}-{tren}-PLATF.({via})"` o `"{linea}-{tren}"`. En las `4.401` observaciones de Madrid (solo noche laborable):
  - **Vía numérica `PLATF.(N)`:** **`3.143 / 4.401` (`71,4 %`)** (valores observados: `(1)` a `(12)`).
  - **Vía no numérica (`PLATF.(AP)`, `PLATF.(-)`, etc.):** `0 / 4.401` (`0,0 %` en esta captura), pero el parser debe tratar cualquier `PLATF.(...)` no numérico como **«sin vía numérica»** y ocultarlo.
  - **Sin `PLATF.`:** `1.258 / 4.401` (`28,6 %`).

### 2.2 `trip_updates` (una parada por viaje y verificación de `delay`)
- **URLs:** `https://gtfsrt.renfe.com/trip_updates.json` (~76 KB) y `.pb` (~14 KB).
- **Verificación de `delay` en `tu_00` (`199` ent.), `tu_60` (`177` ent.) y consulta en vivo `tu_live` (`168` ent.) — `544` entidades totales:**
  - En las `544` entidades inspeccionadas, los campos `tripUpdate.delay`, `arrival.delay` y `departure.delay` están **literalmente ausentes** del JSON (`0 / 544` apariciones; no vienen como `0`, sino omitidos).
  - Ejemplo literal de entidad real (`tu_00`, viaje con `+9 min` reales frente a horario):
    ```json
    {
      "id": "TUUPDATE_1061L75168C10",
      "tripUpdate": {
        "trip": { "tripId": "1061L75168C10", "scheduleRelationship": "SCHEDULED" },
        "stopTimeUpdate": [{ "arrival": { "time": "1798495620" }, "stopId": "18004" }],
        "vehicle": { "wheelchairAccessible": "WHEELCHAIR_INACCESSIBLE" }
      }
    }
    ```
  - **Regla de diseño:** Aunque en otra franja o versión aparezca `delay`, un `delay = 0` no garantiza puntualidad. Por tanto:
    1. **Fuente principal:** `retraso = arrival.time - hora_programada` (`stop_times.txt`).
    2. **`delay` del feed:** solo validación cruzada cuando sea `!= 0` (si difiere en `> 60 s` del calculado, se registra en el contador de discrepancias de `?debug=1`).
- **Una parada por viaje:** Confirmado al `100 %`: cada `tripUpdate` con `scheduleRelationship: "SCHEDULED"` trae **exactamente `1` elemento en `stopTimeUpdate`** (`198/198` en `tu_00`, `176/176` en `tu_60`, `167/167` en `tu_live`), correspondiente a la **próxima parada**; los `CANCELED` (`1` en cada muestra) traen `stopTimeUpdate` vacío (`0`).

### 2.3 `alerts`
- **URLs:** `https://gtfsrt.renfe.com/alerts.json` (~58 KB) y `.pb` (~29 KB).
- **Campos reales observados:** `activePeriod[]`, `informedEntity[]` (`stopId` y/o `routeId`), `descriptionText.translation[]`.

---

## 3. Cálculo del retraso y «próximos trenes»

1. **Fuente principal y validación cruzada:** Si `arrival.delay` o `tripUpdate.delay` está presente, se usa como fuente principal y se valida contra `arrival.time - hora_teórica` (tolerancia `<= 60 s`). Si falta, se calcula directamente con `arrival.time - hora_teórica`.
2. **Zona horaria y DST:** `stop_times.txt` está en **`Europe/Madrid`** (CET `UTC+1` / CEST `UTC+2`). Según la especificación GTFS, la hora teórica se referencia al **mediodía local del `service_date` menos 12 horas** para mantener exactitud en cambios de hora.
3. **Horas `>= 24:00:00`:** Hay **`4.106` registros `>= 24:00:00`** en Madrid (ej. `1061L19788C5` en `37001` a las `24:02:00`), pertenecientes al `service_date` del día anterior.
4. **`calendar.txt` y `calendar_dates.txt`:** El ZIP actual solo incluye `calendar.txt`; el parser soportará ambos si `calendar_dates.txt` se añade.
5. **Estados `CANCELED` y `SKIPPED`:**
   - `trip.scheduleRelationship === "CANCELED"`: marcado como **Cancelado** (sin retraso numérico).
   - `stopTimeUpdate.scheduleRelationship === "SKIPPED"`: marcado como **Sin parada en esta estación** (excluido de salidas útiles).
6. **Cálculo de «próximos trenes» de una estación (al haber 1 sola `stopTimeUpdate` por viaje):**
   - Si la estación consultada coincide con `stopTimeUpdate[0].stopId`: se muestra el **retraso real** (`arrival.time` / `delay`) etiquetado **«en directo»**.
   - Si la estación consultada es una **parada posterior** del mismo viaje (obtenida de `stop_times.txt`): se proyecta `hora_teórica_parada + retraso_actual` y se etiqueta explícitamente como **«retraso propagado (estimado)»**.

### Prueba manual con 3 viajes reales (`Sample 00`, `2026-12-28` CET `UTC+1`)

| `tripId` | Línea y recorrido | Parada (`stopId`) | `arrival.time` real (Unix -> `Europe/Madrid`) | `arrival_time` teórico (`stop_times.txt`) | Retraso calculado (`delay` en feed: ausente) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `1061L20516C4b` | `C4b` Colmenar Viejo - Parla | `18002` (Madrid-Nuevos Ministerios) | `1798495560` -> `2026-12-28 23:06:00+01:00` | `23:05:00` | **`+60 s` (`+1 min`)** |
| `1061L75168C10` | `C10` Villalba - Aeropuerto-T4 | `18004` (Delicias) | `1798495620` -> `2026-12-28 23:07:00+01:00` | `22:58:00` | **`+540 s` (`+9 min`)** |
| `1061L75264C10` | `C10` Aeropuerto-T4 - Villalba | `10200` (Villalba de Guadarrama) | `1798495620` -> `2026-12-28 23:07:00+01:00` | `23:09:00` | **`-120 s` (`-2 min`, adelanto)** |

---

## 4. Muestras por franja horaria *(datos actuales: solo noche laborable; semana de vacaciones de Navidad)*

> **Nota de contexto:** La semana del `2026-12-28` al `2027-01-03` corresponde a **vacaciones de Navidad**, por lo que el volumen de circulaciones puede diferir del periodo lectivo/laboral ordinario.

| Franja | Fecha / Hora | Vehículos Madrid | % con vía numérica | % con `trip_update` | Estado |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Noche laborable** | `2026-12-28 23:03–23:13` CET | `80` (`vp_00`, 198 nac.) | `71,4 %` (60 muestras; `73,8 %` en `vp_00`) | `100,0 %` (`80/80` en `vp_00`) | **Verificado (solo noche laborable)** |
| **Hora punta (mañana o tarde, 10 min)** | — | — | — | — | **No probado** *(sesión ejecutada a las 23:03–23:20 CET; pendiente captura de 10 min en punta)* |
| **Fin de semana (10 min)** | — | — | — | — | **No probado** *(sesión ejecutada en lunes laborable; pendiente captura de 10 min en sábado/domingo)* |

---

## 5. Cifras del GTFS estático y catálogo de estaciones (`data.renfe.com`)

- **GTFS estático (`horarios-cercanias`):** `https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip` (`15.775.232` bytes, `Last-Modified: Mon, 28 Dec 2026 10:44:55 GMT`, licencia **`CC-BY-4.0`**).
- **Normalización obligatoria:** `route_id` y `route_short_name` en `routes.txt` contienen espacios finales (ej. `'10T0001C1  '`, `'C1  '`). Se aplica `.trim()` al indexar.

### ¿Qué son las 40 rutas de Madrid (`route_id` prefijo `10`)?
Son **13 denominaciones comerciales** de Cercanías Madrid desdobladas por **sentido** y **sub-recorridos / servicios parciales** (`C1`, `C2`, `C2c`, `C3`, `C4`, `C4a`, `C4b`, `C5`, `C7`, `C8a`, `C8b`, `C9`, `C10`).

### Diferencia entre 93 y 95 estaciones
- `estaciones-cercanias-madrid.csv` (`CC-BY-4.0`) contiene **93** filas.
- El GTFS estático (`stop_times.txt` de Madrid) y `red-madrid.json` de `cercanias-sim` contienen las mismas **95** paradas (`93 + 4 - 2 = 95`):
  - **4 en GTFS / `cercanias-sim` y no en CSV:** `10204` Zarzalejo, `10205` Robledo de Chavela, `10206` Santa María de la Alameda-Peguerinos, `70005` Vallecas.
  - **2 en CSV y no en `stop_times.txt` del GTFS:** `35701` `MENDEZ ALVARO`, `70001` `VALLECAS`.
