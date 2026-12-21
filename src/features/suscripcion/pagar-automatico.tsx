import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/shared/inline-error';
import { Spinner } from '@/components/shared/spinner';
import {
  ABRIENDO_MERCADO_PAGO,
  ACTUALIZANDO,
  BOTON_ACTUALIZAR,
  BOTON_NO_ESPERAR,
  BOTON_PAGAR_AUTOMATICO,
  BOTON_SI_ABRIR,
  BOTON_VOLVER_A_ABRIR,
  COMO_FUNCIONA_CANCELAR,
  COMO_FUNCIONA_PRUEBA,
  COMO_FUNCIONA_SE_COBRA_SOLO,
  COMO_FUNCIONA_VUELTA,
  PREGUNTA_VOLVER_A_ABRIR,
  TEXTO_ESPERANDO,
  TEXTO_NO_PAGUES_DE_NUEVO,
  TITULO_COMO_FUNCIONA,
  TITULO_ESPERANDO,
} from './suscripcion-cobro-textos';
import { AVISO_SIN_DEVOLUCION } from './suscripcion-textos';
import { useCrearPago } from './use-cobro-automatico';
import { useMiSuscripcion } from './use-mi-suscripcion';

const CLASES_BOTON_GRANDE = 'h-auto min-h-14 w-full whitespace-normal py-2 text-center';

/** El botón «Pagar con Mercado Pago»: ocupado («Abriendo Mercado Pago…») mientras se pide el enlace y se abre; el error, debajo. */
function BotonAbrir({ rotulo, secundario, onAbrir, abriendo, error }: { rotulo: string; secundario?: boolean; onAbrir: () => void; abriendo: boolean; error: string | null }) {
  const ref = useRef<HTMLButtonElement>(null);
  // Si falló, el botón estuvo apagado y el foco se perdió: vuelve ahí para reintentar.
  useEffect(() => {
    if (error !== null) ref.current?.focus();
  }, [error]);
  return (
    <div className="space-y-3">
      <Button
        ref={ref}
        type="button"
        size={secundario ? 'default' : 'lg'}
        variant={secundario ? 'outline' : 'default'}
        className={secundario ? 'h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto' : CLASES_BOTON_GRANDE}
        disabled={abriendo}
        aria-busy={abriendo}
        onClick={onAbrir}
      >
        {abriendo ? (
          <>
            <Spinner className="size-4" /> {ABRIENDO_MERCADO_PAGO}
          </>
        ) : (
          rotulo
        )}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {abriendo ? ABRIENDO_MERCADO_PAGO : ''}
      </span>
      {error ? <InlineError message={error} /> : null}
    </div>
  );
}

interface PagarAutomaticoProps {
  /** `principal`: todavía no abrió ningún pago. `secundario`: ya abrió uno y se espera la confirmación (no pagar dos veces). */
  modo: 'principal' | 'secundario';
  /** Está en la prueba gratis: se le explica que el mes pagado empieza cuando termina. */
  enPrueba: boolean;
  /** Hay un aviso de «confirmando tu pago» más arriba (la vuelta de Mercado Pago): acá no se repite. */
  esperandoVuelta?: boolean;
  /** El aviso de arriba ya trae su propio «Actualizar»: acá no se repite. */
  sinActualizar?: boolean;
}

/**
 * El pago con cobro automático. En `principal`: lo que tiene que saber ANTES (se cobra solo todos los meses hasta que cancele, cuándo
 * empieza el mes si está en la prueba, que cancela desde acá, que no se devuelve el dinero) y el botón grande. En `secundario`
 * (abrió un pago hace menos de una hora y todavía no hay noticias): primero «estamos esperando la confirmación» con «Actualizar», y
 * volver a abrir Mercado Pago es un botón chico que pregunta antes («Si ya pagaste, no pagues de nuevo»).
 */
export function PagarAutomatico({ modo, enPrueba, esperandoVuelta = false, sinActualizar = false }: PagarAutomaticoProps) {
  const { iniciar, abriendo, error, limpiarError } = useCrearPago();
  const { refrescar } = useMiSuscripcion();
  const [preguntando, setPreguntando] = useState(false);
  const [actualizando, setActualizando] = useState(false);
  const noRef = useRef<HTMLButtonElement>(null);
  const abrirRef = useRef<HTMLButtonElement>(null);
  const veniaPreguntando = useRef(false);

  useEffect(() => {
    if (preguntando) noRef.current?.focus();
    else if (veniaPreguntando.current) abrirRef.current?.focus();
    veniaPreguntando.current = preguntando;
  }, [preguntando]);

  async function actualizar() {
    setActualizando(true);
    await refrescar();
    setActualizando(false);
  }

  if (modo === 'principal') {
    return (
      <div className="space-y-4">
        <div className="space-y-2">
          <h3 className="text-lg font-semibold">{TITULO_COMO_FUNCIONA}</h3>
          <ul className="list-disc space-y-2 pl-6 text-base">
            <li className="[overflow-wrap:anywhere]">{COMO_FUNCIONA_SE_COBRA_SOLO}</li>
            {enPrueba ? <li className="[overflow-wrap:anywhere]">{COMO_FUNCIONA_PRUEBA}</li> : null}
            <li className="[overflow-wrap:anywhere]">{COMO_FUNCIONA_CANCELAR}</li>
            <li className="[overflow-wrap:anywhere]">{COMO_FUNCIONA_VUELTA}</li>
          </ul>
        </div>
        <p className="text-base font-medium [overflow-wrap:anywhere]">{AVISO_SIN_DEVOLUCION}</p>
        <BotonAbrir rotulo={BOTON_PAGAR_AUTOMATICO} onAbrir={() => void iniciar()} abriendo={abriendo} error={error} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {esperandoVuelta ? null : (
        <div role="status" className="space-y-1 rounded-lg border border-border bg-muted p-4 text-base">
          <p className="font-semibold [overflow-wrap:anywhere]">{TITULO_ESPERANDO}</p>
          <p>{TEXTO_ESPERANDO}</p>
        </div>
      )}
      {sinActualizar ? null : (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto"
          disabled={actualizando}
          aria-busy={actualizando}
          onClick={() => void actualizar()}
        >
          {actualizando ? (
            <>
              <Spinner className="size-4" /> {ACTUALIZANDO}
            </>
          ) : (
            BOTON_ACTUALIZAR
          )}
        </Button>
      )}

      <div className="space-y-3 border-t border-border pt-4">
        <p className="text-base [overflow-wrap:anywhere]">{TEXTO_NO_PAGUES_DE_NUEVO}</p>
        {preguntando ? (
          <div role="group" aria-label={PREGUNTA_VOLVER_A_ABRIR} className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
            <p className="break-words text-base font-medium">{PREGUNTA_VOLVER_A_ABRIR}</p>
            <BotonAbrir rotulo={BOTON_SI_ABRIR} secundario onAbrir={() => void iniciar()} abriendo={abriendo} error={error} />
            <Button
              ref={noRef}
              type="button"
              variant="outline"
              className="h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto"
              disabled={abriendo}
              onClick={() => {
                limpiarError();
                setPreguntando(false);
              }}
            >
              {BOTON_NO_ESPERAR}
            </Button>
          </div>
        ) : (
          <Button
            ref={abrirRef}
            type="button"
            variant="outline"
            className="h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto"
            onClick={() => {
              limpiarError();
              setPreguntando(true);
            }}
          >
            {BOTON_VOLVER_A_ABRIR}
          </Button>
        )}
      </div>
    </div>
  );
}
