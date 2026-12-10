import { Component, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { registrarErrorDeRender } from '@/lib/errores-recientes';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  /** Se tocó «Recargar» sin señal: no se recarga (llevaría a la página de error del navegador) y se avisa. */
  sinSenal: boolean;
}

export const AVISO_SIN_SENAL = 'Todavía no hay señal. Prueba de nuevo cuando vuelva.';

/**
 * Red de seguridad de toda la app: sin esto, un error inesperado al renderizar
 * (un bug, un dato con forma rara) desmonta React entero y deja la pantalla
 * EN BLANCO, sin salida, en el celular de alguien que está en ruta.
 *
 * Mensaje genérico a propósito (nada del error ni de su stack: puede traer
 * datos internos) y un botón que recarga la página: es la salida más segura,
 * porque deja todo el estado de React en limpio (los datos guardados están en
 * la base y la sesión en el storage de Supabase, no se pierden).
 *
 * Solo atrapa errores de RENDER y de ciclo de vida. Los errores de eventos y
 * de promesas (un guardado que falla) los maneja cada pantalla con
 * `useSubmitFeedback` / `mapDataError`.
 *
 * Usa solo tokens del tema: el fallback se ve bien en claro y en oscuro.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, sinSenal: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true, sinSenal: false };
  }

  /** Se anota en los errores recientes (para "Reportar un problema") SOLO que hubo un error al dibujar: nada del error. */
  componentDidCatch() {
    registrarErrorDeRender();
  }

  /** Con señal recarga; sin señal NO (recargar sin internet lleva a la página de error del navegador): avisa y deja el botón para reintentar. */
  recargar = () => {
    if (navigator.onLine === false) {
      this.setState({ sinSenal: true });
      return;
    }
    this.setState({ sinSenal: false });
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        role="alert"
        className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground"
      >
        <AlertTriangle className="size-10 text-destructive-text" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-lg font-semibold">Algo salió mal</p>
          <p className="max-w-sm text-muted-foreground">
            Ocurrió un problema inesperado. Recarga la página para continuar.
          </p>
        </div>
        <Button size="lg" onClick={this.recargar}>
          Recargar
        </Button>
        {/* El lugar del aviso está siempre reservado: al aparecer no mueve el botón. */}
        <p role="status" className="min-h-12 max-w-sm text-base text-muted-foreground">
          {this.state.sinSenal ? AVISO_SIN_SENAL : null}
        </p>
      </div>
    );
  }
}
