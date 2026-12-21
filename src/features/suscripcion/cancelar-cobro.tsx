import { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/shared/inline-error';
import { Spinner } from '@/components/shared/spinner';
import {
  BOTON_CANCELAR_SUSCRIPCION,
  BOTON_NO_VOLVER,
  BOTON_SI_CANCELAR,
  CANCELADA_DETALLE_SIN_FECHA,
  CANCELADA_TITULO,
  CANCELANDO,
  CANCELAR_DEJA_DE_COBRAR,
  CANCELAR_NO_SE_DEVUELVE,
  NADA_PARA_CANCELAR_DETALLE,
  NADA_PARA_CANCELAR_TITULO,
  PREGUNTA_CANCELAR,
  canceladaDetalle,
  cancelarConservasAcceso,
} from './suscripcion-cobro-textos';
import { fechaEnEspanol } from './suscripcion-textos';
import { useCancelarCobro, type ResultadoDeCancelacion } from './use-cobro-automatico';

/** Con la letra al doble, «suscripción» no entra en el renglón: se parte (con guion si el navegador sabe) en lugar de salirse del botón. */
const CLASES_BOTON_PREGUNTA = 'h-auto min-h-12 min-w-0 hyphens-auto whitespace-normal px-2 py-2 text-center [overflow-wrap:anywhere]';

interface CancelarCobroProps {
  /** Hasta cuándo seguirá con acceso (para decírselo antes de confirmar), o `null` si no se sabe. */
  hasta: string | null;
  /** El servidor contestó. Se llama DESPUÉS de volver a pedir la suscripción; el componente puede haberse ido de la pantalla ya. */
  onResultado: (resultado: ResultadoDeCancelacion) => void;
  /** Clases extra para el botón que abre la pregunta. */
  className?: string;
}

/**
 * «Cancelar la suscripción» en DOS toques (el patrón de las acciones delicadas de la app, como «Sumar 1 mes»): el botón abre la
 * pregunta con lo que pasa al cancelar, y recién «Sí, cancelar la suscripción» llama al servidor. Mientras espera (puede tardar) los
 * botones quedan ocupados y un doble toque no manda dos pedidos. Foco: al abrir la pregunta va a «No, volver» (la opción segura), al
 * cerrarla vuelve al botón, y si falla vuelve a «Sí, cancelar…» para poder repetir. Es el MISMO componente en Suscripción y en
 * «Borrar mi cuenta», y funciona también con la cuenta «solo para mirar» (no usa `useSoloLectura`).
 */
export function CancelarCobro({ hasta, onResultado, className }: CancelarCobroProps) {
  const [confirmando, setConfirmando] = useState(false);
  const { confirmar, cancelando, error, limpiarError } = useCancelarCobro();
  const volverRef = useRef<HTMLButtonElement>(null);
  const abrirRef = useRef<HTMLButtonElement>(null);
  const confirmarRef = useRef<HTMLButtonElement>(null);
  const veniaConfirmando = useRef(false);

  useEffect(() => {
    if (confirmando) volverRef.current?.focus();
    else if (veniaConfirmando.current) abrirRef.current?.focus();
    veniaConfirmando.current = confirmando;
  }, [confirmando]);

  // Al fallar, el botón «Sí, cancelar…» se había apagado y el foco se perdió: vuelve ahí para repetir.
  useEffect(() => {
    if (error !== null) confirmarRef.current?.focus();
  }, [error]);

  async function alConfirmar() {
    const resultado = await confirmar();
    if (resultado === null) return;
    setConfirmando(false);
    onResultado(resultado);
  }

  if (!confirmando) {
    return (
      <Button
        ref={abrirRef}
        type="button"
        variant="outline"
        className={`h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto ${className ?? ''}`}
        onClick={() => {
          limpiarError();
          setConfirmando(true);
        }}
      >
        {BOTON_CANCELAR_SUSCRIPCION}
      </Button>
    );
  }

  return (
    <div role="group" aria-label={PREGUNTA_CANCELAR} className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
      <p className="break-words text-base font-medium">{PREGUNTA_CANCELAR}</p>
      <ul className="list-disc space-y-1 pl-6 text-base">
        <li>{CANCELAR_DEJA_DE_COBRAR}</li>
        {hasta ? <li>{cancelarConservasAcceso(fechaEnEspanol(hasta))}</li> : null}
        <li>{CANCELAR_NO_SE_DEVUELVE}</li>
      </ul>
      {error ? <InlineError message={error} /> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          ref={confirmarRef}
          type="button"
          className={CLASES_BOTON_PREGUNTA}
          disabled={cancelando}
          aria-busy={cancelando}
          onClick={() => void alConfirmar()}
        >
          {cancelando ? (
            <>
              <Spinner className="size-4" /> {CANCELANDO}
            </>
          ) : (
            BOTON_SI_CANCELAR
          )}
        </Button>
        <Button
          ref={volverRef}
          type="button"
          variant="outline"
          className={CLASES_BOTON_PREGUNTA}
          disabled={cancelando}
          onClick={() => {
            limpiarError();
            setConfirmando(false);
          }}
        >
          {BOTON_NO_VOLVER}
        </Button>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {cancelando ? CANCELANDO : ''}
      </span>
    </div>
  );
}

/**
 * Lo que se le dice cuando el servidor contestó. Vive FUERA de la tarjeta del cobro (que desaparece al cancelar) y toma el foco al
 * aparecer, para que quien usa lector de pantalla se entere de que pasó.
 */
export function ResultadoDeCancelacionAviso({ resultado, hasta }: { resultado: ResultadoDeCancelacion; hasta: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [resultado]);
  const cancelada = resultado === 'cancelada';
  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      data-resultado-cancelacion={resultado}
      className="flex items-start gap-3 rounded-lg border border-border bg-muted p-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1 break-words">
        <p className="font-semibold">{cancelada ? CANCELADA_TITULO : NADA_PARA_CANCELAR_TITULO}</p>
        <p>{cancelada ? (hasta ? canceladaDetalle(fechaEnEspanol(hasta)) : CANCELADA_DETALLE_SIN_FECHA) : NADA_PARA_CANCELAR_DETALLE}</p>
      </div>
    </div>
  );
}
