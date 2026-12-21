import { useEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';

import { useSubmitFeedback } from '@/lib/use-submit-feedback';
import { abrirEnLaMismaPestana } from './abrir-enlace';
import { cancelarPagoAutomatico, crearPagoAutomatico } from './suscripcion-api';
import { ERR_ENLACE_INVALIDO } from './suscripcion-cobro-textos';
import { validarEnlaceAutomatico } from './suscripcion-config';
import { ErrorDeCobro } from './suscripcion-funcion';
import { useMiSuscripcion } from './use-mi-suscripcion';

/**
 * «Pagar con Mercado Pago» (cobro automático). Pide el enlace a la función `suscripcion`, lo valida OTRA VEZ acá (https y host de
 * `mercadopago.com.ar` o subdominio) y recién entonces abre Mercado Pago en esta misma pestaña. Mientras tanto `abriendo` es true y
 * el botón queda ocupado. Un doble toque no manda dos pedidos. Se libera si falla (el error queda en `error`, para mostrarlo debajo del
 * botón) o al volver a Elan después de haber abierto Mercado Pago, de las dos formas posibles:
 *  - con «atrás» (`pageshow`: el navegador puede restaurar la página con el botón todavía trabado);
 *  - si el celular abrió la APP de Mercado Pago en lugar de la página: Elan nunca se fue, solo quedó oculta (`visibilitychange`).
 * Al volver también se refresca la suscripción: ya hay un pago abierto y la pantalla tiene que decir «no pagues de nuevo».
 */
export function useCrearPago() {
  const { refrescar } = useMiSuscripcion();
  const crear = useMutation({ mutationFn: crearPagoAutomatico });
  const { run, pending, error, clearError, release } = useSubmitFeedback();

  const abierto = useRef(false);

  useEffect(() => {
    const alVolver = () => {
      if (!abierto.current || document.visibilityState === 'hidden') return;
      abierto.current = false;
      release();
      void refrescar();
    };
    window.addEventListener('pageshow', alVolver);
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.removeEventListener('pageshow', alVolver);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [release, refrescar]);

  async function iniciar(): Promise<void> {
    const resultado = await run(async () => {
      try {
        const pago = await crear.mutateAsync();
        if (pago.simulado) return 'simulado' as const;
        const enlace = validarEnlaceAutomatico(pago.enlace);
        if (enlace === null) throw new ErrorDeCobro(ERR_ENLACE_INVALIDO, { tipo: 'otro' });
        abierto.current = true;
        abrirEnLaMismaPestana(enlace);
        return 'abierto' as const;
      } catch (falla) {
        // Ya tiene un cobro vivo: la pantalla estaba desactualizada. Se vuelve a pedir para que muestre lo que hay.
        if (falla instanceof ErrorDeCobro && falla.codigo === 'cobro_vivo') void refrescar();
        throw falla;
      }
    });
    // En la simulación de desarrollo no se navega a ningún lado: se suelta el botón y se muestra el estado nuevo.
    if (resultado.ok && resultado.data === 'simulado') {
      release();
      void refrescar();
    }
  }

  return { iniciar, abriendo: pending, error, limpiarError: clearError };
}

export type ResultadoDeCancelacion = 'cancelada' | 'sin-cobro';

/**
 * «Cancelar la suscripción». El servidor tarda hasta 45 s: el tiempo máximo es mayor (ver `TIEMPO_MAXIMO_FUNCION_MS`). Cuando el
 * servidor contesta, se vuelve a pedir `mi_suscripcion` ANTES de devolver el resultado, para que lo que se muestra sea lo que dice la
 * base. Sin resultado (`null`) = falló: `error` dice qué (nunca «cancelada» sin confirmación del servidor) y es seguro repetir.
 */
export function useCancelarCobro() {
  const { refrescar } = useMiSuscripcion();
  const cancelar = useMutation({ mutationFn: cancelarPagoAutomatico });
  const { run, pending, error, clearError } = useSubmitFeedback();

  async function confirmar(): Promise<ResultadoDeCancelacion | null> {
    const resultado = await run(
      async () => {
        const respuesta = await cancelar.mutateAsync();
        await refrescar();
        return respuesta;
      },
      { keepLocked: false },
    );
    if (!resultado.ok) return null;
    return resultado.data.cancelada ? 'cancelada' : 'sin-cobro';
  }

  return { confirmar, cancelando: pending, error, limpiarError: clearError };
}
