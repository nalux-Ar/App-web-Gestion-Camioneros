import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';

import { limpiarTourVistoLocal } from '@/features/ayuda/tour-version';
import { puedeHaberSesionGuardada } from '@/features/borrador/borrador-almacen';
import { barrerBorradores, borrarBorradoresDeOtros, borrarTodosLosBorradores } from '@/features/borrador/borrador-limpieza';
import { limpiarUltimaPantalla } from '@/features/reportar/ultima-pantalla';
import { limpiarErroresRecientes } from '@/lib/errores-recientes';
import { supabase } from '@/lib/supabase';
import { DEFAULT_THEME, applyTheme, resetAccentColor } from '@/lib/theme';
import { clearCachedThemePreference } from '@/lib/theme-cache';
import { AuthContext, type AuthContextValue, type AuthStatus, type SignOutResult } from './auth-context';

const SIGN_OUT_FAILED_MESSAGE = 'No pudimos cerrar tu sesión. Revisa tu conexión e inténtalo de nuevo.';

/**
 * Lo que "Reportar un problema" junta en memoria durante la sesión (los errores técnicos recientes y la última pantalla de
 * trabajo) es del usuario que la usó: se vacía en los mismos momentos que la caché de datos.
 *
 * La copia local de la versión del recorrido vista (`elan:tour-visto`) es distinta: vive en localStorage y TIENE que
 * sobrevivir a una recarga (si la base falló sin señal, MemberProvider la reintenta al arrancar). Por eso NO se borra en el
 * ARRANQUE con una sesión que ya existía (la primera resolución, que `syncQueryCache` cuenta como "cambio" porque antes no
 * había nadie): solo en una transición real (a "sin sesión", de un usuario conocido a otro, o el "Cerrar sesión" manual).
 */
function limpiarRegistrosDeLaSesion({ arranqueConSesion = false }: { arranqueConSesion?: boolean } = {}) {
  limpiarErroresRecientes();
  limpiarUltimaPantalla();
  if (arranqueConSesion) return;
  limpiarTourVistoLocal();
}

/**
 * Sesión: `getSession()` inicial + un único listener `onAuthStateChange`
 * para toda la app (nada de listeners duplicados por componente). Vive
 * dentro de <BrowserRouter> porque necesita `useNavigate` para el logout
 * y para el evento `PASSWORD_RECOVERY`. Ojo: el enlace de recuperación del
 * correo se canjea al arrancar (src/lib/process-auth-redirect.ts), ANTES
 * de montar este provider, así que ese evento normalmente ya pasó cuando
 * se suscribe el listener; quien mantiene al usuario en
 * `/restablecer-contrasena` es RecoveryGuard (src/app/guards.tsx). El
 * manejo del evento queda como red de seguridad por si otro flujo lo
 * dispara con la app ya montada.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Último usuario que vio este provider: `undefined` = todavía ninguno,
  // `null` = sin sesión, string = id del usuario. Es un ref y no estado
  // porque solo lo lee el listener de abajo y no debe provocar renders.
  const lastUserIdRef = useRef<string | null | undefined>(undefined);
  // ¿Ya se resolvió el primer `getSession()`? El efecto de abajo vuelve a correr al cambiar de ruta (cambia
  // `navigate`) y solo el primero es «el arranque».
  const arranqueResueltoRef = useRef(false);

  // Borradores de formularios: al arrancar se barren los vencidos o inservibles. Cuándo se borran los demás está
  // abajo, APARTE de `limpiarRegistrosDeLaSesion`: esa corre ante cualquier "sin sesión", incluido un corte de señal
  // con el token vencido, y ahí lo escrito no se puede perder.
  useEffect(() => {
    barrerBorradores();
  }, []);

  useEffect(() => {
    let active = true;

    /**
     * SEGURIDAD: la caché de datos (TanStack Query) es del usuario que la
     * llenó. Se vacía TODA (`clear()`, no solo invalidar) en cualquier
     * transición a "sin sesión" y cada vez que cambia el usuario:
     *  - logout manual, sesión vencida (refresh token inválido) y logout
     *    hecho desde otra pestaña: todos llegan acá como sesión `null`;
     *  - otra pestaña inicia sesión con otra cuenta: llega un usuario
     *    distinto del anterior, sin pasar por `null`.
     * Un dispositivo compartido nunca debe mostrar lo del usuario anterior.
     * Se compara el id del usuario, no el evento: supabase-js re-emite
     * `SIGNED_IN` (p.ej. al volver a la pestaña) con el MISMO usuario, y ahí
     * vaciar la caché solo haría perder datos y forzar pedidos de más.
     * Es síncrono y no llama a Supabase, así que es seguro dentro del
     * callback de `onAuthStateChange`.
     */
    function syncQueryCache(nextSession: Session | null) {
      const nextUserId = nextSession?.user.id ?? null;
      const userChanged = nextUserId !== lastUserIdRef.current;
      // Arranque (recarga, pestaña nueva) con una sesión que ya estaba: no es un cambio de usuario real.
      const arranqueConSesion = lastUserIdRef.current === undefined && nextUserId !== null;
      lastUserIdRef.current = nextUserId;
      if (nextUserId === null || userChanged) {
        queryClient.clear();
        limpiarRegistrosDeLaSesion({ arranqueConSesion });
      }
    }

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (data.session) {
        borrarBorradoresDeOtros(data.session.user.id);
      } else if (
        !arranqueResueltoRef.current &&
        error === null &&
        typeof lastUserIdRef.current !== 'string' &&
        !puedeHaberSesionGuardada()
      ) {
        // Arranque SIN sesión confirmado. La sesión puede seguir guardada con error (sin señal y con el token vencido)
        // y también sin él (storage lleno: auth-js trabaja en memoria y no la lee).
        borrarTodosLosBorradores();
      }
      arranqueResueltoRef.current = true;
      syncQueryCache(data.session);
      setSession(data.session);
      setStatus('ready');
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      // Solo `SIGNED_OUT` es un cierre de verdad: `INITIAL_SESSION` llega vacío también cuando falló la señal.
      if (event === 'SIGNED_OUT') borrarTodosLosBorradores();
      else if (nextSession) borrarBorradoresDeOtros(nextSession.user.id);
      syncQueryCache(nextSession);
      setSession(nextSession);
      setStatus('ready');

      if (event === 'PASSWORD_RECOVERY') {
        navigate('/restablecer-contrasena', { replace: true });
      }

      if (!nextSession) {
        // Cualquier transición a "sin sesión" limpia las preferencias
        // visuales de la sesión anterior: no solo cuando se toca "Cerrar sesión"
        // a mano, también un logout automático (refresh token vencido,
        // usuario borrado, "cerrar sesión" hecho desde otra pestaña). Un
        // dispositivo compartido no debería seguir mostrando el tema/
        // acento de alguien cuya sesión ya terminó por su cuenta. El
        // estado del miembro (nombre del transportista, rol, etc.) se
        // limpia solo: MemberProvider reacciona a que `user` pasó a null.
        resetAccentColor();
        applyTheme(DEFAULT_THEME);
        clearCachedThemePreference();
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [navigate, queryClient]);

  const signOut = useCallback(async (): Promise<SignOutResult> => {
    let failed = false;
    try {
      const { error } = await supabase.auth.signOut();
      failed = error !== null;
    } catch {
      failed = true;
    }

    if (failed) {
      // `signOut` puede fallar y aun así haber borrado la sesión local (si
      // falla la llamada al servidor, auth-js igual la quita), o fallar ANTES
      // de borrarla (storage roto). Se mira qué quedó: si la sesión sigue
      // viva, navegar a /ingresar sería mentira (RequireGuest rebotaría a "/")
      // y el usuario creería que salió. Mejor avisar y no navegar.
      let stillSignedIn = true;
      try {
        const { data, error } = await supabase.auth.getSession();
        stillSignedIn = error !== null || data.session !== null;
      } catch {
        // No se puede confirmar: se asume que sigue adentro.
      }
      if (stillSignedIn) return { ok: false, message: SIGN_OUT_FAILED_MESSAGE };
    }

    // La limpieza de tema/acento y de la caché de datos corre en
    // `onAuthStateChange` de arriba (dispara con CUALQUIER sesión->null, no
    // solo esta). Acá se vuelve a vaciar la caché de datos por las dudas,
    // porque es el logout manual y lo más delicado: si el evento no llegara,
    // igual no queda nada del usuario que se va. Vaciar dos veces es gratis.
    queryClient.clear();
    limpiarRegistrosDeLaSesion();
    borrarTodosLosBorradores();
    navigate('/ingresar', { replace: true });
    return { ok: true };
  }, [navigate, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({ session, user: session?.user ?? null, status, signOut }),
    [session, status, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
