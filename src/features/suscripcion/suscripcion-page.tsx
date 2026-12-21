import { useState } from 'react';

import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { PageHeader } from '@/components/shared/page-header';
import { AYUDA_SUSCRIPCION } from '@/features/ayuda/ayuda-pantallas';
import { FilaDeEnlacesLegales } from '@/features/legal/enlaces-legales';
import { ENLACES_BAJA, ENLACES_TERMINOS } from '@/features/legal/legal-rutas';
import { formatMoney } from '@/lib/numbers';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { BotonPagar } from './boton-pagar';
import { ResultadoDeCancelacionAviso } from './cancelar-cobro';
import { accesoHasta, precioDeLaBase, vistaDeCobro } from './suscripcion-cobro';
import { leerSuscripcionConfig } from './suscripcion-config';
import {
  AVISO_SIN_DEVOLUCION,
  ESTADO_DESCONOCIDO,
  ESTADO_EN_PALABRAS,
  PASOS_PARA_PAGAR,
  TITULO_PANTALLA,
  TITULO_PASOS,
  detalleDelEstado,
} from './suscripcion-textos';
import { AvisoDeVuelta, TarjetaCobroAutomatico } from './tarjeta-cobro-automatico';
import { TarjetaCuentas } from './tarjeta-cuentas';
import type { ResultadoDeCancelacion } from './use-cobro-automatico';
import { useMiSuscripcion } from './use-mi-suscripcion';
import { useVueltaDeMercadoPago } from './use-vuelta-de-mercado-pago';

/**
 * «Suscripción» (`/suscripcion`): en qué estado está la cuenta, cuánto cuesta, el botón para pagar y los pasos. Está SIEMPRE
 * accesible, también con la cuenta «solo para mirar» (es justo donde se va a pagar). Si no se sabe la situación (todavía carga, la
 * función no existe, falló) dice que no pudo verla, pero igual deja ver el precio y pagar.
 *
 * Con el cobro automático prendido en la base (`mi_suscripcion`: precio, `puede_pagar_automatico`, `cobro_automatico`) la segunda
 * tarjeta cambia según el estado (pagar, esperando la confirmación, cobro andando, pausado, sin terminar) y se puede cancelar desde
 * acá. Con el cobro APAGADO (lo de hoy) no cambia nada: el link de las variables de entorno o «El pago todavía no está disponible».
 *
 * La dueña de la plataforma ve además la tarjeta que lleva a sus cuentas (`/cuentas`); para el resto no existe.
 */
export function SuscripcionPage() {
  useScrollToTopOnMount();
  const { suscripcion, cargando, refrescar } = useMiSuscripcion();
  const { linkDePago, precioMensual: precioDeLaConfig } = leerSuscripcionConfig();
  const vista = vistaDeCobro(suscripcion);
  const faseDeVuelta = useVueltaDeMercadoPago(suscripcion, refrescar);
  // Con el cobro apagado no hay ningún pago que confirmar, diga lo que diga la dirección: la pantalla queda como siempre.
  const fase = suscripcion !== null && vista === 'apagado' ? 'ninguna' : faseDeVuelta;
  const [actualizando, setActualizando] = useState(false);
  // El resultado de cancelar se guarda acá (y no en la tarjeta del cobro, que desaparece al cancelar).
  const [cancelacion, setCancelacion] = useState<ResultadoDeCancelacion | null>(null);
  // Con el cobro automático prendido el precio es el de la base; apagado, el de la variable de entorno (como siempre).
  const precioMensual = vista === 'apagado' ? precioDeLaConfig : precioDeLaBase(suscripcion);

  async function actualizar() {
    setActualizando(true);
    await refrescar();
    setActualizando(false);
  }

  return (
    <div className="max-w-xl space-y-6">
      <PageHeader title={TITULO_PANTALLA} ayuda={AYUDA_SUSCRIPCION} />

      <OfflineBanner />

      <AvisoDeVuelta fase={fase} suscripcion={suscripcion} actualizando={actualizando} onActualizar={() => void actualizar()} />

      {cancelacion !== null ? (
        <ResultadoDeCancelacionAviso resultado={cancelacion} hasta={suscripcion ? accesoHasta(suscripcion) : null} />
      ) : null}

      <Card>
        <CardHeader>
          <h2 className="text-xl font-semibold leading-tight tracking-tight">
            {suscripcion ? ESTADO_EN_PALABRAS[suscripcion.situacion] : cargando ? 'Mirando tu suscripción…' : ESTADO_DESCONOCIDO}
          </h2>
          {suscripcion ? <CardDescription>{detalleDelEstado(suscripcion)}</CardDescription> : null}
        </CardHeader>
        {precioMensual !== null ? (
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums [overflow-wrap:anywhere]">{formatMoney(precioMensual)} por mes</p>
          </CardContent>
        ) : null}
      </Card>

      {suscripcion !== null && vista !== 'apagado' ? (
        <TarjetaCobroAutomatico suscripcion={suscripcion} vista={vista} fase={fase} onResultadoCancelar={setCancelacion} />
      ) : (
        <Card>
          <CardHeader>
            <h2 className="text-xl font-semibold leading-tight tracking-tight">{TITULO_PASOS}</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <BotonPagar linkDePago={linkDePago} />
            <ol className="list-decimal space-y-2 pl-6 text-base">
              {PASOS_PARA_PAGAR.map((paso) => (
                <li key={paso} className="[overflow-wrap:anywhere]">
                  {paso}
                </li>
              ))}
            </ol>
            <p className="text-base font-medium [overflow-wrap:anywhere]">{AVISO_SIN_DEVOLUCION}</p>
            {/* Antes y después de pagar: las reglas y la baja (de lectura: nunca se desactivan). */}
            <FilaDeEnlacesLegales etiqueta="Términos y baja" enlaces={[ENLACES_TERMINOS, ENLACES_BAJA]} />
          </CardContent>
        </Card>
      )}

      {/* Solo para la dueña de la plataforma; para cualquier otra cuenta no dibuja nada. */}
      <TarjetaCuentas />
    </div>
  );
}
