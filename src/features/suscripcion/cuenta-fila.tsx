import { useEffect, useRef, useState } from 'react';
import { CalendarPlus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/shared/inline-error';
import { Spinner } from '@/components/shared/spinner';
import type { DataErrorContext } from '@/lib/data-errors';
import { useSubmitFeedback } from '@/lib/use-submit-feedback';
import { generateUuid } from '@/lib/uuid';
import { MARCA_PAGO_AUTOMATICO } from './suscripcion-cobro-textos';
import {
  BOTON_CANCELAR,
  BOTON_SUMAR_MES,
  BOTON_SUMAR_MES_CONFIRMAR,
  SIN_PERMISO_CUENTAS,
  SITUACION_EN_PALABRAS,
  SUMANDO_MES,
  lineaDeVencimiento,
  preguntaSumarMes,
} from './suscripcion-textos';
import type { CuentaSuscripcion } from './suscripcion-tipos';
import { useSumarMes } from './use-cuentas';

/** Constante de módulo (`useSubmitFeedback` espera un contexto estable). `42501`: no es la dueña. */
const SUMAR_MES_CONTEXT: DataErrorContext = { permission: SIN_PERMISO_CUENTAS };

/**
 * Una cuenta del panel de la dueña: nombre, correo, en qué situación está y cuándo vence, con «Sumar 1 mes» en dos toques
 * («¿Sumar 1 mes a {nombre}?» → «Sí, sumar 1 mes»). El `client_ref` (uuid) es UNO POR INTENTO: nace al confirmar, se conserva si
 * el guardado falla y se descarta SOLO al terminar bien. Cancelar después de un error NO lo descarta: la respuesta pudo perderse con el
 * mes ya sumado, y volver a pedir con el mismo hace que la base no sume dos veces. Sin actualización optimista: la fila que se ve es la que devuelve la base. Mientras guarda, los botones quedan apagados.
 */
export function CuentaFila({ cuenta }: { cuenta: CuentaSuscripcion }) {
  const [confirmando, setConfirmando] = useState(false);
  const [sumada, setSumada] = useState(false);
  const clientRef = useRef<string | null>(null);
  const sumar = useSumarMes();
  const { run, pending, error, clearError } = useSubmitFeedback({ context: SUMAR_MES_CONTEXT });
  const cancelarRef = useRef<HTMLButtonElement>(null);
  const pedirRef = useRef<HTMLButtonElement>(null);
  const veniaConfirmando = useRef(false);

  // Foco: al pedir la confirmación va a «Cancelar» (la opción segura) y al cerrarla vuelve a «Sumar 1 mes».
  useEffect(() => {
    if (confirmando) cancelarRef.current?.focus();
    else if (veniaConfirmando.current) pedirRef.current?.focus();
    veniaConfirmando.current = confirmando;
  }, [confirmando]);

  async function confirmar() {
    clientRef.current ??= generateUuid();
    const ref = clientRef.current;
    const resultado = await run(() => sumar.mutateAsync({ transportistaId: cuenta.transportista_id, clientRef: ref }), { keepLocked: false });
    if (resultado.ok) {
      clientRef.current = null;
      setConfirmando(false);
      setSumada(true);
    }
  }

  function cancelar() {
    clearError();
    setConfirmando(false);
  }

  return (
    <li data-cuenta={cuenta.transportista_id} className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="min-w-0 space-y-1">
        <p className="break-words text-lg font-semibold">{cuenta.nombre}</p>
        <p className="break-all text-base text-muted-foreground">{cuenta.email ?? 'Sin correo'}</p>
        <p className="text-base font-medium">{SITUACION_EN_PALABRAS[cuenta.situacion]}</p>
        <p className="text-base">{lineaDeVencimiento(cuenta.vence_el, cuenta.dias_restantes)}</p>
        {cuenta.cobro_automatico === true ? (
          <p data-pago-automatico className="inline-block rounded-md border border-primary/60 bg-primary/10 px-2 py-1 text-base font-medium">
            {MARCA_PAGO_AUTOMATICO}
          </p>
        ) : null}
      </div>

      {sumada ? (
        <p role="status" className="text-base font-medium">
          Listo: se sumó 1 mes.
        </p>
      ) : null}

      {confirmando ? (
        <div role="group" aria-label={preguntaSumarMes(cuenta.nombre)} className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
          <p className="break-words text-base font-medium">{preguntaSumarMes(cuenta.nombre)}</p>
          {error ? <InlineError message={error} /> : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              className="h-auto min-h-12 whitespace-normal py-2 text-center"
              disabled={pending}
              aria-busy={pending}
              onClick={() => void confirmar()}
            >
              {pending ? (
                <>
                  <Spinner className="size-4" /> {SUMANDO_MES}
                </>
              ) : (
                BOTON_SUMAR_MES_CONFIRMAR
              )}
            </Button>
            <Button ref={cancelarRef} type="button" variant="outline" disabled={pending} onClick={cancelar}>
              {BOTON_CANCELAR}
            </Button>
          </div>
          <span role="status" aria-live="polite" className="sr-only">
            {pending ? SUMANDO_MES : ''}
          </span>
        </div>
      ) : (
        <Button
          ref={pedirRef}
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          aria-label={`${BOTON_SUMAR_MES} a ${cuenta.nombre}`}
          onClick={() => {
            setSumada(false);
            setConfirmando(true);
          }}
        >
          <CalendarPlus aria-hidden="true" /> {BOTON_SUMAR_MES}
        </Button>
      )}
    </li>
  );
}
