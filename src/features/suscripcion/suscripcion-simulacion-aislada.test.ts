import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// La simulación de desarrollo (datos fabricados del cobro) tiene que DESAPARECER del build de producción. Dos garantías, que esta
// prueba mira en el código fuente: (1) el único módulo de producción que la nombra es `suscripcion-api.ts` y (2) cada vez que la
// importa lo hace con un `import()` dinámico DENTRO de un `if (import.meta.env.DEV)`: en el build esa condición vale `false`, la rama
// se descarta y el módulo no entra en ningún chunk. Un `import` estático arrastraría los datos de ejemplo a producción.
const normalizar = (ruta: string) => ruta.split(sep).join('/');

function archivosDeCodigo(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) return archivosDeCodigo(ruta);
    return /\.(ts|tsx)$/.test(nombre) && !/\.test\.(ts|tsx)$/.test(nombre) ? [ruta] : [];
  });
}

const produccion = archivosDeCodigo('src').map((ruta) => ({ ruta: normalizar(ruta), fuente: readFileSync(ruta, 'utf8') }));
const SIMULACION = 'src/features/suscripcion/suscripcion-simulacion.ts';
const nombraLaSimulacion = (fuente: string) => /suscripcion-simulacion|elan:simular-/.test(fuente);

describe('la simulación del cobro no llega a producción', () => {
  it('solo suscripcion-api.ts (y la propia simulación) nombran el módulo o sus claves de localStorage', () => {
    const que = produccion.filter((a) => a.ruta !== SIMULACION && nombraLaSimulacion(a.fuente)).map((a) => a.ruta);
    expect(que).toEqual(['src/features/suscripcion/suscripcion-api.ts']);
  });

  it('en suscripcion-api.ts no hay ningún `import` estático de la simulación y cada `import()` está dentro de `if (import.meta.env.DEV)`', () => {
    const api = produccion.find((a) => a.ruta === 'src/features/suscripcion/suscripcion-api.ts')!.fuente;
    expect(api).not.toMatch(/^\s*import[^;]*suscripcion-simulacion/m);
    const dinamicos = [...api.matchAll(/import\('\.\/suscripcion-simulacion'\)/g)];
    expect(dinamicos.length).toBeGreaterThan(0);
    for (const m of dinamicos) {
      // El `if (import.meta.env.DEV) {` más cercano hacia atrás tiene que abrir el bloque que contiene este import.
      const antes = api.slice(0, m.index);
      const apertura = antes.lastIndexOf('if (import.meta.env.DEV) {');
      expect(apertura).toBeGreaterThan(-1);
      const entre = antes.slice(apertura + 'if (import.meta.env.DEV) {'.length);
      // Sin llaves cerradas de más entre el `if` y el import: sigue dentro del bloque.
      const abiertas = (entre.match(/{/g) ?? []).length;
      const cerradas = (entre.match(/}/g) ?? []).length;
      expect(cerradas).toBeLessThanOrEqual(abiertas);
    }
  });

  it('la simulación solo se activa con `import.meta.env.DEV` (el resto de la app no la lee)', () => {
    const lectores = produccion.filter((a) => a.ruta !== SIMULACION && /localStorage\[?\.?\(?.*simular/.test(a.fuente));
    expect(lectores).toEqual([]);
  });
});
