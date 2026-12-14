/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
  /** Site key PÚBLICA de Cloudflare Turnstile (nunca la secret key). */
  readonly VITE_TURNSTILE_SITE_KEY: string;
  /** Link de pago de Mercado Pago (público). Opcional: sin él, el botón de pago queda desactivado. */
  readonly VITE_SUSCRIPCION_LINK_PAGO?: string;
  /** Precio mensual (entero positivo). Opcional: sin él, no se muestra la línea del precio. */
  readonly VITE_SUSCRIPCION_PRECIO_MENSUAL?: string;
  /** Quién responde por el servicio, para los textos legales (público). Opcional: sin él dicen «el equipo de Elan». */
  readonly VITE_LEGAL_RESPONSABLE?: string;
  /** Correo de contacto de los textos legales y de los botones de arrepentimiento y baja (público). Opcional. */
  readonly VITE_LEGAL_CORREO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Versión desplegada (7 caracteres del commit, o 'local'): la define `vite.config.ts`. Leerla con `APP_VERSION` (src/lib/version.ts). */
declare const __APP_VERSION__: string;
