import { StrictMode, act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { crearEscritorDeBorrador, type EscritorDeBorrador } from './borrador-escritor';
import { leerObjeto, leerTexto } from './borrador-lectores';
import { borrarTodosLosBorradores } from './borrador-limpieza';
import { claveDeBorrador, type DefinicionDeBorrador } from './borrador-sobre';
import { useEscritorDeBorrador } from './use-escritor-borrador';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USUARIO = uuid(1);
const CUENTA = uuid(2);
const CLAVE = claveDeBorrador(USUARIO, 'viaje');

const DEFINICION: DefinicionDeBorrador<{ origen: string }> = {
  tipo: 'viaje',
  leerDatos: (crudo) => {
    const origen = leerTexto(leerObjeto(crudo)?.origen, 50);
    return origen === null ? null : { origen };
  },
};

/** Lo que la prueba maneja del formulario montado. */
const ctl: {
  escribir: (origen: string) => void;
  cambiarAviso: (nombre: string) => void;
  escritor: EscritorDeBorrador<{ origen: string }> | null;
  escritores: Set<unknown>;
  avisos: string[];
} = { escribir: () => {}, cambiarAviso: () => {}, escritor: null, escritores: new Set(), avisos: [] };

function Formulario() {
  const [origen, setOrigen] = useState('');
  const [aviso, setAviso] = useState('primero');
  const escritor = useEscritorDeBorrador({
    definicion: DEFINICION,
    userId: USUARIO,
    transportistaId: CUENTA,
    leerContenido: () => ({ hayAlgo: origen !== '', claves: { unica: uuid(5), porCategoria: new Map() }, datos: { origen } }),
    alPerder: () => ctl.avisos.push(aviso),
  });
  useEffect(() => {
    ctl.escribir = setOrigen;
    ctl.cambiarAviso = setAviso;
    ctl.escritor = escritor;
    ctl.escritores.add(escritor);
  }, [escritor]);
  useEffect(() => {
    escritor.guardarLuego();
  }, [escritor, origen]);
  return null;
}

let root: Root;
let container: HTMLElement;
let montado = false;
let visibilidad: DocumentVisibilityState = 'visible';

async function montar(estricto = false) {
  container = document.createElement('div');
  root = createRoot(container);
  montado = true;
  await act(async () =>
    root.render(
      estricto ? (
        <StrictMode>
          <Formulario />
        </StrictMode>
      ) : (
        <Formulario />
      ),
    ),
  );
}

async function desmontar() {
  montado = false;
  await act(async () => root.unmount());
}

const escribir = (origen: string) => act(async () => ctl.escribir(origen));
const pasar = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const origenGuardado = () => {
  const crudo = localStorage.getItem(CLAVE);
  return crudo === null ? null : (JSON.parse(crudo) as { datos: { origen: string } }).datos.origen;
};
const ocultar = async (estado: DocumentVisibilityState) => {
  visibilidad = estado;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
};
const irse = () => act(async () => void window.dispatchEvent(new Event('pagehide')));

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilidad);
  visibilidad = 'visible';
  localStorage.clear();
  ctl.escritores = new Set();
  ctl.avisos = [];
});

afterEach(async () => {
  if (montado) await desmontar();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useEscritorDeBorrador', () => {
  it('crea un solo escritor y guarda lo del último render', async () => {
    await montar();
    await pasar(500);
    expect(origenGuardado()).toBeNull();
    await escribir('Ciudad');
    await escribir('Ciudad Norte');
    await pasar(500);
    expect(origenGuardado()).toBe('Ciudad Norte');
    expect(ctl.escritores.size).toBe(1);
  });

  it('al ocultarse la página guarda en el acto; al volver a verse, no', async () => {
    await montar();
    await escribir('Ciudad Norte');
    await ocultar('visible');
    expect(origenGuardado()).toBeNull();
    await ocultar('hidden');
    expect(origenGuardado()).toBe('Ciudad Norte');
  });

  it('con pagehide guarda en el acto', async () => {
    await montar();
    await escribir('Puerto Sur');
    await irse();
    expect(origenGuardado()).toBe('Puerto Sur');
  });

  it('al salir de la pantalla guarda lo pendiente y deja de escuchar', async () => {
    await montar();
    await escribir('Puerto Sur');
    const escritor = ctl.escritor!;
    await desmontar();
    expect(origenGuardado()).toBe('Puerto Sur');
    // Salir no lo cierra: un guardado en vuelo todavía puede confirmar.
    expect(escritor.estado()).toBe('activo');
    const flush = vi.spyOn(escritor, 'flush');
    await ocultar('hidden');
    await irse();
    expect(flush).not.toHaveBeenCalled();
    escritor.exito();
    expect(escritor.estado()).toBe('cerrado');
    expect(origenGuardado()).toBeNull();
  });

  it('un éxito que llega con la pantalla cerrada quita el borrador y nada lo recrea', async () => {
    await montar();
    await escribir('Ciudad Norte');
    const escritor = ctl.escritor!;
    await act(async () => void escritor.antesDeEnviar([uuid(5)]));
    await desmontar();
    escritor.exito();
    await pasar(5000);
    await irse();
    expect(origenGuardado()).toBeNull();
  });

  it('después del éxito, ni ocultar, ni pagehide ni salir lo recrean', async () => {
    await montar();
    await escribir('Ciudad Norte');
    await pasar(500);
    await act(async () => ctl.escritor!.exito());
    await escribir('Puerto Sur');
    await ocultar('hidden');
    await irse();
    await pasar(1000);
    await desmontar();
    expect(origenGuardado()).toBeNull();
  });

  it('cierre de sesión con un guardado pendiente: al desmontarse no queda nada', async () => {
    await montar();
    await escribir('Ciudad Norte');
    borrarTodosLosBorradores();
    await desmontar();
    await pasar(1000);
    expect(origenGuardado()).toBeNull();
  });

  it('avisa que lo perdió con la función del último render', async () => {
    await montar();
    await escribir('Ciudad Norte');
    await pasar(500);
    await act(async () => ctl.cambiarAviso('segundo'));
    const otro = crearEscritorDeBorrador({
      definicion: DEFINICION,
      userId: USUARIO,
      transportistaId: CUENTA,
      leerContenido: () => null,
    });
    otro.tomar((JSON.parse(localStorage.getItem(CLAVE)!) as { id: string }).id);
    await escribir('Puerto Sur');
    await pasar(500);
    expect(ctl.avisos).toEqual(['segundo']);
    expect(origenGuardado()).toBe('Ciudad Norte');
  });

  it('con StrictMode (montaje doble) guarda igual', async () => {
    await montar(true);
    await escribir('Ciudad Norte');
    await pasar(500);
    expect(origenGuardado()).toBe('Ciudad Norte');
    await escribir('Puerto Sur');
    await irse();
    expect(origenGuardado()).toBe('Puerto Sur');
    expect(ctl.escritor!.estado()).toBe('activo');
  });
});
