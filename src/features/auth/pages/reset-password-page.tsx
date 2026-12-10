import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { AlertTriangle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { Spinner } from '@/components/shared/spinner';
import { supabase } from '@/lib/supabase';
import { clearRecoveryPending } from '@/lib/recovery-lock';
import { useAuth } from '../use-auth';
import { PasswordInput } from '../components/password-input';
import { PasswordChecklist } from '../components/password-checklist';
import { PasswordMatchMessage } from '../components/password-match-message';
import { FormError } from '../components/form-error';
import { mapAuthError } from '../auth-errors';
import { isPasswordValid } from '../password';
import { getPasswordMatchState } from '../password-match';
import { usePasswordVisibility } from '../use-password-visibility';

const CANCEL_FAILED_MESSAGE = 'No pudimos cancelar. Revisa tu conexión y prueba de nuevo.';

/**
 * Cierra la sesión de recuperación SOLO en este navegador (`scope: 'local'`) y dice si de verdad quedó cerrada. NUNCA tira.
 * `signOut` con alcance local borra la sesión guardada aunque falle el pedido al servidor (sin señal, error 500); la única vez
 * que devuelve un error SIN borrarla es cuando no se puede cargar la sesión (token vencido y el refresco falla sin señal), o
 * si el storage está roto. Por eso, ante un error o un rechazo no se da nada por hecho: se mira qué quedó con `getSession()`
 * (mismo criterio que `AuthProvider.signOut`). Cerrada = no tiró, no hay error y no hay sesión. Cualquier otra cosa
 * (sesión viva, error al mirar, rechazo) cuenta como «sigue adentro».
 */
async function closeLocalSession(): Promise<boolean> {
  let failed = false;
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    failed = error !== null;
  } catch {
    failed = true;
  }
  if (!failed) return true;

  try {
    const { data, error } = await supabase.auth.getSession();
    return error === null && data.session === null;
  } catch {
    return false;
  }
}

/**
 * `src/lib/process-auth-redirect.ts` procesa el enlace del correo apenas
 * arranca la app (antes de montar cualquier pantalla): canjea el
 * `token_hash` con `verifyOtp` (o el fragmento legado con `setSession`),
 * así que para cuando este componente se monta ya sabemos si hay sesión o
 * no. Sin sesión = enlace vencido, ya usado, o la página se abrió directo
 * sin pasar por el correo (los tres casos muestran el mismo mensaje: no hay
 * forma de distinguirlos de manera útil para quien lo está leyendo).
 */
export function ResetPasswordPage() {
  const { session, status } = useAuth();
  const navigate = useNavigate();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Contraseña NUEVA: se ve de entrada (para revisarla mientras se escribe). Los dos campos comparten la visibilidad.
  const claves = usePasswordVisibility(true);
  const matchState = getPasswordMatchState(password, confirmPassword);

  if (status === 'loading') {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <Spinner className="size-8 text-primary" />
          <p className="text-base text-muted-foreground">Comprobando el enlace…</p>
        </CardContent>
      </Card>
    );
  }

  if (!session) {
    return (
      <Card>
        <CardHeader className="items-center space-y-3 text-center">
          <AlertTriangle className="size-10 text-destructive" aria-hidden="true" />
          <CardTitle className="text-2xl">El enlace venció o ya se usó</CardTitle>
          <CardDescription>Pide un enlace nuevo para elegir tu contraseña.</CardDescription>
          <p className="text-base text-muted-foreground">Si pediste más de un enlace, usa el correo más nuevo.</p>
        </CardHeader>
        <CardFooter className="justify-center">
          <Button asChild size="lg">
            <Link to="/recuperar-contrasena">Pedir un enlace nuevo</Link>
          </Button>
        </CardFooter>
      </Card>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || cancelling) return;

    setError(null);

    if (!isPasswordValid(password)) {
      setError('Completa los requisitos de la contraseña.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    // Los campos vuelven a type="password" ANTES de mandar la contraseña: así el celular puede ofrecer guardarla (mejor esfuerzo).
    // Si falla, se restaura lo que se veía para que pueda corregir y reintentar.
    const restoreVisibility = claves.hideForSubmit();
    setSubmitting(true);

    // `updateUser` normalmente devuelve `{ error }`, pero si algo tira (red cortada, respuesta rota) tampoco puede quedar la
    // pantalla en «Guardando…» para siempre: se captura igual que en «Crear cuenta».
    let failure: unknown = null;
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      failure = updateError;
    } catch (thrown) {
      failure = thrown;
    }
    setSubmitting(false);

    if (failure) {
      restoreVisibility();
      setError(mapAuthError(failure));
      return;
    }

    // Ya eligió la contraseña nueva: la sesión de recuperación deja de
    // estar "pendiente", puede entrar a la app con normalidad.
    clearRecoveryPending();
    navigate('/', { replace: true });
  }

  // Dentro no puede escapar ninguna excepción (`closeLocalSession` nunca tira), así que el `void` de abajo no deja rechazos sin
  // manejar. Solo se termina la recuperación y se vuelve a «Ingresar» si la sesión QUEDÓ cerrada: si no, `/ingresar` rebotaría a
  // la app y la persona quedaría adentro, sin haber elegido contraseña, con una sesión de recuperación viva. En ese caso se
  // avisa, el marcador de recuperación se deja como está y los botones quedan activos para reintentar.
  async function handleCancel() {
    if (submitting || cancelling) return;
    setError(null);
    setCancelling(true);
    const closed = await closeLocalSession();
    setCancelling(false);

    if (!closed) {
      setError(CANCEL_FAILED_MESSAGE);
      return;
    }

    clearRecoveryPending();
    navigate('/ingresar', { replace: true });
  }

  return (
    <Card>
      <CardHeader className="space-y-1.5 text-center">
        <CardTitle className="text-2xl">Elige tu nueva contraseña</CardTitle>
        {/* Se muestra el correo completo, sin enmascarar, a propósito: si
            alguien le manda a la víctima un enlace de recuperación propio,
            la sesión que se abre es la de la cuenta del atacante. Ver de
            qué cuenta es la contraseña que se está por elegir es lo que le
            permite darse cuenta y presionar «Cancelar y volver a ingresar». */}
        <CardDescription>
          {session.user.email ? (
            <>
              Vas a elegir la contraseña de <strong className="break-all">{session.user.email}</strong>. Si no es tu
              cuenta, presiona «Cancelar y volver a ingresar».
            </>
          ) : (
            'Vas a elegir la contraseña de esta cuenta. Si no es tu cuenta, presiona «Cancelar y volver a ingresar».'
          )}
        </CardDescription>
      </CardHeader>
      <form onSubmit={handleSubmit} noValidate>
        {/* Campo de usuario SOLO para el administrador de contraseñas del navegador: así, al guardar la contraseña nueva, sabe
            de qué cuenta es (el correo de la sesión). Fuera de la vista pero NO oculto con display:none (el navegador lo ignoraría);
            de solo lectura, fuera del orden del teclado y escondido del lector de pantalla. Va antes de CardContent para no sumar
            un hueco de `space-y` arriba del primer aviso. */}
        {session.user.email && (
          <input
            type="email"
            name="username"
            autoComplete="username"
            value={session.user.email}
            readOnly
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
          />
        )}
        <CardContent className="space-y-4">
          <OfflineBanner />
          <FormError message={error} />
          <PasswordInput
            label="Contraseña nueva"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            disabled={submitting || cancelling}
            visibility={claves}
            success={matchState === 'match'}
          />
          <PasswordChecklist password={password} />
          <div className="space-y-1.5">
            <PasswordInput
              label="Repite la contraseña"
              value={confirmPassword}
              onChange={setConfirmPassword}
              autoComplete="new-password"
              disabled={submitting || cancelling}
              visibility={claves}
              success={matchState === 'match'}
            />
            <PasswordMatchMessage state={matchState} />
          </div>
        </CardContent>
        {/* 24 px entre «Guardar contraseña» y «Cancelar y volver a ingresar»: un toque errado en el segundo gasta el enlace del
            correo, que sirve una sola vez. */}
        <CardFooter className="flex flex-col gap-6">
          <Button type="submit" size="lg" className="w-full" disabled={submitting || cancelling}>
            {submitting ? (
              <>
                <Spinner /> Guardando…
              </>
            ) : (
              'Guardar contraseña'
            )}
          </Button>
          {/* El rótulo es largo: puede partirse en dos líneas (320 px de ancho con la letra grande) sin cortarse. */}
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-12 w-full whitespace-normal py-2 text-center"
            disabled={submitting || cancelling}
            onClick={() => void handleCancel()}
          >
            {cancelling ? (
              <>
                <Spinner /> Cancelando…
              </>
            ) : (
              'Cancelar y volver a ingresar'
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
