import { describe, expect, it } from 'vitest';
import { foyerSeed } from './catalogue.ts';
import {
  MASQUE,
  codesMasques,
  completerCodes,
  hashCode,
  porteCodesCommuns,
  renouvelerCodesCommuns,
} from './codes.ts';

const foyer = (codes: Partial<ReturnType<typeof foyerSeed>> = {}) => ({
  ...foyerSeed(),
  id: 'foyer_a',
  codeEnfant: 'K7M4QX',
  codeCoparent: 'W9RT2H',
  codeLecture: '',
  ...codes,
});

describe('hashCode', () => {
  it('normalise la casse et produit un hex SHA-256', async () => {
    const a = await hashCode('bonus');
    const b = await hashCode('BONUS');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('codes communs à tous les foyers', () => {
  it('ne renouvelle que ceux qui le sont', () => {
    const avant = foyer({ codeCoparent: 'PARENT' });
    expect(porteCodesCommuns(avant)).toBe(true);
    const apres = renouvelerCodesCommuns(avant);
    expect(apres.codeEnfant).toBe('K7M4QX');
    expect(apres.codeCoparent).toMatch(/^[A-Z2-9]{6}$/);
    expect(apres.codeCoparent).not.toBe('PARENT');
    expect(porteCodesCommuns(apres)).toBe(false);
  });
});

describe('codes masqués par la base (ADR 0020)', () => {
  const masque = foyer({ codeCoparent: MASQUE, codeLecture: MASQUE });

  it('se complètent avec ce que l’autre copie du foyer sait', () => {
    const complet = completerCodes(masque, foyer({ codeLecture: 'LECT22' }));
    expect(complet.codeCoparent).toBe('W9RT2H');
    expect(complet.codeLecture).toBe('LECT22');
    expect(codesMasques(complet)).toBe(false);
  });

  it('jamais avec ceux d’un autre foyer', () => {
    const complet = completerCodes(masque, foyer({ id: 'foyer_b' }));
    expect(codesMasques(complet)).toBe(true);
  });

  it('ni avec un code commun, que la base refuse', () => {
    const complet = completerCodes(masque, foyer({ codeCoparent: 'PARENT' }));
    expect(complet.codeCoparent).toBe(MASQUE);
  });
});
