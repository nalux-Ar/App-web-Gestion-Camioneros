import { supabase } from '@/lib/supabase';

/**
 * Cierra la sesión SOLO en este navegador (`scope: 'local'`) y dice si de verdad quedó cerrada. NUNCA tira.
 *
 * `signOut` con alcance local borra la sesión guardada aunque falle el pedido al servidor (sin señal, error 500); la única vez
 * que devuelve un error SIN borrarla es cuando no se puede cargar la sesión (token vencido y el refresco falla sin señal), o
 * si el storage está roto. Por eso, ante un error o un rechazo no se da nada por hecho: se mira qué quedó con `getSession()`
 * (mismo criterio que `AuthProvider.signOut`). Cerrada = no tiró, no hay error y no hay sesión. Cualquier otra cosa
 * (sesión viva, error al mirar, rechazo) cuenta como «sigue adentro».
 *
 * La usan «Cancelar y volver a ingresar» en Restablecer (`reset-password-page.tsx`) y el cierre de una recuperación
 * abandonada al arrancar la app (`main.tsx`): en los dos casos el marcador de recuperación pendiente solo se borra si esto
 * devuelve `true`.
 */
export async function closeLocalSession(): Promise<boolean> {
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
