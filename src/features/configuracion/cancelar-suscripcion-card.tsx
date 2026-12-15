import { useId } from 'react';
import { Link } from 'react-router';
import { CreditCard } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RUTA_BAJA } from '@/features/legal/legal-rutas';
import {
  CASILLA_YA_CANCELE,
  ENLACE_PEDIR_LA_BAJA,
  TEXTO_COMO_CANCELAR_ANTES,
  TEXTO_ESPERA_LA_RESPUESTA,
  TEXTO_NO_FRENA_EL_COBRO,
  TITULO_CANCELAR_SUSCRIPCION,
} from './borrar-cuenta-cobro';

/** Clases del enlace a la baja: toque de 48 px aun dentro de una frase. */
export const CLASES_ENLACE_BAJA =
  'inline-flex min-h-12 items-center font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

interface CancelarSuscripcionCardProps {
  cancelada: boolean;
  onChange: (cancelada: boolean) => void;
  disabled?: boolean;
  /** `id` del párrafo que explica por qué el botón de borrar está apagado (va debajo del botón). */
  describedBy?: string;
}

/**
 * La tarjeta de arriba de «Borrar mi cuenta» para quien pagó (o no se sabe): hay que cancelar el cobro automático ANTES, porque borrar
 * la cuenta no lo frena. La casilla es obligatoria: sin marcarla el botón de borrar queda apagado. Toda la fila es tocable (48 px).
 * Cuando la base diga si hay un cobro activo, el botón de cancelar va acá (ver `borrar-cuenta-cobro.ts`).
 */
export function CancelarSuscripcionCard({ cancelada, onChange, disabled = false, describedBy }: CancelarSuscripcionCardProps) {
  const casillaId = useId();
  return (
    <Card className="border-2 border-primary bg-muted" role="region" aria-labelledby={`${casillaId}-titulo`}>
      <CardHeader>
        <CardTitle id={`${casillaId}-titulo`} className="flex items-start gap-2">
          <CreditCard className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          {TITULO_CANCELAR_SUSCRIPCION}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-base">
        <p>{TEXTO_NO_FRENA_EL_COBRO}</p>
        <p>
          {TEXTO_COMO_CANCELAR_ANTES}{' '}
          <Link to={RUTA_BAJA} className={CLASES_ENLACE_BAJA}>
            {ENLACE_PEDIR_LA_BAJA}
          </Link>{' '}
          {TEXTO_ESPERA_LA_RESPUESTA}
        </p>
        <label htmlFor={casillaId} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2">
          <input
            id={casillaId}
            type="checkbox"
            checked={cancelada}
            onChange={(evento) => onChange(evento.target.checked)}
            disabled={disabled}
            aria-describedby={describedBy}
            className="size-6 shrink-0 accent-primary"
          />
          <span className="min-w-0 break-words">{CASILLA_YA_CANCELE}</span>
        </label>
      </CardContent>
    </Card>
  );
}
