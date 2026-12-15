import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Outlet } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El router REAL con pantallas de mentira (cada una dibuja un cartel con su nombre y cuenta cuántas veces se montó): lo que se prueba
// es QUÉ rutas envuelve `SoloSiPuedeCargar` y que, con la cuenta «solo para mirar», la pantalla ni se monta.
const h = vi.hoisted(() => ({ soloLectura: false, montadas: [] as string[] }));

vi.mock('@/app/pantallas', async () => {
  const React = await import('react');
  const hacer = (nombre: string) => {
    function Pantalla(props: { modo?: string }) {
      React.useEffect(() => {
        h.montadas.push(nombre + (props.modo ? `:${props.modo}` : ''));
      }, [props.modo]);
      return React.createElement('p', { 'data-pantalla': nombre }, `pantalla ${nombre}`);
    }
    return Pantalla;
  };
  const nombres = [
    'CamionesPage', 'CamionFormPage', 'ArrepentimientoPage', 'BajaPage', 'BorrarCuentaPage', 'ClienteDetallePage', 'ClienteFormPage',
    'ClientesPage', 'ConfiguracionPage', 'CuentasPage', 'DevolucionFormPage', 'ForgotPasswordPage', 'GastoFormPage', 'GastosPage',
    'InicioPage', 'LoginPage', 'QuitarGastosPage', 'RegisterPage', 'PrivacidadPage', 'ReportarPage', 'ResetPasswordPage', 'ResumenPage',
    'SumarAViajePage', 'SumarGastosPage', 'SuscripcionPage', 'TerminosPage', 'ViajeDetallePage', 'ViajeFormPage', 'ViajesPage', 'WelcomePage',
  ];
  return Object.fromEntries(nombres.map((n) => [n, hacer(n)]));
});

vi.mock('@/app/guards', () => {
  const pasa = ({ children }: { children: ReactNode }) => children;
  return { RecoveryGuard: pasa, RequireAuth: pasa, RequireGuest: pasa, RequireMember: pasa, RequireNoMember: pasa };
});
vi.mock('@/features/auth/components/auth-shell', () => ({ AuthShell: () => <Outlet /> }));
vi.mock('@/features/legal/legal-shell', () => ({ LegalShell: () => <Outlet /> }));
vi.mock('@/features/layout/app-shell', async () => {
  const { SoloLecturaContext } = await import('@/features/suscripcion/solo-lectura');
  return {
    AppShell: () => (
      <SoloLecturaContext.Provider value={h.soloLectura}>
        <Outlet />
      </SoloLecturaContext.Provider>
    ),
  };
});

import { AppRouter } from '@/app/router';

const ID = 'b0000000-0000-4000-8000-000000000001';
const DEV = 'f0000000-0000-4000-8000-000000000001';

// Las 10 rutas que SOLO sirven para cargar o cambiar: con solo lectura, panel «Solo para mirar» y la pantalla no se monta.
const RUTAS_DE_CARGA: Array<[string, string]> = [
  ['/viajes/nuevo', 'ViajeFormPage'],
  [`/viajes/${ID}/editar`, 'ViajeFormPage'],
  [`/viajes/${ID}/sumar-gastos`, 'SumarGastosPage'],
  [`/viajes/${ID}/quitar-gastos`, 'QuitarGastosPage'],
  [`/viajes/${ID}/devoluciones/nueva`, 'DevolucionFormPage'],
  ['/gastos/nuevo', 'GastoFormPage'],
  ['/gastos/sumar-a-viaje', 'SumarAViajePage'],
  ['/clientes/nuevo', 'ClienteFormPage'],
  [`/clientes/${ID}/editar`, 'ClienteFormPage'],
  ['/camiones/nuevo', 'CamionFormPage'],
];

// Se siguen abriendo (son la única forma de VER el registro) y pasan a modo lectura dentro de la pantalla.
const RUTAS_DE_LECTURA: Array<[string, string]> = [
  [`/gastos/${ID}/editar`, 'GastoFormPage'],
  [`/camiones/${ID}/editar`, 'CamionFormPage'],
  [`/viajes/${ID}/devoluciones/${DEV}/editar`, 'DevolucionFormPage'],
];

// Lo que NO se apaga a propósito.
const RUTAS_ABIERTAS: Array<[string, string]> = [
  ['/', 'InicioPage'],
  ['/viajes', 'ViajesPage'],
  [`/viajes/${ID}`, 'ViajeDetallePage'],
  ['/gastos', 'GastosPage'],
  ['/clientes', 'ClientesPage'],
  [`/clientes/${ID}`, 'ClienteDetallePage'],
  ['/camiones', 'CamionesPage'],
  ['/resumen', 'ResumenPage'],
  ['/configuracion', 'ConfiguracionPage'],
  ['/configuracion/borrar-cuenta', 'BorrarCuentaPage'],
  ['/suscripcion', 'SuscripcionPage'],
  ['/cuentas', 'CuentasPage'],
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.soloLectura = false;
  h.montadas.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function abrir(ruta: string, ahora: boolean) {
  h.soloLectura = ahora;
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[ruta]}>
        <AppRouter />
      </MemoryRouter>,
    );
  });
}

const panel = () => container.querySelector('[data-solo-lectura-panel]');
const pantalla = (nombre: string) => container.querySelector(`[data-pantalla="${nombre}"]`);

describe('SoloSiPuedeCargar en el router', () => {
  it.each(RUTAS_DE_CARGA)('%s con solo lectura: panel «Solo para mirar» y la pantalla ni se monta', async (ruta, nombre) => {
    await abrir(ruta, true);
    expect(panel()).not.toBeNull();
    expect(panel()?.textContent).toContain('Solo para mirar');
    expect(pantalla(nombre)).toBeNull();
    expect(h.montadas).toEqual([]);
    const enlaces = Array.from(panel()!.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(enlaces).toEqual([['Volver a Inicio', '/']]);
  });

  it.each(RUTAS_DE_CARGA)('%s sin solo lectura: la pantalla de siempre, sin panel', async (ruta, nombre) => {
    await abrir(ruta, false);
    expect(panel()).toBeNull();
    expect(pantalla(nombre)).not.toBeNull();
  });

  it.each(RUTAS_DE_LECTURA)('%s con solo lectura: la pantalla se monta (ella misma pasa a modo lectura), sin panel', async (ruta, nombre) => {
    await abrir(ruta, true);
    expect(panel()).toBeNull();
    expect(pantalla(nombre)).not.toBeNull();
  });

  it.each(RUTAS_ABIERTAS)('%s con solo lectura: sigue abierta, sin panel', async (ruta, nombre) => {
    await abrir(ruta, true);
    expect(panel()).toBeNull();
    expect(pantalla(nombre)).not.toBeNull();
  });

});
