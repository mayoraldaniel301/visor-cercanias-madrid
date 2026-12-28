# Fuentes de datos verificadas

> **Fecha de verificación empírica:** `2026-12-28` (consultas HTTP directas entre las `21:59` y `22:01` UTC).
> No se realiza scraping de `renfe.com`. Ningún agregador de terceros es imprescindible.

---

## 1. Datos en tiempo real (`gtfsrt.renfe.com`)

Todos los endpoints GTFS-RT de Renfe están disponibles sin clave API en formato **JSON** (GTFS-Realtime 2.0) y **Protocol Buffers** (`.pb`).

### Cabeceras HTTP observadas
- `HTTP 200 OK`
- `Cache-Control: max-age=30`
- `ETag` y `Last-Modified` presentes.
- **Ausencia de `Access-Control-Allow-Origin`**: el navegador bloquea peticiones directas por CORS, por lo que es obligatorio un proxy en Cloudflare Worker que añada cabeceras CORS y respete la caché de 15–20 s.

### 1.1 Posiciones de vehículos (`vehicle_positions`)
- **URLs:**
  - `https://gtfsrt.renfe.com/vehicle_positions.json` (~80,8 KB observados)
  - `https://gtfsrt.renfe.com/vehicle_positions.pb` (~17,9 KB observados)
- **Frecuencia observada:** `Cache-Control: max-age=30`; `header.timestamp` avanza cada ~15–30 s (ejemplo observado: `1798495163` -> `1798495221`).
- **Alcance geográfico:** Toda España (`205`–`210` entidades activas en la prueba; **`80` pertenecientes a Madrid**).
- **Campos reales observados por entidad (`vehicle`):**
  - `trip.tripId` (ej. `"1061L20516C4b"`). **No incluye `routeId` ni `directionId`**: el filtrado a Madrid requiere enlazar `tripId` con `trips.txt` / `routes.txt` del GTFS estático.
  - `position`: únicamente `latitude` y `longitude`. **No incluye `bearing` ni `speed`**.
  - `currentStatus`: `"INCOMING_AT"`, `"IN_TRANSIT_TO"`, `"STOPPED_AT"`.
  - `stopId`: código de estación (ej. `"17000"`, `"10000"`, `"18000"`).
  - `timestamp`: marca temporal Unix en segundos del último reporte del tren.
  - `vehicle.id`: número de tren (ej. `"20516"`).
  - `vehicle.label`: formato `"{linea}-{tren}-PLATF.({via})"` cuando informa andén/vía (ej. `"C4b-20516-PLATF.(2)"`, valores observados en Madrid: `(1)`, `(2)`, `(3)`, `(4)`, `(5)`, `(6)`, `(8)`, `(9)`, `(11)`, `(12)`), o `"{linea}-{tren}"` sin vía (ej. `"C2-75640"`).
- **Regla de producto:** La vía solo se muestra si `vehicle.label` contiene `PLATF.(...)`; nunca se estima ni se inventa.

### 1.2 Actualizaciones de viaje (`trip_updates`)
- **URLs:**
  - `https://gtfsrt.renfe.com/trip_updates.json` (~76,0 KB observados)
  - `https://gtfsrt.renfe.com/trip_updates.pb` (~13,8 KB observados)
- **Frecuencia observada:** `Cache-Control: max-age=30`.
- **Alcance observado:** `206`–`211` entidades en toda España (`81` de Madrid).
- **Campos reales observados por entidad (`tripUpdate`):**
  - `trip.tripId` y `trip.scheduleRelationship` (valores observados: `"SCHEDULED"` y `"CANCELED"`).
  - `stopTimeUpdate[]`: lista (habitualmente de 1 elemento, correspondiente a la próxima parada) con:
    - `stopId`
    - `arrival.time` (timestamp Unix en segundos).
  - **Hallazgo crítico:** **No existe campo `delay` ni `departure`** en `stopTimeUpdate`. El retraso debe calcularse comparando `arrival.time` (convertido a hora local `Europe/Madrid`) frente a la hora programada `arrival_time` de `stop_times.txt` para ese `(trip_id, stop_id)`.
  - `vehicle.wheelchairAccessible` (opcional, ej. `"WHEELCHAIR_INACCESSIBLE"`).

### 1.3 Avisos de servicio (`alerts`)
- **URLs:**
  - `https://gtfsrt.renfe.com/alerts.json` (~58,2 KB observados)
  - `https://gtfsrt.renfe.com/alerts.pb` (~29,2 KB observados)
- **Frecuencia observada:** `Cache-Control: max-age=30`.
- **Alcance observado:** `66` entidades nacionales (`10` coincidentes con rutas o estaciones de Madrid).
- **Campos reales observados por entidad (`alert`):**
  - `activePeriod[]` (`start`, opcionalmente `end`).
  - `informedEntity[]` con `stopId` y/o `routeId`.
  - `descriptionText.translation[]` (`text`, `language`).

---

## 2. Datos estáticos (`data.renfe.com`)

Verificados mediante la API CKAN oficial (`https://data.renfe.com/api/3/action/package_search`).

### 2.1 Horarios de Cercanías (GTFS estático)
- **Dataset:** `horarios-cercanias`
- **URL directa del recurso:** `https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip`
- **Tamaño observado:** `15.775.232` bytes (~15,0 MiB).
- **Última modificación observada (`Last-Modified`):** `Mon, 28 Dec 2026 10:44:55 GMT` (actualización diaria/periódica).
- **Licencia verificada:** `CC-BY-4.0` (*Creative Commons Attribution 4.0*).
- **Contenido del ZIP:**
  - `agency.txt` (302 B)
  - `calendar.txt` (68,1 KB)
  - `routes.txt` (41,0 KB — 270 rutas totales; **40 rutas de Madrid** con prefijo `10`, líneas `C1`, `C2`, `C2c`, `C3`, `C4`, `C4a`, `C4b`, `C5`, `C7`, `C8a`, `C8b`, `C9`, `C10`)
  - `shapes.txt` (4,22 MB)
  - `stops.txt` (174,3 KB — 1.151 paradas totales)
  - `stop_times.txt` (275,5 MB descomprimido)
  - `transfers.txt` (3,0 KB)
  - `trips.txt` (19,96 MB — 132.155 viajes totales; **32.832 viajes de Madrid**)
- **Hallazgo crítico de formato:** En `routes.txt`, los valores de `route_id` (ej. `'10T0001C1  '`) y `route_short_name` (ej. `'C1  '`) contienen **espacios de relleno al final**. Todo parser debe aplicar `.trim()` al leer columnas CSV.

### 2.2 Listado de estaciones de Cercanías Madrid
- **Dataset:** `estaciones-cercanias-madrid`
- **URLs verificadas:**
  - CSV: `https://data.renfe.com/dataset/0b763a1a-860d-4346-8818-765d2559248f/resource/daa68d9b-77cf-4024-890f-285d31184c5a/download/listado-estaciones-cercanias-madrid.csv` (`14.853` bytes, 94 líneas = cabecera + 93 estaciones)
  - XLSX: `https://data.renfe.com/dataset/0b763a1a-860d-4346-8818-765d2559248f/resource/a5e5746b-49ba-4276-b154-c8770995d5cb/download/listado-estaciones-cercanias-madrid.xlsx`
- **Formato CSV:** Separador `;`, coma decimal `,` en `LATITUD` y `LONGITUD`, columnas `CÓDIGO;DESCRIPCION;LATITUD;LONGITUD;DIRECCIÓN;C.P.;POBLACION;PROVINCIA;Fichas;Túneles lavado`.
- **Licencia verificada:** `CC-BY-4.0` (*Creative Commons Attribution 4.0*).
