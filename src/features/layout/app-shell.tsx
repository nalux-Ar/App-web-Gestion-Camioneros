import { Suspense, useEffect } from 'react';
import { Outlet } from 'react-router';

import { iniciarPrecargaDePantallas } from '@/app/precarga-pantallas';
import { LimitePantalla } from '@/components/shared/limite-pantalla';
import { Spinner } from '@/components/shared/spinner';
import { DisparadorTourDiferido } from '@/features/ayuda/ayuda-lazy';
import { useRegistrarUltimaPantalla } from '@/features/reportar/use-registrar-ultima-pantalla';
import { AvisoSuscripcion } from '@/features/suscripcion/aviso-suscripcion';
import { SuscripcionProvider } from '@/features/suscripcion/suscripcion-provider';
import { Header } from './header';
import { SidebarNav } from './sidebar-nav';
import { BottomNav } from './bottom-nav';

/** Layout compartido de toda la app logueada. `<main>` deja espacio abajo
 *  en mobile (5rem = los 4rem + 1px de la barra inferior fija + aire) para
 *  no quedar tapado por ella: ver `BottomNav`. El Suspense va acá adentro
 *  (no en el router) para que el header y la navegación queden fijos
 *  mientras carga el chunk de cada sección (ver src/app/router.tsx). */
export function AppShell() {
  // Para "Reportar un problema": en qué pantalla se estaba (src/features/reportar/ultima-pantalla.ts).
  useRegistrarUltimaPantalla();
  // Ya con sesión y miembro: baja en segundo plano el código de las demás pantallas, para poder moverse sin señal (una sola vez).
  useEffect(() => {
    iniciarPrecargaDePantallas();
  }, []);
  return (
    // `SuscripcionProvider`: con la cuenta «solo para mirar» (suscripción vencida), las pantallas desactivan lo que carga o cambia datos.
    <SuscripcionProvider>
      <div className="flex min-h-dvh flex-col bg-background text-foreground">
        <Header />
        {/* Prueba gratis, gracia o solo para mirar: el aviso de la suscripción. Al día o sin saber la situación, no dibuja nada. */}
        <AvisoSuscripcion />
        <div className="mx-auto flex w-full max-w-5xl flex-1">
          <SidebarNav />
          <main className="min-w-0 flex-1 px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] md:px-6 md:pb-8">
            {/* Si el código de una pantalla no baja (sin señal), el aviso sale ACÁ, con el encabezado y el menú a la vista. */}
            <LimitePantalla volverA="/">
              <Suspense
                fallback={
                  <div className="flex justify-center py-16" role="status" aria-live="polite">
                    <Spinner className="size-8 text-primary" />
                    <span className="sr-only">Cargando…</span>
                  </div>
                }
              >
                <Outlet />
              </Suspense>
            </LimitePantalla>
          </main>
        </div>
        <BottomNav />
        {/* El recorrido de bienvenida (diferido: no pesa en la carga inicial). Decide solo si se muestra. */}
        <Suspense fallback={null}>
          <DisparadorTourDiferido />
        </Suspense>
      </div>
    </SuscripcionProvider>
  );
}
