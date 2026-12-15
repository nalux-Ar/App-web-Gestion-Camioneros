import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Moon, RotateCcw, Sun } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OfflineBanner } from '@/components/shared/offline-banner';
import { PageHeader } from '@/components/shared/page-header';
import { Spinner } from '@/components/shared/spinner';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import {
  DEFAULT_ACCENT,
  DEFAULT_THEME,
  applyAccentColor,
  applyTheme,
  hexToHslTriplet,
  isAccentTooCloseToDestructive,
  type ThemeMode,
} from '@/lib/theme';
import { writeCachedThemePreference } from '@/lib/theme-cache';
import { AYUDA_CONFIGURACION } from '@/features/ayuda/ayuda-pantallas';
import { SESSION_EXPIRED_MESSAGE } from '@/features/auth/auth-errors';
import { useAuth } from '@/features/auth/use-auth';
import { CamionesCard } from '@/features/camiones/camiones-card';
import { useMember } from '@/features/member/use-member';
import { TarjetaLegal } from '@/features/legal/tarjeta-legal';
import { ReportarCard } from '@/features/reportar/reportar-card';
import { REPORTAR_VISIBLE } from '@/features/reportar/reportar-config';
import { BorrarCuentaCard } from './borrar-cuenta-card';
import { CerrarSesion } from './cerrar-sesion';
import { TarjetaCuentas } from '@/features/suscripcion/tarjeta-cuentas';
import { NombreCard } from './nombre-card';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

// El color picker dispara un evento por cada frame mientras se arrastra:
// sin debounce, cada arrastre sería decenas de UPDATE a la base.
const SAVE_DEBOUNCE_MS = 500;

export function ConfiguracionPage() {
  const { user } = useAuth();
  const { member, updateLocalPreferences } = useMember();

  const [tema, setTema] = useState<ThemeMode>(member?.tema ?? DEFAULT_THEME);
  const [appliedColor, setAppliedColor] = useState<string>(member?.colorAcento ?? DEFAULT_ACCENT);
  const [hexDraft, setHexDraft] = useState<string>(appliedColor);
  const [hexError, setHexError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const saveTimeoutRef = useRef<number | null>(null);
  const pendingRef = useRef<{ tema: ThemeMode; colorAcento: string } | null>(null);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current !== null) window.clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  const persist = useCallback(
    async (nextTema: ThemeMode, nextColor: string) => {
      if (!user) {
        setSaveState('error');
        setSaveError(SESSION_EXPIRED_MESSAGE);
        return;
      }

      setSaveState('saving');
      setSaveError(null);

      const { error } = await supabase
        .from('miembros')
        .update({ tema: nextTema, color_acento: nextColor })
        .eq('user_id', user.id);

      if (error) {
        setSaveState('error');
        setSaveError('No pudimos guardar el cambio. Prueba de nuevo.');
        return;
      }

      updateLocalPreferences({ tema: nextTema, colorAcento: nextColor });
      writeCachedThemePreference({ tema: nextTema, colorAcento: nextColor });
      setSaveState('saved');
    },
    [user, updateLocalPreferences],
  );

  const scheduleSave = useCallback(
    (nextTema: ThemeMode, nextColor: string) => {
      pendingRef.current = { tema: nextTema, colorAcento: nextColor };
      if (saveTimeoutRef.current !== null) window.clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = window.setTimeout(() => {
        const pending = pendingRef.current;
        if (pending) void persist(pending.tema, pending.colorAcento);
      }, SAVE_DEBOUNCE_MS);
    },
    [persist],
  );

  function handleTemaChange(next: ThemeMode) {
    if (next === tema) return;
    setTema(next);
    applyTheme(next);
    scheduleSave(next, appliedColor);
  }

  function applyValidColor(hex: string) {
    setAppliedColor(hex);
    setHexDraft(hex);
    setHexError(null);
    applyAccentColor(hex);
    scheduleSave(tema, hex);
  }

  function handleHexDraftChange(raw: string) {
    setHexDraft(raw);
    // Tolerar que tipeen el hex sin el "#" (bastante común): se completa
    // antes de validar, nunca cambia qué formato se acepta.
    let normalized = raw.trim();
    if (normalized.length > 0 && !normalized.startsWith('#')) {
      normalized = `#${normalized}`;
    }
    if (!hexToHslTriplet(normalized)) {
      setHexError('Formato inválido. Usa #RRGGBB (6 dígitos, 0-9 y A-F).');
      return;
    }
    applyValidColor(normalized);
  }

  function handleRetry() {
    void persist(tema, appliedColor);
  }

  const accentTooCloseToError = !hexError && isAccentTooCloseToDestructive(appliedColor);

  return (
    <div className="max-w-xl space-y-6">
      <PageHeader title="Configuración" description="Tu cuenta y cómo se ve la app para ti." ayuda={AYUDA_CONFIGURACION} />

      <OfflineBanner />

      {/* Cuenta visible a propósito: un enlace de correo (recuperación,
          confirmación) de otra persona puede abrir una sesión en la cuenta
          de un atacante sin que se note. Mostrar el correo completo, sin
          enmascarar, permite darse cuenta de con qué cuenta se está. */}
      <Card>
        <CardHeader>
          <CardTitle>Tu cuenta</CardTitle>
          <CardDescription>
            Esta es la cuenta con la que iniciaste sesión. Si no es la tuya, cierra sesión.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="break-all text-base font-medium">{user?.email ?? 'No disponible'}</p>
          {/* Antes estaba en el encabezado como «Salir» y cerraba sin preguntar: ahora pide una confirmación. */}
          <CerrarSesion />
        </CardContent>
      </Card>

      <NombreCard />

      {/* El acceso a la pantalla de Camiones (no hay ítem en la barra de abajo). */}
      <CamionesCard />

      {/* Solo para la dueña de la plataforma (`soy_admin_elan()`): el acceso a sus cuentas. Para el resto no dibuja nada. */}
      <TarjetaCuentas />

      <Card>
        <CardHeader>
          <CardTitle>Tema</CardTitle>
          <CardDescription>Oscuro cansa menos la vista de noche o con poca luz.</CardDescription>
        </CardHeader>
        <CardContent>
          {/* Dos botones toggle independientes (aria-pressed), no un
              radiogroup: con solo 2 opciones, un radiogroup "de manual"
              pediría manejo de flechas de teclado para ser correcto del
              todo. Con aria-pressed cada botón es tabulable y anunciable
              por su cuenta, sin JS extra, y el resultado visual es el
              mismo (dos botones grandes con el activo bien marcado). */}
          <div aria-label="Tema" className="grid grid-cols-2 gap-3">
            <button
              type="button"
              aria-pressed={tema === 'dark'}
              onClick={() => handleTemaChange('dark')}
              className={cn(
                'flex min-h-14 items-center justify-center gap-2 rounded-md border-2 px-4 text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                tema === 'dark'
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-input text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )}
            >
              <Moon className="size-5" aria-hidden="true" /> Oscuro
            </button>
            <button
              type="button"
              aria-pressed={tema === 'light'}
              onClick={() => handleTemaChange('light')}
              className={cn(
                'flex min-h-14 items-center justify-center gap-2 rounded-md border-2 px-4 text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                tema === 'light'
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-input text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )}
            >
              <Sun className="size-5" aria-hidden="true" /> Claro
            </button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Color de acento</CardTitle>
          <CardDescription>El color de los botones principales y los detalles de la app.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div
              aria-hidden="true"
              className="h-12 w-12 shrink-0 rounded-md border-2 border-border"
              style={{ backgroundColor: appliedColor }}
            />
            <input
              type="color"
              aria-label="Elegir color de acento"
              value={appliedColor}
              onChange={(event) => applyValidColor(event.target.value)}
              className="h-12 w-16 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1"
            />
            <div className="min-w-32 flex-1 basis-32 space-y-1">
              <Label htmlFor="color-acento-hex" className="sr-only">
                Código de color (hex)
              </Label>
              <Input
                id="color-acento-hex"
                value={hexDraft}
                onChange={(event) => handleHexDraftChange(event.target.value)}
                placeholder="#F59E0B"
                inputMode="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={hexError !== null}
                aria-describedby={hexError ? 'color-acento-hex-error' : undefined}
              />
            </div>
          </div>
          {hexError ? (
            <p id="color-acento-hex-error" role="alert" className="text-base text-destructive-text">
              {hexError}
            </p>
          ) : null}

          {accentTooCloseToError ? (
            <Alert>
              <AlertTriangle aria-hidden="true" />
              <AlertDescription>
                Este color se parece al rojo que usamos para los avisos de error. Los errores igual se van a
                distinguir (siempre llevan ícono, texto y un contorno extra), pero si prefieres más contraste,
                prueba otro tono.
              </AlertDescription>
            </Alert>
          ) : null}

          <Button
            type="button"
            variant="outline"
            onClick={() => applyValidColor(DEFAULT_ACCENT)}
            disabled={appliedColor.toUpperCase() === DEFAULT_ACCENT.toUpperCase()}
          >
            <RotateCcw aria-hidden="true" /> Volver al dorado
          </Button>

          <div aria-live="polite" className="min-h-6 text-base">
            {saveState === 'saving' && (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Spinner className="size-4" /> Guardando…
              </p>
            )}
            {saveState === 'saved' && <p className="text-muted-foreground">Guardado.</p>}
            {saveState === 'error' && (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-destructive-text">{saveError}</p>
                <Button type="button" size="sm" variant="outline" onClick={handleRetry}>
                  Reintentar
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {REPORTAR_VISIBLE ? (
        // Para avisar de un error o algo raro (también hay un atajo en el header).
        <ReportarCard />
      ) : null}

      {/* Privacidad, términos y los botones de arrepentimiento y baja (de lectura: no se desactivan con la cuenta «solo para mirar»). */}
      <TarjetaLegal />

      {/* La zona de peligro, al final. De lectura: siempre disponible, también con la cuenta «solo para mirar». */}
      <BorrarCuentaCard />
    </div>
  );
}
