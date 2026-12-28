# Despliegue y Escalabilidad (`docs/DESPLIEGUE.md`)

## 1. Análisis de escalabilidad (previo a Etapa 1b)

### Diseño actual (Etapa 1a: Worker `/api/live`)
- **Límite del plan gratuito de Cloudflare Workers:** `100.000` peticiones/día (compartidas en la cuenta, reinicio a las `00:00 UTC`).
- **Consumo de 1 cliente continuo (24 h cada 20 s):** `86.400 / 20 = 4.320` peticiones/día.
- **Capacidad máxima continua:** `100.000 / 4.320 =` **`23` usuarios simultáneos 24 h** (o `~1.111` usuarios/día si cada uno consulta `30 min`/día = `90` peticiones).
- **Mitigación aplicada en el cliente (`src/main.ts`):**
  1. **Suelo estricto de `20 s`:** el cliente nunca consulta `/api/live` más de una vez cada `20.000 ms`.
  2. **Pausa al ocultar la pestaña (`visibilitychange`):** al pasar a segundo plano se detiene el sondeo; al volver a primer plano solo refresca si han transcurrido `>= 20 s` desde la última petición.

### Cuánto cuenta cada petición según la documentación oficial de Cloudflare
1. **Worker Script (`/api/live`, aunque devuelva `X-Cache: HIT` de `caches.default`):** cuenta como **`1` invocación** hacia las `100.000 / día`.
2. **Workers Static Assets / Cloudflare Pages (HTML/CSS/JS):** **ilimitadas y gratuitas (`0` invocaciones de Worker)** mientras no pasen por `run_worker_first`.
3. **Cloudflare R2 + Custom Domain con caché CDN (`CF-Cache-Status: HIT`):** los aciertos de caché en el borde **no consumen invocaciones de Worker (`0`) ni operaciones Clase B de R2 (`0`)**; solo los `MISS` en cada PoP consumen Clase B (límite gratuito: **10.000.000 Clase B/mes**, egreso `$0`).

### Alternativa escalable (`latest.json` estático en R2 + CDN)
Cuando se asocie un dominio propio en Cloudflare (requisito de R2 Custom Domain) o en la Etapa 1b:
- La alarma del Durable Object escribe `latest.json` (comprimido) en R2 cada `30 s` (`2.880` `PUT`/día = `86.400` Clase A/mes, `8,6 %` del límite de `1.000.000/mes`).
- Los clientes consultan `https://<dominio-cdn>/latest.json` con `Cache-Control: public, max-age=20`.
- Con `~300` PoPs de Cloudflare y `CF-Cache-Status: HIT`, **miles de usuarios simultáneos** leen `latest.json` sin gastar peticiones de Worker (`0 / 100.000`). *(Mientras se opere únicamente bajo `*.workers.dev` sin dominio propio, el Worker `/api/live` con Cache API `20 s` actúa como proxy CORS).*

---

## 2. Publicación en `workers.dev`

El proyecto publica dos Workers en Cloudflare (`mayoraldaniel301.workers.dev`):
1. **API Worker (`visor-cercanias-madrid-api`):** definido en `worker/wrangler.toml`:
   ```bash
   npx wrangler deploy --config worker/wrangler.toml
   ```
2. **Frontend estático (`visor-cercanias-madrid`):** construido en `dist/` con `npm run build`:
   ```bash
   npm run build
   npx wrangler deploy --assets=dist --name=visor-cercanias-madrid --compatibility-date=2026-04-01
   ```

## 3. Despliegue automático desde GitHub Actions
El workflow [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) ejecuta `build-and-test` en cada `push` y `pull_request`. Tras pasar en verde en `main`, el job `deploy` publica automáticamente el frontend y el Worker API si el secreto `CLOUDFLARE_API_TOKEN` está configurado en **Settings -> Secrets and variables -> Actions** del repositorio (`CLOUDFLARE_ACCOUNT_ID` opcional si el token tiene un único account).
