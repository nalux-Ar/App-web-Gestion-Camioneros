import { Suspense } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { ChevronLeft } from 'lucide-react';

import logoHeader from '@/assets/branding/logo-header.webp';
import { LimitePantalla } from '@/components/shared/limite-pantalla';
import { Spinner } from '@/components/shared/spinner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/use-auth';

/** ¿Hay una pantalla anterior DENTRO de la app? `idx` lo guarda react-router en `history.state` (0 = la primera entrada de la pestaña);
 *  sin él (pruebas con MemoryRouter) se mira que la ubicación no sea la inicial. */
function hayPantallaAnterior(clave: string): boolean {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' ? idx > 0 : clave !== 'default';
}

/**
 * Marco de las páginas legales (`/privacidad`, `/terminos`, `/arrepentimiento`, `/baja`). Son PÚBLICAS: se abren con y sin sesión
 * (no usan `RequireGuest` ni `RequireAuth`), así que no llevan el menú de la app ni el aviso de la suscripción. Usa el tema que
 * tenga la persona (claro u oscuro), con las variables de siempre.
 *
 * El logo va chico arriba, sobre la placa de marca (el logo tiene fondo negro sólido). «Volver» vuelve a la pantalla anterior si
 * la hay; si se abrió el enlace directo, lleva a Inicio (con sesión) o a Ingresar (sin sesión).
 */
export function LegalShell() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  function volver() {
    if (hayPantallaAnterior(location.key)) navigate(-1);
    else navigate(session ? '/' : '/ingresar', { replace: true });
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-brand-plate-border bg-brand-plate">
        <div className="mx-auto flex h-16 max-w-2xl items-center px-4">
          <img src={logoHeader} alt="Elan" width={640} height={143} className="h-9 w-auto object-contain object-left" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-10 pt-4">
        <Button type="button" variant="ghost" onClick={volver} className="-ml-3 mb-2 text-muted-foreground hover:text-foreground">
          <ChevronLeft aria-hidden="true" /> Volver
        </Button>
        <LimitePantalla volverA={session ? '/' : '/ingresar'}>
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
  );
}
