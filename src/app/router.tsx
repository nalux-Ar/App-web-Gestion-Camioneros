import { Navigate, Route, Routes, useLocation } from 'react-router';

import { AuthShell } from '@/features/auth/components/auth-shell';
import { AppShell } from '@/features/layout/app-shell';
import { LegalShell } from '@/features/legal/legal-shell';
import { SoloSiPuedeCargar } from '@/features/suscripcion/solo-lectura-ui';
import { REPORTAR_VISIBLE } from '@/features/reportar/reportar-config';
import { RecoveryGuard, RequireAuth, RequireGuest, RequireMember, RequireNoMember } from './guards';
import {
  CamionesPage,
  CamionFormPage,
  ArrepentimientoPage,
  BajaPage,
  BorrarCuentaPage,
  ClienteDetallePage,
  ClienteFormPage,
  ClientesPage,
  ConfiguracionPage,
  CuentasPage,
  DevolucionFormPage,
  ForgotPasswordPage,
  GastoFormPage,
  GastosPage,
  InicioPage,
  LoginPage,
  QuitarGastosPage,
  RegisterPage,
  PrivacidadPage,
  ReportarPage,
  ResetPasswordPage,
  ResumenPage,
  SumarAViajePage,
  SumarGastosPage,
  SuscripcionPage,
  TerminosPage,
  ViajeDetallePage,
  ViajeFormPage,
  ViajesPage,
  WelcomePage,
} from './pantallas';

// Code-splitting por página: react + react-dom + react-router + el cliente de Supabase ya pesan lo suyo en el chunk
// principal (hace falta todo eso para saber, ANTES de mostrar cualquier pantalla, si hay sesión). Lo que sí se difiere es
// el código de cada pantalla en sí: ver `./pantallas.tsx` (carga con reintento, sin `React.lazy`) y
// `./precarga-pantallas.ts` (las baja en segundo plano). Los límites de Suspense y de error de carga viven en AuthShell y
// AppShell (no acá arriba), para que el header/placa del logo no desaparezcan mientras carga el chunk de la pantalla.

/** `/reportes?mes=2026-08` -> `/resumen?mes=2026-08` (con `replace`: el "atrás" no vuelve a la ruta vieja). La búsqueda pasa tal
 *  cual: la valida la pantalla (`readResumenFiltro`). */
function RedirigirAResumen() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/resumen', search }} replace />;
}

export function AppRouter() {
  return (
    // RecoveryGuard envuelve TODO: aplica incluso a /ingresar, /registro,
    // /recuperar-contrasena y /bienvenida, no solo a la app logueada (ver
    // src/app/guards.tsx).
    <RecoveryGuard>
      <Routes>
        {/* Pantallas de autenticación: siempre oscuras y doradas (AuthShell) */}
        <Route element={<AuthShell />}>
          <Route
            path="/ingresar"
            element={
              <RequireGuest>
                <LoginPage />
              </RequireGuest>
            }
          />
          <Route
            path="/registro"
            element={
              <RequireGuest>
                <RegisterPage />
              </RequireGuest>
            }
          />
          <Route
            path="/recuperar-contrasena"
            element={
              <RequireGuest>
                <ForgotPasswordPage />
              </RequireGuest>
            }
          />
          {/* Sin RequireGuest a propósito: se llega acá con una sesión de
              recuperación recién creada al canjear el enlace del correo
              (src/lib/process-auth-redirect.ts); RecoveryGuard mantiene al
              usuario en esta ruta hasta que guarde la contraseña o cancele. */}
          <Route path="/restablecer-contrasena" element={<ResetPasswordPage />} />
          <Route
            path="/bienvenida"
            element={
              <RequireAuth>
                <RequireNoMember>
                  <WelcomePage />
                </RequireNoMember>
              </RequireAuth>
            }
          />
        </Route>

        {/* Páginas legales: PÚBLICAS, se abren con y sin sesión (a propósito sin RequireGuest ni RequireAuth: la ley pide que se vean
            sin registrarse ni entrar). Siguen dentro de RecoveryGuard, como todo lo demás. Marco propio y simple (LegalShell). */}
        <Route element={<LegalShell />}>
          <Route path="/privacidad" element={<PrivacidadPage />} />
          <Route path="/terminos" element={<TerminosPage />} />
          <Route path="/arrepentimiento" element={<ArrepentimientoPage />} />
          <Route path="/baja" element={<BajaPage />} />
        </Route>

        {/* App logueada, con transportista ya creado */}
        <Route
          element={
            <RequireAuth>
              <RequireMember>
                <AppShell />
              </RequireMember>
            </RequireAuth>
          }
        >
          <Route index element={<InicioPage />} />
          <Route path="viajes" element={<ViajesPage />} />
          <Route path="viajes/nuevo" element={<SoloSiPuedeCargar><ViajeFormPage modo="nuevo" /></SoloSiPuedeCargar>} />
          <Route path="viajes/:id" element={<ViajeDetallePage />} />
          <Route path="viajes/:id/editar" element={<SoloSiPuedeCargar><ViajeFormPage modo="editar" /></SoloSiPuedeCargar>} />
          {/* «Sumar gastos que ya cargué»: se llega SOLO desde el detalle de un viaje, que va en la URL (el `:id` lo valida la pantalla
              con `isUuid`). Mismos 3 segmentos que `viajes/:id/editar`, pero `sumar-gastos` es literal: no chocan. */}
          <Route path="viajes/:id/sumar-gastos" element={<SoloSiPuedeCargar><SumarGastosPage /></SoloSiPuedeCargar>} />
          {/* «Quitar gastos del viaje», el inverso: también solo desde el detalle de un viaje y con el `:id` validado por la pantalla.
              `quitar-gastos` es literal, igual que `sumar-gastos`: no choca con `viajes/:id/editar`. */}
          <Route path="viajes/:id/quitar-gastos" element={<SoloSiPuedeCargar><QuitarGastosPage /></SoloSiPuedeCargar>} />
          {/* Con la cuenta «solo para mirar» las pantallas que SOLO sirven para cargar o cambiar muestran un panel (`SoloSiPuedeCargar`) y no se
              montan. Las de edición de gastos, camiones y devoluciones NO se envuelven: son la única forma de ver el registro y pasan a modo lectura. */}
          {/* Las devoluciones se cargan SOLO desde el detalle de un viaje y se editan desde ahí o desde la pestaña Devoluciones de
              `/viajes` (`?vista=devoluciones`, que no es una ruta aparte): rutas anidadas bajo el viaje (el viaje va en la URL). No
              chocan con las de arriba: react-router rankea por segmentos y estas tienen 4 y 5 (`nueva` es literal). */}
          <Route path="viajes/:viajeId/devoluciones/nueva" element={<SoloSiPuedeCargar><DevolucionFormPage modo="nuevo" /></SoloSiPuedeCargar>} />
          <Route path="viajes/:viajeId/devoluciones/:id/editar" element={<DevolucionFormPage modo="editar" />} />
          <Route path="gastos" element={<GastosPage />} />
          <Route path="gastos/nuevo" element={<SoloSiPuedeCargar><GastoFormPage modo="nuevo" /></SoloSiPuedeCargar>} />
          {/* «Sumar varios a un viaje», desde la lista de Gastos. `sumar-a-viaje` es literal, igual que `nuevo`: no choca con `gastos/:id/editar` (tiene
              un segmento de más). */}
          <Route path="gastos/sumar-a-viaje" element={<SoloSiPuedeCargar><SumarAViajePage /></SoloSiPuedeCargar>} />
          <Route path="gastos/:id/editar" element={<GastoFormPage modo="editar" />} />
          {/* `clientes/nuevo` (literal) gana sobre `clientes/:id`: react-router rankea los segmentos literales primero. El
              `:id` lo valida cada pantalla con `isUuid` (si no es uuid, "Cliente no encontrado" sin consultar nada). */}
          <Route path="clientes" element={<ClientesPage />} />
          <Route path="clientes/nuevo" element={<SoloSiPuedeCargar><ClienteFormPage modo="nuevo" /></SoloSiPuedeCargar>} />
          <Route path="clientes/:id" element={<ClienteDetallePage />} />
          <Route path="clientes/:id/editar" element={<SoloSiPuedeCargar><ClienteFormPage modo="editar" /></SoloSiPuedeCargar>} />
          {/* Camiones: se llega desde Configuración (y desde Inicio mientras no hay ninguno); no están en la barra de abajo.
              `camiones/nuevo` (literal) gana sobre `camiones/:id/editar`; el `:id` lo valida la pantalla con `isUuid`. */}
          <Route path="camiones" element={<CamionesPage />} />
          <Route path="camiones/nuevo" element={<SoloSiPuedeCargar><CamionFormPage modo="nuevo" /></SoloSiPuedeCargar>} />
          <Route path="camiones/:id/editar" element={<CamionFormPage modo="editar" />} />
          {/* El Resumen reemplazó a "Reportes" (que era un "próximamente"): la ruta vieja redirige conservando la búsqueda. */}
          <Route path="resumen" element={<ResumenPage />} />
          <Route path="reportes" element={<RedirigirAResumen />} />
          <Route path="configuracion" element={<ConfiguracionPage />} />
          {/* «Borrar mi cuenta»: se llega SOLO desde la última tarjeta de Configuración. De lectura: también con la cuenta «solo para mirar». Sin «Ayuda». */}
          <Route path="configuracion/borrar-cuenta" element={<BorrarCuentaPage />} />
          {/* «Suscripción»: en qué estado está la cuenta y cómo pagar. SIEMPRE accesible, también con la cuenta «solo para mirar». */}
          <Route path="suscripcion" element={<SuscripcionPage />} />
          {/* El panel de la dueña de la plataforma: la propia pantalla redirige a Inicio a quien no lo es (`soy_admin_elan()`). Sin «Ayuda». */}
          <Route path="cuentas" element={<CuentasPage />} />
          {/* "Reportar un problema": se llega desde el atajo del header y desde Configuración (no está en la barra de abajo).
              Con `REPORTAR_VISIBLE` en `false` la función está oculta (no eliminada): la ruta sigue existiendo, pero lleva a Inicio. */}
          <Route path="reportar" element={REPORTAR_VISIBLE ? <ReportarPage /> : <Navigate to="/" replace />} />
        </Route>

        {/* Ruta desconocida -> Inicio (que a su vez, sin sesión, manda a
            /ingresar recordando a dónde se quería ir). */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </RecoveryGuard>
  );
}
