import { describe, expect, it } from 'vitest';

import {
  AVISO_SOLO_LECTURA,
  MENSAJE_SUSCRIPCION_VENCIDA,
  NOTA_SOLO_PARA_MIRAR,
  detalleDelEstado,
  fechaEnEspanol,
  lineaDeVencimiento,
  textoAvisoPrueba,
  textosAvisoGracia,
} from './suscripcion-textos';
import * as textos from './suscripcion-textos';
import { CLAVE_SIMULAR_SUSCRIPCION, SIMULAR_SIN_PRUEBA, suscripcionDeEjemplo, suscripcionSimulada } from './suscripcion-simulacion';
import { esCuentaSinPrueba } from './suscripcion-tipos';

describe('aviso de la prueba gratis: plural, singular y último día', () => {
  it.each([
    [12, 'Estás usando Elan gratis por 30 días. Te quedan 12 días.'],
    [2, 'Estás usando Elan gratis por 30 días. Te quedan 2 días.'],
    [1, 'Estás usando Elan gratis por 30 días. Te queda 1 día.'],
    [0, 'Estás usando Elan gratis por 30 días. Hoy es tu último día gratis.'],
    [-3, 'Estás usando Elan gratis por 30 días. Hoy es tu último día gratis.'], // nunca «Te quedan -3 días»
  ])('%i días', (dias, esperado) => {
    expect(textoAvisoPrueba(dias)).toBe(esperado);
  });
});

describe('aviso de la gracia', () => {
  it('según de qué venció, con los días que quedan (plural y singular)', () => {
    expect(textosAvisoGracia('prueba', 5)).toEqual({
      titulo: 'Tu prueba gratis terminó',
      detalle: 'Para seguir cargando datos, paga la suscripción. Tienes 5 días más.',
    });
    expect(textosAvisoGracia('pagada', 1)).toEqual({
      titulo: 'Tu mes pagado venció',
      detalle: 'Para seguir cargando datos, paga la suscripción. Tienes 1 día más.',
    });
    expect(textosAvisoGracia('pagada', 0).detalle).toBe('Para seguir cargando datos, paga la suscripción. Hoy es el último día.');
  });

  it('el aviso de solo lectura y el mensaje del error PT402 son los acordados', () => {
    expect(AVISO_SOLO_LECTURA).toBe('Elan quedó solo para mirar. Para volver a cargar datos, paga la suscripción.');
    expect(NOTA_SOLO_PARA_MIRAR).toBe('Solo para mirar: paga la suscripción para cargar datos.');
    expect(MENSAJE_SUSCRIPCION_VENCIDA).toBe(
      'Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.',
    );
  });
});

describe('fechas en español', () => {
  const hoy = new Date(2026, 5, 10);
  it('un día suelto se toma como día local (no se corre por la zona horaria) y sin año si es el actual', () => {
    expect(fechaEnEspanol('2026-01-12', hoy)).toBe('12 de enero');
    expect(fechaEnEspanol('2026-12-01', hoy)).toBe('1 de diciembre');
  });
  it('con otro año, lo lleva', () => {
    expect(fechaEnEspanol('2027-01-12', hoy)).toBe('12 de enero de 2027');
  });
  it('un instante se pasa a la hora local; un texto que no es fecha se devuelve tal cual', () => {
    expect(fechaEnEspanol(new Date(2026, 2, 9, 12, 0).toISOString(), hoy)).toBe('9 de marzo');
    expect(fechaEnEspanol('mañana', hoy)).toBe('mañana');
  });
  it('la línea de vencimiento: en N días, hoy y hace N días', () => {
    expect(lineaDeVencimiento('2026-06-28', 18, hoy)).toBe('Vence el 28 de junio (en 18 días)');
    expect(lineaDeVencimiento('2026-06-11', 1, hoy)).toBe('Vence el 11 de junio (en 1 día)');
    expect(lineaDeVencimiento('2026-06-10', 0, hoy)).toBe('Vence el 10 de junio (hoy)');
    expect(lineaDeVencimiento('2026-06-08', -2, hoy)).toBe('Venció el 8 de junio (hace 2 días)');
  });
});

describe('detalle del estado (pantalla Suscripción)', () => {
  it('prueba: los días que quedan; al día: «Pagado hasta el …»', () => {
    expect(detalleDelEstado({ ...suscripcionDeEjemplo('prueba'), dias_restantes: 12 })).toBe('Te quedan 12 días de prueba.');
    expect(detalleDelEstado({ ...suscripcionDeEjemplo('prueba'), dias_restantes: 1 })).toBe('Te queda 1 día de prueba.');
    expect(detalleDelEstado({ ...suscripcionDeEjemplo('prueba'), dias_restantes: 0 })).toBe('Hoy es tu último día gratis.');
    const aldia = { ...suscripcionDeEjemplo('al_dia'), pagado_hasta: '2026-01-12', vence_el: '2026-01-12' };
    expect(detalleDelEstado(aldia)).toMatch(/^Pagado hasta el 12 de enero( de \d{4})?\.$/);
  });
  it('gracia y solo lectura dicen cuándo venció y qué hacer', () => {
    expect(detalleDelEstado({ ...suscripcionDeEjemplo('gracia'), vence_el: '2026-01-12', dias_gracia_restantes: 3 })).toMatch(
      /^Venció el 12 de enero( de \d{4})?\. Tienes 3 días más para pagar y seguir cargando datos\.$/,
    );
    expect(detalleDelEstado({ ...suscripcionDeEjemplo('solo_lectura'), vence_el: '2026-01-12' })).toMatch(/Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar\.$/);
  });
});

describe('textos: español de «tú», sin voseo', () => {
  it('ningún texto del cobro usa voseo ni «acá»', () => {
    const voseo = /(?<![\p{L}])(?:acá|vos|tenés|podés|querés|cargás|elegís|fijate|mirá|tocá|pagá|escribí|anotá|usá)(?![\p{L}])/iu;
    const todos: string[] = [];
    for (const valor of Object.values(textos)) {
      if (typeof valor === 'string') todos.push(valor);
      else if (Array.isArray(valor)) todos.push(...valor.filter((v): v is string => typeof v === 'string'));
      else if (valor && typeof valor === 'object') todos.push(...Object.values(valor).filter((v): v is string => typeof v === 'string'));
    }
    expect(todos.length).toBeGreaterThan(20);
    for (const texto of todos) expect(texto).not.toMatch(voseo);
  });
});

describe('cuenta sin prueba gratis (migración 021)', () => {
  it('el aviso es exactamente el acordado, de «tú»', () => {
    expect(textos.AVISO_SIN_PRUEBA).toBe('Ya usaste la prueba gratis con este correo. Para cargar datos tienes que pagar la suscripción.');
    expect(textos.AVISO_SIN_PRUEBA).not.toMatch(/\b(tenés|pagá|usaste vos)\b/i);
  });

  it('`esCuentaSinPrueba` solo es true en «solo para mirar» con `sin_prueba`', () => {
    expect(esCuentaSinPrueba({ situacion: 'solo_lectura', sin_prueba: true })).toBe(true);
    expect(esCuentaSinPrueba({ situacion: 'solo_lectura', sin_prueba: false })).toBe(false);
    for (const situacion of ['prueba', 'al_dia', 'gracia'] as const) {
      expect(esCuentaSinPrueba({ situacion, sin_prueba: true }), situacion).toBe(false);
    }
  });

  it('el detalle de la pantalla Suscripción dice por qué (sin fecha de vencimiento) solo para esa cuenta', () => {
    expect(detalleDelEstado(suscripcionDeEjemplo('solo_lectura', new Date(), true))).toBe(textos.AVISO_SIN_PRUEBA);
    expect(detalleDelEstado(suscripcionDeEjemplo('solo_lectura'))).toMatch(/^Venció el /);
  });

  it('la simulación de desarrollo tiene su estado «sin_prueba» (solo para mirar + sin_prueba) y las demás no lo marcan', () => {
    expect(suscripcionDeEjemplo('solo_lectura', new Date(), true)).toMatchObject({ situacion: 'solo_lectura', puede_escribir: false, sin_prueba: true });
    for (const situacion of ['prueba', 'al_dia', 'gracia', 'solo_lectura'] as const) {
      expect(suscripcionDeEjemplo(situacion).sin_prueba, situacion).toBe(false);
    }
    // Pedir «sin prueba» con otra situación no inventa una cuenta imposible.
    expect(suscripcionDeEjemplo('al_dia', new Date(), true).sin_prueba).toBe(false);
    window.localStorage.setItem(CLAVE_SIMULAR_SUSCRIPCION, SIMULAR_SIN_PRUEBA);
    try {
      expect(suscripcionSimulada()).toMatchObject({ situacion: 'solo_lectura', sin_prueba: true });
    } finally {
      window.localStorage.removeItem(CLAVE_SIMULAR_SUSCRIPCION);
    }
  });
});
