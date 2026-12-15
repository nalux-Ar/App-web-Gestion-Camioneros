import type { ReactNode } from 'react';
import { Link, type To } from 'react-router';
import { Lock } from 'lucide-react';

import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useSoloLectura } from './solo-lectura';
import {
  BOTON_VOLVER_A_INICIO,
  NOTA_SOLO_PARA_MIRAR,
  PANEL_SOLO_PARA_MIRAR_TEXTO,
  PANEL_SOLO_PARA_MIRAR_TITULO,
  RUTA_SUSCRIPCION,
} from './suscripcion-textos';

/**
 * La explicación corta de por qué algo está desactivado: «Solo para mirar: paga la suscripción para cargar datos.». Entera es
 * un enlace a `/suscripcion` (así el toque es grande, de 48 px como mínimo). No dibuja NADA si la cuenta puede cargar datos.
 * Va arriba del formulario (o junto a los botones desactivados) y, además, debajo del botón principal apagado (`SubmitBar`): quien
 * baja hasta «Guardar» ve ahí mismo por qué no se puede tocar. No una por botón.
 */
export function NotaSoloLectura({ className, id }: { className?: string; id?: string }) {
  if (!useSoloLectura()) return null;
  return (
    <Link
      id={id}
      to={RUTA_SUSCRIPCION}
      data-solo-lectura-nota=""
      className={cn(
        'flex min-h-12 items-start gap-2 rounded-md border border-border bg-muted px-3 py-2 text-base text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className,
      )}
    >
      <Lock className="mt-1 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{NOTA_SOLO_PARA_MIRAR}</span>
    </Link>
  );
}

/**
 * Lo que se muestra en lugar de una pantalla que SOLO sirve para cargar o cambiar datos, cuando la cuenta está «solo para mirar».
 * El formulario ni se monta (no pide datos ni toca borradores). Sin botón «Pagar» propio: ya está en el aviso de arriba de todas las
 * pantallas (`AvisoSuscripcion`), y verlo dos veces confunde.
 */
export function PanelSoloParaMirar() {
  return (
    <section aria-labelledby="solo-para-mirar-titulo" data-solo-lectura-panel="" className="space-y-4 rounded-lg border border-border bg-muted p-4">
      <div className="flex items-start gap-3">
        <Lock className="mt-1 size-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-2">
          <h2 id="solo-para-mirar-titulo" className="text-lg font-semibold">
            {PANEL_SOLO_PARA_MIRAR_TITULO}
          </h2>
          <p className="break-words text-base">{PANEL_SOLO_PARA_MIRAR_TEXTO}</p>
        </div>
      </div>
      <Button asChild variant="outline" className="w-full">
        <Link to="/">{BOTON_VOLVER_A_INICIO}</Link>
      </Button>
    </section>
  );
}

/**
 * Envuelve una pantalla que solo sirve para cargar o cambiar datos (el alta de un viaje, de un gasto…). Con la cuenta «solo para mirar»
 * muestra `PanelSoloParaMirar` y NO monta `children`: no se pide nada ni se toca el borrador guardado (siguen ahí al pagar). Con la
 * situación desconocida o cargando `useSoloLectura()` vale `false`: se muestra la pantalla, como siempre. Si la cuenta paga, vuelve sola.
 */
export function SoloSiPuedeCargar({ children }: { children: ReactNode }) {
  if (useSoloLectura()) return <PanelSoloParaMirar />;
  return <>{children}</>;
}

/**
 * Los campos de una pantalla de edición que también es la única forma de VER el registro: con `activo` (cuenta «solo para mirar») van en
 * un `<fieldset disabled>` (nada se puede cambiar, los `fieldset` de adentro quedan apagados también) pero con el texto bien legible,
 * sin el 50 % de opacidad de lo apagado. En los grupos de opciones (categoría, método de pago…) se aclara solo la ELEGIDA: las demás
 * quedan atenuadas, así se distingue cuál es. Sin `activo`, no agrega nada.
 */
export function CamposSoloParaVer({ activo, className, children }: { activo: boolean; className?: string; children: ReactNode }) {
  if (!activo) return <>{children}</>;
  return (
    <fieldset
      disabled
      data-solo-lectura-campos=""
      className={cn(
        'min-w-0 space-y-5 [&_input:checked+span]:!opacity-100 [&_input:disabled]:!opacity-100 [&_label]:!opacity-100 [&_select:disabled]:!opacity-100 [&_textarea:disabled]:!opacity-100',
        className,
      )}
    >
      {children}
    </fieldset>
  );
}

interface BotonDeCargaProps extends Omit<ButtonProps, 'asChild'> {
  /** A dónde lleva el botón cuando la cuenta puede cargar datos. */
  to: To;
  state?: unknown;
  children: ReactNode;
}

/**
 * Un botón que LLEVA a cargar o cambiar algo («Nuevo gasto», «Anotar un viaje», «Sumar gastos»…): es un enlace normal, pero con la
 * cuenta en «solo para mirar» pasa a ser un botón desactivado (no se puede tocar ni llegar con el teclado). La explicación va
 * aparte, una vez por pantalla (`NotaSoloLectura`). Mismas clases que el `Button asChild` + `Link` que reemplaza.
 */
export function BotonDeCarga({ to, state, children, ...props }: BotonDeCargaProps) {
  if (useSoloLectura()) {
    return (
      <Button {...props} type="button" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button {...props} asChild>
      <Link to={to} state={state}>
        {children}
      </Link>
    </Button>
  );
}
