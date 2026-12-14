import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { MailCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { Spinner } from '@/components/shared/spinner';
import { TurnstileWidget, type TurnstileWidgetHandle } from '@/components/shared/turnstile-widget';
import { supabase } from '@/lib/supabase';
import { TURNSTILE_ENABLED } from '@/lib/turnstile-config';
import { EmailField } from '../components/email-field';
import { PasswordInput } from '../components/password-input';
import { PasswordChecklist } from '../components/password-checklist';
import { PasswordMatchMessage } from '../components/password-match-message';
import { FormError } from '../components/form-error';
import { AceptacionLegal } from '@/features/legal/aceptacion-legal';
import { mapAuthError } from '../auth-errors';
import { isPasswordValid } from '../password';
import { getPasswordMatchState } from '../password-match';
import { usePasswordVisibility } from '../use-password-visibility';

export function RegisterPage() {
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkEmail, setCheckEmail] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaActionRequired, setCaptchaActionRequired] = useState(false);
  const captchaRef = useRef<TurnstileWidgetHandle>(null);
  // Con Turnstile pausado (src/lib/turnstile-config.ts) no se espera ningún
  // token: el botón no exige verificación y no se manda captcha a Supabase.
  const captchaPending = TURNSTILE_ENABLED && !captchaToken;

  // Contraseña NUEVA: se ve de entrada (para revisarla mientras se escribe). Los dos campos comparten la visibilidad.
  const claves = usePasswordVisibility(true);
  const matchState = getPasswordMatchState(password, confirmPassword);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || captchaPending) return;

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

    let failure: unknown = null;
    let hasSession = false;
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/ingresar`,
          captchaToken: captchaToken ?? undefined,
        },
      });
      failure = signUpError;
      hasSession = data.session !== null;
    } catch (thrown) {
      failure = thrown;
    }

    // El token de Turnstile sirve una sola vez: se descarta y se pide uno
    // nuevo después de CADA intento, salga bien o mal (incluido un error de
    // red). Lo tipeado no se toca.
    captchaRef.current?.reset();
    setSubmitting(false);

    if (failure) {
      restoreVisibility();
      setError(mapAuthError(failure));
      return;
    }

    if (hasSession) {
      // Cuenta nueva, sesión inmediata (así está configurado el proyecto
      // hoy: sin confirmación de email). Directo al onboarding.
      navigate('/', { replace: true });
      return;
    }

    // `signUp` no tiró error pero tampoco abrió sesión: es lo que pasa con
    // "Confirm email" ACTIVADO. En ese modo Supabase contesta igual para un
    // email nuevo (manda el mail de confirmación) que para uno ya
    // registrado (no manda nada y no da error), así que la pantalla tiene
    // que servir para los dos casos sin decir cuál es: "revisa tu correo"
    // + la salida para quien ya tenía cuenta. Así no se revela si el
    // email existe.
    //
    // Con "Confirm email" DESACTIVADO (como está hoy) no se llega acá: un
    // email nuevo entra directo con sesión, y uno existente da error
    // (user_already_exists), que mapAuthError traduce a un mensaje
    // neutral. En ese modo la enumeración por registro no se puede cerrar
    // del todo desde el front (un email nuevo entra y uno existente no);
    // la solución de fondo es activar "Confirm email" antes de producción.
    setCheckEmail(true);
  }

  if (checkEmail) {
    return (
      <Card>
        <CardHeader className="items-center space-y-3 text-center">
          <MailCheck className="size-10 text-primary" aria-hidden="true" />
          <CardTitle className="text-2xl">Revisa tu correo</CardTitle>
          <CardDescription>
            Si el correo es nuevo, te enviamos un mensaje para confirmar la cuenta. Ábrelo y toca el enlace. Búscalo en
            Recibidos, Spam o Correo no deseado.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-2 text-center text-base">
          <p className="text-muted-foreground">¿Ya tenías cuenta con ese correo?</p>
          <Link to="/ingresar" className="text-primary underline-offset-4 hover:underline">
            Ingresar
          </Link>
          <Link to="/recuperar-contrasena" className="text-primary underline-offset-4 hover:underline">
            Recuperar la contraseña
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="space-y-1.5 text-center">
        <CardTitle className="text-2xl">Crear cuenta</CardTitle>
        <CardDescription>Con tu correo y una contraseña alcanza para arrancar.</CardDescription>
      </CardHeader>
      <form onSubmit={handleSubmit} noValidate>
        <CardContent className="space-y-4">
          <OfflineBanner />
          <FormError message={error} />
          <EmailField value={email} onChange={setEmail} disabled={submitting} />
          <PasswordInput
            label="Contraseña"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            disabled={submitting}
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
              disabled={submitting}
              visibility={claves}
              success={matchState === 'match'}
            />
            <PasswordMatchMessage state={matchState} />
          </div>
          <TurnstileWidget
            ref={captchaRef}
            onTokenChange={setCaptchaToken}
            onActionRequiredChange={setCaptchaActionRequired}
          />
        </CardContent>
        <CardFooter className="flex flex-col gap-4">
          <AceptacionLegal />
          <Button type="submit" size="lg" className="w-full" disabled={submitting || captchaPending}>
            {submitting ? (
              <>
                <Spinner /> Creando cuenta…
              </>
            ) : captchaActionRequired ? (
              'Completa la verificación'
            ) : captchaPending ? (
              <>
                <Spinner /> Verificando…
              </>
            ) : (
              'Crear cuenta'
            )}
          </Button>
          <p className="text-center text-base text-muted-foreground">
            ¿Ya tienes cuenta?{' '}
            <Link to="/ingresar" className="text-primary underline-offset-4 hover:underline">
              Ingresa aquí
            </Link>
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
