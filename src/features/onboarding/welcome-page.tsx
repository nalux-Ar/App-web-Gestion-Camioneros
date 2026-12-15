import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { Spinner } from '@/components/shared/spinner';
import { supabase } from '@/lib/supabase';
import { useMember } from '@/features/member/use-member';
import { FormError } from '@/features/auth/components/form-error';
import { NETWORK_ERROR_MESSAGE } from '@/features/auth/auth-errors';
import { classifyDataError } from '@/lib/data-errors';
import { MENSAJE_SUSCRIPCION_VENCIDA } from '@/features/suscripcion/suscripcion-textos';

const MAX_NOMBRE_LENGTH = 200;

/**
 * `create_transportista` (SECURITY DEFINER) crea el tenant + el miembro
 * admin en una sola transacción. Códigos de error esperados (ver
 * CONTEXT.md): `23505` = ya tiene transportista (no es un error real acá,
 * solo entramos), `22023` = nombre vacío o demasiado largo, `28000` = sin
 * sesión (no debería pasar detrás de <RequireAuth>, pero por las dudas).
 */
export function WelcomePage() {
  const navigate = useNavigate();
  const { refetch } = useMember();

  const [nombre, setNombre] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = nombre.trim();
  const isValid = trimmed.length >= 1 && trimmed.length <= MAX_NOMBRE_LENGTH;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    if (!isValid) {
      setError('Escribe tu nombre para seguir.');
      return;
    }

    setSubmitting(true);
    setError(null);

    const { error: rpcError } = await supabase.rpc('create_transportista', { p_nombre: trimmed });

    if (!rpcError || rpcError.code === '23505') {
      await refetch();
      navigate('/', { replace: true });
      return;
    }

    setSubmitting(false);

    if (rpcError.code === '28000') {
      navigate('/ingresar', { replace: true });
      return;
    }

    if (rpcError.code === '22023') {
      setError('Escribe un nombre entre 1 y 200 caracteres.');
      return;
    }

    // `rpcError` es un objeto plano de PostgREST (no un Error): la falla de red
    // llega como { message: 'TypeError: Failed to fetch', code: '' }.
    const clase = classifyDataError(rpcError);
    // PT402: la cuenta ya nace «solo para mirar» (su correo ya usó la prueba gratis, migración 021) y la base rechazó el alta. Hoy el
    // alta no se frena por eso, pero si algún día lo hiciera, no se muestra un «Prueba de nuevo» que nunca puede funcionar.
    setError(
      clase === 'network'
        ? NETWORK_ERROR_MESSAGE
        : clase === 'payment'
          ? MENSAJE_SUSCRIPCION_VENCIDA
          : 'No pudimos crear tu cuenta. Prueba de nuevo.',
    );
  }

  return (
    <Card>
      <CardHeader className="space-y-1.5 text-center">
        <CardTitle className="text-2xl">Te damos la bienvenida a Elan</CardTitle>
        <CardDescription>Escribe tu nombre o el de tu empresa. Lo verás arriba, en el saludo.</CardDescription>
      </CardHeader>
      <form onSubmit={handleSubmit} noValidate>
        <CardContent className="space-y-4">
          <OfflineBanner />
          <FormError message={error} />
          <div className="space-y-1.5">
            <Label htmlFor="nombre-transportista">Nombre</Label>
            <Input
              id="nombre-transportista"
              value={nombre}
              onChange={(event) => setNombre(event.target.value)}
              maxLength={MAX_NOMBRE_LENGTH}
              disabled={submitting}
              autoComplete="organization"
              required
            />
          </div>
        </CardContent>
        <CardFooter>
          <Button type="submit" size="lg" className="w-full" disabled={submitting || trimmed.length === 0}>
            {submitting ? (
              <>
                <Spinner /> Creando…
              </>
            ) : (
              'Empezar'
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
