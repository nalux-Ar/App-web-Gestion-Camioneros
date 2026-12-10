import { Component, useEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { AlertTriangle, WifiOff } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { olvidarCargasFallidas, PantallaNoCargoError } from '@/lib/carga-pantalla';
import { useOnlineStatus } from '@/lib/use-online-status';

export const TEXTO_SIN_SENAL = 'No hay señal. Esta pantalla no se pudo abrir. Cuando vuelva la señal, toca «Reintentar».';
export const TEXTO_CON_SENAL = 'No pudimos abrir esta pantalla. Toca «Recargar» para traer la versión nueva.';

/** ¿Hay una pantalla anterior DENTRO de la app a la que volver? `idx` lo guarda react-router en `history.state` (0 = la primera
 *  entrada de esta pestaña); sin él (pruebas con MemoryRouter) se mira que la ubicación no sea la inicial. */
function hayPantallaAnterior(clave: string): boolean {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' ? idx > 0 : clave !== 'default';
}

interface AvisoProps {
  onReintentar: () => void;
  volverA: string;
}

/** El aviso, DENTRO del marco de la app (el encabezado y el menú quedan a la vista). */
function AvisoPantallaNoAbrio({ onReintentar, volverA }: AvisoProps) {
  const online = useOnlineStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const principal = useRef<HTMLButtonElement>(null);

  // La pantalla desde la que se tocó ya no está: el foco va al botón principal (el lector de pantalla lee el aviso por `role="alert"`).
  useEffect(() => {
    principal.current?.focus();
  }, []);

  // Sin señal: cuando vuelva, se reintenta solo, una vez.
  useEffect(() => {
    if (online) return;
    window.addEventListener('online', onReintentar, { once: true });
    return () => window.removeEventListener('online', onReintentar);
  }, [online, onReintentar]);

  function volver() {
    if (hayPantallaAnterior(location.key)) navigate(-1);
    else navigate(volverA, { replace: true });
  }

  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 py-10 text-center">
      {online ? (
        <AlertTriangle className="size-10 text-destructive-text" aria-hidden="true" />
      ) : (
        <WifiOff className="size-10 text-muted-foreground" aria-hidden="true" />
      )}
      <p className="text-lg text-foreground">{online ? TEXTO_CON_SENAL : TEXTO_SIN_SENAL}</p>
      <div className="flex w-full flex-col gap-3">
        {online ? (
          <Button ref={principal} size="lg" className="w-full" onClick={() => window.location.reload()}>
            Recargar
          </Button>
        ) : (
          <Button ref={principal} size="lg" className="w-full" onClick={onReintentar}>
            Reintentar
          </Button>
        )}
        <Button size="lg" variant="outline" className="w-full" onClick={volver}>
          Volver
        </Button>
      </div>
    </div>
  );
}

interface LimiteProps {
  children: ReactNode;
  /** A dónde lleva «Volver» si no hay pantalla anterior dentro de la app. */
  volverA: string;
  /** Cambia con cada navegación: al moverse a otra pantalla el aviso se va solo. */
  claveRuta: string;
}

interface LimiteState {
  hayError: boolean;
  error: unknown;
  /** La `claveRuta` con la que se dibujó cuando falló: si después cambia, la persona se movió a otra pantalla. */
  claveAlFallar: string | null;
}

class LimiteClase extends Component<LimiteProps, LimiteState> {
  state: LimiteState = { hayError: false, error: null, claveAlFallar: null };

  static getDerivedStateFromError(error: unknown): LimiteState {
    return { hayError: true, error, claveAlFallar: null };
  }

  /** Anota con qué ruta falló (acá se ven las props de ESE dibujo). Hace falta porque el error puede llegar justo después de navegar:
   *  comparar con las props del dibujo anterior reiniciaría el aviso en el acto. */
  static getDerivedStateFromProps(props: LimiteProps, state: LimiteState): Partial<LimiteState> | null {
    if (state.hayError && state.claveAlFallar === null) return { claveAlFallar: props.claveRuta };
    return null;
  }

  componentDidUpdate() {
    const { hayError, claveAlFallar } = this.state;
    if (hayError && claveAlFallar !== null && claveAlFallar !== this.props.claveRuta) this.reintentar();
  }

  /** Vuelve a dibujar la pantalla: descarta el fallo guardado (`olvidarCargasFallidas`) y baja el código de nuevo (sin recargar la página). */
  reintentar = () => {
    olvidarCargasFallidas();
    this.setState({ hayError: false, error: null, claveAlFallar: null });
  };

  render() {
    if (!this.state.hayError) return this.props.children;
    // Cualquier otro error (un bug de verdad) NO es de este límite: se vuelve a tirar para que lo atrape el global.
    if (!(this.state.error instanceof PantallaNoCargoError)) throw this.state.error;
    return <AvisoPantallaNoAbrio onReintentar={this.reintentar} volverA={this.props.volverA} />;
  }
}

/**
 * Límite de error PROPIO de las rutas, para el `<Outlet>` de `AppShell` y de `AuthShell`: atrapa SOLO el error de «no se pudo
 * bajar el código de la pantalla» (`PantallaNoCargoError`) y muestra el aviso adentro del marco de la app. Los demás errores
 * siguen subiendo al `ErrorBoundary` global, como siempre.
 */
export function LimitePantalla({ children, volverA }: { children: ReactNode; volverA: string }) {
  const { key } = useLocation();
  return (
    <LimiteClase claveRuta={key} volverA={volverA}>
      {children}
    </LimiteClase>
  );
}
