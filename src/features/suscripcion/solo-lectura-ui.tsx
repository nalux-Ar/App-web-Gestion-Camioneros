import type { ReactNode } from 'react';
import { Link, type To } from 'react-router';
import { Lock } from 'lucide-react';

import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useSoloLectura } from './solo-lectura';
import { NOTA_SOLO_PARA_MIRAR, RUTA_SUSCRIPCION } from './suscripcion-textos';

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
