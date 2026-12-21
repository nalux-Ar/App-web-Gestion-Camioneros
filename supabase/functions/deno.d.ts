// Declaración mínima del global `Deno` para que TypeScript revise las funciones sin
// instalar nada. Solo lo que usan los archivos index.ts; el resto del código
// (`_shared`) no depende de Deno y se prueba con vitest.
declare const Deno: {
  env: { get(nombre: string): string | undefined };
  serve(manejador: (pedido: Request) => Response | Promise<Response>): unknown;
};
