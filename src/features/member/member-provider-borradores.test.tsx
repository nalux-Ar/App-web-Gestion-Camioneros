import { act, useMemo, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Con miembro `no-member` (confirmado por la base) se borran los borradores de esa persona; con cualquier otra respuesta, no. Mock de
// supabase; el MemberProvider y la capa del borrador son los reales.
const h = vi.hoisted(() => ({
  responder: null as null | ((userId: string) => Promise<unknown>),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      let userId = '';
      const builder = {
        select: () => builder,
        eq: (_columna: string, valor: string) => {
          userId = valor;
          return builder;
        },
        maybeSingle: () => h.responder!(userId),
      };
      return builder;
    },
  },
}));

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { claveDeBorrador } from '@/features/borrador/borrador-sobre';
import { MemberProvider } from './member-provider';
import { useMember } from './use-member';
import type { MemberContextValue } from './member-context';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const YO = uuid(1);
const OTRA = uuid(8);
const MIO_GASTO = claveDeBorrador(YO, 'gasto');
const MIO_VIAJE = claveDeBorrador(YO, 'viaje');
const AJENO = claveDeBorrador(OTRA, 'viaje');
const TODOS = [MIO_GASTO, MIO_VIAJE, AJENO].sort();

const borradores = () =>
  Object.keys(localStorage)
    .filter((clave) => clave.startsWith('elan:borrador:'))
    .sort();

const fila = {
  rol: 'admin',
  tema: 'dark',
  color_acento: '#F59E0B',
  transportista_id: uuid(2),
  transportistas: { nombre: 'Cuenta de prueba' },
};

const probe: { ctx: MemberContextValue | null } = { ctx: null };
const ctl: { setUser: (id: string | null) => void } = { setUser: () => {} };

function Probe() {
  probe.ctx = useMember();
  return null;
}

function AuthHarness({ children }: { children: ReactNode }) {
  const [userId, setUserId] = useState<string | null>(YO);
  ctl.setUser = setUserId;
  const value = useMemo<AuthContextValue>(
    () => ({
      session: userId ? ({ access_token: 't' } as never) : null,
      user: userId ? ({ id: userId } as never) : null,
      status: 'ready',
      signOut: async () => ({ ok: true }),
    }),
    [userId],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

let root: Root;
let container: HTMLElement;

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function montar() {
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () => {
    root.render(
      <AuthHarness>
        <MemberProvider>
          <Probe />
        </MemberProvider>
      </AuthHarness>,
    );
  });
  await settle();
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  for (const clave of TODOS) localStorage.setItem(clave, 'x');
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('MemberProvider y los borradores', () => {
  it('no-member: se borran los de esa persona, no los de otra', async () => {
    h.responder = async () => ({ data: null, error: null });
    await montar();
    expect(probe.ctx!.status).toBe('no-member');
    expect(borradores()).toEqual([AJENO]);
  });

  it('con cuenta (ready): no se borra nada', async () => {
    h.responder = async () => ({ data: fila, error: null });
    await montar();
    expect(probe.ctx!.status).toBe('ready');
    expect(borradores()).toEqual(TODOS);
  });

  it('error de la base: no se borra nada', async () => {
    h.responder = async () => ({ data: null, error: { code: '42501', message: 'permission denied' } });
    await montar();
    expect(probe.ctx!.status).toBe('error');
    expect(borradores()).toEqual(TODOS);
  });

  it('sin señal (el pedido tira): no se borra nada', async () => {
    h.responder = async () => {
      throw new TypeError('Failed to fetch');
    };
    await montar();
    expect(probe.ctx!.status).toBe('error');
    expect(borradores()).toEqual(TODOS);
  });

  it('una respuesta «sin cuenta» que llega tarde, ya con otra persona, no borra', async () => {
    let soltar: (valor: unknown) => void = () => {};
    h.responder = (userId) =>
      userId === YO ? new Promise((r) => (soltar = r)) : Promise.resolve({ data: fila, error: null });
    await montar();
    await act(async () => ctl.setUser(OTRA));
    await settle();
    await act(async () => soltar({ data: null, error: null }));
    await settle();
    expect(borradores()).toEqual(TODOS);
  });
});
