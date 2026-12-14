import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CARGAS_DE_AYUDA } from '@/features/ayuda/ayuda-lazy';
import { CARGAS_DE_PANTALLAS } from './pantallas';

const normalizar = (ruta: string) => ruta.split(sep).join('/');
const router = readFileSync('src/app/router.tsx', 'utf8');
const pantallas = readFileSync('src/app/pantallas.tsx', 'utf8');

function archivosDeCodigo(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) return archivosDeCodigo(ruta);
    return /\.(ts|tsx)$/.test(nombre) && !/\.test\.(ts|tsx)$/.test(nombre) ? [ruta] : [];
  });
}

describe('todas las pantallas usan el cargador con reintento', () => {
  it('el router no usa `lazy(` ni importa nada de forma dinámica: todo viene de ./pantallas', () => {
    expect(router).not.toMatch(/\blazy\s*\(/);
    expect(router).not.toMatch(/\bimport\s*\(/);
    expect(router).toContain("from './pantallas'");
  });

  it('en todo `src` (salvo el cargador) no queda ninguna `lazy(` suelta de React', () => {
    const conLazy = archivosDeCodigo('src')
      .filter((ruta) => /\blazy\s*[(<]/.test(readFileSync(ruta, 'utf8')))
      .map((ruta) => normalizar(ruta));
    // La ayuda envuelve la carga compartida (`cargaCompartida`) en un `lazy` que NO muestra nada si falla: es opcional.
    expect(conLazy).toEqual(['src/features/ayuda/ayuda-lazy.ts']);
  });

  it('cada `import(` de pantallas.tsx está dentro de un `crearPantalla(` y hay una carga registrada por cada uno', () => {
    const importaciones = pantallas.match(/(?<!typeof )import\(/g) ?? []; // los `typeof import(...)` son solo tipos
    const creadas = pantallas.match(/\bcrearPantalla\(/g) ?? [];
    expect(importaciones.length).toBeGreaterThan(0);
    expect(creadas).toHaveLength(importaciones.length);
    expect(CARGAS_DE_PANTALLAS).toHaveLength(importaciones.length);
  });

  it('el registro de la precarga guarda precargar (que no deja un fallo guardado), no cargar', () => {
    expect(pantallas).toContain('registro.push(definicion.precargar);');
    expect(pantallas).not.toContain('registro.push(definicion.cargar)');
  });

  it('cada pantalla que usa el router sale de pantallas.tsx y cada una de pantallas.tsx está en el router', () => {
    const exportadas = [...pantallas.matchAll(/export const (\w+Page)\b/g)].map((m) => m[1]).sort();
    const enRouter = [...router.matchAll(/<(\w+Page)\b/g)].map((m) => m[1]);
    expect([...new Set(enRouter)].sort()).toEqual(exportadas);
  });

  it('los `import(` dinámicos que hay fuera de pantallas.tsx son solo los de la ayuda (que también se precargan) y el de la simulación del cobro, que solo existe en desarrollo', () => {
    const fuera = archivosDeCodigo('src')
      .filter((ruta) => normalizar(ruta) !== 'src/app/pantallas.tsx')
      .filter((ruta) => /\bimport\(/.test(readFileSync(ruta, 'utf8')))
      .map((ruta) => normalizar(ruta));
    // `suscripcion-api.ts` importa la simulación SOLO dentro de `if (import.meta.env.DEV)`: en el build desaparece (lo asegura
    // `suscripcion-simulacion-aislada.test.ts`). No es una pantalla ni se precarga.
    expect(fuera).toEqual(['src/features/ayuda/ayuda-lazy.ts', 'src/features/suscripcion/suscripcion-api.ts']);
    expect(CARGAS_DE_AYUDA).toHaveLength(3);
  });

  it('las pantallas de acceso van al final de la precarga (primero lo que se usa todos los días)', () => {
    const orden = [...pantallas.matchAll(/export const (\w+Page)\b/g)].map((m) => m[1]);
    expect(orden[0]).toBe('InicioPage');
    expect(orden.slice(-4)).toEqual(['LoginPage', 'ForgotPasswordPage', 'ResetPasswordPage', 'RegisterPage']);
  });
});
