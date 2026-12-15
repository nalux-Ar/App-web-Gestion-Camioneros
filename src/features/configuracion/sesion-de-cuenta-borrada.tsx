import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/shared/spinner';
import { FormError } from '@/features/auth/components/form-error';
import {
  estadoCuentaBorrada,
  limpiarSesionDeCuentaBorrada,
  marcarAviso,
  type TipoDeAviso,
} from '@/features/auth/cuenta-borrada-en-transito';
import { closeLocalSession } from '@/lib/close-local-session';
import { BORRADA_SESION_ABIERTA } from './borrar-cuenta';

export const BOTON_CERRAR_EN_ESTE_EQUIPO = 'Cerrar sesión en este equipo';
export const NO_SE_PUDO_CERRAR_AQUI = 'No pudimos cerrar la sesión. Cierra esta pestaña o borra los datos del sitio en tu navegador.';

interface Props {
  /** Qué se le dice a la persona (por defecto: se borró pero la sesión de este equipo sigue abierta). */
  mensaje?: string;
  /** El aviso que se muestra en «Ingresar» al cerrar. Sin esto no se muestra ninguno (cuando no se sabe si la cuenta se borró). */
  aviso?: TipoDeAviso;
}

/**
 * La persona quedó adentro con un usuario que (casi seguro) ya no existe: se borró la cuenta y la sesión de este equipo no se pudo
 * cerrar, o un reintento tras un «no sabemos si se borró» ya no deja entrar con la contraseña. Un solo botón: cierra la sesión SOLO
 * en este equipo y lleva a «Ingresar». Doble toque protegido; si no se puede cerrar, lo dice y se puede volver a intentar.
 */
export function SesionDeCuentaBorrada({ mensaje = BORRADA_SESION_ABIERTA, aviso }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [cerrando, setCerrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enCurso = useRef(false);

  async function cerrar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setCerrando(true);
    setError(null);
    if (aviso) marcarAviso(aviso);
    const cerrada = await closeLocalSession();
    if (cerrada) {
      limpiarSesionDeCuentaBorrada();
      queryClient.clear();
      navigate('/ingresar', { replace: true, state: aviso === 'cuenta-borrada' ? estadoCuentaBorrada() : undefined });
      return; // queda bloqueado: la pantalla se va sola
    }
    setError(NO_SE_PUDO_CERRAR_AQUI);
    enCurso.current = false;
    setCerrando(false);
  }

  return (
    <div className="mx-auto max-w-xl space-y-4 p-4">
      <FormError message={mensaje} />
      {error ? <FormError message={error} /> : null}
      <Button type="button" size="lg" className="w-full" disabled={cerrando} aria-busy={cerrando} onClick={() => void cerrar()}>
        {cerrando ? (
          <>
            <Spinner /> Cerrando…
          </>
        ) : (
          <>
            <LogOut aria-hidden="true" /> {BOTON_CERRAR_EN_ESTE_EQUIPO}
          </>
        )}
      </Button>
    </div>
  );
}
