import { describe, expect, it } from 'vitest';

import { POLITICA_DE_PRIVACIDAD, TERMINOS_DE_USO, type Documento } from './legal-textos';

// Lo que dicen los textos legales sobre borrar la cuenta y la prueba gratis de una sola vez por correo (migración 021).
function textoDe(documento: Documento, titulo: string): string[] {
  const seccion = documento.secciones.find((s) => s.titulo === titulo);
  if (!seccion) throw new Error(`falta la sección «${titulo}»`);
  return seccion.bloques.flatMap((b) => (b.tipo === 'ul' ? [...b.items] : [b.texto]));
}
const todo = (d: Documento) => d.secciones.flatMap((s) => s.bloques.flatMap((b) => (b.tipo === 'ul' ? [...b.items] : [b.texto]))).join('\n');

describe('Privacidad: «Cuánto tiempo los guardamos»', () => {
  const frases = textoDe(POLITICA_DE_PRIVACIDAD, 'Cuánto tiempo los guardamos');

  it('se puede borrar la cuenta desde Configuración y los datos se borran en el momento', () => {
    expect(frases).toContain('Puedes borrar tu cuenta cuando quieras desde Configuración → «Borrar mi cuenta»: tus datos se borran en el momento.');
  });

  it('ya no promete los 10 días hábiles para borrar', () => {
    expect(todo(POLITICA_DE_PRIVACIDAD)).not.toContain('borramos tus datos dentro de los 10 días hábiles');
    expect(frases.join(' ')).not.toContain('10 días hábiles');
  });

  it('dice que se guarda una huella del correo (que no permite saber cuál es) aunque se borre la cuenta, y que los pagos se conservan', () => {
    expect(frases).toContain(
      'Para que la prueba gratis se use una sola vez por correo, guardamos una huella de tu correo: un código que no permite saber cuál es. Esa huella queda guardada aunque borres la cuenta.',
    );
    expect(frases).toContain('Los registros de los pagos se conservan.');
  });

  it('sigue diciendo que los reportes se conservan sin quedar unidos a la cuenta', () => {
    expect(frases).toContain('Los reportes de problemas se conservan aunque borres la cuenta, sin quedar unidos a ella.');
  });
});

describe('Privacidad: «Tus derechos»', () => {
  it('menciona que borrar la cuenta también se puede hacer desde Configuración', () => {
    const frases = textoDe(POLITICA_DE_PRIVACIDAD, 'Tus derechos').join('\n');
    expect(frases).toContain('Configuración → «Borrar mi cuenta»');
    expect(frases).toContain('{CORREO}'); // el pedido por correo sigue disponible
  });
});

describe('Términos: «Prueba gratis y suscripción»', () => {
  const frases = textoDe(TERMINOS_DE_USO, 'Prueba gratis y suscripción');

  it('la prueba es una sola vez por correo y borrar la cuenta no da otra', () => {
    expect(frases.join('\n')).toContain('**una sola vez por correo**');
    expect(frases).toContain('Si borras tu cuenta y vuelves a crear otra con el mismo correo, no tendrás otra prueba gratis.');
  });

  it('conserva los 30 días y la frase de que no se borran datos por falta de pago', () => {
    expect(frases.join('\n')).toContain('**30 días de prueba gratis**');
    expect(frases.join('\n')).toContain('**No borramos tus datos por falta de pago.**');
  });
});

describe('decisiones del 2026-12-16: sin devoluciones y sin nombrar con qué está hecha la app', () => {
  it('Términos: una vez pagada no se devuelve el dinero, porque para eso está la prueba gratis', () => {
    expect(textoDe(TERMINOS_DE_USO, 'Prueba gratis y suscripción')).toContain(
      '**Una vez pagada la suscripción, no se devuelve el dinero.** Para eso está la prueba gratis de 30 días: úsala para ver si Elan te sirve antes de pagar.',
    );
    expect(textoDe(TERMINOS_DE_USO, 'Baja').join(' ')).toContain('Lo que ya pagaste no se devuelve');
  });

  it.each([
    ['Privacidad', POLITICA_DE_PRIVACIDAD],
    ['Términos', TERMINOS_DE_USO],
  ])('%s: ni arrepentimiento, ni promesa de devolver, ni nombres de proveedores', (_nombre, documento) => {
    const titulos = documento.secciones.map((s) => s.titulo).join('\n');
    expect(`${titulos}\n${todo(documento)}`).not.toMatch(/arrepent|te devolvemos|supabase|vercel|amazon|google|gmail|cloudflare/i);
  });

  it('Privacidad: sigue diciendo, sin nombres, que otras empresas procesan los datos y que pueden estar fuera del país', () => {
    expect(textoDe(POLITICA_DE_PRIVACIDAD, 'Para qué los usamos').join('\n')).toContain('usamos servicios de otras empresas');
  });
});

describe('los textos nuevos son de «tú» (no de «vos») y no llevan datos reales', () => {
  it.each([
    ['Privacidad', POLITICA_DE_PRIVACIDAD],
    ['Términos', TERMINOS_DE_USO],
  ])('%s', (_nombre, documento) => {
    expect(todo(documento)).not.toMatch(/\b(tenés|podés|borrás|escribí|pedí|tocá)\b/i);
  });
});
