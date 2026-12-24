import type { Page } from '@playwright/test';

/**
 * Le code enfant du foyer de cet appareil, lu dans son stockage : il est tiré
 * au hasard à la création (ADR 0020), aucune spec ne peut le connaître.
 */
async function codeEnfant(page: Page): Promise<string> {
  const code = await page.evaluate(() => {
    const brut = localStorage.getItem('miss-bonus-quest_foyer');
    return brut ? JSON.parse(brut).data?.codeEnfant : null;
  });
  if (!code) throw new Error('aucun foyer enregistré sur cet appareil');
  return code;
}

/** Premier lancement : porte + formulaire de création (défauts Léa/Tom). */
export async function passerPorte(page: Page) {
  const creer = page.getByRole('button', { name: 'Créer mon foyer' });
  if (await creer.isVisible().catch(() => false)) {
    await creer.click();
  }
  const valider = page.getByRole('button', { name: 'Créer le foyer' });
  if (await valider.isVisible().catch(() => false)) {
    await valider.click();
  }
}

/** Déverrouille la porte enfant (code d’invitation), puis éventuellement choisit un profil. */
export async function deverrouillerEnfant(
  page: Page,
  opts: { code?: string; enfant?: string } = {}
) {
  await passerPorte(page);
  const code = opts.code ?? (await codeEnfant(page));
  await page.getByLabel('Code foyer').fill(code);
  await page.getByRole('button', { name: 'Déverrouiller' }).click();
  if (opts.enfant) {
    await page.getByRole('button', { name: opts.enfant }).click();
  }
}
