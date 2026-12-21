import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { accesoHasta, cobroAndando } from './suscripcion-cobro';
import type { MiSuscripcion } from './suscripcion-tipos';

/** Cada cuánto se vuelve a mirar y cuántas veces como máximo (30 × 4 s ≈ 2 minutos con la pantalla a la vista). */
export const INTERVALO_SONDEO_MS = 4_000;
export const SONDEOS_MAXIMOS = 30;

export type FaseDeVuelta =
  /** No se volvió de Mercado Pago. */
  | 'ninguna'
  /** Se volvió y todavía no hay noticias: se pregunta a la base cada 4 s. */
  | 'esperando'
  /** La base confirmó el cobro automático de una cuenta con acceso, o que avanzó lo pagado. */
  | 'listo'
  /** Pasó el tiempo sin noticias. No quiere decir que falló: puede tardar más. */
  | 'agotado';

/**
 * ¿La dirección es la vuelta de Mercado Pago? Mercado Pago le agrega cosas a la dirección, incluso otro «?» pegado al valor
 * (`?volvio=1?preapproval_id=…`), así que el valor solo tiene que EMPEZAR con «1». La dirección es solo una pista para empezar a
 * preguntar: nada de lo que dice se toma por cierto.
 */
export function esVueltaDeMercadoPago(search: string): boolean {
  const valor = new URLSearchParams(search).get('volvio');
  return valor !== null && valor.startsWith('1');
}

const instante = (texto: string | null): number | null => {
  if (texto === null) return null;
  const t = Date.parse(texto);
  return Number.isNaN(t) ? null : t;
};

/**
 * La vuelta de Mercado Pago a `/suscripcion?volvio=1`. Al detectarla limpia la dirección (con `replace`: los ids que Mercado Pago
 * agrega no quedan en el historial) SIN perder el estado, y pregunta a la base (`refrescar`) cada 4 s, solo con la página a la vista,
 * hasta que avance `pagado_hasta` o hasta cumplir ~2 minutos (`agotado`). Con el débito autorizado ya dice `listo`, pero sigue
 * preguntando: el pago llega un momento después y corre la fecha. Si la cuenta está vencida, el débito autorizado solo NO alcanza (sigue
 * «solo para mirar» hasta que entre el pago): sigue `esperando`.
 * `refrescar` tiene que ser estable entre renders (el de `useMiSuscripcion` lo es) y no tirar.
 */
export function useVueltaDeMercadoPago(suscripcion: MiSuscripcion | null, refrescar: () => Promise<void>): FaseDeVuelta {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const vuelta = esVueltaDeMercadoPago(search);
  const [fase, setFase] = useState<FaseDeVuelta>(vuelta ? 'esperando' : 'ninguna');
  // Ya no hay nada más que preguntar: entró el pago o se cumplió el tiempo.
  const [terminado, setTerminado] = useState(false);
  // Una vuelta NUEVA con la pantalla ya abierta (la dirección pasó de no tener `volvio` a tenerlo): se ajusta el estado al dibujar.
  const [habiaVuelta, setHabiaVuelta] = useState(vuelta);
  if (vuelta !== habiaVuelta) {
    setHabiaVuelta(vuelta);
    if (vuelta) {
      setFase('esperando');
      setTerminado(false);
    }
  }
  // Lo pagado ANTES de volver: lo primero que se supo después de empezar a esperar.
  const pagadoAntes = useRef<{ valor: number | null } | null>(null);
  const sondeos = useRef(0);
  const pidiendo = useRef(false);

  // 1. Detectar la vuelta (también si la dirección cambia con la pantalla ya abierta) y limpiar la dirección.
  useEffect(() => {
    if (!vuelta) return;
    pagadoAntes.current = null;
    sondeos.current = 0;
    navigate({ pathname, search: '' }, { replace: true });
  }, [vuelta, pathname, navigate]);

  // 2. Mirar lo que dice la base.
  useEffect(() => {
    if (fase === 'ninguna') return;
    if (suscripcion === null) return;
    const ahora = instante(suscripcion.pagado_hasta);
    if (pagadoAntes.current === null) pagadoAntes.current = { valor: ahora };
    const antes = pagadoAntes.current.valor;
    const avanzo = ahora !== null && (antes === null || ahora > antes);
    if (avanzo) setTerminado(true);
    if (avanzo || (cobroAndando(suscripcion) && accesoHasta(suscripcion) !== null)) setFase('listo');
  }, [fase, suscripcion]);

  // 3. Preguntar cada 4 s mientras la página esté a la vista.
  const preguntando = !terminado && (fase === 'esperando' || fase === 'listo');
  useEffect(() => {
    if (!preguntando) return;
    // Con la señal lenta una respuesta puede tardar más de 4 s: pedir de nuevo cortaría la que ya viene y no llegaría ninguna.
    const pedir = () => {
      if (pidiendo.current) return;
      pidiendo.current = true;
      void refrescar().finally(() => {
        pidiendo.current = false;
      });
    };
    pedir();
    const reloj = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      sondeos.current += 1;
      if (sondeos.current > SONDEOS_MAXIMOS) {
        setFase((actual) => (actual === 'esperando' ? 'agotado' : actual));
        setTerminado(true);
        return;
      }
      pedir();
    }, INTERVALO_SONDEO_MS);
    const alVolverALaPagina = () => {
      if (document.visibilityState === 'visible') pedir();
    };
    document.addEventListener('visibilitychange', alVolverALaPagina);
    return () => {
      clearInterval(reloj);
      document.removeEventListener('visibilitychange', alVolverALaPagina);
    };
  }, [preguntando, refrescar]);

  return fase;
}
