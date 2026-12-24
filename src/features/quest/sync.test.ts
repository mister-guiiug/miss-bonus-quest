import { beforeEach, describe, expect, it, vi } from 'vitest';
import { foyerSeed } from './catalogue.ts';
import { MASQUE } from './codes.ts';

const rpc = vi.hoisted(() => vi.fn());

vi.mock('../../backend/index.ts', () => ({ coverage: { kind: 'supabase' } }));
vi.mock('../../backend/supabase.ts', () => ({
  supabase: { missing: () => [], getClient: async () => ({ rpc }) },
}));

const { enfilerPush, foyerPushQueue, rejoindreCoparent, rejoindreParCode } =
  await import('./sync.ts');

beforeEach(() => rpc.mockReset());

describe('rejoindre par code', () => {
  it('un code inconnu n’est pas une panne', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await rejoindreParCode('K7M4QX')).toBe('code-invalide');
  });

  it('une panne n’est pas un code inconnu', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'fetch failed' } });
    expect(await rejoindreParCode('K7M4QX')).toBe('sync-echec');
  });

  it('la limite d’essais se dit aussi au co-parent', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'rate-limit' } });
    expect(await rejoindreCoparent('K7M4QX')).toBe('sync-rate-limit');
  });
});

describe('enfilerPush', () => {
  it.each([
    ['un code commun', { codeEnfant: 'BONUS' }],
    ['un code masqué', { codeCoparent: MASQUE }],
  ])('ne met pas en file un foyer qui porte %s', (_, codes) => {
    const enqueue = vi.spyOn(foyerPushQueue(), 'enqueue');
    enfilerPush({ ...foyerSeed(), ...codes });
    expect(enqueue).not.toHaveBeenCalled();
  });
});
