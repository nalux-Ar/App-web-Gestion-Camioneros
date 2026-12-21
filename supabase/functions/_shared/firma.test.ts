// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { verificarFirma } from './firma.ts';
import { hmacHex } from './pruebas-ayuda.ts';

const SECRETO = 'secreto-de-prueba';

async function firmado(id: string | null, req: string | null, ts = '1704908010') {
  let m = '';
  if (id) m += `id:${id.toLowerCase()};`;
  if (req) m += `request-id:${req};`;
  m += `ts:${ts};`;
  return `ts=${ts},v1=${await hmacHex(SECRETO, m)}`;
}

describe('verificarFirma', () => {
  it('acepta una firma correcta', async () => {
    const x = await firmado('12345', 'req-1');
    expect(await verificarFirma({ secreto: SECRETO, xSignature: x, xRequestId: 'req-1', dataId: '12345' })).toBe(true);
  });

  it('con el id en mayúsculas en la URL usa la minúscula', async () => {
    const x = await firmado('abc123', 'req-1');
    expect(await verificarFirma({ secreto: SECRETO, xSignature: x, xRequestId: 'req-1', dataId: 'ABC123' })).toBe(true);
  });

  it('saca del manifiesto lo que no vino', async () => {
    const sinReq = await firmado('777', null);
    expect(await verificarFirma({ secreto: SECRETO, xSignature: sinReq, xRequestId: null, dataId: '777' })).toBe(true);
    const sinId = await firmado(null, 'r');
    expect(await verificarFirma({ secreto: SECRETO, xSignature: sinId, xRequestId: 'r', dataId: null })).toBe(true);
  });

  it('rechaza firma mala, otro secreto, otro id u otro request-id', async () => {
    const x = await firmado('12345', 'req-1');
    expect(await verificarFirma({ secreto: 'otro', xSignature: x, xRequestId: 'req-1', dataId: '12345' })).toBe(false);
    expect(await verificarFirma({ secreto: SECRETO, xSignature: x, xRequestId: 'req-1', dataId: '12346' })).toBe(false);
    expect(await verificarFirma({ secreto: SECRETO, xSignature: x, xRequestId: 'req-2', dataId: '12345' })).toBe(false);
    expect(await verificarFirma({ secreto: SECRETO, xSignature: x.replace(/.$/, (c) => (c === '0' ? '1' : '0')), xRequestId: 'req-1', dataId: '12345' })).toBe(false);
  });

  it('rechaza ausente, vacía, sin v1, sin ts, ts cambiado y largo distinto', async () => {
    const x = await firmado('12345', 'req-1');
    const v1 = x.split('v1=')[1]!;
    const base = { secreto: SECRETO, xRequestId: 'req-1', dataId: '12345' };
    expect(await verificarFirma({ ...base, xSignature: null })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: '' })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: 'ts=1704908010' })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `v1=${v1}` })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908011,v1=${v1}` })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908010,v1=${v1.slice(0, 62)}` })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908010,v1=${v1}00` })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908010,v1=${'z'.repeat(64)}` })).toBe(false);
  });

  it('con v1 o ts repetidos vale el primero: un segundo no puede colar nada', async () => {
    const x = await firmado('12345', 'req-1');
    const v1 = x.split('v1=')[1]!;
    const base = { secreto: SECRETO, xRequestId: 'req-1', dataId: '12345' };
    const mala = '0'.repeat(64);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908010,v1=${v1},v1=${mala}` })).toBe(true);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908010,v1=${mala},v1=${v1}` })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `ts=1,ts=1704908010,v1=${v1}` })).toBe(false);
    expect(await verificarFirma({ ...base, xSignature: `ts=1704908010,ts=1,v1=${v1}` })).toBe(true);
  });

  it('no pone ventana de tiempo: un ts viejo con firma buena sirve (los reintentos son inofensivos)', async () => {
    const x = await firmado('1', 'r', '1000');
    expect(await verificarFirma({ secreto: SECRETO, xSignature: x, xRequestId: 'r', dataId: '1' })).toBe(true);
  });
});
