import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/shared/inline-error';
import { Spinner } from '@/components/shared/spinner';
import { useSoloLectura } from '@/features/suscripcion/solo-lectura';
import {
  NETWORK_DELETE_ERROR_MESSAGE,
  RecordNotFoundError,
  TIMEOUT_DELETE_ERROR_MESSAGE,
  type DataErrorContext,
} from '@/lib/data-errors';
import { useSubmitFeedback } from '@/lib/use-submit-feedback';
import { cn } from '@/lib/utils';

interface ConfirmDeleteProps {
  /** Hace el borrado y TIRA el error si falla (con TanStack: `() => eliminar.mutateAsync(id)`). */
  onConfirm: () => Promise<unknown>;
  /** Texto del botón inicial. Por defecto "Eliminar"; p.ej. "Eliminar gasto" cuando es la acción de una pantalla de edición. */
  label?: string;
  /** Qué se borra, para el lector de pantalla cuando hay varios botones en una lista: "gasto del 30 sep". */
  itemLabel?: string;
  /** Mensajes propios de error, p.ej. `{ foreignKey: 'No se puede eliminar porque tiene gastos asociados.' }`.
   *  Definirlo como constante de módulo. Puede pisar también los textos de «sin señal» y de timeout (`network`, `timeout`). */
  context?: DataErrorContext;
  disabled?: boolean;
  className?: string;
  /** Pregunta del segundo paso. Por defecto "¿Seguro? Esto no se puede deshacer."; se cambia cuando el borrado tiene
   *  consecuencias que conviene decir ("Este viaje tiene 3 gastos. Se conservan, pero quedan sin viaje."). */
  prompt?: ReactNode;
  /** Texto del botón que confirma. Por defecto "Sí, eliminar". Puede ser largo: el botón se parte en líneas. */
  confirmLabel?: string;
  /** Deshabilita el botón que confirma (p.ej. mientras se averigua qué se va a borrar). "Cancelar" sigue disponible. */
  confirmDisabled?: boolean;
  /**
   * NO muestra el botón que confirma: el borrado no está permitido y el `prompt` explica por qué (p.ej. un cliente con
   * entregas). Solo queda el botón de cerrar (`cancelLabel`). No es lo mismo que `confirmDisabled`: un botón deshabilitado
   * que nunca se va a habilitar confunde.
   */
  confirmHidden?: boolean;
  /** Texto del botón que cierra la confirmación. Por defecto "Cancelar" (con `confirmHidden`, p.ej. "Entendido"). */
  cancelLabel?: string;
  /** Avisa cuando se pide o se cancela la confirmación: el llamador puede averiguar lo que necesita para el `prompt`. */
  onConfirmingChange?: (confirming: boolean) => void;
  /**
   * Después de un error reintentable, el botón dice "Reintentar". Con `true` conserva `confirmLabel` en su lugar: para
   * un borrado que destruye datos (p.ej. "Borrar el viaje y sus devoluciones") la etiqueta que nombra la consecuencia
   * tiene que seguir a la vista, también cuando el aviso de error pide volver a confirmar.
   */
  keepConfirmLabelOnError?: boolean;
}

/**
 * Confirmación INLINE en dos pasos, sin modal (un modal en el celular tapa la
 * pantalla y es fácil de cerrar sin querer):
 *
 *   [Eliminar]  →  ¿Seguro?  [Sí, eliminar] [Cancelar]
 *
 * Mientras borra, los dos botones quedan deshabilitados ("Eliminando…"). Si
 * falla, muestra el error (ícono + texto) y "Reintentar" cuando reintentar
 * tiene sentido; si no (p.ej. tiene gastos asociados), solo queda "Cancelar".
 * Sin señal o con timeout, el texto es el de ELIMINAR («Todavía NO se eliminó… inténtalo de
 * nuevo»), que no habla de guardar ni nombra el botón: con `keepConfirmLabelOnError` el botón
 * conserva su rótulo y no dice "Reintentar".
 *
 * Tras borrar con éxito queda "Eliminado." y el componente sigue bloqueado
 * (mismo guard que `SubmitBar`: el registro ya no existe, no hay nada más que
 * hacer hasta que la lista se refresque y lo desmonte).
 *
 * `RecordNotFoundError` (el UPDATE/DELETE afectó 0 filas) se trata como ÉXITO:
 * el objetivo de borrar es que el registro no esté, y si ya no está (lo
 * borró otra pestaña, u otro dispositivo) no hay nada que reprochar ni
 * reintentar. En una EDICIÓN, en cambio, sí es un error a mostrar.
 *
 * Foco: al pedir confirmación pasa a "Cancelar" (la opción segura) y al
 * cancelar vuelve a "Eliminar". Al confirmar, los botones se deshabilitan y
 * el navegador pierde el foco; por eso el foco se deja en el propio
 * contenedor (estable: no se reemplaza mientras borra, falla o termina) y el
 * lector de pantalla sigue anunciando su etiqueta y los avisos.
 */
export function ConfirmDelete({
  onConfirm,
  label = 'Eliminar',
  itemLabel,
  context,
  disabled = false,
  className,
  prompt = '¿Seguro? Esto no se puede deshacer.',
  confirmLabel = 'Sí, eliminar',
  confirmDisabled = false,
  confirmHidden = false,
  cancelLabel = 'Cancelar',
  onConfirmingChange,
  keepConfirmLabelOnError = false,
}: ConfirmDeleteProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);
  // Con la cuenta «solo para mirar» (suscripción vencida) no se puede borrar: el botón inicial queda desactivado (la explicación va
  // una vez arriba de la pantalla, `NotaSoloLectura`).
  const soloLectura = useSoloLectura();
  // Los textos de «sin señal» y de timeout de ELIMINAR (no los de guardar: no hay nada escrito, y con
  // `keepConfirmLabelOnError` el botón no dice «Reintentar»). Un `context` de la pantalla puede pisar cualquiera de los dos.
  // `useMemo`: `useSubmitFeedback` espera un contexto estable, no un objeto nuevo por render.
  const contextoDeBorrado = useMemo<DataErrorContext>(
    () => ({ network: NETWORK_DELETE_ERROR_MESSAGE, timeout: TIMEOUT_DELETE_ERROR_MESSAGE, ...context }),
    [context],
  );
  const { run, pending, error, retryable, clearError } = useSubmitFeedback({ context: contextoDeBorrado });

  const promptId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirming) cancelButtonRef.current?.focus();
    else if (wasConfirming.current) deleteButtonRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  async function handleConfirm() {
    groupRef.current?.focus(); // antes de que el botón se deshabilite
    const result = await run(async () => {
      try {
        await onConfirm();
      } catch (error) {
        if (!(error instanceof RecordNotFoundError)) throw error;
      }
    });
    if (result.ok) setDeleted(true);
  }

  function handleCancel() {
    clearError();
    setConfirming(false);
    onConfirmingChange?.(false);
  }

  function handleAskConfirmation() {
    setConfirming(true);
    onConfirmingChange?.(true);
  }

  if (!confirming) {
    return (
      <Button
        ref={deleteButtonRef}
        type="button"
        variant="outline"
        className={cn('border-destructive/50 text-destructive-text', className)}
        aria-label={itemLabel ? `Eliminar ${itemLabel}` : undefined}
        disabled={disabled || soloLectura}
        onClick={handleAskConfirmation}
      >
        <Trash2 aria-hidden="true" /> {label}
      </Button>
    );
  }

  return (
    <div
      ref={groupRef}
      tabIndex={-1}
      role="group"
      aria-label={itemLabel ? `Confirmar eliminar ${itemLabel}` : 'Confirmar eliminar'}
      className={cn(
        'space-y-3 rounded-lg border border-destructive/50 bg-destructive/10 p-3 focus-visible:outline-none',
        className,
      )}
    >
      {deleted ? (
        <p role="status" className="text-base font-medium">
          Eliminado.
        </p>
      ) : (
        <>
          {/* `aria-live`: si el texto cambia con la confirmación ya abierta (p.ej. llega la cantidad de gastos del viaje), se anuncia. */}
          <p id={promptId} aria-live="polite" className="text-base font-medium">
            {prompt}
          </p>

          {error ? <InlineError message={error} /> : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            {!confirmHidden && (!error || retryable) ? (
              <Button
                type="button"
                variant="destructive"
                // Con un texto largo el botón crece en alto (mínimo 48 px) en vez de cortarlo en un celular angosto.
                className="h-auto min-h-12 whitespace-normal py-2 text-center"
                disabled={pending || confirmDisabled}
                onClick={() => void handleConfirm()}
              >
                {pending ? (
                  <>
                    <Spinner className="size-4" /> Eliminando…
                  </>
                ) : error && !keepConfirmLabelOnError ? (
                  'Reintentar'
                ) : (
                  confirmLabel
                )}
              </Button>
            ) : null}
            <Button
              ref={cancelButtonRef}
              type="button"
              variant="outline"
              disabled={pending}
              aria-describedby={promptId}
              onClick={handleCancel}
            >
              {cancelLabel}
            </Button>
          </div>

          <span role="status" aria-live="polite" className="sr-only">
            {pending ? 'Eliminando…' : ''}
          </span>
        </>
      )}
    </div>
  );
}
