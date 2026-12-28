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

### Opciones de escalabilidad para decidir
1. **Opción (a) — Dominio propio en Cloudflare + `latest.json` en R2 con caché CDN:**
   - **Qué requiere:** comprar/tener un dominio propio (`~8–12 €/año`), delegar sus DNS a Cloudflare (plan DNS/CDN Free = `$0`) y activar R2 en el Dashboard de Cloudflare (requiere método de pago en cuenta aunque no se cobre dentro del tramo gratuito).
   - **Capacidad:** Los `CF-Cache-Status: HIT` consumen **`0` invocaciones de Worker** y **`0` operaciones Clase B de R2** -> soporta **miles de usuarios simultáneos** en el plan gratuito.
2. **Opción (b) — Alternativa sin dominio propio:**
   - **b1) Subdominio público `r2.dev` de R2:** Sin dominio propio, `r2.dev` **no pasa por la caché CDN de Cloudflare** (y aplica *rate-limiting* para uso no productivo); cada lectura de cliente cuenta como `1` operación Clase B de R2. Límite gratuito: `10.000.000` Clase B/mes (`~333.333/día` ÷ `4.320` = **`~77` usuarios simultáneos 24 h**, frente a `23` en Worker). También requiere activar R2 en Dashboard.
   - **b2) Sin R2 ni dominio (situación actual en `workers.dev`):** Techo de `100.000` invocaciones/día del Worker (`23` usuarios simultáneos 24 h, o `~1.111` usuarios/día de `30 min`), mitigado en el cliente con suelo de `20 s` y pausa al ocultar la pestaña.

## 3. Despliegue automático desde GitHub Actions
El workflow [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) ejecuta `build-and-test` y a continuación `deploy` en `main`. El job `deploy` **falla explícitamente** si falta `CLOUDFLARE_API_TOKEN` en **Settings -> Secrets and variables -> Actions** (también recomienda `CLOUDFLARE_ACCOUNT_ID`).
