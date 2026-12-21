import { CheckCircle2, Hourglass } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { FilaDeEnlacesLegales } from '@/features/legal/enlaces-legales';
import { ENLACES_BAJA, ENLACES_TERMINOS } from '@/features/legal/legal-rutas';
import { formatMoney } from '@/lib/numbers';
import { CancelarCobro } from './cancelar-cobro';
import { PagarAutomatico } from './pagar-automatico';
import {
  ACTUALIZANDO,
  BOTON_ACTUALIZAR,
  ESPERANDO_PAGO,
  PAGO_LISTO_TITULO,
  PAGO_SIN_NOTICIAS,
  TEXTO_PENDIENTE_PUEDE_PAGAR,
  TEXTO_PENDIENTE_SOLO_CANCELAR,
  TITULO_PAGAR_AUTOMATICO,
  TITULO_PAGO_AUTOMATICO,
  TITULO_PAGO_PAUSADO,
  TITULO_PAGO_PENDIENTE,
  TITULO_PAGO_VIVO,
  pagoListoDetalle,
  textoActivo,
  textoPausado,
} from './suscripcion-cobro-textos';
import { accesoHasta, ofrecePagar, precioDeLaBase, type VistaDeCobro } from './suscripcion-cobro';
import { fechaEnEspanol } from './suscripcion-textos';
import type { MiSuscripcion } from './suscripcion-tipos';
import type { ResultadoDeCancelacion } from './use-cobro-automatico';
import type { FaseDeVuelta } from './use-vuelta-de-mercado-pago';

const ENLACES = [ENLACES_TERMINOS, ENLACES_BAJA];

interface TarjetaCobroProps {
  suscripcion: MiSuscripcion;
  vista: Exclude<VistaDeCobro, 'apagado'>;
  fase: FaseDeVuelta;
  onResultadoCancelar: (resultado: ResultadoDeCancelacion) => void;
}

/** Lo que dice la pantalla de Suscripción cuando el cobro automático está prendido en la base (una tarjeta por estado). */
export function TarjetaCobroAutomatico({ suscripcion, vista, fase, onResultadoCancelar }: TarjetaCobroProps) {
  const hasta = accesoHasta(suscripcion);
  const precio = precioDeLaBase(suscripcion);
  const monto = precio === null ? null : formatMoney(precio);
  const fechaHasta = hasta === null ? null : fechaEnEspanol(hasta);
  const enPrueba = suscripcion.situacion === 'prueba';
  // Recién volvió de Mercado Pago y todavía no hay noticias: aunque la base ya no recuerde el intento, no se le ofrece pagar como si nada.
  const recienVuelve = fase === 'esperando' || fase === 'agotado';
  const ofrece = ofrecePagar(vista, suscripcion);
  const modoPagar = !ofrece ? null : vista === 'intento' || recienVuelve ? 'secundario' : 'principal';

  let titulo: string;
  let texto: string | null = null;
  switch (vista) {
    case 'puede_pagar':
    case 'intento':
      titulo = TITULO_PAGAR_AUTOMATICO;
      break;
    case 'activo':
      titulo = TITULO_PAGO_AUTOMATICO;
      texto = textoActivo(monto, fechaHasta);
      break;
    case 'pausado':
      titulo = TITULO_PAGO_PAUSADO;
      texto = textoPausado(fechaHasta);
      break;
    case 'pendiente':
      // Recién vuelto, «no lo terminaste» puede ser mentira: el aviso de arriba ya dice que se está confirmando.
      titulo = recienVuelve ? TITULO_PAGAR_AUTOMATICO : TITULO_PAGO_PENDIENTE;
      if (!recienVuelve) texto = ofrece ? TEXTO_PENDIENTE_PUEDE_PAGAR : TEXTO_PENDIENTE_SOLO_CANCELAR;
      break;
    case 'vivo':
      titulo = TITULO_PAGO_VIVO;
      break;
  }

  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl font-semibold leading-tight tracking-tight">{titulo}</h2>
        {texto ? <CardDescription className="[overflow-wrap:anywhere]">{texto}</CardDescription> : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {modoPagar !== null ? (
          <PagarAutomatico modo={modoPagar} enPrueba={enPrueba} esperandoVuelta={fase !== 'ninguna'} sinActualizar={fase === 'agotado'} />
        ) : null}
        {vista === 'activo' || vista === 'pausado' || vista === 'pendiente' || vista === 'vivo' ? (
          <CancelarCobro hasta={hasta} onResultado={onResultadoCancelar} />
        ) : null}
        {/* Antes y después de pagar: las reglas y la baja (de lectura: nunca se desactivan). */}
        <FilaDeEnlacesLegales etiqueta="Términos y baja" enlaces={ENLACES} />
      </CardContent>
    </Card>
  );
}

interface AvisoDeVueltaProps {
  fase: FaseDeVuelta;
  suscripcion: MiSuscripcion | null;
  actualizando: boolean;
  onActualizar: () => void;
}

/**
 * Lo que se cuenta al volver de Mercado Pago, según lo que va diciendo la BASE (nunca la dirección): confirmando, listo y hasta cuándo,
 * o —si pasó el tiempo sin noticias— un mensaje tranquilo que no dice que algo falló. Es una región de estado (los lectores de
 * pantalla anuncian el cambio).
 */
export function AvisoDeVuelta({ fase, suscripcion, actualizando, onActualizar }: AvisoDeVueltaProps) {
  if (fase === 'ninguna') return null;
  if (fase === 'esperando') {
    return (
      <div role="status" data-vuelta="esperando" className="flex items-start gap-3 rounded-lg border border-border bg-muted p-4 text-base">
        <Hourglass className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p className="min-w-0 break-words">{ESPERANDO_PAGO}</p>
      </div>
    );
  }
  if (fase === 'listo') {
    const hasta = suscripcion ? accesoHasta(suscripcion) : null;
    return (
      <div role="status" data-vuelta="listo" className="flex items-start gap-3 rounded-lg border-2 border-primary bg-muted p-4 text-base">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-1 break-words">
          <p className="font-semibold">{PAGO_LISTO_TITULO}</p>
          {hasta ? <p>{pagoListoDetalle(fechaEnEspanol(hasta))}</p> : null}
        </div>
      </div>
    );
  }
  return (
    <div role="status" data-vuelta="agotado" className="space-y-3 rounded-lg border border-border bg-muted p-4 text-base">
      <p className="break-words">{PAGO_SIN_NOTICIAS}</p>
      <Button type="button" variant="outline" className="h-auto min-h-12 w-full whitespace-normal py-2 text-center sm:w-auto" disabled={actualizando} aria-busy={actualizando} onClick={onActualizar}>
        {actualizando ? ACTUALIZANDO : BOTON_ACTUALIZAR}
      </Button>
    </div>
  );
}
