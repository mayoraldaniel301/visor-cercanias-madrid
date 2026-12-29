export interface OnboardingPrefs {
  alertIncidencias: boolean;
  alertFavoritas: boolean;
}

const DONE_KEY = "visor_onboarding_done";
const PREFS_KEY = "visor_onboarding_prefs";

export function isOnboardingDone(): boolean {
  try {
    return localStorage.getItem(DONE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markOnboardingDone(): void {
  try {
    localStorage.setItem(DONE_KEY, "1");
  } catch {
    // ignorar
  }
}

export function loadOnboardingPrefs(): OnboardingPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return JSON.parse(raw) as OnboardingPrefs;
  } catch {
    // ignorar
  }
  return { alertIncidencias: false, alertFavoritas: false };
}

export function saveOnboardingPrefs(prefs: OnboardingPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignorar
  }
}

function renderDots(activeStep: 1 | 2 | 3): string {
  return `
    <div class="ob-dots" aria-hidden="true">
      <span class="ob-dot ${activeStep === 1 ? "active" : ""}"></span>
      <span class="ob-dot ${activeStep === 2 ? "active" : ""}"></span>
      <span class="ob-dot ${activeStep === 3 ? "active" : ""}"></span>
    </div>
  `;
}

export function renderOnboardingHtml(
  step: 0 | 1 | 2 | 3,
  prefs: OnboardingPrefs
): string {
  if (step === 0) {
    return `
      <div class="ob-card ob-splash" data-testid="onboarding-step-0">
        <div class="ob-splash-art" aria-hidden="true">
          <svg viewBox="0 0 220 140" width="180" height="115">
            <path d="M20 115 Q110 85 200 110" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round"/>
            <path d="M40 125 Q115 100 190 122" fill="none" stroke="var(--border)" stroke-width="4" stroke-linecap="round"/>
            <rect x="48" y="34" width="124" height="52" rx="18" fill="var(--accent)"/>
            <rect x="64" y="46" width="40" height="22" rx="6" fill="#ffffff" opacity="0.92"/>
            <rect x="112" y="46" width="22" height="18" rx="4" fill="#ffffff" opacity="0.85"/>
            <rect x="140" y="46" width="20" height="18" rx="4" fill="#ffffff" opacity="0.85"/>
            <circle cx="72" cy="76" r="4" fill="#ffffff"/>
            <circle cx="96" cy="76" r="4" fill="#ffffff"/>
          </svg>
        </div>
        <h2 class="ob-title">Visor Cercanías Madrid</h2>
        <p class="ob-subtitle">Trenes de Cercanías Renfe en Madrid</p>
        <div class="ob-indep">App independiente</div>
        <button id="ob-next" class="ob-cta" type="button">Comenzar</button>
      </div>
    `;
  }

  if (step === 1) {
    return `
      <div class="ob-card" data-testid="onboarding-step-1">
        <div class="ob-art" aria-hidden="true">
          <svg viewBox="0 0 320 170" width="100%" height="150">
            <rect width="320" height="170" rx="16" fill="var(--map-bg)"/>
            <path d="M25 145 Q95 95 160 100 T295 30" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round"/>
            <path d="M95 105 Q125 45 220 42" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/>
            <circle cx="95" cy="105" r="6" fill="var(--surface)" stroke="var(--accent)" stroke-width="3"/>
            <circle cx="160" cy="100" r="6" fill="var(--surface)" stroke="var(--accent)" stroke-width="3"/>
            <circle cx="220" cy="42" r="6" fill="var(--surface)" stroke="var(--accent)" stroke-width="3"/>
            <rect x="142" y="88" width="34" height="12" rx="5" fill="var(--text)"/>
            <rect x="242" y="34" width="34" height="12" rx="5" fill="var(--text)" transform="rotate(-24 259 40)"/>
          </svg>
        </div>
        <h2 class="ob-title">Cercanías, más fácil de consultar</h2>
        <p class="ob-body">Consulta trenes y salidas de Cercanías Madrid en un solo lugar, con datos abiertos de Renfe para orientarte mejor.</p>
        <div class="ob-pill">Datos abiertos de Renfe</div>
        ${renderDots(1)}
        <div class="ob-step-label">1 de 3</div>
        <button id="ob-next" class="ob-cta" type="button">Siguiente</button>
        <button id="ob-skip" class="ob-link" type="button">Saltar</button>
      </div>
    `;
  }

  if (step === 2) {
    return `
      <div class="ob-card" data-testid="onboarding-step-2">
        <div class="ob-step-label">2 de 3</div>
        ${renderDots(2)}
        <div class="ob-art" aria-hidden="true">
          <svg viewBox="0 0 320 155" width="100%" height="140">
            <rect width="320" height="155" rx="16" fill="var(--map-bg)"/>
            <line x1="20" y1="125" x2="300" y2="85" stroke="var(--border)" stroke-width="8"/>
            <rect x="55" y="74" width="76" height="40" rx="6" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.5"/>
            <path d="M160 20 C142 20 130 34 130 50 C130 72 160 98 160 98 C160 98 190 72 190 50 C190 34 178 20 160 20 Z" fill="var(--accent)"/>
            <circle cx="160" cy="50" r="10" fill="var(--surface)"/>
          </svg>
        </div>
        <h2 class="ob-title">Encuentra estaciones cerca de ti</h2>
        <p class="ob-body">Si activas la ubicación, podremos ordenar las estaciones y salidas más cercanas. Puedes cambiar este permiso cuando quieras.</p>
        <div class="ob-privacy-box">
          <span aria-hidden="true">✓</span>
          <span>Tu ubicación se usa solo para mostrar proximidad</span>
        </div>
        <button id="ob-geo" class="ob-cta" type="button">Permitir ubicación</button>
        <button id="ob-next" class="ob-link" type="button">Ahora no</button>
      </div>
    `;
  }

  return `
    <div class="ob-card" data-testid="onboarding-step-3">
      <div class="ob-art" aria-hidden="true">
        <svg viewBox="0 0 320 140" width="100%" height="130">
          <rect width="320" height="140" rx="16" fill="var(--map-bg)"/>
          <path d="M35 120 Q160 90 285 115" fill="none" stroke="var(--border)" stroke-width="7"/>
          <path d="M85 45 C85 32 98 24 110 24 C122 24 135 32 135 45 L140 75 L80 75 Z" fill="var(--accent)"/>
          <circle cx="110" cy="82" r="6" fill="var(--accent)"/>
          <rect x="165" y="45" width="90" height="44" rx="12" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.5"/>
          <rect x="178" y="56" width="24" height="14" rx="3" fill="var(--accent)"/>
          <rect x="208" y="56" width="24" height="14" rx="3" fill="var(--accent)"/>
        </svg>
      </div>
      <h2 class="ob-title">Recibe avisos cuando los necesites</h2>
      <p class="ob-body">Activa avisos opcionales para tus líneas y estaciones favoritas. No son obligatorios y puedes desactivarlos en Ajustes.</p>
      <label class="ob-toggle-row">
        <span>Avisos de incidencias</span>
        <input id="ob-toggle-inc" type="checkbox" ${prefs.alertIncidencias ? "checked" : ""} />
      </label>
      <label class="ob-toggle-row">
        <span>Cambios en favoritas</span>
        <input id="ob-toggle-fav" type="checkbox" ${prefs.alertFavoritas ? "checked" : ""} />
      </label>
      <button id="ob-finish" class="ob-cta" type="button">Empezar</button>
      <button id="ob-skip" class="ob-link" type="button">Ahora no</button>
      ${renderDots(3)}
      <div class="ob-foot">Configurable en cualquier momento</div>
    </div>
  `;
}
