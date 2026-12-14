import { describe, expect, it } from 'vitest';

import { armarMailto, cuerpoDelPedido } from './legal-mailto';
import { aTrozos, rellenar } from './legal-relleno';

const CORREO = 'contacto@ejemplo.com';

function partes(mailto: string) {
  const [direccion, consulta] = mailto.replace(/^mailto:/, '').split('?');
  const params = new URLSearchParams(consulta);
  return { direccion, asunto: params.get('subject'), cuerpo: params.get('body'), crudo: consulta ?? '' };
}

describe('armarMailto', () => {
  it('arrepentimiento, sin sesión: el correo de la cuenta queda para completar', () => {
    const { direccion, asunto, cuerpo } = partes(armarMailto('arrepentimiento', CORREO));
    expect(direccion).toBe(CORREO);
    expect(asunto).toBe('Botón de arrepentimiento');
    expect(cuerpo).toBe('Correo de mi cuenta en Elan:\r\nNombre:\r\nMotivo (opcional):\r\n');
  });

  it('baja, con sesión: completa el correo de la cuenta', () => {
    const { asunto, cuerpo } = partes(armarMailto('baja', CORREO, 'cuenta@ejemplo.com'));
    expect(asunto).toBe('Botón de baja');
    expect(cuerpo).toBe('Correo de mi cuenta en Elan: cuenta@ejemplo.com\r\nNombre:\r\nMotivo (opcional):\r\n');
  });

  it('el asunto y el cuerpo van codificados (nada de espacios, acentos ni saltos de línea sin codificar)', () => {
    const { crudo } = partes(armarMailto('baja', CORREO, 'cuenta@ejemplo.com'));
    expect(crudo).toContain('subject=Bot%C3%B3n%20de%20baja');
    expect(crudo).not.toMatch(/[\s\u00f3]/);
    expect(crudo).toContain('%0D%0A');
  });

  it('un correo de cuenta con trampas no puede abrir otro parámetro ni meter renglones', () => {
    const { direccion, cuerpo, crudo } = partes(armarMailto('baja', CORREO, 'x@ejemplo.com&bcc=otra@ejemplo.com\r\nBcc: z@ejemplo.com'));
    expect(direccion).toBe(CORREO);
    expect(crudo.match(/&/g)).toHaveLength(1); // solo el que separa asunto y cuerpo
    expect(crudo).toContain('%26bcc%3D'); // el & del correo de la cuenta quedó codificado
    expect(cuerpo!.split('\r\n')).toHaveLength(4); // los 3 renglones de siempre + el final vacío
  });
});

describe('cuerpoDelPedido', () => {
  it('sin correo de cuenta (null, undefined o vacío) deja el renglón sin dato', () => {
    for (const c of [null, undefined, '', '   ']) expect(cuerpoDelPedido(c)).toBe('Correo de mi cuenta en Elan:\r\nNombre:\r\nMotivo (opcional):\r\n');
  });
});

describe('rellenar y aTrozos', () => {
  it('reemplaza los dos marcadores', () => {
    expect(rellenar('Servicio de {RESPONSABLE}: {CORREO}', { responsable: 'Transportes Ejemplo', correo: CORREO })).toBe(
      `Servicio de Transportes Ejemplo: ${CORREO}`,
    );
  });

  it('sin datos: «el equipo de Elan» y el aviso de correo no disponible', () => {
    expect(rellenar('{RESPONSABLE} / {CORREO}', { responsable: null, correo: null })).toBe(
      'el equipo de Elan / (correo de contacto no disponible todavía)',
    );
  });

  it('un valor con $& o con ** no rompe el reemplazo ni la negrita', () => {
    const trozos = aTrozos('a **{RESPONSABLE}** b', { responsable: 'Uno $& **Dos**', correo: null });
    expect(trozos).toEqual([
      { texto: 'a ', negrita: false },
      { texto: 'Uno $& **Dos**', negrita: true },
      { texto: ' b', negrita: false },
    ]);
  });
});
