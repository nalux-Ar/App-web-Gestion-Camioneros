import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLAVE_EPOCA, marcaDeEpoca } from './borrador-almacen';
import { barrerBorradores, borrarBorradoresDeOtros, borrarBorradoresDeUsuario, borrarTodosLosBorradores } from './borrador-limpieza';
import { TOLERANCIA_RELOJ_MS, VIGENCIA_BORRADOR_MS, claveDeBorrador } from './borrador-sobre';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const YO = uuid(1);
const OTRA = uuid(8);
const AHORA = 1_800_000_000_000;

/** Claves ajenas al borrador: ninguna limpieza las puede tocar. */
const AJENAS: Record<string, string> = {
  'elan:tour-visto': '{"userId":"x","version":1}',
  'elan:pref-tema': '{"tema":"dark"}',
  'elan:recuperacion-pendiente': '1',
  'elan:borradorX': 'no tiene el prefijo completo',
  'sb-proyecto-auth-token': '{"access_token":"t"}',
  otra: 'cosa',
};

const crudo = (userId: string, cambios: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    userId,
    transportistaId: uuid(2),
    guardadoEn: AHORA - 1000,
    id: uuid(3),
    pestana: uuid(4),
    clave: uuid(5),
    clavesPorCategoria: [],
    intentadas: [],
    datos: { origen: 'Ciudad Norte' },
    ...cambios,
  });

const MIO_VIAJE = claveDeBorrador(YO, 'viaje');
const MIO_GASTO = claveDeBorrador(YO, 'gasto');
const MIO_FUTURO = `elan:borrador:v2:${YO}:viaje`;
const AJENO_VIAJE = claveDeBorrador(OTRA, 'viaje');
const AJENO_GASTO = claveDeBorrador(OTRA, 'gasto');
const AJENO_FUTURO = `elan:borrador:v2:${OTRA}:gasto`;
const SIN_DUENO = 'elan:borrador:roto';

function sembrar() {
  localStorage.setItem(MIO_VIAJE, crudo(YO));
  localStorage.setItem(MIO_GASTO, crudo(YO));
  localStorage.setItem(MIO_FUTURO, 'otro formato');
  localStorage.setItem(AJENO_VIAJE, crudo(OTRA));
  localStorage.setItem(AJENO_GASTO, crudo(OTRA));
  localStorage.setItem(AJENO_FUTURO, 'otro formato');
  localStorage.setItem(SIN_DUENO, 'x');
  for (const [clave, valor] of Object.entries(AJENAS)) localStorage.setItem(clave, valor);
}

const borradores = () =>
  Object.keys(localStorage)
    .filter((clave) => clave.startsWith('elan:borrador:'))
    .sort();

function expectAjenasIntactas() {
  for (const [clave, valor] of Object.entries(AJENAS)) expect(localStorage.getItem(clave)).toBe(valor);
}

const consola = ['log', 'info', 'warn', 'error', 'debug'] as const;

beforeEach(() => {
  localStorage.clear();
  for (const metodo of consola) vi.spyOn(console, metodo);
});

afterEach(() => {
  for (const metodo of consola) expect(console[metodo]).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('borrarTodosLosBorradores', () => {
  it('quita todos, de cualquier persona y versión, y nada más', () => {
    sembrar();
    borrarTodosLosBorradores();
    expect(borradores()).toEqual([]);
    expectAjenasIntactas();
  });

  it('cambia la época aunque no haya nada que borrar (un guardado pendiente no puede crear uno después)', () => {
    const antes = marcaDeEpoca();
    borrarTodosLosBorradores();
    const despues = marcaDeEpoca();
    expect(despues).not.toBe(antes);
    borrarTodosLosBorradores();
    expect(marcaDeEpoca()).not.toBe(despues);
    expect(localStorage.getItem(CLAVE_EPOCA)!.startsWith('|')).toBe(true);
  });

  it('cambia la época ANTES de borrar', () => {
    sembrar();
    const orden: string[] = [];
    const guardar = Storage.prototype.setItem;
    const quitar = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, clave, valor) {
      orden.push(`guarda ${clave}`);
      guardar.call(this, clave, valor);
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, clave) {
      orden.push('borra');
      quitar.call(this, clave);
    });
    borrarTodosLosBorradores();
    expect(orden[0]).toBe(`guarda ${CLAVE_EPOCA}`);
    expect(orden.filter((paso) => paso === 'borra')).toHaveLength(7);
  });

  it('con la cuota llena: borra igual y recién ahí puede dejar la época', () => {
    sembrar();
    const guardar = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, clave, valor) {
      if (borradores().length > 0) throw new DOMException('llena', 'QuotaExceededError');
      guardar.call(this, clave, valor);
    });
    borrarTodosLosBorradores();
    expect(borradores()).toEqual([]);
    expect(localStorage.getItem(CLAVE_EPOCA)).not.toBeNull();
  });

  it('si una entrada no se deja borrar, sigue con las demás', () => {
    sembrar();
    const quitar = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, clave) {
      if (clave === MIO_VIAJE) throw new Error('no');
      quitar.call(this, clave);
    });
    expect(() => borrarTodosLosBorradores()).not.toThrow();
    expect(borradores()).toEqual([MIO_VIAJE]);
  });
});

describe('borrarBorradoresDeOtros', () => {
  it('quita los ajenos (y los que no dicen de quién son) y NUNCA los propios', () => {
    sembrar();
    borrarBorradoresDeOtros(YO);
    expect(borradores()).toEqual([MIO_FUTURO, MIO_GASTO, MIO_VIAJE].sort());
    expectAjenasIntactas();
  });

  it('la época cambia al aparecer una persona nueva y no al volver a verla', () => {
    borrarBorradoresDeOtros(YO);
    const mia = marcaDeEpoca();
    sembrar();
    borrarBorradoresDeOtros(YO);
    borrarBorradoresDeOtros(YO);
    expect(marcaDeEpoca()).toBe(mia);
    expect(borradores()).toEqual([MIO_FUTURO, MIO_GASTO, MIO_VIAJE].sort());
    borrarBorradoresDeOtros(OTRA);
    expect(marcaDeEpoca()).not.toBe(mia);
  });

  it('después de un cierre de sesión, la misma persona estrena época', () => {
    borrarBorradoresDeOtros(YO);
    borrarTodosLosBorradores();
    const sinNadie = marcaDeEpoca();
    borrarBorradoresDeOtros(YO);
    expect(marcaDeEpoca()).not.toBe(sinNadie);
  });

  it('con la época imposible de guardar no la cambia en cada aviso de la misma persona', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('llena', 'QuotaExceededError');
    });
    borrarBorradoresDeOtros(YO);
    const mia = marcaDeEpoca();
    borrarBorradoresDeOtros(YO);
    expect(marcaDeEpoca()).toBe(mia);
  });
});

describe('borrarBorradoresDeUsuario', () => {
  it('quita solo los de esa persona y cambia la época', () => {
    sembrar();
    const antes = marcaDeEpoca();
    borrarBorradoresDeUsuario(YO);
    expect(borradores()).toEqual([AJENO_FUTURO, AJENO_GASTO, AJENO_VIAJE, SIN_DUENO].sort());
    expect(marcaDeEpoca()).not.toBe(antes);
    expectAjenasIntactas();
  });
});

describe('barrerBorradores (arranque)', () => {
  it('quita lo vencido, lo roto y lo de otra versión; conserva lo vigente de cualquiera', () => {
    localStorage.setItem(MIO_VIAJE, crudo(YO));
    localStorage.setItem(AJENO_GASTO, crudo(OTRA, { guardadoEn: AHORA - VIGENCIA_BORRADOR_MS + 1 }));
    localStorage.setItem(MIO_GASTO, crudo(YO, { guardadoEn: AHORA - VIGENCIA_BORRADOR_MS }));
    localStorage.setItem(AJENO_VIAJE, '{');
    localStorage.setItem(MIO_FUTURO, crudo(YO, { v: 2 }));
    localStorage.setItem(AJENO_FUTURO, crudo(OTRA)); // sobre válido bajo una clave de otra versión
    localStorage.setItem(SIN_DUENO, 'x');
    localStorage.setItem(claveDeBorrador(uuid(20), 'viaje'), crudo(YO)); // dice ser de otra persona que su clave
    localStorage.setItem(claveDeBorrador(uuid(21), 'viaje'), crudo(uuid(21), { guardadoEn: AHORA + TOLERANCIA_RELOJ_MS + 1 }));
    localStorage.setItem(claveDeBorrador(uuid(22), 'viaje'), crudo(uuid(22), { clave: 'x' }));
    localStorage.setItem(`elan:borrador:v1:${YO}:cliente`, crudo(YO));
    for (const [clave, valor] of Object.entries(AJENAS)) localStorage.setItem(clave, valor);

    barrerBorradores(AHORA);

    expect(borradores()).toEqual([MIO_VIAJE, AJENO_GASTO].sort());
    expectAjenasIntactas();
  });

  it('conserva lo que quedó apenas adelante de su «ahora» (otra escritura justo después, o el reloj corregido)', () => {
    localStorage.setItem(MIO_VIAJE, crudo(YO, { guardadoEn: AHORA + 5 }));
    localStorage.setItem(AJENO_GASTO, crudo(OTRA, { guardadoEn: AHORA + TOLERANCIA_RELOJ_MS }));
    barrerBorradores(AHORA);
    expect(borradores()).toEqual([MIO_VIAJE, AJENO_GASTO].sort());
  });

  it('no cambia la época (barrer no es un cierre de sesión)', () => {
    sembrar();
    const antes = marcaDeEpoca();
    barrerBorradores(AHORA);
    expect(marcaDeEpoca()).toBe(antes);
  });

  it('sin `ahora` usa el reloj', () => {
    localStorage.setItem(MIO_VIAJE, crudo(YO, { guardadoEn: Date.now() - 1000 }));
    localStorage.setItem(MIO_GASTO, crudo(YO, { guardadoEn: Date.now() - VIGENCIA_BORRADOR_MS - 1000 }));
    barrerBorradores();
    expect(borradores()).toEqual([MIO_VIAJE]);
  });

  it('lo que no se puede leer queda para la próxima', () => {
    sembrar();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('no');
    });
    barrerBorradores(AHORA);
    // Las de formato desconocido se van igual (no hace falta leerlas); las de formato conocido quedan.
    expect(borradores()).toEqual([MIO_VIAJE, MIO_GASTO, AJENO_VIAJE, AJENO_GASTO].sort());
  });
});

describe('sin storage', () => {
  it('ninguna limpieza tira', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    expect(() => {
      barrerBorradores();
      borrarTodosLosBorradores();
      borrarBorradoresDeOtros(YO);
      borrarBorradoresDeUsuario(YO);
    }).not.toThrow();
  });
});
