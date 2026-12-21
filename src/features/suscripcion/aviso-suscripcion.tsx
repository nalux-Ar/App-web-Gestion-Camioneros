import { Link, useLocation } from 'react-router';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { cobroAndando } from './suscripcion-cobro';
import {
  AVISO_AUTOMATICO_EN_GRACIA,
  AVISO_AUTOMATICO_EN_GRACIA_TITULO,
  AVISO_AUTOMATICO_PRUEBA,
  AVISO_AUTOMATICO_SOLO_LECTURA,
  AVISO_AUTOMATICO_SOLO_LECTURA_TITULO,
} from './suscripcion-cobro-textos';
import { esCuentaSinPrueba } from './suscripcion-tipos';
import {
  AVISO_SIN_PRUEBA,
  AVISO_SOLO_LECTURA,
  BOTON_PAGAR,
  ENLACE_VER_SUSCRIPCION,
  RUTA_SUSCRIPCION,
  textoAvisoPrueba,
  textosAvisoGracia,
} from './suscripcion-textos';
import { useMiSuscripcion } from './use-mi-suscripcion';

/**
 * El aviso de arriba de toda la app logueada, debajo del encabezado (lo dibuja `AppShell`; las pantallas de ingreso no lo tienen).
 *  - Prueba gratis: cuántos días quedan + enlace «Ver suscripción».
 *  - En gracia (venció hace poco): qué venció y cuántos días quedan para pagar + botón «Pagar».
 *  - Solo para mirar: lo dice y trae el botón «Pagar».
 *  - Con el cobro automático ANDANDO (`authorized`) no se le pide que pague: en la prueba dice que se cobra solo; si Mercado Pago todavía no
 *    pudo cobrar (gracia o solo para mirar), dice que revise su medio de pago ahí y lo lleva a Suscripción («Ver suscripción»). Con el
 *    cobro pausado, sin terminar o sin cobro, todo sigue como antes.
 *  - Al día o sin saber la situación (todavía cargando, la función no existe, falló): NO dibuja nada.
 *  - En la pantalla de Suscripción tampoco: ahí ya está todo eso, y con letra grande el aviso bajaba el botón de pago fuera de la vista.
 * Letra de 16 px, botón de 48 px como mínimo, texto que parte en renglones (nada se corta con letra grande ni a 320 px).
 */
export function AvisoSuscripcion() {
  const { suscripcion } = useMiSuscripcion();
  const { pathname } = useLocation();
  if (suscripcion === null) return null;
  if (pathname.replace(/\/+$/, '') === RUTA_SUSCRIPCION) return null;

  const automatico = cobroAndando(suscripcion);
  let titulo: string | null = null;
  let texto: string;
  let accion: 'ver' | 'pagar';
  switch (suscripcion.situacion) {
    case 'prueba':
      texto = automatico ? AVISO_AUTOMATICO_PRUEBA : textoAvisoPrueba(suscripcion.dias_restantes);
      accion = 'ver';
      break;
    case 'gracia': {
      if (automatico) {
        titulo = AVISO_AUTOMATICO_EN_GRACIA_TITULO;
        texto = AVISO_AUTOMATICO_EN_GRACIA;
        accion = 'ver';
        break;
      }
      const g = textosAvisoGracia(suscripcion.estado, suscripcion.dias_gracia_restantes);
      titulo = g.titulo;
      texto = g.detalle;
      accion = 'pagar';
      break;
    }
    case 'solo_lectura':
      if (automatico) {
        titulo = AVISO_AUTOMATICO_SOLO_LECTURA_TITULO;
        texto = AVISO_AUTOMATICO_SOLO_LECTURA;
        accion = 'ver';
        break;
      }
      texto = esCuentaSinPrueba(suscripcion) ? AVISO_SIN_PRUEBA : AVISO_SOLO_LECTURA;
      accion = 'pagar';
      break;
    default:
      return null; // al día
  }
  const urgente = suscripcion.situacion !== 'prueba';

  return (
    <section aria-label="Aviso de suscripción" data-aviso-suscripcion={suscripcion.situacion} className="mx-auto w-full max-w-5xl px-4 pt-4">
      <div
        className={cn(
          'flex flex-col gap-3 rounded-lg border px-4 py-3 text-base text-foreground sm:flex-row sm:items-center sm:justify-between',
          urgente ? 'border-primary/60 bg-primary/10' : 'border-border bg-muted',
        )}
      >
        <p className="min-w-0 break-words">
          {titulo ? <strong className="block font-semibold">{titulo}</strong> : null}
          {texto}
        </p>
        {accion === 'pagar' ? (
          <Button asChild className="w-full shrink-0 sm:w-auto">
            <Link to={RUTA_SUSCRIPCION}>{BOTON_PAGAR}</Link>
          </Button>
        ) : (
          <Link
            to={RUTA_SUSCRIPCION}
            className="inline-flex min-h-12 shrink-0 items-center font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {ENLACE_VER_SUSCRIPCION}
          </Link>
        )}
      </div>
    </section>
  );
}
