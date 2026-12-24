import { beforeEach, describe, expect, it } from 'vitest';
import { MASQUE } from './codes.ts';
import { useQuest } from './store.ts';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useQuest.getState().reset();
  useQuest.getState().load();
});

describe('useQuest MVP1', () => {
  it('déclare, valide et crédite le solde', () => {
    const state = useQuest.getState();
    const enfant = state.foyer.membres.find(m => m.role === 'enfant')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes.find(a => a.titre === 'Ranger sa chambre')!;

    state.choisirRole({ role: 'enfant', membreId: enfant.id });
    expect(state.declarer(acte.id, [])).toBeNull();

    const decl = useQuest.getState().foyer.declarations[0]!;
    expect(decl.statut).toBe('en_attente');

    useQuest.getState().choisirRole({ role: 'parent', membreId: parent.id });
    expect(useQuest.getState().valider(decl.id, parent.id)).toBeNull();

    // 15 pts → 7 min + 5 directes = 12
    expect(useQuest.getState().solde(enfant.id)).toBe(12);
    expect(useQuest.getState().foyer.declarations[0]!.statut).toBe('validee');
  });

  it('refuse une seconde déclaration en attente du même acte', () => {
    const state = useQuest.getState();
    const enfant = state.foyer.membres.find(m => m.role === 'enfant')!;
    const acte = state.foyer.actes[0]!;
    state.choisirRole({ role: 'enfant', membreId: enfant.id });
    expect(state.declarer(acte.id, [])).toBeNull();
    expect(useQuest.getState().declarer(acte.id, [])).toBe('deja-en-attente');
  });

  it('crédite manuellement et consomme sans passer sous zéro', () => {
    const state = useQuest.getState();
    const enfant = state.foyer.membres.find(m => m.role === 'enfant')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes.find(a => a.titre === 'Passer le balai')!;

    expect(state.creditManuel(acte.id, [enfant.id], parent.id)).toBeNull();
    // 10 pts → 5 + 5 directes = 10
    expect(useQuest.getState().solde(enfant.id)).toBe(10);

    expect(useQuest.getState().consommer(enfant.id, 4, parent.id)).toBeNull();
    expect(useQuest.getState().solde(enfant.id)).toBe(6);

    expect(useQuest.getState().consommer(enfant.id, 100, parent.id)).toBeNull();
    expect(useQuest.getState().solde(enfant.id)).toBe(0);
  });
});

describe('useQuest MVP2', () => {
  it('déverrouille par code enfant et co-parent', () => {
    const state = useQuest.getState();
    const { codeEnfant, codeCoparent } = state.foyer;
    expect(state.deverrouillerParCode(codeEnfant.toLowerCase())).toEqual({
      role: 'enfant',
    });
    expect(state.deverrouillerParCode(codeCoparent)).toEqual({
      role: 'coparent',
    });
    expect(state.deverrouillerParCode('XXXX')).toBeNull();
  });

  it('refuse une déclaration avec motif', () => {
    const state = useQuest.getState();
    const enfant = state.foyer.membres.find(m => m.role === 'enfant')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes[0]!;

    state.choisirRole({ role: 'enfant', membreId: enfant.id });
    expect(state.declarer(acte.id, [])).toBeNull();
    const decl = useQuest.getState().foyer.declarations[0]!;

    useQuest.getState().choisirRole({ role: 'parent', membreId: parent.id });
    expect(
      useQuest.getState().refuser(decl.id, parent.id, 'Pas assez soigné')
    ).toBeNull();

    const after = useQuest.getState().foyer.declarations[0]!;
    expect(after.statut).toBe('refusee');
    expect(after.motifRefus).toBe('Pas assez soigné');
    expect(useQuest.getState().solde(enfant.id)).toBe(0);
  });

  it('met à jour le foyer et régénère un code', () => {
    const state = useQuest.getState();
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    state.choisirRole({ role: 'parent', membreId: parent.id });

    expect(
      state.majFoyer({ nom: 'Chez nous', pointsTaux: 20, minutesTaux: 10 })
    ).toBeNull();
    expect(useQuest.getState().foyer.nom).toBe('Chez nous');
    expect(useQuest.getState().foyer.pointsTaux).toBe(20);

    const avant = useQuest.getState().foyer.codeEnfant;
    expect(useQuest.getState().regenererCode('enfant')).toBeNull();
    expect(useQuest.getState().foyer.codeEnfant).not.toBe(avant);
  });

  it('ajoute un enfant et crée un acte', () => {
    const state = useQuest.getState();
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    state.choisirRole({ role: 'parent', membreId: parent.id });

    expect(state.ajouterMembre('enfant', 'Nina')).toBeNull();
    expect(
      useQuest.getState().foyer.membres.some(m => m.displayName === 'Nina')
    ).toBe(true);

    const avant = useQuest.getState().foyer.actes.length;
    expect(
      state.upsertActe(null, {
        titre: 'Vider le lave-vaisselle',
        description: 'tous les jours',
        portee: 'perso',
        points: 8,
        minutesDirectes: 2,
        streak: null,
        actif: true,
      })
    ).toBeNull();
    expect(useQuest.getState().foyer.actes.length).toBe(avant + 1);
  });
});

describe('useQuest MVP3', () => {
  it('horodate chaque mutation et détecte un conflit distant', () => {
    const state = useQuest.getState();
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    state.choisirRole({ role: 'parent', membreId: parent.id });

    const avant = useQuest.getState().foyer.updatedAt;
    expect(avant).toBeTruthy();

    expect(state.majFoyer({ nom: 'Plus tard' })).toBeNull();
    const apres = useQuest.getState().foyer.updatedAt;
    expect(apres >= avant).toBe(true);

    const local = useQuest.getState().foyer;
    const vieux = {
      ...local,
      nom: 'Ancien cloud',
      updatedAt: new Date(0).toISOString(),
    };
    expect(useQuest.getState().appliquerFoyerDistant(vieux)).toBe('conflit');
    expect(useQuest.getState().foyer.nom).toBe('Plus tard');

    expect(
      useQuest.getState().appliquerFoyerDistant(vieux, { force: true })
    ).toBe('ok');
    expect(useQuest.getState().foyer.nom).toBe('Ancien cloud');
  });

  it('crée un enfant après code sans session parent', () => {
    const state = useQuest.getState();
    expect(state.deverrouillerParCode(state.foyer.codeEnfant)).toEqual({
      role: 'enfant',
    });
    const id = state.creerEnfantApresCode('Léo');
    expect(id).not.toBe('nom-requis');
    expect(
      useQuest
        .getState()
        .foyer.membres.some(m => m.id === id && m.displayName === 'Léo')
    ).toBe(true);
    expect(state.creerEnfantApresCode('  ')).toBe('nom-requis');
  });

  it('lie le compte parent et résout un conflit', () => {
    const state = useQuest.getState();
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    state.choisirRole({ role: 'parent', membreId: parent.id });
    state.lierCompteParent('auth-uid-1');
    expect(useQuest.getState().foyer.ownerAuthId).toBe('auth-uid-1');
    expect(
      useQuest.getState().foyer.membres.find(m => m.id === parent.id)!
        .authUserId
    ).toBe('auth-uid-1');

    const local = useQuest.getState().foyer;
    const cloud = {
      ...local,
      nom: 'Cloud',
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
    };
    expect(useQuest.getState().appliquerFoyerDistant(cloud)).toBe('ok');
    expect(useQuest.getState().foyer.nom).toBe('Cloud');

    useQuest.getState().majFoyer({ nom: 'Plus récent local' });
    const olderCloud = {
      ...useQuest.getState().foyer,
      nom: 'Ancien',
      updatedAt: new Date(0).toISOString(),
    };
    expect(useQuest.getState().appliquerFoyerDistant(olderCloud)).toBe(
      'conflit'
    );
    useQuest.getState().setConflict(olderCloud);
    useQuest.getState().resoudreConflit('cloud');
    expect(useQuest.getState().foyer.nom).toBe('Ancien');
    expect(useQuest.getState().conflict).toBeNull();
  });

  it('édite la série d’un acte', () => {
    const state = useQuest.getState();
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes[0]!;
    state.choisirRole({ role: 'parent', membreId: parent.id });

    expect(
      state.upsertActe(acte.id, {
        titre: acte.titre,
        description: acte.description,
        portee: acte.portee,
        points: acte.points,
        minutesDirectes: acte.minutesDirectes,
        streak: { joursRequis: 5, bonusPoints: 15, bonusMinutes: 3 },
        actif: true,
      })
    ).toBeNull();

    const maj = useQuest.getState().foyer.actes.find(a => a.id === acte.id)!;
    expect(maj.streak).toEqual({
      joursRequis: 5,
      bonusPoints: 15,
      bonusMinutes: 3,
    });
  });
});

describe('useQuest MVP5', () => {
  it('annule une validation pendant le sursis (port non écrit)', () => {
    const state = useQuest.getState();
    const enfant = state.foyer.membres.find(m => m.role === 'enfant')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes.find(a => a.titre === 'Ranger sa chambre')!;

    state.choisirRole({ role: 'enfant', membreId: enfant.id });
    expect(state.declarer(acte.id, [])).toBeNull();
    const decl = useQuest.getState().foyer.declarations[0]!;

    useQuest.getState().choisirRole({ role: 'parent', membreId: parent.id });
    expect(useQuest.getState().valider(decl.id, parent.id)).toBeNull();
    expect(useQuest.getState().solde(enfant.id)).toBe(12);
    expect(useQuest.getState().pendingUndo).not.toBeNull();

    useQuest.getState().annulerDerniereValidation();
    expect(useQuest.getState().solde(enfant.id)).toBe(0);
    expect(useQuest.getState().foyer.declarations[0]!.statut).toBe(
      'en_attente'
    );
    expect(useQuest.getState().pendingUndo).toBeNull();
  });

  it('refuse une validation si le plafond journalier est atteint', () => {
    const state = useQuest.getState();
    const enfant = state.foyer.membres.find(m => m.role === 'enfant')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes.find(a => a.titre === 'Faire son lit')!;
    state.choisirRole({ role: 'parent', membreId: parent.id });
    expect(state.majFoyer({ plafondMinutesJour: 5 })).toBeNull();
    expect(state.creditManuel(acte.id, [enfant.id], parent.id)).toBeNull();
    expect(
      useQuest.getState().creditManuel(acte.id, [enfant.id], parent.id)
    ).toBe('plafond-jour');
  });

  it('transfère le propriétaire vers un parent lié', () => {
    const state = useQuest.getState();
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    state.choisirRole({ role: 'parent', membreId: parent.id });
    state.lierCompteParent('auth-a', parent.id);
    expect(state.ajouterMembre('parent', 'Autre')).toBeNull();
    const autre = useQuest
      .getState()
      .foyer.membres.find(m => m.displayName === 'Autre')!;
    useQuest.getState().lierCompteParent('auth-b', autre.id);

    expect(useQuest.getState().transfererOwner(autre.id)).toBeNull();
    expect(useQuest.getState().foyer.ownerAuthId).toBe('auth-b');
  });
});

describe('useQuest MVP7', () => {
  it('valide plusieurs déclarations en un seul sursis', () => {
    const state = useQuest.getState();
    const lea = state.foyer.membres.find(m => m.displayName === 'Léa')!;
    const tom = state.foyer.membres.find(m => m.displayName === 'Tom')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const lit = state.foyer.actes.find(a => a.titre === 'Faire son lit')!;
    const chambre = state.foyer.actes.find(
      a => a.titre === 'Ranger sa chambre'
    )!;

    state.choisirRole({ role: 'enfant', membreId: lea.id });
    expect(state.declarer(lit.id, [])).toBeNull();
    state.choisirRole({ role: 'enfant', membreId: tom.id });
    expect(useQuest.getState().declarer(chambre.id, [])).toBeNull();

    const ids = useQuest
      .getState()
      .foyer.declarations.filter(d => d.statut === 'en_attente')
      .map(d => d.id);
    expect(ids.length).toBe(2);

    useQuest.getState().choisirRole({ role: 'parent', membreId: parent.id });
    expect(useQuest.getState().validerPlusieurs(ids, parent.id)).toBeNull();
    expect(
      useQuest.getState().foyer.declarations.filter(d => d.statut === 'validee')
        .length
    ).toBe(2);
    expect(useQuest.getState().pendingUndo).not.toBeNull();
  });

  it('laisse un aîné valider la déclaration d’un plus jeune', () => {
    const state = useQuest.getState();
    const lea = state.foyer.membres.find(m => m.displayName === 'Léa')!;
    const tom = state.foyer.membres.find(m => m.displayName === 'Tom')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes.find(a => a.titre === 'Faire son lit')!;

    state.choisirRole({ role: 'parent', membreId: parent.id });
    expect(state.setPeutValider(lea.id, true)).toBeNull();

    state.choisirRole({ role: 'enfant', membreId: tom.id });
    expect(useQuest.getState().declarer(acte.id, [])).toBeNull();
    const decl = useQuest.getState().foyer.declarations[0]!;

    useQuest.getState().choisirRole({ role: 'enfant', membreId: lea.id });
    expect(useQuest.getState().valider(decl.id, lea.id)).toBeNull();
    expect(useQuest.getState().foyer.declarations[0]!.statut).toBe('validee');
    expect(useQuest.getState().foyer.declarations[0]!.validePar).toBe(lea.id);
  });

  it('refuse qu’un aîné valide sa propre déclaration', () => {
    const state = useQuest.getState();
    const lea = state.foyer.membres.find(m => m.displayName === 'Léa')!;
    const parent = state.foyer.membres.find(m => m.role === 'parent')!;
    const acte = state.foyer.actes.find(a => a.titre === 'Faire son lit')!;

    state.choisirRole({ role: 'parent', membreId: parent.id });
    expect(state.setPeutValider(lea.id, true)).toBeNull();

    state.choisirRole({ role: 'enfant', membreId: lea.id });
    expect(useQuest.getState().declarer(acte.id, [])).toBeNull();
    const decl = useQuest.getState().foyer.declarations[0]!;
    expect(useQuest.getState().valider(decl.id, lea.id)).toBe('parent-inconnu');
  });
});

describe('codes d’invitation (ADR 0020)', () => {
  const creer = () => {
    useQuest.getState().creerFoyerPersonnalise({
      nom: 'Chez nous',
      parentNom: 'Sam',
      enfants: ['Nina'],
    });
    return useQuest.getState().foyer;
  };

  it('deux foyers créés n’ont aucun code en commun', () => {
    const a = creer();
    const b = creer();
    const codes = [a.codeEnfant, a.codeCoparent, b.codeEnfant, b.codeCoparent];
    expect(new Set(codes).size).toBe(4);
    for (const code of codes) expect(code).toMatch(/^[A-Z2-9]{6}$/);
  });

  it('le foyer de démonstration non plus', () => {
    const { foyer } = useQuest.getState();
    expect(foyer.codeEnfant).not.toBe('BONUS');
    expect(foyer.codeCoparent).not.toBe('PARENT');
  });

  it('remplace les codes communs d’un foyer déjà créé, et le retient', () => {
    const foyer = { ...creer(), codeEnfant: 'BONUS', codeCoparent: 'PARENT' };
    useQuest.getState().appliquerFoyerDistant(foyer, { force: true });

    expect(useQuest.getState().remplacerCodesCommuns()).toBe(true);
    const apres = useQuest.getState();
    expect(apres.foyer.codeEnfant).not.toBe('BONUS');
    expect(apres.foyer.codeCoparent).not.toBe('PARENT');
    expect(apres.foyer.updatedAt >= foyer.updatedAt).toBe(true);
    expect(apres.codesRemplaces).toBe(true);

    // L'avis survit au rechargement tant que le parent ne l'a pas lu.
    useQuest.setState({ codesRemplaces: false });
    useQuest.getState().load();
    expect(useQuest.getState().codesRemplaces).toBe(true);
    useQuest.getState().acquitterCodesRemplaces();
    useQuest.getState().load();
    expect(useQuest.getState().codesRemplaces).toBe(false);

    expect(useQuest.getState().remplacerCodesCommuns()).toBe(false);
  });

  it('un foyer reçu masqué n’efface pas les codes connus ici', () => {
    const local = creer();
    useQuest.getState().appliquerFoyerDistant({
      ...local,
      nom: 'Renommé',
      codeCoparent: MASQUE,
    });
    expect(useQuest.getState().foyer.nom).toBe('Renommé');
    expect(useQuest.getState().foyer.codeCoparent).toBe(local.codeCoparent);
  });

  it('« Garder cet appareil » reprend les codes de la version distante', () => {
    const distant = creer();
    useQuest
      .getState()
      .appliquerFoyerDistant(
        { ...distant, id: 'tablette', codeCoparent: MASQUE },
        { force: true }
      );
    useQuest.getState().setConflict({ ...distant, id: 'tablette' });
    useQuest.getState().resoudreConflit('local');
    expect(useQuest.getState().foyer.codeCoparent).toBe(distant.codeCoparent);
  });

  it('le masque n’ouvre aucune porte', () => {
    const local = creer();
    useQuest
      .getState()
      .appliquerFoyerDistant(
        { ...local, id: 'tablette', codeCoparent: MASQUE, codeLecture: MASQUE },
        { force: true }
      );
    expect(useQuest.getState().deverrouillerParCode(MASQUE)).toBeNull();
  });
});
