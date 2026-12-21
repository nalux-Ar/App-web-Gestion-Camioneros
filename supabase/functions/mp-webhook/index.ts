import { registrarJson } from '../_shared/http.ts';
import { manejarWebhook } from '../_shared/webhook.ts';

// Entrada finita: solo conecta el entorno de Deno con la lógica de `_shared`.
Deno.serve((pedido) =>
  manejarWebhook(pedido, {
    leerEntorno: (nombre) => Deno.env.get(nombre),
    fetch: (entrada, init) => fetch(entrada, init),
    dormir: (ms) => new Promise((r) => setTimeout(r, ms)),
    ahora: () => Date.now(),
    registrar: registrarJson,
  }),
);
