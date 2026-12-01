import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CLAVE_EPOCA,
  eliminarBorrador,
  laEpocaEsDe,
  leerBorrador,
  leerEntrada,
  limpiezasEnEstaPestana,
  marcaDeEpoca,
  marcarEpoca,
  puedeHaberSesionGuardada,
} from './borrador-almacen';
import { leerObjeto, leerTexto } from './borrador-lectores';
import {
  PREFIJO_BORRADOR,
  TOLERANCIA_RELOJ_MS,
  VIGENCIA_BORRADOR_MS,
  claveDeBorrador,
  type DefinicionDeBorrador,
} from './borrador-sobre';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USUARIO = uuid(1);
const CUENTA = uuid(2);
const AHORA = 1_800_000_000_000;
const CLAVE = claveDeBorrador(USUARIO, 'viaje');

const DEFINICION: DefinicionDeBorrador<{ origen: string }> = {
  tipo: 'viaje',
  leerDatos: (crudo) => {
    const origen = leerTexto(leerObjeto(crudo)?.origen, 20);
    return origen === null ? null : { origen };
  },
};

const crudo = (cambios: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    userId: USUARIO,
    transportistaId: CUENTA,
    guardadoEn: AHORA - 1000,
    id: uuid(3),
    pestana: uuid(4),
    clave: uuid(5),
    clavesPorCategoria: [[uuid(10), uuid(6)]],
    intentadas: [uuid(5)],
    datos: { origen: 'Ciudad Norte' },
    ...cambios,
  });

const leer = (cambios: Partial<Parameters<typeof leerBorrador>[0]> = {}) =>
  leerBorrador({ definicion: DEFINICION, userId: USUARIO, transportistaId: CUENTA, ahora: AHORA, ...cambios } as never);

const consola = ['log', 'info', 'warn', 'error', 'debug'] as const;

beforeEach(() => {
  localStorage.clear();
  for (const metodo of consola) vi.spyOn(console, metodo);
});

afterEach(() => {
  // Nada del borrador ni de sus errores va a la consola.
  for (const metodo of consola) expect(console[metodo]).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('leerBorrador', () => {
  it('ofrece el borrador vigente, con sus claves y lo que armó el lector, sin tocar lo guardado', () => {
    const texto = crudo({ datos: { origen: 'Ciudad Norte', sobra: 'x' } });
    localStorage.setItem(CLAVE, texto);
    expect(leer()).toEqual({
      id: uuid(3),
      guardadoEn: AHORA - 1000,
      claves: { unica: uuid(5), porCategoria: new Map([[uuid(10), uuid(6)]]) },
      intentadas: [uuid(5)],
      datos: { origen: 'Ciudad Norte' },
    });
    expect(localStorage.getItem(CLAVE)).toBe(texto);
  });

  it('sin `ahora` usa el reloj', () => {
    localStorage.setItem(CLAVE, crudo({ guardadoEn: Date.now() - 1000 }));
    expect(leer({ ahora: undefined })).not.toBeNull();
    localStorage.setItem(CLAVE, crudo({ guardadoEn: Date.now() - VIGENCIA_BORRADOR_MS - 1 }));
    expect(leer({ ahora: undefined })).toBeNull();
  });

  it('con una hora apenas futura (el reloj se corrigió hacia atrás) se ofrece y no se toca', () => {
    const texto = crudo({ guardadoEn: AHORA + 60_000 });
    localStorage.setItem(CLAVE, texto);
    expect(leer()?.guardadoEn).toBe(AHORA + 60_000);
    expect(localStorage.getItem(CLAVE)).toBe(texto);
  });

  it('sin nada guardado: null', () => {
    expect(leer()).toBeNull();
  });

  it.each([
    ['roto', '{'],
    ['vencido', crudo({ guardadoEn: AHORA - VIGENCIA_BORRADOR_MS })],
    ['con hora futura más allá de la tolerancia', crudo({ guardadoEn: AHORA + TOLERANCIA_RELOJ_MS + 1 })],
    ['de otra versión', crudo({ v: 2 })],
    ['de otro usuario', crudo({ userId: uuid(9) })],
    ['de otra cuenta', crudo({ transportistaId: uuid(9) })],
    ['rechazado por el lector (texto largo: no se recorta)', crudo({ datos: { origen: 'a'.repeat(21) } })],
    ['con una clave que no vale', crudo({ clave: 'x' })],
  ])('un borrador %s no se ofrece y se elimina', (_caso, texto) => {
    localStorage.setItem(CLAVE, texto);
    expect(leer()).toBeNull();
    expect(localStorage.getItem(CLAVE)).toBeNull();
  });

  it.each([
    ['la cuenta vacía (miembro sin cargar)', { transportistaId: '' }],
    ['una cuenta que no es un uuid', { transportistaId: 'cuenta' }],
    ['un usuario que no es un uuid', { userId: 'user-a' }],
  ])('con %s no se ofrece y tampoco se borra', (_caso, cambios) => {
    localStorage.setItem(CLAVE, crudo());
    localStorage.setItem(claveDeBorrador('user-a', 'viaje'), crudo());
    expect(leer(cambios)).toBeNull();
    expect(localStorage.length).toBe(2);
  });

  it('si el lector tira, el borrador se descarta sin que salga el error', () => {
    localStorage.setItem(CLAVE, crudo());
    const definicion: DefinicionDeBorrador<{ origen: string }> = {
      tipo: 'viaje',
      leerDatos: () => {
        throw new Error('Ciudad Norte');
      },
    };
    expect(leer({ definicion })).toBeNull();
    expect(localStorage.getItem(CLAVE)).toBeNull();
  });

  it('no lee el de otro tipo ni el de otra persona', () => {
    localStorage.setItem(claveDeBorrador(USUARIO, 'gasto'), crudo());
    localStorage.setItem(claveDeBorrador(uuid(9), 'viaje'), crudo({ userId: uuid(9) }));
    expect(leer()).toBeNull();
    expect(localStorage.length).toBe(2);
  });

  it('si el storage no deja leer: null y no se borra nada', () => {
    localStorage.setItem(CLAVE, crudo());
    const borrar = vi.spyOn(Storage.prototype, 'removeItem');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    expect(leer()).toBeNull();
    expect(borrar).not.toHaveBeenCalled();
  });

  it('si ni siquiera se puede acceder a localStorage: null, sin tirar', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    expect(leer()).toBeNull();
    expect(leerEntrada(CLAVE)).toEqual({ ok: false });
    expect(() => eliminarBorrador(USUARIO, 'viaje', uuid(3))).not.toThrow();
    expect(() => marcarEpoca(USUARIO)).not.toThrow();
  });
});

describe('eliminarBorrador', () => {
  it('quita solo el borrador con ese id', () => {
    localStorage.setItem(CLAVE, crudo());
    eliminarBorrador(USUARIO, 'viaje', uuid(99));
    expect(localStorage.getItem(CLAVE)).not.toBeNull();
    eliminarBorrador(USUARIO, 'gasto', uuid(3));
    expect(localStorage.getItem(CLAVE)).not.toBeNull();
    eliminarBorrador(USUARIO, 'viaje', uuid(3));
    expect(localStorage.getItem(CLAVE)).toBeNull();
  });

  it('lo quita aunque esté vencido', () => {
    localStorage.setItem(CLAVE, crudo({ guardadoEn: 1 }));
    eliminarBorrador(USUARIO, 'viaje', uuid(3));
    expect(localStorage.getItem(CLAVE)).toBeNull();
  });

  it('no toca algo que no se entiende', () => {
    localStorage.setItem(CLAVE, '{');
    eliminarBorrador(USUARIO, 'viaje', uuid(3));
    expect(localStorage.getItem(CLAVE)).toBe('{');
  });
});

describe('puedeHaberSesionGuardada', () => {
  it('sin nada guardado: no', () => {
    expect(puedeHaberSesionGuardada()).toBe(false);
  });

  it.each(['sb-proyecto-auth-token', 'sb-127-auth-token', 'sb-otro-proyecto-auth-token'])('con %s entre otras claves: sí', (clave) => {
    localStorage.setItem('elan:pref-tema', 'x');
    localStorage.setItem(CLAVE, crudo());
    localStorage.setItem(clave, '{}');
    expect(puedeHaberSesionGuardada()).toBe(true);
  });

  it.each([
    'sb-proyecto-auth-token-code-verifier',
    'sb-proyecto-auth-token-user',
    'otra-sb-proyecto-auth-token',
    'sb--auth-token',
    'sb-auth-token',
    'proyecto-auth-token',
  ])('con solo %s: no', (clave) => {
    localStorage.setItem(clave, '{}');
    expect(puedeHaberSesionGuardada()).toBe(false);
  });

  it('con el storage lleno se sigue sabiendo', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('llena', 'QuotaExceededError');
    });
    expect(puedeHaberSesionGuardada()).toBe(false);
  });

  it('si no se pueden recorrer las claves, no se sabe: sí', () => {
    localStorage.setItem('elan:pref-tema', 'x');
    vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    expect(puedeHaberSesionGuardada()).toBe(true);
  });

  it.each<[string, () => Storage]>([
    [
      'tira al acceder',
      () => {
        throw new DOMException('no', 'SecurityError');
      },
    ],
    ['no existe', () => null as unknown as Storage],
  ])('si localStorage %s, no se sabe: sí', (_caso, acceso) => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(acceso);
    expect(puedeHaberSesionGuardada()).toBe(true);
  });
});

describe('la época', () => {
  it('cuenta las limpiezas de esta pestaña aunque el storage no ande', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    const antes = limpiezasEnEstaPestana();
    marcarEpoca(USUARIO);
    expect(limpiezasEnEstaPestana()).toBe(antes + 1);
    expect(marcaDeEpoca()).toBeNull();
  });

  it('vive fuera del prefijo que se borra', () => {
    expect(CLAVE_EPOCA.startsWith(PREFIJO_BORRADOR)).toBe(false);
  });

  it('cada marca nueva cambia la marca, y dice de quién es', () => {
    const antes = marcaDeEpoca();
    expect(marcarEpoca(USUARIO)).toBe(true);
    const despues = marcaDeEpoca();
    expect(despues).not.toBe(antes);
    expect(localStorage.getItem(CLAVE_EPOCA)!.startsWith(`${USUARIO}|`)).toBe(true);
    expect(laEpocaEsDe(USUARIO)).toBe(true);
    expect(laEpocaEsDe(uuid(9))).toBe(false);
    marcarEpoca(USUARIO);
    expect(marcaDeEpoca()).not.toBe(despues);
  });

  it('si no se puede leer, no hay marca', () => {
    marcarEpoca(USUARIO);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('no');
    });
    expect(marcaDeEpoca()).toBeNull();
  });

  it('un cambio hecho por otra pestaña (solo en el storage) se nota', () => {
    marcarEpoca(USUARIO);
    const antes = marcaDeEpoca();
    localStorage.setItem(CLAVE_EPOCA, `|${uuid(7)}`);
    expect(marcaDeEpoca()).not.toBe(antes);
    expect(laEpocaEsDe(USUARIO)).toBe(false);
  });

  it('sin poder guardarla: igual cambia en esta pestaña, quita la anterior y recuerda de quién es', () => {
    marcarEpoca(uuid(9));
    const antes = marcaDeEpoca();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('llena', 'QuotaExceededError');
    });
    expect(marcarEpoca(USUARIO)).toBe(false);
    expect(localStorage.getItem(CLAVE_EPOCA)).toBeNull();
    expect(marcaDeEpoca()).not.toBe(antes);
    expect(laEpocaEsDe(USUARIO)).toBe(true);
    expect(laEpocaEsDe(uuid(9))).toBe(false);
  });
});
