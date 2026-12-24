import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../../i18n/index.ts';
import type { Foyer } from './types.ts';

/**
 * Ce que ces tests figent : aucun code commun à tous les foyers ne part vers
 * la base, le parent apprend que ses codes ont changé, et l'appareil de
 * l'enfant dit quand le sien ne marche plus.
 */

const auth = vi.hoisted(() => ({
  valeur: { signedIn: false, ready: true, user: null as { id: string } | null },
}));
const toast = vi.hoisted(() => ({ show: vi.fn() }));
const sync = vi.hoisted(() => ({
  enfilerPush: vi.fn(),
  rejoindreParCode: vi.fn(),
  tirerFoyer: vi.fn(),
}));

vi.mock('@mister-guiiug/dev-pwa-config/react/auth-provider', () => ({
  useAuthContext: () => auth.valeur,
}));
vi.mock('@mister-guiiug/dev-pwa-config/react/toast', () => ({
  useToast: () => toast,
}));
vi.mock('./sync.ts', () => ({
  ...sync,
  ecouterFoyer: async () => null,
  foyerPushQueue: () => ({ start: async () => undefined, stop: () => {} }),
  rejoindreCoparent: async () => 'code-invalide',
  syncDisponible: () => true,
}));

const { SyncBridge } = await import('./SyncBridge.tsx');
const { useQuest } = await import('./store.ts');

function monter() {
  return render(
    <I18nProvider>
      <SyncBridge />
    </I18nProvider>
  );
}

function poser(codes: Partial<Foyer>, role: 'parent' | 'enfant') {
  const { foyer } = useQuest.getState();
  useQuest
    .getState()
    .appliquerFoyerDistant({ ...foyer, ...codes }, { force: true });
  const membre = foyer.membres.find(m => m.role === role)!;
  useQuest.getState().choisirRole({
    role,
    membreId: membre.id,
    ...(role === 'enfant' ? { codeInvite: 'BONUS' } : {}),
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  auth.valeur = { signedIn: false, ready: true, user: null };
  sync.tirerFoyer.mockResolvedValue('sync-echec');
  sync.rejoindreParCode.mockResolvedValue('code-invalide');
  useQuest.getState().reset();
  useQuest.getState().load();
});

describe('SyncBridge et les codes d’invitation', () => {
  it('à la connexion, remplace les codes communs avant tout envoi', async () => {
    auth.valeur = { signedIn: true, ready: true, user: { id: 'u1' } };
    poser({ codeEnfant: 'BONUS', codeCoparent: 'PARENT' }, 'parent');
    monter();

    await waitFor(() => expect(sync.enfilerPush).toHaveBeenCalled());
    for (const [envoye] of sync.enfilerPush.mock.calls as [Foyer][]) {
      expect(envoye.codeEnfant).not.toBe('BONUS');
      expect(envoye.codeCoparent).not.toBe('PARENT');
    }

    const { codeEnfant } = useQuest.getState().foyer;
    expect(screen.getByText(new RegExp(codeEnfant))).toBeVisible();
    await userEvent.click(screen.getByRole('button'));
    expect(screen.queryByText(new RegExp(codeEnfant))).toBeNull();
  });

  it('n’envoie pas un foyer qui revient avec des codes communs', async () => {
    auth.valeur = { signedIn: true, ready: true, user: { id: 'u1' } };
    poser({ codeEnfant: 'BONUS', codeCoparent: 'PARENT' }, 'parent');
    monter();
    await waitFor(() => expect(sync.enfilerPush).toHaveBeenCalled());
    sync.enfilerPush.mockClear();

    // Un import d'une ancienne sauvegarde, par exemple.
    useQuest.getState().importJson(
      JSON.stringify({
        v: 1,
        data: { ...useQuest.getState().foyer, codeEnfant: 'BONUS' },
      })
    );
    await waitFor(() => expect(sync.enfilerPush).toHaveBeenCalled());
    for (const [envoye] of sync.enfilerPush.mock.calls as [Foyer][]) {
      expect(envoye.codeEnfant).not.toBe('BONUS');
    }
  });

  it('dit une fois à l’enfant que son code ne marche plus', async () => {
    poser({ ownerAuthId: 'u1' }, 'enfant');
    monter();
    await waitFor(() => expect(toast.show).toHaveBeenCalledTimes(1));
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(sync.rejoindreParCode).toHaveBeenCalledTimes(2));
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('se tait pour un foyer resté sur l’appareil, que la base ignore', async () => {
    poser({}, 'enfant');
    monter();
    await waitFor(() => expect(sync.rejoindreParCode).toHaveBeenCalled());
    await Promise.resolve();
    expect(toast.show).not.toHaveBeenCalled();
  });
});
