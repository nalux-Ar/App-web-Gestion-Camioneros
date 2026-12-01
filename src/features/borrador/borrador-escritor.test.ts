import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLAVE_EPOCA, eliminarBorrador, leerBorrador } from './borrador-almacen';
import {
  DEMORA_GUARDADO_MS,
  crearEscritorDeBorrador,
  type ContenidoDelBorrador,
  type EscritorDeBorrador,
} from './borrador-escritor';
import { leerFechaOVacia, leerObjeto, leerTexto } from './borrador-lectores';
import { barrerBorradores, borrarBorradoresDeOtros, borrarBorradoresDeUsuario, borrarTodosLosBorradores } from './borrador-limpieza';
import { MAX_CARACTERES_BORRADOR, VIGENCIA_BORRADOR_MS, claveDeBorrador, type DefinicionDeBorrador } from './borrador-sobre';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USUARIO = uuid(1);
const CUENTA = uuid(2);
const REF = uuid(5);
const REF_CAT = uuid(6);
const CATEGORIA = uuid(10);
const CLAVE = claveDeBorrador(USUARIO, 'viaje');
const INICIO = new Date('2026-11-30T10:00:00Z').getTime();

interface Datos {
  origen: string;
  destino: string;
  fecha: string;
}

const DEFINICION: DefinicionDeBorrador<Datos> = {
  tipo: 'viaje',
  leerDatos: (crudo) => {
    const objeto = leerObjeto(crudo);
    if (objeto === null) return null;
    const origen = leerTexto(objeto.origen, 50);
    const destino = leerTexto(objeto.destino, 50);
    const fecha = leerFechaOVacia(objeto.fecha);
    return origen === null || destino === null || fecha === null ? null : { origen, destino, fecha };
  },
};

/** Un formulario de mentira: lo que «tiene escrito» y el escritor que lo guarda. */
function formulario(cambios: Partial<ContenidoDelBorrador<Datos>> = {}) {
  const form: { contenido: ContenidoDelBorrador<Datos> | null; perdidas: number; escritor: EscritorDeBorrador<Datos> } = {
    contenido: {
      hayAlgo: true,
      claves: { unica: REF, porCategoria: new Map() },
      datos: { origen: 'Ciudad Norte', destino: '', fecha: '2026-11-30' },
      ...cambios,
    },
    perdidas: 0,
    escritor: undefined as never,
  };
  form.escritor = crearEscritorDeBorrador({
    definicion: DEFINICION,
    userId: USUARIO,
    transportistaId: CUENTA,
    leerContenido: () => form.contenido,
    alPerder: () => {
      form.perdidas += 1;
    },
  });
  return form;
}

type Formulario = ReturnType<typeof formulario>;

function escribir(form: Formulario, datos: Partial<Datos>) {
  form.contenido = { ...form.contenido!, hayAlgo: true, datos: { ...form.contenido!.datos, ...datos } };
  form.escritor.guardarLuego();
}

function guardarYa(form: Formulario, datos: Partial<Datos> = {}) {
  escribir(form, datos);
  form.escritor.flush();
}

function vaciar(form: Formulario) {
  form.contenido = { ...form.contenido!, hayAlgo: false, datos: { origen: '', destino: '', fecha: '' } };
  form.escritor.guardarLuego();
  form.escritor.flush();
}

const crudo = () => localStorage.getItem(CLAVE);
const guardado = () => JSON.parse(crudo()!) as Record<string, unknown> & { datos: Datos; intentadas: string[] };
const ofrecido = () => leerBorrador({ definicion: DEFINICION, userId: USUARIO, transportistaId: CUENTA });
const pasar = (ms: number) => vi.advanceTimersByTime(ms);

/** Hace fallar las escrituras del borrador (no las de la época), como una cuota llena. */
function cuotaLlena() {
  const guardar = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, clave, valor) {
    if (clave === CLAVE) throw new DOMException('llena', 'QuotaExceededError');
    guardar.call(this, clave, valor);
  });
}

/** Ejecuta `enElMedio` justo después de la próxima escritura del borrador (como si otra pestaña actuara en el medio). */
function trasLaProximaEscritura(enElMedio: () => void) {
  const guardar = Storage.prototype.setItem;
  let hecho = false;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, clave, valor) {
    guardar.call(this, clave, valor);
    if (clave === CLAVE && !hecho) {
      hecho = true;
      enElMedio();
    }
  });
}

const consola = ['log', 'info', 'warn', 'error', 'debug'] as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(INICIO);
  localStorage.clear();
  for (const metodo of consola) vi.spyOn(console, metodo);
});

afterEach(() => {
  for (const metodo of consola) expect(console[metodo]).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('guardado diferido', () => {
  it('guarda a los 500 ms, no antes, con el sobre completo', () => {
    const form = formulario();
    form.escritor.guardarLuego();
    pasar(DEMORA_GUARDADO_MS - 1);
    expect(crudo()).toBeNull();
    pasar(1);
    expect(DEMORA_GUARDADO_MS).toBe(500);
    expect(guardado()).toEqual({
      v: 1,
      userId: USUARIO,
      transportistaId: CUENTA,
      guardadoEn: INICIO + 500,
      id: expect.any(String),
      pestana: expect.any(String),
      clave: REF,
      clavesPorCategoria: [],
      intentadas: [],
      datos: { origen: 'Ciudad Norte', destino: '', fecha: '2026-11-30' },
    });
    expect(ofrecido()!.datos.origen).toBe('Ciudad Norte');
    expect(form.escritor.estado()).toBe('activo');
  });

  it('escribiendo sin parar igual guarda a los 500 ms del primer cambio, con lo último', () => {
    const form = formulario();
    escribir(form, { origen: 'C' });
    pasar(200);
    escribir(form, { origen: 'Ci' });
    pasar(200);
    escribir(form, { origen: 'Ciu' });
    pasar(100);
    expect(guardado().datos.origen).toBe('Ciu');
    // Y lo que sigue vuelve a programarse.
    escribir(form, { origen: 'Ciud' });
    pasar(500);
    expect(guardado().datos.origen).toBe('Ciud');
  });

  it('pide el contenido en el momento de escribir: van las claves vigentes', () => {
    const form = formulario();
    form.escritor.guardarLuego();
    form.contenido = { ...form.contenido!, claves: { unica: uuid(70), porCategoria: new Map([[CATEGORIA, REF_CAT]]) } };
    pasar(500);
    expect(guardado().clave).toBe(uuid(70));
    expect(guardado().clavesPorCategoria).toEqual([[CATEGORIA, REF_CAT]]);
    expect(ofrecido()!.claves.porCategoria).toEqual(new Map([[CATEGORIA, REF_CAT]]));
  });

  it('sin nada escrito no crea un borrador', () => {
    const form = formulario({ hayAlgo: false });
    form.escritor.guardarLuego();
    pasar(1000);
    expect(crudo()).toBeNull();
  });

  it('si la persona borra todo, el borrador se quita; si vuelve a escribir, se crea otro', () => {
    const form = formulario();
    guardarYa(form);
    const primero = guardado().id;
    vaciar(form);
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('activo');
    guardarYa(form, { origen: 'Puerto Sur' });
    expect(guardado().datos.origen).toBe('Puerto Sur');
    expect(guardado().id).not.toBe(primero);
    expect(form.perdidas).toBe(0);
  });

  it('el mismo borrador conserva su id entre cambios', () => {
    const form = formulario();
    guardarYa(form);
    const { id, pestana } = guardado();
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado()).toMatchObject({ id, pestana });
  });

  it('sin cambios reales no reescribe ni renueva la hora (tampoco si cambia el orden de los campos)', () => {
    const form = formulario();
    guardarYa(form);
    const antes = crudo();
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    pasar(60_000);
    guardarYa(form);
    const { origen, destino, fecha } = form.contenido!.datos;
    form.contenido = { ...form.contenido!, datos: { fecha, destino, origen } };
    form.escritor.guardarLuego();
    form.escritor.flush();
    expect(guardar).not.toHaveBeenCalled();
    expect(crudo()).toBe(antes);
  });

  it('un cambio real renueva la hora', () => {
    const form = formulario();
    guardarYa(form);
    pasar(60_000);
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado().guardadoEn).toBe(INICIO + 60_000);
  });

  it('flush guarda lo pendiente en el acto; sin pendientes no hace nada', () => {
    const form = formulario();
    form.escritor.flush();
    expect(crudo()).toBeNull();
    form.escritor.guardarLuego();
    form.escritor.flush();
    expect(crudo()).not.toBeNull();
    const pedir = vi.fn(() => form.contenido);
    const otro = crearEscritorDeBorrador({ definicion: DEFINICION, userId: USUARIO, transportistaId: CUENTA, leerContenido: pedir });
    otro.flush();
    expect(pedir).not.toHaveBeenCalled();
  });

  it('flush cancela el temporizador: no queda una segunda escritura colgada', () => {
    const form = formulario();
    form.escritor.guardarLuego();
    form.escritor.flush();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('con el formulario sin poder dar el contenido no toca nada y queda pendiente', () => {
    const form = formulario();
    guardarYa(form);
    const antes = crudo();
    const contenido = form.contenido!;
    form.contenido = null;
    form.escritor.guardarLuego();
    form.escritor.flush();
    expect(crudo()).toBe(antes);
    form.contenido = { ...contenido, datos: { ...contenido.datos, destino: 'Puerto Sur' } };
    form.escritor.flush();
    expect(guardado().datos.destino).toBe('Puerto Sur');
  });

  it('si pedir el contenido tira, no pasa nada', () => {
    const escritor = crearEscritorDeBorrador({
      definicion: DEFINICION,
      userId: USUARIO,
      transportistaId: CUENTA,
      leerContenido: () => {
        throw new Error('Ciudad Norte');
      },
    });
    escritor.guardarLuego();
    expect(() => pasar(500)).not.toThrow();
    expect(crudo()).toBeNull();
    expect(escritor.estado()).toBe('activo');
  });

  it('con la cuota llena queda la versión anterior y se reintenta en el próximo flush', () => {
    const form = formulario();
    guardarYa(form);
    const cuota = cuotaLlena();
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado().datos.destino).toBe('');
    expect(form.escritor.estado()).toBe('activo');
    cuota.mockRestore();
    form.escritor.flush();
    expect(guardado().datos.destino).toBe('Puerto Sur');
    expect(form.perdidas).toBe(0);
  });

  it.each<[string, Partial<Datos> & Record<string, unknown>]>([
    ['el lector rechazaría (texto largo)', { destino: 'a'.repeat(51) }],
    ['no es JSON (un Map)', { extra: new Map([['a', 1]]) }],
    ['pasa del tope de tamaño', { extra: 'a'.repeat(MAX_CARACTERES_BORRADOR) }],
  ])('lo que %s no reemplaza a la versión anterior', (_caso, datos) => {
    const form = formulario();
    guardarYa(form);
    const antes = crudo();
    guardarYa(form, datos);
    expect(crudo()).toBe(antes);
    expect(form.escritor.estado()).toBe('activo');
  });

  it('con un userId que no es un uuid nunca guarda', () => {
    const escritor = crearEscritorDeBorrador({
      definicion: DEFINICION,
      userId: 'user-a',
      transportistaId: CUENTA,
      leerContenido: () => formulario().contenido,
    });
    escritor.guardarLuego();
    pasar(500);
    expect(localStorage.getItem(claveDeBorrador('user-a', 'viaje'))).toBeNull();
  });
});

describe('antes de enviar', () => {
  it('escribe en el acto, anota las claves y cancela lo diferido', () => {
    const form = formulario();
    form.escritor.guardarLuego();
    expect(form.escritor.antesDeEnviar([REF])).toBe('anotado');
    expect(guardado().intentadas).toEqual([REF]);
    expect(vi.getTimerCount()).toBe(0);
    expect(form.escritor.intentadas()).toEqual([REF]);
    expect(ofrecido()!.intentadas).toEqual([REF]);
  });

  it('las intentadas se acumulan y siguen en las escrituras de después', () => {
    const form = formulario();
    form.escritor.antesDeEnviar([REF]);
    form.escritor.antesDeEnviar([REF_CAT, uuid(7)]);
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado().intentadas).toEqual([REF, REF_CAT, uuid(7)]);
  });

  it('el mismo intento repetido no renueva la hora', () => {
    const form = formulario();
    form.escritor.antesDeEnviar([REF]);
    const antes = crudo();
    pasar(60_000);
    expect(form.escritor.antesDeEnviar([REF])).toBe('anotado');
    expect(crudo()).toBe(antes);
  });

  it('un borrador con intento no se quita por quedar vacío', () => {
    const form = formulario();
    form.escritor.antesDeEnviar([REF]);
    vaciar(form);
    expect(guardado().datos).toEqual({ origen: '', destino: '', fecha: '' });
    expect(guardado().intentadas).toEqual([REF]);
  });

  it('escribe aunque el formulario diga que no hay nada', () => {
    const form = formulario({ hayAlgo: false });
    expect(form.escritor.antesDeEnviar([REF])).toBe('anotado');
    expect(guardado().intentadas).toEqual([REF]);
  });

  it('si no puede escribir, elimina el borrador y queda cerrado: nada lo recrea', () => {
    const form = formulario();
    guardarYa(form);
    const cuota = cuotaLlena();
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
    cuota.mockRestore();
    guardarYa(form, { destino: 'Puerto Sur' });
    pasar(1000);
    expect(crudo()).toBeNull();
    expect(form.escritor.antesDeEnviar([REF_CAT])).toBe('sin-borrador');
    expect(crudo()).toBeNull();
    // Aunque no se haya podido guardar, el escritor recuerda lo que se intentó.
    expect(form.escritor.intentadas()).toEqual([REF, REF_CAT]);
  });

  it('sin borrador previo y con la cuota llena: sin-borrador', () => {
    const form = formulario();
    cuotaLlena();
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    expect(form.escritor.estado()).toBe('cerrado');
  });

  it.each([
    ['sin claves', []],
    ['con una clave que no vale', ['x']],
  ])('%s: no queda un borrador que no diga lo intentado', (_caso, claves) => {
    const form = formulario();
    guardarYa(form);
    expect(form.escritor.antesDeEnviar(claves)).toBe('sin-borrador');
    expect(crudo()).toBeNull();
  });

  it('con datos que no se pueden guardar o sin contenido: sin-borrador', () => {
    const form = formulario();
    guardarYa(form);
    form.contenido = null;
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    expect(crudo()).toBeNull();

    const otro = formulario();
    guardarYa(otro);
    otro.contenido = { ...otro.contenido!, datos: { ...otro.contenido!.datos, destino: 'a'.repeat(51) } };
    expect(otro.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    expect(crudo()).toBeNull();
  });
});

describe('reintentar el envío después de quedar sin borrador', () => {
  /** Un escritor al que no se le dejó anotar el intento (la cuota se libera después). */
  function sinBorrador() {
    const form = formulario();
    guardarYa(form);
    const cuota = cuotaLlena();
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    cuota.mockRestore();
    return form;
  }

  it.each<[string, () => Formulario]>([
    ['la cuota llena', sinBorrador],
    [
      'el lugar ocupado',
      () => {
        guardarYa(formulario());
        const form = formulario();
        expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
        return form;
      },
    ],
    [
      'el formulario sin contenido',
      () => {
        const form = formulario();
        const { contenido } = form;
        form.contenido = null;
        expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
        form.contenido = contenido;
        return form;
      },
    ],
  ])('por %s: sigue dando sin-borrador, anota las claves y no escribe nada', (_caso, preparar) => {
    const form = preparar();
    const antes = crudo();
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    const quitar = vi.spyOn(Storage.prototype, 'removeItem');
    expect(form.escritor.antesDeEnviar([REF_CAT])).toBe('sin-borrador');
    expect(form.escritor.antesDeEnviar([uuid(7)])).toBe('sin-borrador');
    expect(form.escritor.intentadas()).toEqual([REF, REF_CAT, uuid(7)]);
    expect(form.escritor.estado()).toBe('cerrado');
    expect(guardar).not.toHaveBeenCalled();
    expect(quitar).not.toHaveBeenCalled();
    expect(crudo()).toBe(antes);
  });

  it.each([
    ['cierre de sesión', () => borrarTodosLosBorradores()],
    ['entra otra persona', () => borrarBorradoresDeOtros(uuid(9))],
    ['sin cuenta', () => borrarBorradoresDeUsuario(USUARIO)],
    ['una limpieza hecha por otra pestaña', () => localStorage.setItem(CLAVE_EPOCA, `|${uuid(60)}`)],
  ])('%s después: cerrado, y ya no vuelve atrás', (_caso, limpiar) => {
    const form = sinBorrador();
    limpiar();
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
    // Ni aunque después la marca no se pueda leer.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('no');
    });
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
  });

  it('con la marca ilegible y sin limpiezas, sigue dando sin-borrador', () => {
    const form = sinBorrador();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('no');
    });
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
  });

  it.each<[string, (form: Formulario) => void]>([
    ['el éxito', (form) => form.escritor.exito()],
    ['descartar', (form) => form.escritor.descartar()],
  ])('después de %s ya es un cierre cualquiera: cerrado', (_caso, cerrar) => {
    const form = sinBorrador();
    cerrar(form);
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
  });

  it('«Empezar de nuevo» no lo reabre ni cambia la respuesta', () => {
    const form = sinBorrador();
    form.escritor.empezarDeNuevo();
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
    expect(form.escritor.antesDeEnviar([REF_CAT])).toBe('sin-borrador');
    expect(form.escritor.intentadas()).toEqual([REF_CAT]);
  });

  it.each<[string, (form: Formulario) => void]>([
    ['guardado confirmado', (form) => form.escritor.exito()],
    ['descartado', (form) => form.escritor.descartar()],
  ])('un escritor %s sin haber fallado antes: cerrado', (_caso, cerrar) => {
    const form = formulario();
    guardarYa(form);
    cerrar(form);
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
  });
});

describe('éxito', () => {
  it('quita el borrador y queda cerrado: ni temporizador ni flush lo recrean', () => {
    const form = formulario();
    guardarYa(form);
    escribir(form, { destino: 'Puerto Sur' }); // queda un temporizador pendiente
    form.escritor.exito();
    expect(crudo()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(form.escritor.estado()).toBe('cerrado');
    form.escritor.guardarLuego();
    form.escritor.flush();
    form.escritor.empezarDeNuevo();
    pasar(5000);
    expect(crudo()).toBeNull();
    expect(form.escritor.tomar(uuid(3))).toBeNull();
  });

  it('solo si el id coincide: el borrador que ocupó su lugar queda', () => {
    const viejo = formulario();
    guardarYa(viejo);
    eliminarBorrador(USUARIO, 'viaje', guardado().id as string);
    const nuevo = formulario();
    guardarYa(nuevo, { origen: 'Puerto Sur' });
    const antes = crudo();
    viejo.escritor.exito();
    expect(crudo()).toBe(antes);
  });

  it('si otra pestaña lo había tomado (mismo id), se quita igual: ya está guardado', () => {
    const a = formulario();
    a.escritor.antesDeEnviar([REF]);
    const b = formulario();
    expect(b.escritor.tomar(ofrecido()!.id)).not.toBeNull();
    guardarYa(a, { destino: 'x' }); // A se entera de que lo perdió
    expect(a.escritor.estado()).toBe('perdido');
    a.escritor.exito();
    expect(crudo()).toBeNull();
    guardarYa(b, { destino: 'y' });
    expect(b.escritor.estado()).toBe('perdido');
    expect(crudo()).toBeNull();
  });

  it('sin haber escrito nada, no toca el de otro', () => {
    const otro = formulario();
    guardarYa(otro);
    const antes = crudo();
    formulario().escritor.exito();
    expect(crudo()).toBe(antes);
  });
});

describe('descartar', () => {
  it('quita el propio y queda cerrado', () => {
    const form = formulario();
    guardarYa(form);
    escribir(form, { destino: 'Puerto Sur' });
    form.escritor.descartar();
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
    pasar(1000);
    form.escritor.flush();
    expect(crudo()).toBeNull();
  });

  it('si otro lo tomó, no se lo quita', () => {
    const a = formulario();
    guardarYa(a);
    formulario().escritor.tomar(guardado().id as string);
    const antes = crudo();
    a.escritor.descartar();
    expect(crudo()).toBe(antes);
  });

  it('sin haber escrito nada, no toca el de otro', () => {
    guardarYa(formulario());
    const antes = crudo();
    formulario().escritor.descartar();
    expect(crudo()).toBe(antes);
  });

  it('«Descartar» uno ofrecido (sin tomarlo) deja al escritor nuevo listo para guardar', () => {
    guardarYa(formulario());
    const form = formulario();
    eliminarBorrador(USUARIO, 'viaje', ofrecido()!.id);
    guardarYa(form, { origen: 'Puerto Sur' });
    expect(guardado().datos.origen).toBe('Puerto Sur');
  });
});

describe('dos escritores', () => {
  it('«Seguir» toma la propiedad: cambia el token, conserva id, hora, datos, claves e intentadas', () => {
    const a = formulario({ claves: { unica: REF, porCategoria: new Map([[CATEGORIA, REF_CAT]]) } });
    a.escritor.antesDeEnviar([REF_CAT]);
    const antes = guardado();
    pasar(60_000);

    const b = formulario({ hayAlgo: false });
    const tomado = b.escritor.tomar(antes.id as string)!;
    expect(tomado).toEqual({
      id: antes.id,
      guardadoEn: INICIO,
      claves: { unica: REF, porCategoria: new Map([[CATEGORIA, REF_CAT]]) },
      intentadas: [REF_CAT],
      datos: { origen: 'Ciudad Norte', destino: '', fecha: '2026-11-30' },
    });
    expect(guardado()).toEqual({ ...antes, pestana: expect.any(String) });
    expect(guardado().pestana).not.toBe(antes.pestana);
    expect(b.escritor.intentadas()).toEqual([REF_CAT]);

    // El formulario se restaura con lo tomado: guardar eso mismo no es un cambio.
    b.contenido = { hayAlgo: true, claves: tomado.claves, datos: tomado.datos };
    const tomadoCrudo = crudo();
    b.escritor.guardarLuego();
    b.escritor.flush();
    expect(crudo()).toBe(tomadoCrudo);
    // Y un cambio real sí, con las intentadas.
    guardarYa(b, { destino: 'Puerto Sur' });
    expect(guardado()).toMatchObject({ id: antes.id, intentadas: [REF_CAT], guardadoEn: INICIO + 60_000 });
  });

  it.each<[string, (form: Formulario) => void]>([
    ['el éxito', (form) => form.escritor.exito()],
    ['descartar', (form) => form.escritor.descartar()],
    [
      'fallar antes de enviar',
      (form) => {
        const cuota = cuotaLlena();
        form.escritor.antesDeEnviar([REF]);
        cuota.mockRestore();
      },
    ],
  ])('cerrado por %s ya no puede tomar ningún borrador', (_caso, cerrar) => {
    const cerrado = formulario();
    cerrar(cerrado);
    guardarYa(formulario());
    const antes = crudo();
    expect(cerrado.escritor.tomar(guardado().id as string)).toBeNull();
    expect(cerrado.escritor.estado()).toBe('cerrado');
    expect(crudo()).toBe(antes);
  });

  it('quien lo pierde deja de escribir y avisa una sola vez', () => {
    const a = formulario();
    guardarYa(a);
    const b = formulario();
    b.escritor.tomar(guardado().id as string);
    const deB = crudo();
    guardarYa(a, { origen: 'de A' });
    expect(a.escritor.estado()).toBe('perdido');
    guardarYa(a, { origen: 'de A, otra vez' });
    pasar(1000);
    expect(crudo()).toBe(deB);
    expect(a.perdidas).toBe(1);
    expect(a.escritor.antesDeEnviar([REF])).toBe('perdido');
    expect(a.escritor.intentadas()).toEqual([REF]);
    expect(crudo()).toBe(deB);
    expect(b.perdidas).toBe(0);
  });

  it('se entera al enviar si es la primera escritura desde que lo perdió', () => {
    const a = formulario();
    guardarYa(a);
    formulario().escritor.tomar(guardado().id as string);
    const deB = crudo();
    expect(a.escritor.antesDeEnviar([REF])).toBe('perdido');
    expect(a.perdidas).toBe(1);
    expect(crudo()).toBe(deB);
  });

  it('si su borrador desaparece, no lo vuelve a crear', () => {
    const form = formulario();
    guardarYa(form);
    localStorage.removeItem(CLAVE);
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('perdido');
    expect(form.perdidas).toBe(1);
  });

  it('también lo nota si se vació el formulario: no borra ni crea', () => {
    const a = formulario();
    guardarYa(a);
    formulario().escritor.tomar(guardado().id as string);
    const deB = crudo();
    vaciar(a);
    expect(crudo()).toBe(deB);
    expect(a.escritor.estado()).toBe('perdido');
  });

  it('el barrido de un borrador vencido deja a su escritor como perdido', () => {
    const form = formulario();
    guardarYa(form);
    pasar(VIGENCIA_BORRADOR_MS);
    barrerBorradores();
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('perdido');
  });

  it('con el reloj corregido hacia atrás, el borrador de otro sigue ocupando el lugar y se puede tomar', () => {
    guardarYa(formulario());
    const antes = crudo();
    vi.setSystemTime(INICIO - 60_000);
    const b = formulario();
    guardarYa(b, { origen: 'de B' });
    expect(crudo()).toBe(antes);
    expect(b.escritor.tomar(guardado().id as string)).not.toBeNull();
    expect(guardado().guardadoEn).toBe(INICIO);
  });

  it('el propio, aunque ya esté vencido, se sigue actualizando si sigue ahí', () => {
    const form = formulario();
    guardarYa(form);
    pasar(VIGENCIA_BORRADOR_MS + 1);
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado().datos.destino).toBe('Puerto Sur');
    expect(form.escritor.estado()).toBe('activo');
  });

  it('el que perdió puede volver a tomarlo (decisión de la persona)', () => {
    const a = formulario();
    guardarYa(a);
    const b = formulario();
    b.escritor.tomar(guardado().id as string);
    guardarYa(a, { origen: 'de A' });
    expect(a.escritor.tomar(guardado().id as string)).not.toBeNull();
    expect(a.escritor.estado()).toBe('activo');
    guardarYa(a, { origen: 'de A' });
    expect(guardado().datos.origen).toBe('de A');
    guardarYa(b, { origen: 'de B' });
    expect(b.escritor.estado()).toBe('perdido');
  });

  it('al tomar se juntan las intentadas propias con las del borrador', () => {
    const a = formulario();
    a.escritor.antesDeEnviar([REF]);
    const b = formulario();
    b.escritor.tomar(guardado().id as string);
    b.escritor.antesDeEnviar([REF_CAT]);
    a.escritor.antesDeEnviar([uuid(7)]); // lo había perdido: no se guarda, pero lo recuerda
    const tomado = a.escritor.tomar(guardado().id as string)!;
    expect([...tomado.intentadas].sort()).toEqual([REF, REF_CAT, uuid(7)].sort());
    expect([...guardado().intentadas].sort()).toEqual([REF, REF_CAT, uuid(7)].sort());
  });

  it('tomar devuelve lo que el borrador dice AHORA, no lo que se había mostrado', () => {
    const a = formulario();
    guardarYa(a);
    const visto = ofrecido()!;
    guardarYa(a, { destino: 'Puerto Sur' });
    a.escritor.antesDeEnviar([REF]);
    const tomado = formulario().escritor.tomar(visto.id)!;
    expect(tomado.datos.destino).toBe('Puerto Sur');
    expect(tomado.intentadas).toEqual([REF]);
  });

  it('tomar cancela lo diferido que hubiera: no pisa lo tomado con el formulario todavía vacío', () => {
    guardarYa(formulario());
    const b = formulario({ hayAlgo: false });
    b.escritor.guardarLuego(); // el efecto del montaje
    b.escritor.tomar(ofrecido()!.id);
    const tomado = crudo();
    b.escritor.flush();
    pasar(1000);
    expect(crudo()).toBe(tomado);
  });

  it.each([
    ['otro id', () => guardarYa(formulario())],
    ['nada guardado', () => {}],
    ['uno vencido', () => localStorage.setItem(CLAVE, JSON.stringify({ v: 1, id: uuid(3), guardadoEn: 1 }))],
  ])('tomar con %s: null y sin cambios', (_caso, preparar) => {
    preparar();
    const antes = crudo();
    const form = formulario();
    expect(form.escritor.tomar(uuid(3))).toBeNull();
    expect(crudo()).toBe(antes);
    expect(form.escritor.estado()).toBe('activo');
  });

  it('si no puede tomarlo (cuota), devuelve null y el dueño sigue', () => {
    const a = formulario();
    guardarYa(a);
    const cuota = cuotaLlena();
    const b = formulario();
    expect(b.escritor.tomar(guardado().id as string)).toBeNull();
    cuota.mockRestore();
    guardarYa(a, { destino: 'Puerto Sur' });
    expect(a.escritor.estado()).toBe('activo');
    expect(guardado().datos.destino).toBe('Puerto Sur');
  });

  it('un escritor que nunca escribió no pisa el borrador vigente de otro (y no «pierde» nada)', () => {
    guardarYa(formulario());
    const antes = crudo();
    const b = formulario();
    guardarYa(b, { origen: 'de B' });
    pasar(1000);
    expect(crudo()).toBe(antes);
    expect(b.escritor.estado()).toBe('activo');
    expect(b.perdidas).toBe(0);
    vaciar(b);
    expect(crudo()).toBe(antes);
  });

  it('si el lugar se libera, ese escritor puede guardar', () => {
    const a = formulario();
    guardarYa(a);
    const b = formulario();
    guardarYa(b, { origen: 'de B' });
    a.escritor.exito();
    guardarYa(b, { origen: 'de B' });
    expect(guardado().datos.origen).toBe('de B');
  });

  it('al enviar con el lugar ocupado: sin-borrador, cerrado, y el ajeno intacto', () => {
    guardarYa(formulario());
    const antes = crudo();
    const b = formulario();
    expect(b.escritor.antesDeEnviar([uuid(80)])).toBe('sin-borrador');
    expect(b.escritor.estado()).toBe('cerrado');
    expect(crudo()).toBe(antes);
  });

  it.each([
    ['roto', '{'],
    ['vencido', JSON.stringify({ v: 1, id: uuid(3), guardadoEn: 1 })],
  ])('un borrador ajeno %s no ocupa el lugar', (_caso, texto) => {
    localStorage.setItem(CLAVE, texto);
    guardarYa(formulario());
    expect(guardado().datos.origen).toBe('Ciudad Norte');
  });

  it('dos escritores nuevos: guarda el primero; el segundo no lo pisa', () => {
    const a = formulario();
    const b = formulario();
    a.escritor.guardarLuego();
    escribir(b, { origen: 'de B' });
    pasar(500);
    expect(guardado().datos.origen).toBe('Ciudad Norte');
  });

  it('el de gasto y el de viaje no se estorban', () => {
    const viaje = formulario();
    const gasto = crearEscritorDeBorrador({
      definicion: { ...DEFINICION, tipo: 'gasto' },
      userId: USUARIO,
      transportistaId: CUENTA,
      leerContenido: () => viaje.contenido,
    });
    guardarYa(viaje);
    gasto.guardarLuego();
    gasto.flush();
    gasto.exito();
    expect(crudo()).not.toBeNull();
    expect(localStorage.getItem(claveDeBorrador(USUARIO, 'gasto'))).toBeNull();
  });
});

describe('empezar de nuevo', () => {
  it('olvida los intentos y guarda en el acto lo vigente como un borrador nuevo', () => {
    const form = formulario();
    form.escritor.antesDeEnviar([REF]);
    const antes = guardado().id;
    form.contenido = { ...form.contenido!, claves: { unica: uuid(70), porCategoria: new Map() } };
    form.escritor.empezarDeNuevo();
    expect(guardado()).toMatchObject({ clave: uuid(70), intentadas: [] });
    expect(guardado().id).not.toBe(antes);
    expect(form.escritor.intentadas()).toEqual([]);
    // El id nuevo se conserva en los cambios siguientes.
    const nuevo = guardado().id;
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado().id).toBe(nuevo);
  });

  it('renueva el id aunque el contenido sea el mismo', () => {
    const form = formulario();
    guardarYa(form);
    const antes = guardado().id;
    form.escritor.empezarDeNuevo();
    expect(guardado().id).not.toBe(antes);
  });

  it('con el formulario vacío quita el borrador', () => {
    const form = formulario();
    form.escritor.antesDeEnviar([REF]);
    form.contenido = { ...form.contenido!, hayAlgo: false };
    form.escritor.empezarDeNuevo();
    expect(crudo()).toBeNull();
  });

  it('si lo perdió, no escribe', () => {
    const a = formulario();
    guardarYa(a);
    formulario().escritor.tomar(guardado().id as string);
    const deB = crudo();
    a.escritor.empezarDeNuevo();
    expect(crudo()).toBe(deB);
    expect(a.escritor.estado()).toBe('perdido');
  });
});

describe('limpieza y época', () => {
  it.each([
    ['cierre de sesión', () => borrarTodosLosBorradores()],
    ['entra otra persona', () => borrarBorradoresDeOtros(uuid(9))],
    ['sin cuenta', () => borrarBorradoresDeUsuario(USUARIO)],
    ['una limpieza hecha por otra pestaña', () => localStorage.setItem(CLAVE_EPOCA, `|${uuid(60)}`)],
  ])('%s con un guardado pendiente: el temporizador no crea nada', (_caso, limpiar) => {
    const form = formulario();
    form.escritor.guardarLuego();
    limpiar();
    pasar(1000);
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
    expect(form.perdidas).toBe(0);
  });

  it('después de una limpieza nada lo recrea', () => {
    const form = formulario();
    guardarYa(form);
    escribir(form, { destino: 'Puerto Sur' });
    borrarTodosLosBorradores();
    form.escritor.flush();
    pasar(1000);
    expect(crudo()).toBeNull();
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
    expect(form.escritor.tomar(uuid(3))).toBeNull();
    form.escritor.guardarLuego();
    pasar(1000);
    expect(crudo()).toBeNull();
  });

  it.each([
    ['antes de enviar', (form: Formulario) => expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado')],
    ['al tomar', (form: Formulario) => expect(form.escritor.tomar(uuid(3))).toBeNull()],
  ])('si la limpieza es lo primero que ve %s, se cierra y no escribe', (_caso, accion) => {
    const form = formulario();
    borrarTodosLosBorradores();
    // Un borrador nuevo (de una sesión posterior) que no es suyo.
    localStorage.setItem(
      CLAVE,
      JSON.stringify({
        v: 1,
        userId: USUARIO,
        transportistaId: CUENTA,
        guardadoEn: Date.now(),
        id: uuid(3),
        pestana: uuid(4),
        clave: REF,
        clavesPorCategoria: [],
        intentadas: [],
        datos: { origen: '', destino: '', fecha: '' },
      }),
    );
    const antes = crudo();
    accion(form);
    expect(crudo()).toBe(antes);
    expect(form.escritor.estado()).toBe('cerrado');
  });

  it('volver a ver a la MISMA persona no cierra su escritor', () => {
    borrarBorradoresDeOtros(USUARIO);
    const form = formulario();
    form.escritor.guardarLuego();
    borrarBorradoresDeOtros(USUARIO);
    pasar(500);
    expect(crudo()).not.toBeNull();
    borrarBorradoresDeOtros(USUARIO);
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardado().datos.destino).toBe('Puerto Sur');
  });

  it('un escritor creado después de la limpieza guarda', () => {
    borrarTodosLosBorradores();
    borrarBorradoresDeOtros(USUARIO);
    guardarYa(formulario());
    expect(crudo()).not.toBeNull();
  });

  it('una limpieza de otra pestaña en medio de la escritura: se deshace', () => {
    const form = formulario();
    trasLaProximaEscritura(() => localStorage.setItem(CLAVE_EPOCA, `|${uuid(60)}`));
    guardarYa(form);
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
  });

  it('una limpieza en medio de la escritura previa al envío: cerrado y sin borrador', () => {
    const form = formulario();
    trasLaProximaEscritura(() => localStorage.setItem(CLAVE_EPOCA, `|${uuid(60)}`));
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
    expect(crudo()).toBeNull();
    expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
  });

  it('una limpieza en medio de «Seguir»: no se lo queda y se deshace', () => {
    guardarYa(formulario());
    const b = formulario();
    const id = guardado().id as string;
    trasLaProximaEscritura(() => localStorage.setItem(CLAVE_EPOCA, `|${uuid(60)}`));
    expect(b.escritor.tomar(id)).toBeNull();
    expect(crudo()).toBeNull();
    expect(b.escritor.estado()).toBe('cerrado');
  });

  it('aunque la época no se pueda guardar, el escritor de esta pestaña se cierra', () => {
    const form = formulario();
    form.escritor.guardarLuego();
    const todo = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('llena', 'QuotaExceededError');
    });
    borrarTodosLosBorradores();
    todo.mockRestore();
    pasar(1000);
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
  });
});

describe('sin storage', () => {
  function todoFalla() {
    for (const metodo of ['getItem', 'setItem', 'removeItem', 'key'] as const) {
      vi.spyOn(Storage.prototype, metodo).mockImplementation(() => {
        throw new DOMException('Ciudad Norte', 'SecurityError');
      });
    }
  }

  it.each([
    ['cada operación tira', todoFalla],
    [
      'no se puede ni acceder',
      () => {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
          throw new DOMException('no', 'SecurityError');
        });
      },
    ],
  ])('%s: todo sigue funcionando, solo sin borrador', (_caso, romper) => {
    romper();
    const form = formulario();
    expect(() => {
      form.escritor.guardarLuego();
      pasar(500);
      form.escritor.flush();
      expect(form.escritor.tomar(uuid(3))).toBeNull();
      form.escritor.empezarDeNuevo();
      expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
      // El reintento responde lo mismo: «cerrado» queda para cuando no hay que enviar.
      expect(form.escritor.antesDeEnviar([REF_CAT])).toBe('sin-borrador');
      expect(form.escritor.antesDeEnviar([REF_CAT])).toBe('sin-borrador');
      expect(form.escritor.intentadas()).toEqual([REF, REF_CAT]);
      form.escritor.exito();
      form.escritor.descartar();
      expect(form.escritor.antesDeEnviar([REF])).toBe('cerrado');
    }).not.toThrow();
    expect(form.perdidas).toBe(0);
  });

  it.each<[string, () => void]>([
    ['cierre de sesión', () => borrarTodosLosBorradores()],
    ['entra otra persona', () => borrarBorradoresDeOtros(uuid(9))],
    ['sin cuenta', () => borrarBorradoresDeUsuario(USUARIO)],
  ])('%s en esta pestaña: se sabe aunque el storage no ande, y da cerrado', (_caso, limpiar) => {
    todoFalla();
    // Nace antes de la limpieza: uno ya sin borrador y otro que todavía no intentó nada.
    borrarBorradoresDeOtros(USUARIO);
    const reintenta = formulario();
    const primerEnvio = formulario();
    const guardando = formulario();
    expect(reintenta.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    limpiar();
    expect(reintenta.escritor.antesDeEnviar([REF])).toBe('cerrado');
    expect(reintenta.escritor.antesDeEnviar([REF])).toBe('cerrado');
    expect(primerEnvio.escritor.antesDeEnviar([REF])).toBe('cerrado');
    guardarYa(guardando);
    expect(guardando.escritor.estado()).toBe('cerrado');
  });

  it('volver a ver a la misma persona sin storage no cambia la respuesta', () => {
    todoFalla();
    borrarBorradoresDeOtros(USUARIO);
    const form = formulario();
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    borrarBorradoresDeOtros(USUARIO);
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
  });

  /** Hace fallar la lectura de UNA clave (el resto se lee normal). */
  function noSeLee(ilegible: string) {
    const leer = Storage.prototype.getItem;
    return vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, clave) {
      if (clave === ilegible) throw new Error('no');
      return leer.call(this, clave);
    });
  }

  it.each([
    ['su borrador', CLAVE],
    ['la época', CLAVE_EPOCA],
  ])('si no puede leer %s, no escribe ni lo da por perdido; cuando vuelve, guarda', (_caso, ilegible) => {
    const form = formulario();
    guardarYa(form);
    const antes = crudo();
    const falla = noSeLee(ilegible);
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    guardarYa(form, { destino: 'Puerto Sur' });
    expect(guardar).not.toHaveBeenCalled();
    expect(form.escritor.estado()).toBe('activo');
    falla.mockRestore();
    expect(crudo()).toBe(antes);
    form.escritor.flush();
    expect(guardado().datos.destino).toBe('Puerto Sur');
  });

  it.each([
    ['su borrador', CLAVE],
    ['la época', CLAVE_EPOCA],
  ])('si al enviar no puede leer %s, igual intenta quitar su borrador', (_caso, ilegible) => {
    const form = formulario();
    guardarYa(form);
    const falla = noSeLee(ilegible);
    expect(form.escritor.antesDeEnviar([REF])).toBe('sin-borrador');
    falla.mockRestore();
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('cerrado');
  });

  it('si no puede leer la época, «Seguir» no toma nada y se puede reintentar', () => {
    guardarYa(formulario());
    const antes = crudo();
    const b = formulario();
    const id = guardado().id as string;
    const falla = noSeLee(CLAVE_EPOCA);
    expect(b.escritor.tomar(id)).toBeNull();
    falla.mockRestore();
    expect(crudo()).toBe(antes);
    expect(b.escritor.tomar(id)).not.toBeNull();
  });

  it('si no puede quitar el borrador al quedar vacío, reintenta', () => {
    const form = formulario();
    guardarYa(form);
    const quitar = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('no');
    });
    vaciar(form);
    expect(crudo()).not.toBeNull();
    quitar.mockRestore();
    form.escritor.flush();
    expect(crudo()).toBeNull();
    expect(form.escritor.estado()).toBe('activo');
  });
});
