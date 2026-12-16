import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { PageHeader } from '@/components/shared/page-header';
import { AYUDA_SUSCRIPCION } from '@/features/ayuda/ayuda-pantallas';
import { FilaDeEnlacesLegales } from '@/features/legal/enlaces-legales';
import { ENLACES_BAJA, ENLACES_TERMINOS } from '@/features/legal/legal-rutas';
import { formatMoney } from '@/lib/numbers';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { BotonPagar } from './boton-pagar';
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
import { TarjetaCuentas } from './tarjeta-cuentas';
import { useMiSuscripcion } from './use-mi-suscripcion';

/**
 * «Suscripción» (`/suscripcion`): en qué estado está la cuenta, cuánto cuesta, el botón para pagar y los pasos. Está SIEMPRE
 * accesible, también con la cuenta «solo para mirar» (es justo donde se va a pagar). Si no se sabe la situación (todavía carga, la
 * función no existe, falló) dice que no pudo verla, pero igual deja ver el precio y pagar.
 *
 * La dueña de la plataforma ve además la tarjeta que lleva a sus cuentas (`/cuentas`); para el resto no existe.
 */
export function SuscripcionPage() {
  useScrollToTopOnMount();
  const { suscripcion, cargando } = useMiSuscripcion();
  const { linkDePago, precioMensual } = leerSuscripcionConfig();

  return (
    <div className="max-w-xl space-y-6">
      <PageHeader title={TITULO_PANTALLA} ayuda={AYUDA_SUSCRIPCION} />

      <OfflineBanner />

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

      {/* Solo para la dueña de la plataforma; para cualquier otra cuenta no dibuja nada. */}
      <TarjetaCuentas />
    </div>
  );
}
