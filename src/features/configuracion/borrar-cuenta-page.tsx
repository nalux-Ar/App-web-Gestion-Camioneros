import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Hourglass, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { PageHeader } from '@/components/shared/page-header';
import { Spinner } from '@/components/shared/spinner';
import { VolverLink } from '@/components/shared/volver-link';
import { FormError } from '@/features/auth/components/form-error';
import { PasswordInput } from '@/features/auth/components/password-input';
import { SESSION_EXPIRED_MESSAGE } from '@/features/auth/auth-errors';
import { estadoCuentaBorrada, type TipoDeAviso } from '@/features/auth/cuenta-borrada-en-transito';
import { SesionDeCuentaBorrada } from './sesion-de-cuenta-borrada';
import { useAuth } from '@/features/auth/use-auth';
import { RUTA_BAJA } from '@/features/legal/legal-rutas';
import { accesoHasta } from '@/features/suscripcion/suscripcion-cobro';
import {
  BORRAR_CONFIRMANDO,
  BORRAR_FALTA_CANCELAR,
  BORRAR_PAGO_EN_CURSO,
  BORRAR_PAGO_EN_CURSO_TITULO,
  ENLACE_VER_MI_SUSCRIPCION,
} from '@/features/suscripcion/suscripcion-cobro-textos';
import { RUTA_SUSCRIPCION } from '@/features/suscripcion/suscripcion-textos';
import type { ResultadoDeCancelacion } from '@/features/suscripcion/use-cobro-automatico';
import { useMiSuscripcion } from '@/features/suscripcion/use-mi-suscripcion';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import {
  AVISO_PAGO_NO_SE_DEVUELVE,
  AVISOS_BORRAR_CUENTA,
  borrarMiCuenta,
  COBRO_AUTOMATICO_ACTIVO,
  confirmacionValida,
  FALTA_CONTRASENA_RECIENTE,
  PALABRA_CONFIRMACION,
} from './borrar-cuenta';
import {
  AVISO_SI_NO_PUEDES,
  AVISO_SI_YA_PAGASTE_CANCELA,
  ENLACE_PEDIR_LA_BAJA,
  TEXTO_ESPERA_LA_RESPUESTA,
  ESPERA_MAXIMA_SUSCRIPCION_MS,
  FALTA_CASILLA_CANCELAR,
  pideCancelarSuscripcion,
  situacionDeCobro,
  VIENDO_SUSCRIPCION,
} from './borrar-cuenta-cobro';
import { CancelarSuscripcionCard, CLASES_ENLACE_BAJA } from './cancelar-suscripcion-card';

export const TITULO_BORRAR_CUENTA = 'Borrar mi cuenta';
export const BOTON_BORRAR_PARA_SIEMPRE = 'Borrar mi cuenta para siempre';
export const BORRANDO_CUENTA = 'Borrando tu cuenta…';
export const ETIQUETA_PALABRA = `Escribe ${PALABRA_CONFIRMACION} para confirmar`;
export const ETIQUETA_CONTRASENA = 'Tu contraseña';
export const SIN_CORREO = 'No pudimos ver el correo de tu cuenta. Cierra la sesión, vuelve a entrar y prueba de nuevo.';

/**
 * «Borrar mi cuenta» (`/configuracion/borrar-cuenta`): explica qué se pierde y pide DOS cosas, la palabra BORRAR y la contraseña
 * (no hay un toque más de confirmación: ya hay palabra + contraseña). La lógica está en `borrar-cuenta.ts`.
 *
 * - Funciona también con la cuenta «solo para mirar» (a propósito NO usa `useSoloLectura`): borrarla no es cargar datos.
 * - El botón queda apagado hasta que la palabra y la contraseña estén; mientras trabaja queda ocupado, y un guard (un ref, no solo
 *   el `disabled`: dos toques seguidos pueden entrar antes de que React repinte) impide mandarlo dos veces. Si se borró, sigue
 *   bloqueado (la pantalla se va sola); si falló, se libera para reintentar, salvo el error que no tiene arreglo (otros usuarios).
 * - Si falla, no se pierde nada de lo escrito. Si la respuesta se pierde por la red, dice que no se sabe y deja reintentar.
 */
export function BorrarCuentaPage() {
  useScrollToTopOnMount();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const correo = user?.email ?? null;

  const [palabra, setPalabra] = useState('');
  const [password, setPassword] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bloqueada, setBloqueada] = useState(false);
  // La sesión quedó con un usuario que ya no existe (o es de otra cuenta): solo se ofrece cerrarla en este equipo.
  const [zombi, setZombi] = useState<{ mensaje: string; aviso?: TipoDeAviso } | null>(null);
  // El intento anterior terminó sin saber si se borró: el próximo mensaje de «contraseña incorrecta» lo tiene en cuenta.
  const incierto = useRef(false);
  const enCurso = useRef(false);
  const palabraId = useId();
  const faltaId = useId();
  const pagoEnCursoId = useId();

  // Borrar la cuenta no frena un cobro automático de Mercado Pago: quien pagó (o no se sabe) tiene que decir que ya canceló. Mientras se lee la
  // suscripción el botón queda apagado, pero nadie queda trabado: si la lectura falla o tarda de más, cuenta como «no se sabe».
  const { suscripcion, cargando, refrescar } = useMiSuscripcion();
  const [seCansoDeEsperar, setSeCansoDeEsperar] = useState(false);
  useEffect(() => {
    if (!cargando) return;
    const espera = setTimeout(() => setSeCansoDeEsperar(true), ESPERA_MAXIMA_SUSCRIPCION_MS);
    return () => clearTimeout(espera);
  }, [cargando]);
  const cobro = situacionDeCobro({ suscripcion, cargando: cargando && !seCansoDeEsperar });
  const pideCancelar = pideCancelarSuscripcion(cobro);
  const [cancelada, setCancelada] = useState(false);
  // Con el cobro automático: lo que contestó el servidor al cancelar ACÁ. Si la base ya no tiene un cobro vivo, no se pide además la casilla.
  const [cancelacion, setCancelacion] = useState<ResultadoDeCancelacion | null>(null);
  const [actualizando, setActualizando] = useState(false);
  const automatico = cobro === 'automatico';
  const viendoCobro = cobro === 'cargando';
  const faltaCancelar = pideCancelar && (automatico || (!cancelada && cancelacion === null));
  // Puede haber un pago en curso (abrió Mercado Pago hace menos de una hora y todavía no se registró): se avisa, sin bloquear.
  const pagoEnCurso = suscripcion?.intento_de_pago === true && !automatico;

  async function actualizarCobro() {
    setActualizando(true);
    await refrescar();
    setActualizando(false);
  }

  const listo = correo !== null && confirmacionValida(palabra) && password.length > 0 && !viendoCobro && !faltaCancelar;

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enCurso.current || bloqueada || !listo || correo === null) return;
    enCurso.current = true;
    setTrabajando(true);
    setError(null);

    const resultado = await borrarMiCuenta({ usuarioId: user!.id, correo, password, incierto: incierto.current });

    if (resultado.tipo === 'borrada') {
      // La sesión de este equipo ya está cerrada (y los borradores, borrados). Se vacía la caché de datos y se va a «Ingresar» con
      // el aviso. El guard queda puesto: no hay nada que reintentar.
      queryClient.clear();
      navigate('/ingresar', { replace: true, state: estadoCuentaBorrada() });
      return;
    }
    if (resultado.tipo === 'borrada-sesion-abierta') {
      queryClient.clear();
      setPassword('');
      setZombi({ mensaje: resultado.mensaje, aviso: 'cuenta-borrada' });
      return;
    }
    if (resultado.tipo === 'otra-cuenta') {
      queryClient.clear();
      setPassword('');
      if (resultado.cerrada) {
        // El aviso ya quedó marcado antes del cierre (lo muestra «Ingresar» aunque el SIGNED_OUT se adelante a esta navegación).
        navigate('/ingresar', { replace: true });
        return;
      }
      setZombi({ mensaje: resultado.mensaje });
      return;
    }
    if (resultado.ofrecerCerrar) {
      setPassword('');
      setZombi({ mensaje: resultado.mensaje });
      return;
    }

    // Un cobro automático vivo frenó el borrado: la pantalla estaba desactualizada. Se vuelve a pedir y la tarjeta trae el botón de cancelar.
    if (resultado.mensaje === COBRO_AUTOMATICO_ACTIVO) {
      setCancelacion(null);
      void refrescar();
    }
    incierto.current = resultado.incierto;
    // La contraseña tipeada ya no sirve (hay que escribirla de nuevo): no queda a la vista.
    if (resultado.mensaje === FALTA_CONTRASENA_RECIENTE || resultado.mensaje === SESSION_EXPIRED_MESSAGE) setPassword('');
    if (resultado.definitivo) {
      setBloqueada(true);
      setPassword('');
    }
    setError(resultado.mensaje);
    enCurso.current = false;
    setTrabajando(false);
  }

  if (zombi) return <SesionDeCuentaBorrada mensaje={zombi.mensaje} aviso={zombi.aviso} />;

  return (
    <div className="max-w-xl space-y-6">
      <div className="space-y-1">
        <VolverLink to="/configuracion" destino="a Configuración" />
        <PageHeader title={TITULO_BORRAR_CUENTA} />
      </div>

      <OfflineBanner />

      {pideCancelar || cancelacion !== null ? (
        <CancelarSuscripcionCard
          cancelada={cancelada}
          onChange={setCancelada}
          disabled={trabajando || bloqueada}
          describedBy={faltaCancelar ? faltaId : undefined}
          automatico={
            automatico || cancelacion !== null
              ? {
                  vivo: automatico,
                  cancelacion,
                  hasta: suscripcion ? accesoHasta(suscripcion) : null,
                  onResultado: setCancelacion,
                  onActualizar: () => void actualizarCobro(),
                  actualizando,
                }
              : undefined
          }
        />
      ) : null}

      {pagoEnCurso ? (
        <Card className="border-2 border-primary bg-muted" role="region" aria-labelledby={pagoEnCursoId}>
          <CardHeader>
            <CardTitle id={pagoEnCursoId} className="flex items-start gap-2">
              <Hourglass className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              {BORRAR_PAGO_EN_CURSO_TITULO}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-base">
            <p>{BORRAR_PAGO_EN_CURSO}</p>
            <Link to={RUTA_SUSCRIPCION} className={CLASES_ENLACE_BAJA}>
              {ENLACE_VER_MI_SUSCRIPCION}
            </Link>
          </CardContent>
        </Card>
      ) : null}

      <Card className="border-destructive/50">
        <CardHeader>
          <CardTitle className="flex items-start gap-2 text-destructive-text">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            Esto no se puede deshacer
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="list-disc space-y-2 pl-6 text-base">
            {AVISOS_BORRAR_CUENTA.map((aviso) => (
              <li key={aviso}>{aviso}</li>
            ))}
            <li>{AVISO_PAGO_NO_SE_DEVUELVE}</li>
            {cobro === 'prueba' ? (
              <li>
                {AVISO_SI_YA_PAGASTE_CANCELA} {AVISO_SI_NO_PUEDES}{' '}
                <Link to={RUTA_BAJA} className={CLASES_ENLACE_BAJA}>
                  {ENLACE_PEDIR_LA_BAJA}
                </Link>{' '}
                {TEXTO_ESPERA_LA_RESPUESTA}
              </li>
            ) : null}
          </ul>
        </CardContent>
      </Card>

      <form onSubmit={(evento) => void enviar(evento)} noValidate className="space-y-4" aria-busy={trabajando}>
        <FormError message={error} />
        {correo === null ? <FormError message={SIN_CORREO} /> : null}

        <div className="space-y-1.5">
          <Label htmlFor={palabraId}>{ETIQUETA_PALABRA}</Label>
          <Input
            id={palabraId}
            value={palabra}
            onChange={(evento) => setPalabra(evento.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            disabled={trabajando || bloqueada}
          />
        </div>

        <PasswordInput
          label={ETIQUETA_CONTRASENA}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          disabled={trabajando || bloqueada}
        />

        <Button type="submit" variant="destructive" size="lg" className="h-auto min-h-14 w-full whitespace-normal py-2 text-center" disabled={!listo || trabajando || bloqueada} aria-describedby={viendoCobro || faltaCancelar ? faltaId : undefined}>
          {trabajando ? (
            <>
              <Spinner /> {BORRANDO_CUENTA}
            </>
          ) : (
            <>
              <Trash2 aria-hidden="true" /> {BOTON_BORRAR_PARA_SIEMPRE}
            </>
          )}
        </Button>
        {viendoCobro || faltaCancelar ? (
          <p id={faltaId} className="text-base text-muted-foreground">
            {viendoCobro ? VIENDO_SUSCRIPCION : automatico ? (cancelacion === null ? BORRAR_FALTA_CANCELAR : BORRAR_CONFIRMANDO) : FALTA_CASILLA_CANCELAR}
          </p>
        ) : null}
        <span role="status" aria-live="polite" className="sr-only">
          {trabajando ? BORRANDO_CUENTA : ''}
        </span>
      </form>
    </div>
  );
}
