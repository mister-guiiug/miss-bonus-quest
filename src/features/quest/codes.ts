import { generateCode } from '@mister-guiiug/dev-pwa-config/pairing';
import type { Foyer } from './types.ts';

/**
 * Ce que la base rend à la place d'un code que l'appelant n'a pas à connaître
 * (`foyer_par_code`, migration 0012). Ce n'est jamais un code.
 */
export const MASQUE = '***';

/**
 * Les codes que TOUS les foyers portaient avant l'ADR 0020. La base ne les
 * honore plus ; ils ne vivent ici que pour être reconnus et remplacés.
 */
const CODE_ENFANT_COMMUN = 'BONUS';
const CODE_COPARENT_COMMUN = 'PARENT';

type Codes = Pick<Foyer, 'id' | 'codeEnfant' | 'codeCoparent' | 'codeLecture'>;

export function nouveauCode(): string {
  return generateCode(6, { alphabet: 'antiConfusion' });
}

export function porteCodesCommuns(foyer: Codes): boolean {
  return (
    foyer.codeEnfant === CODE_ENFANT_COMMUN ||
    foyer.codeCoparent === CODE_COPARENT_COMMUN
  );
}

/** Remplace les codes communs, et eux seuls. */
export function renouvelerCodesCommuns<T extends Codes>(foyer: T): T {
  return {
    ...foyer,
    codeEnfant:
      foyer.codeEnfant === CODE_ENFANT_COMMUN
        ? nouveauCode()
        : foyer.codeEnfant,
    codeCoparent:
      foyer.codeCoparent === CODE_COPARENT_COMMUN
        ? nouveauCode()
        : foyer.codeCoparent,
  };
}

/** Vrai si cet appareil ignore un des deux codes d'invitation. */
export function codesMasques(foyer: Codes): boolean {
  return foyer.codeEnfant === MASQUE || foyer.codeCoparent === MASQUE;
}

/** Remplit les codes masqués avec ceux d'une autre copie du MÊME foyer. */
export function completerCodes<T extends Codes>(foyer: T, autre: Codes): T {
  if (foyer.id !== autre.id) return foyer;
  const choisir = (ici: string, la: string, commun?: string) =>
    ici === MASQUE && la !== commun ? la : ici;
  return {
    ...foyer,
    codeEnfant: choisir(foyer.codeEnfant, autre.codeEnfant, CODE_ENFANT_COMMUN),
    codeCoparent: choisir(
      foyer.codeCoparent,
      autre.codeCoparent,
      CODE_COPARENT_COMMUN
    ),
    codeLecture: choisir(foyer.codeLecture ?? '', autre.codeLecture ?? ''),
  };
}

/**
 * Hash SHA-256 hex d’un code foyer (ADR 0016).
 * Même formule que `encode(digest(upper(trim(code)), 'sha256'), 'hex')` côté Postgres.
 */
export async function hashCode(code: string): Promise<string> {
  const normalized = code.trim().toUpperCase();
  const data = new TextEncoder().encode(normalized);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}
