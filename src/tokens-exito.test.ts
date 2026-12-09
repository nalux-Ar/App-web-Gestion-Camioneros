import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// El verde de «éxito» (las dos contraseñas coinciden) es un token FIJO: no depende del acento personalizable y tiene contraste
// medido en los tres temas que declara index.css (claro, oscuro y el de las pantallas de acceso). Esta prueba lee el CSS real:
// si alguien cambia un valor y el contraste baja del piso (texto 4,5:1; borde/ícono 3:1), falla.
const css = readFileSync('src/index.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tailwind = readFileSync('tailwind.config.ts', 'utf8');

type Hsl = [number, number, number];

function bloque(selector: string): Record<string, string> {
  const encontrado = new RegExp(`(?:^|\\n)\\s*${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!encontrado) throw new Error(`No hay un bloque ${selector} en index.css`);
  const variables: Record<string, string> = {};
  for (const [, nombre, valor] of encontrado[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) variables[nombre] = valor.trim();
  return variables;
}

function hsl(valor: string | undefined): Hsl {
  const partes = /^(\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%$/.exec(valor ?? '');
  if (!partes) throw new Error(`No es un triplete HSL literal: ${valor}`);
  return [Number(partes[1]), Number(partes[2]), Number(partes[3])];
}

function luminancia([h, s, l]: Hsl): number {
  const saturacion = s / 100;
  const luz = l / 100;
  const a = saturacion * Math.min(luz, 1 - luz);
  const canal = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = luz - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal(0) + 0.7152 * canal(8) + 0.0722 * canal(4);
}

function contraste(a: Hsl, b: Hsl): number {
  const [x, y] = [luminancia(a), luminancia(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEMAS = [':root', '.dark', '.theme-auth'] as const;
const SUPERFICIES = ['--background', '--card'] as const;

describe('el verde de éxito (--success / --success-text)', () => {
  it.each(TEMAS)('%s declara los dos como triplete HSL literal (no dependen del acento)', (tema) => {
    const variables = bloque(tema);
    expect(() => hsl(variables['--success'])).not.toThrow();
    expect(() => hsl(variables['--success-text'])).not.toThrow();
    expect(variables['--success']).not.toContain('var(');
    expect(variables['--success-text']).not.toContain('var(');
  });

  it.each(TEMAS)('%s: es verde de verdad y se separa del ámbar del acento por matiz', (tema) => {
    const variables = bloque(tema);
    for (const nombre of ['--success', '--success-text']) {
      const [matiz] = hsl(variables[nombre]);
      expect(matiz).toBeGreaterThanOrEqual(100);
      expect(matiz).toBeLessThanOrEqual(160);
      expect(Math.abs(matiz - hsl(variables['--primary'])[0])).toBeGreaterThan(60);
    }
  });

  describe.each(TEMAS)('contraste en %s', (tema) => {
    const variables = bloque(tema);

    it.each(SUPERFICIES)('el borde/ícono (--success) sobre %s da al menos 3:1', (superficie) => {
      expect(contraste(hsl(variables['--success']), hsl(variables[superficie]))).toBeGreaterThanOrEqual(3);
    });

    it.each(SUPERFICIES)('el texto (--success-text) sobre %s da al menos 4,5:1', (superficie) => {
      expect(contraste(hsl(variables['--success-text']), hsl(variables[superficie]))).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('los valores documentados en index.css son los que se miden (claro: 4,88 / 6,52; oscuro: 5,80 / 10,37 contra --background)', () => {
    const claro = bloque(':root');
    const oscuro = bloque('.dark');
    expect(contraste(hsl(claro['--success']), hsl(claro['--background']))).toBeCloseTo(4.88, 1);
    expect(contraste(hsl(claro['--success-text']), hsl(claro['--background']))).toBeCloseTo(6.52, 1);
    expect(contraste(hsl(oscuro['--success']), hsl(oscuro['--background']))).toBeCloseTo(5.8, 1);
    expect(contraste(hsl(oscuro['--success-text']), hsl(oscuro['--background']))).toBeCloseTo(10.37, 1);
  });

  it('las pantallas de acceso (.theme-auth) usan los mismos valores que el tema oscuro: el contenedor no hereda de :root', () => {
    const oscuro = bloque('.dark');
    const acceso = bloque('.theme-auth');
    expect(acceso['--success']).toBe(oscuro['--success']);
    expect(acceso['--success-text']).toBe(oscuro['--success-text']);
  });

  it('tailwind.config.ts los expone como `success` y `success-text` con soporte de opacidad', () => {
    expect(tailwind).toMatch(
      /success:\s*\{\s*DEFAULT:\s*'hsl\(var\(--success\) \/ <alpha-value>\)',\s*text:\s*'hsl\(var\(--success-text\) \/ <alpha-value>\)',\s*\}/,
    );
  });
});
