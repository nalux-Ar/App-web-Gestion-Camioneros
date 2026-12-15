import type { ComponentProps, ComponentType } from 'react';

import { crearPantalla, type Pantalla } from '@/lib/carga-pantalla';

/**
 * TODAS las pantallas de la app, con carga diferida (code-splitting por página: la carga inicial no trae el código de cada
 * pantalla, y con mala señal eso importa). Cada una se carga con `crearPantalla` y NO con `React.lazy`: tiene reintento
 * (si la descarga falla, «Reintentar» vuelve a bajarla sin recargar la página) y su error de carga es propio (`PantallaNoCargoError`), que el
 * límite de rutas (`LimitePantalla`) reconoce para mostrar el aviso dentro del marco de la app. Ver `src/lib/carga-pantalla.tsx`.
 *
 * El router las usa para navegar y `precarga-pantallas.ts` las baja en segundo plano compartiendo la MISMA descarga (`precargar` y `cargar`
 * usan una sola promesa por pantalla).
 *
 * El ORDEN de las definiciones es el de la precarga: primero lo que se usa todos los días y al final las pantallas de acceso.
 */
const registro: Array<() => Promise<unknown>> = [];

function pantalla<P extends object>(
  definicion: Pantalla<P>,
): Pantalla<P>['Componente'] {
  registro.push(definicion.precargar);
  return definicion.Componente;
}

// Los límites de Suspense viven en AppShell y AuthShell (no en el router), para que el encabezado, el menú y la placa del
// logo no desaparezcan mientras baja el código de la pantalla.
export const InicioPage = pantalla(
  crearPantalla(() =>
    import('@/features/home/inicio-page').then((m) => m.InicioPage),
  ),
);
export const ViajesPage = pantalla(
  crearPantalla(() =>
    import('@/features/viajes/viajes-page').then((m) => m.ViajesPage),
  ),
);
export const GastosPage = pantalla(
  crearPantalla(() =>
    import('@/features/gastos/gastos-page').then((m) => m.GastosPage),
  ),
);
export const ResumenPage = pantalla(
  crearPantalla(() =>
    import('@/features/resumen/resumen-page').then((m) => m.ResumenPage),
  ),
);
// Tipo escrito a mano: el de las props no se exporta de la pantalla y el compilador no puede nombrarlo en un `export` inferido.
export const ViajeFormPage: ComponentType<
  ComponentProps<
    (typeof import('@/features/viajes/viaje-form-page'))['ViajeFormPage']
  >
> = pantalla(
  crearPantalla(() =>
    import('@/features/viajes/viaje-form-page').then((m) => m.ViajeFormPage),
  ),
);
// Tipo escrito a mano: el de las props no se exporta de la pantalla y el compilador no puede nombrarlo en un `export` inferido.
export const GastoFormPage: ComponentType<
  ComponentProps<
    (typeof import('@/features/gastos/gasto-form-page'))['GastoFormPage']
  >
> = pantalla(
  crearPantalla(() =>
    import('@/features/gastos/gasto-form-page').then((m) => m.GastoFormPage),
  ),
);
export const ViajeDetallePage = pantalla(
  crearPantalla(() =>
    import('@/features/viajes/viaje-detalle-page').then(
      (m) => m.ViajeDetallePage,
    ),
  ),
);
// Tipo escrito a mano: el de las props no se exporta de la pantalla y el compilador no puede nombrarlo en un `export` inferido.
export const DevolucionFormPage: ComponentType<
  ComponentProps<
    (typeof import('@/features/devoluciones/devolucion-form-page'))['DevolucionFormPage']
  >
> = pantalla(
  crearPantalla(() =>
    import('@/features/devoluciones/devolucion-form-page').then(
      (m) => m.DevolucionFormPage,
    ),
  ),
);
export const SumarGastosPage = pantalla(
  crearPantalla(() =>
    import('@/features/gastos/sumar-gastos-page').then(
      (m) => m.SumarGastosPage,
    ),
  ),
);
export const QuitarGastosPage = pantalla(
  crearPantalla(() =>
    import('@/features/gastos/quitar-gastos-page').then(
      (m) => m.QuitarGastosPage,
    ),
  ),
);
export const SumarAViajePage = pantalla(
  crearPantalla(() =>
    import('@/features/gastos/sumar-a-viaje-page').then(
      (m) => m.SumarAViajePage,
    ),
  ),
);
export const ClientesPage = pantalla(
  crearPantalla(() =>
    import('@/features/clientes/clientes-page').then((m) => m.ClientesPage),
  ),
);
export const ClienteDetallePage = pantalla(
  crearPantalla(() =>
    import('@/features/clientes/cliente-detalle-page').then(
      (m) => m.ClienteDetallePage,
    ),
  ),
);
// Tipo escrito a mano: el de las props no se exporta de la pantalla y el compilador no puede nombrarlo en un `export` inferido.
export const ClienteFormPage: ComponentType<
  ComponentProps<
    (typeof import('@/features/clientes/cliente-form-page'))['ClienteFormPage']
  >
> = pantalla(
  crearPantalla(() =>
    import('@/features/clientes/cliente-form-page').then(
      (m) => m.ClienteFormPage,
    ),
  ),
);
export const CamionesPage = pantalla(
  crearPantalla(() =>
    import('@/features/camiones/camiones-page').then((m) => m.CamionesPage),
  ),
);
// Tipo escrito a mano: el de las props no se exporta de la pantalla y el compilador no puede nombrarlo en un `export` inferido.
export const CamionFormPage: ComponentType<
  ComponentProps<
    (typeof import('@/features/camiones/camion-form-page'))['CamionFormPage']
  >
> = pantalla(
  crearPantalla(() =>
    import('@/features/camiones/camion-form-page').then(
      (m) => m.CamionFormPage,
    ),
  ),
);
export const ConfiguracionPage = pantalla(
  crearPantalla(() =>
    import('@/features/configuracion/configuracion-page').then(
      (m) => m.ConfiguracionPage,
    ),
  ),
);
export const BorrarCuentaPage = pantalla(
  crearPantalla(() =>
    import('@/features/configuracion/borrar-cuenta-page').then(
      (m) => m.BorrarCuentaPage,
    ),
  ),
);
export const SuscripcionPage = pantalla(
  crearPantalla(() =>
    import('@/features/suscripcion/suscripcion-page').then(
      (m) => m.SuscripcionPage,
    ),
  ),
);
export const CuentasPage = pantalla(
  crearPantalla(() =>
    import('@/features/suscripcion/cuentas-page').then((m) => m.CuentasPage),
  ),
);
export const ReportarPage = pantalla(
  crearPantalla(() =>
    import('@/features/reportar/reportar-page').then((m) => m.ReportarPage),
  ),
);
// Las páginas legales (públicas: se abren con y sin sesión), antes de las de acceso (que van al final de la precarga): no se usan todos los días.
export const PrivacidadPage = pantalla(
  crearPantalla(() =>
    import('@/features/legal/privacidad-page').then((m) => m.PrivacidadPage),
  ),
);
export const TerminosPage = pantalla(
  crearPantalla(() =>
    import('@/features/legal/terminos-page').then((m) => m.TerminosPage),
  ),
);
export const ArrepentimientoPage = pantalla(
  crearPantalla(() =>
    import('@/features/legal/arrepentimiento-page').then(
      (m) => m.ArrepentimientoPage,
    ),
  ),
);
export const BajaPage = pantalla(
  crearPantalla(() =>
    import('@/features/legal/baja-page').then((m) => m.BajaPage),
  ),
);

export const WelcomePage = pantalla(
  crearPantalla(() =>
    import('@/features/onboarding/welcome-page').then((m) => m.WelcomePage),
  ),
);
export const LoginPage = pantalla(
  crearPantalla(() =>
    import('@/features/auth/pages/login-page').then((m) => m.LoginPage),
  ),
);
export const ForgotPasswordPage = pantalla(
  crearPantalla(() =>
    import('@/features/auth/pages/forgot-password-page').then(
      (m) => m.ForgotPasswordPage,
    ),
  ),
);
export const ResetPasswordPage = pantalla(
  crearPantalla(() =>
    import('@/features/auth/pages/reset-password-page').then(
      (m) => m.ResetPasswordPage,
    ),
  ),
);
export const RegisterPage = pantalla(
  crearPantalla(() =>
    import('@/features/auth/pages/register-page').then((m) => m.RegisterPage),
  ),
);
/** La descarga de cada pantalla, en el orden de la precarga (comparte la promesa con la navegación: `Pantalla.precargar`). */
export const CARGAS_DE_PANTALLAS: ReadonlyArray<() => Promise<unknown>> =
  registro;
