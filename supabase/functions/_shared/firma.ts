// Verificación de la firma x-signature de los avisos de Mercado Pago.
// Manifiesto: `id:<data.id en minúsculas>;request-id:<x-request-id>;ts:<ts>;`, y se quita la
// parte cuyo valor no vino (según la documentación).
//
// A propósito NO hay ventana de tiempo sobre `ts`: los reintentos de Mercado Pago (cada
// 15 minutos) quedarían afuera. Repetir un aviso viejo es inofensivo: todo se vuelve a
// consultar a Mercado Pago y la base es idempotente.

const enc = new TextEncoder();

function hexABytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export interface EntradaFirma {
  secreto: string;
  xSignature: string | null;
  xRequestId: string | null;
  /** El `data.id` de la URL (query), tal cual vino; null si no vino. */
  dataId: string | null;
}

export async function verificarFirma(e: EntradaFirma): Promise<boolean> {
  if (!e.xSignature || e.xSignature.length > 512) return false;
  let ts: string | null = null;
  let v1: string | null = null;
  for (const trozo of e.xSignature.split(',')) {
    const i = trozo.indexOf('=');
    if (i < 0) continue;
    const clave = trozo.slice(0, i).trim();
    const valor = trozo.slice(i + 1).trim();
    if (clave === 'ts' && ts === null) ts = valor;
    else if (clave === 'v1' && v1 === null) v1 = valor;
  }
  if (!ts || !/^\d{1,20}$/.test(ts) || !v1) return false;
  const firma = hexABytes(v1);
  if (!firma) return false;

  let manifiesto = '';
  if (e.dataId) manifiesto += `id:${e.dataId.toLowerCase()};`;
  if (e.xRequestId) manifiesto += `request-id:${e.xRequestId};`;
  manifiesto += `ts:${ts};`;

  const llave = await crypto.subtle.importKey('raw', enc.encode(e.secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  // `verify` compara en tiempo constante (no se arma el hex esperado para comparar con ===).
  return crypto.subtle.verify('HMAC', llave, firma, enc.encode(manifiesto));
}
