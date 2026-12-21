import { useId } from 'react';
import { Link } from 'react-router';
import { CreditCard } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/shared/spinner';
import { RUTA_BAJA } from '@/features/legal/legal-rutas';
import { CancelarCobro, ResultadoDeCancelacionAviso } from '@/features/suscripcion/cancelar-cobro';
import {
  ACTUALIZANDO,
  BORRAR_CANCELADA,
  BORRAR_CONFIRMANDO,
  BORRAR_NO_PUEDO_CANCELAR,
  BORRAR_TEXTO_COBRO_AUTOMATICO,
  BOTON_ACTUALIZAR,
} from '@/features/suscripcion/suscripcion-cobro-textos';
import type { ResultadoDeCancelacion } from '@/features/suscripcion/use-cobro-automatico';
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
  /**
   * Con el cobro automático (migración 023). `vivo`: la base dice que hay un cobro vivo; en ese caso la tarjeta trae el botón de cancelar
   * en lugar de la casilla. `cancelacion`: lo que contestó el servidor al cancelar acá (si ya no hay cobro vivo, la tarjeta lo cuenta y NO
   * pide la casilla). Sin estas props, es la tarjeta de siempre.
   */
  automatico?: {
    vivo: boolean;
    cancelacion: ResultadoDeCancelacion | null;
    /** Hasta cuándo sigue con acceso, o `null`. */
    hasta: string | null;
    onResultado: (resultado: ResultadoDeCancelacion) => void;
    onActualizar: () => void;
    actualizando: boolean;
  };
}

/**
 * La tarjeta de arriba de «Borrar mi cuenta» para quien pagó (o no se sabe): hay que cancelar el cobro automático ANTES, porque borrar
 * la cuenta no lo frena. La casilla es obligatoria: sin marcarla el botón de borrar queda apagado. Toda la fila es tocable (48 px).
 * Cuando la base diga si hay un cobro activo, el botón de cancelar va acá (ver `borrar-cuenta-cobro.ts`).
 */
export function CancelarSuscripcionCard({ cancelada, onChange, disabled = false, describedBy, automatico }: CancelarSuscripcionCardProps) {
  const casillaId = useId();
  if (automatico && (automatico.vivo || automatico.cancelacion !== null)) {
    return <TarjetaConCobroVivo automatico={automatico} titleId={`${casillaId}-titulo`} />;
  }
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

type CobroAutomatico = NonNullable<CancelarSuscripcionCardProps['automatico']>;

/**
 * La misma tarjeta, con el cobro automático: si la base dice que hay un cobro vivo, trae el botón de cancelar (el mismo de Suscripción).
 * Si se canceló acá pero la base todavía no lo confirma, lo dice y ofrece «Actualizar»; si ya lo confirmó, cuenta que quedó cancelado y
 * que ya se puede borrar (sin pedir además la casilla). Mientras haya un cobro vivo ofrece también pedir la baja por correo: si cancelar
 * falla una y otra vez, la persona no puede quedar encerrada sin poder irse.
 */
function TarjetaConCobroVivo({ automatico, titleId }: { automatico: CobroAutomatico; titleId: string }) {
  const { vivo, cancelacion, hasta, onResultado, onActualizar, actualizando } = automatico;
  return (
    <Card className="border-2 border-primary bg-muted" role="region" aria-labelledby={titleId}>
      <CardHeader>
        <CardTitle id={titleId} className="flex items-start gap-2">
          <CreditCard className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          {TITULO_CANCELAR_SUSCRIPCION}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-base">
        {vivo && cancelacion === null ? (
          <>
            <p>{BORRAR_TEXTO_COBRO_AUTOMATICO}</p>
            <CancelarCobro hasta={hasta} onResultado={onResultado} />
          </>
        ) : null}
        {cancelacion !== null ? <ResultadoDeCancelacionAviso resultado={cancelacion} hasta={hasta} /> : null}
        {vivo && cancelacion !== null ? (
          <>
            <p role="status">{BORRAR_CONFIRMANDO}</p>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto"
              disabled={actualizando}
              aria-busy={actualizando}
              onClick={onActualizar}
            >
              {actualizando ? (
                <>
                  <Spinner className="size-4" /> {ACTUALIZANDO}
                </>
              ) : (
                BOTON_ACTUALIZAR
              )}
            </Button>
          </>
        ) : null}
        {vivo ? (
          <p>
            {BORRAR_NO_PUEDO_CANCELAR}{' '}
            <Link to={RUTA_BAJA} className={CLASES_ENLACE_BAJA}>
              {ENLACE_PEDIR_LA_BAJA}
            </Link>
            .
          </p>
        ) : null}
        {!vivo && cancelacion !== null ? <p className="font-medium">{BORRAR_CANCELADA}</p> : null}
      </CardContent>
    </Card>
  );
}
