import { create } from 'zustand';
import { createId } from '@mister-guiiug/dev-pwa-config/id';
import { archiverFoyer } from './archive.ts';
import { catalogueInitial } from './catalogue.ts';
import {
  MASQUE,
  completerCodes,
  hashCode,
  nouveauCode,
  porteCodesCommuns,
  renouvelerCodesCommuns,
} from './codes.ts';
import {
  avancerStreak,
  jourParis,
  minutesGagneesJour,
  minutesPourActe,
  soldeMinutes,
} from './economy.ts';
import {
  clearFoyer,
  exportFoyer,
  foyerStore,
  importFoyer,
} from './persistence.ts';
import type {
  Acte,
  Declaration,
  Foyer,
  Membre,
  MouvementSolde,
  PorteeActe,
  SessionLocale,
  StreakConfig,
} from './types.ts';
import { streakKey } from './types.ts';

const SESSION_KEY = 'miss-bonus-quest_session';
/** Le parent doit encore lire que ses codes ont changé (ADR 0020). */
const CODES_REMPLACES_KEY = 'miss-bonus-quest_codes-remplaces';
/** Sursis d’annulation après validation — ADR 0008 / 0017. */
export const UNDO_MS = 8_000;

let undoTimer: ReturnType<typeof setTimeout> | null = null;

export type ActeBrouillon = {
  titre: string;
  description: string;
  icone?: string | null;
  portee: PorteeActe;
  points: number;
  minutesDirectes: number;
  streak: StreakConfig | null;
  actif: boolean;
};

function lireSession(): SessionLocale | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SessionLocale;
  } catch {
    return null;
  }
}

function ecrireSession(session: SessionLocale | null) {
  if (!session) sessionStorage.removeItem(SESSION_KEY);
  else sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

interface QuestState {
  foyer: Foyer;
  session: SessionLocale | null;
  ready: boolean;
  /** Foyer distant en conflit — à trancher dans l’UI. */
  conflict: Foyer | null;
  /** Snapshot avant la dernière validation — annulable pendant UNDO_MS. */
  pendingUndo: Foyer | null;
  load: () => void;
  choisirRole: (session: SessionLocale) => void;
  quitterSession: () => void;
  /** Lie le compte Supabase au parent courant / propriétaire du foyer. */
  lierCompteParent: (authUserId: string, membreId?: string) => void;
  setConflict: (foyer: Foyer | null) => void;
  resoudreConflit: (choix: 'local' | 'cloud') => void;
  declarer: (acteId: string, participants: string[]) => string | null;
  valider: (declarationId: string, valideurId: string) => string | null;
  /** Valide plusieurs déclarations en un seul sursis. */
  validerPlusieurs: (
    declarationIds: string[],
    valideurId: string
  ) => string | null;
  /** Restaure le foyer d’avant la dernière validation (sursis). */
  annulerDerniereValidation: () => void;
  /** Solde le sursis sans restaurer — quitter l’écran / nouvelle mutation. */
  soldUndo: () => void;
  /** Transfert local de propriétaire vers un parent lié à un compte. */
  transfererOwner: (nouveauMembreId: string) => string | null;
  refuser: (
    declarationId: string,
    parentId: string,
    motif?: string
  ) => string | null;
  creditManuel: (
    acteId: string,
    enfantIds: string[],
    parentId: string
  ) => string | null;
  consommer: (
    enfantId: string,
    minutes: number,
    parentId: string
  ) => string | null;
  solde: (enfantId: string) => number;
  deverrouillerParCode: (
    code: string
  ) => { role: 'enfant' | 'coparent' | 'lecture' } | null;
  majFoyer: (patch: {
    nom?: string;
    pointsTaux?: number;
    minutesTaux?: number;
    plafondMinutesJour?: number | null;
    objectifMinutesSemaine?: number | null;
    accentColor?: string | null;
  }) => string | null;
  setPeutValider: (membreId: string, peutValider: boolean) => string | null;
  regenererCode: (quel: 'enfant' | 'coparent' | 'lecture') => string | null;
  /** Remplace les codes communs à tous les foyers. Vrai s'il y en avait. */
  remplacerCodesCommuns: () => boolean;
  /** Vrai tant que le parent n'a pas lu que ses codes ont changé. */
  codesRemplaces: boolean;
  acquitterCodesRemplaces: () => void;
  /**
   * Remplace le seed par un foyer nommé (premier lancement).
   * `enfants` vide → catalogue + parent seul.
   */
  creerFoyerPersonnalise: (opts: {
    nom: string;
    parentNom: string;
    enfants: string[];
  }) => string | null;
  definirPin: (membreId: string, pin: string | null) => Promise<string | null>;
  verifierPin: (membreId: string, pin: string) => Promise<boolean>;
  majAvatar: (
    membreId: string,
    patch: { avatarEmoji?: string | null; avatarColor?: string | null }
  ) => string | null;
  ajouterMembre: (
    role: 'parent' | 'enfant',
    displayName: string
  ) => string | null;
  retirerMembre: (membreId: string) => string | null;
  upsertActe: (
    acteId: string | null,
    brouillon: ActeBrouillon
  ) => string | null;
  setActeActif: (acteId: string, actif: boolean) => string | null;
  /**
   * Après code enfant : crée un profil sans session parent.
   * Renvoie l’id créé, ou un code d’erreur.
   */
  creerEnfantApresCode: (displayName: string) => string;
  /**
   * Applique un foyer distant. `force` écrase même si le local est plus récent.
   * Renvoie `conflit` si le local a un `updatedAt` plus récent.
   */
  appliquerFoyerDistant: (
    foyer: Foyer,
    opts?: { force?: boolean }
  ) => 'ok' | 'conflit';
  exportJson: () => string | null;
  importJson: (json: string) => number | null;
  reset: () => void;
}

function sauver(foyer: Foyer) {
  const stamped: Foyer = archiverFoyer({
    ...foyer,
    updatedAt: new Date().toISOString(),
  });
  foyerStore.save(stamped);
  return stamped;
}

function lireCodesRemplaces(): boolean {
  try {
    return localStorage.getItem(CODES_REMPLACES_KEY) === '1';
  } catch {
    return false;
  }
}

function ecrireCodesRemplaces(aLire: boolean): void {
  try {
    if (aLire) localStorage.setItem(CODES_REMPLACES_KEY, '1');
    else localStorage.removeItem(CODES_REMPLACES_KEY);
  } catch {
    /* navigation privée */
  }
}

function refuseSiLecture(get: () => QuestState): string | null {
  if (get().session?.lectureSeule) return 'lecture-seule';
  return null;
}

function depassePlafond(
  foyer: Foyer,
  enfantIds: string[],
  minutesAjout: number,
  jour: string
): boolean {
  const plafond = foyer.plafondMinutesJour;
  if (!plafond || plafond <= 0) return false;
  return enfantIds.some(
    id => minutesGagneesJour(foyer, id, jour) + minutesAjout > plafond
  );
}

function peutTrancher(
  foyer: Foyer,
  valideurId: string,
  decl: Declaration
): boolean {
  const m = foyer.membres.find(x => x.id === valideurId && x.actif);
  if (!m) return false;
  if (m.role === 'parent') return true;
  if (m.role === 'enfant' && m.peutValider) {
    return (
      decl.declarePar !== valideurId && !decl.participants.includes(valideurId)
    );
  }
  return false;
}

function signalerValidationFigee(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('quest:validation-figee'));
}

export const useQuest = create<QuestState>((set, get) => ({
  foyer: foyerStore.load(),
  session: null,
  ready: false,
  conflict: null,
  pendingUndo: null,
  codesRemplaces: false,

  load() {
    set({
      foyer: foyerStore.load(),
      session: lireSession(),
      codesRemplaces: lireCodesRemplaces(),
      ready: true,
    });
  },

  choisirRole(session) {
    get().soldUndo();
    ecrireSession(session);
    set({ session });
  },

  quitterSession() {
    get().soldUndo();
    ecrireSession(null);
    set({ session: null });
  },

  lierCompteParent(authUserId, membreId) {
    const { foyer, session } = get();
    const cible = membreId ?? session?.membreId;
    const next: Foyer = {
      ...foyer,
      ownerAuthId: foyer.ownerAuthId ?? authUserId,
      membres: foyer.membres.map(m =>
        m.id === cible && m.role === 'parent' ? { ...m, authUserId } : m
      ),
    };
    set({ foyer: sauver(next) });
  },

  setConflict(foyer) {
    set({ conflict: foyer });
  },

  resoudreConflit(choix) {
    const { conflict, foyer } = get();
    if (!conflict) return;
    if (choix === 'cloud') {
      const complet = completerCodes(conflict, foyer);
      foyerStore.save(complet);
      set({ foyer: complet, conflict: null });
      return;
    }
    set({ conflict: null, foyer: sauver(completerCodes(foyer, conflict)) });
  },

  declarer(acteId, participants) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session || session.role !== 'enfant') return 'session-enfant-requise';
    const acte = foyer.actes.find(a => a.id === acteId && a.actif);
    if (!acte) return 'acte-inconnu';

    const deja = foyer.declarations.some(
      d =>
        d.acteId === acteId &&
        d.declarePar === session.membreId &&
        d.statut === 'en_attente'
    );
    if (deja) return 'deja-en-attente';

    const parts =
      acte.portee === 'collectif'
        ? participants.length > 0
          ? participants
          : [session.membreId]
        : [session.membreId];

    const declaration: Declaration = {
      id: createId('decl'),
      acteId,
      declarePar: session.membreId,
      statut: 'en_attente',
      motifRefus: null,
      validePar: null,
      participants: parts,
      createdAt: new Date().toISOString(),
      decidedAt: null,
    };

    const next = {
      ...foyer,
      declarations: [declaration, ...foyer.declarations],
    };
    set({ foyer: sauver(next) });
    return null;
  },

  valider(declarationId, valideurId) {
    return get().validerPlusieurs([declarationId], valideurId);
  },

  validerPlusieurs(declarationIds, valideurId) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    const { foyer } = get();
    const ids = [...new Set(declarationIds)];
    if (ids.length === 0) return 'declaration-inconnue';

    get().soldUndo();
    const avant: Foyer = structuredClone(foyer);
    let working: Foyer = structuredClone(foyer);
    const now = new Date().toISOString();
    const jour = jourParis(now);

    for (const declarationId of ids) {
      const decl = working.declarations.find(d => d.id === declarationId);
      if (!decl || decl.statut !== 'en_attente') return 'deja-decidee';
      if (!peutTrancher(working, valideurId, decl)) return 'parent-inconnu';

      const acte = working.actes.find(a => a.id === decl.acteId);
      if (!acte) return 'acte-inconnu';

      const { minutes, fromPoints } = minutesPourActe(
        acte,
        working.pointsTaux,
        working.minutesTaux
      );
      if (depassePlafond(working, decl.participants, minutes, jour)) {
        return 'plafond-jour';
      }

      const mouvements: MouvementSolde[] = [...working.mouvements];
      const streaks = { ...working.streaks };
      for (const enfantId of decl.participants) {
        mouvements.push({
          id: createId('mvt'),
          enfantId,
          type: 'credit_validation',
          minutes,
          pointsSource: fromPoints > 0 ? acte.points : null,
          declarationId: decl.id,
          note: null,
          createdAt: now,
          createdBy: valideurId,
        });
        const key = streakKey(enfantId, acte.id);
        const { progress, bonusMinutes, bonusPoints } = avancerStreak(
          streaks[key],
          acte,
          jour,
          working.pointsTaux,
          working.minutesTaux
        );
        streaks[key] = progress;
        if (bonusMinutes > 0) {
          mouvements.push({
            id: createId('mvt'),
            enfantId,
            type: 'bonus_streak',
            minutes: bonusMinutes,
            pointsSource: bonusPoints > 0 ? bonusPoints : null,
            declarationId: decl.id,
            note: `Palier ${acte.streak?.joursRequis ?? 0} jours`,
            createdAt: now,
            createdBy: valideurId,
          });
        }
      }
      working = {
        ...working,
        updatedAt: now,
        mouvements,
        streaks,
        declarations: working.declarations.map(d =>
          d.id === declarationId
            ? {
                ...d,
                statut: 'validee' as const,
                validePar: valideurId,
                decidedAt: now,
              }
            : d
        ),
      };
    }

    set({ foyer: working, pendingUndo: avant });
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      undoTimer = null;
      const state = get();
      if (state.pendingUndo) {
        foyerStore.save(state.foyer);
        set({ pendingUndo: null });
        signalerValidationFigee();
      }
    }, UNDO_MS);
    return null;
  },

  annulerDerniereValidation() {
    const { pendingUndo } = get();
    if (!pendingUndo) return;
    if (undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
    // Le port n’a jamais reçu la validation.
    set({ foyer: pendingUndo, pendingUndo: null });
  },

  soldUndo() {
    const { pendingUndo, foyer } = get();
    if (undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
    // ADR 0018 : la validation n’atteint le port qu’à l’expiration / soldage.
    if (pendingUndo) {
      foyerStore.save(foyer);
      signalerValidationFigee();
    }
    set({ pendingUndo: null });
  },

  transfererOwner(nouveauMembreId) {
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const actuel = foyer.membres.find(m => m.id === session.membreId);
    if (!actuel || actuel.role !== 'parent') return 'parent-inconnu';
    if (
      foyer.ownerAuthId &&
      actuel.authUserId &&
      foyer.ownerAuthId !== actuel.authUserId
    ) {
      return 'pas-proprietaire';
    }
    const cible = foyer.membres.find(
      m => m.id === nouveauMembreId && m.role === 'parent' && m.actif
    );
    if (!cible) return 'membre-inconnu';
    if (!cible.authUserId) return 'owner-sans-auth';
    if (cible.id === actuel.id) return 'soi-interdit';
    const next: Foyer = {
      ...foyer,
      ownerAuthId: cible.authUserId,
    };
    get().soldUndo();
    set({ foyer: sauver(next) });
    return null;
  },

  refuser(declarationId, valideurId, motif) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer } = get();
    const decl = foyer.declarations.find(d => d.id === declarationId);
    if (!decl) return 'declaration-inconnue';
    if (decl.statut !== 'en_attente') return 'deja-decidee';
    if (!peutTrancher(foyer, valideurId, decl)) return 'parent-inconnu';

    const now = new Date().toISOString();
    const next: Foyer = {
      ...foyer,
      declarations: foyer.declarations.map(d =>
        d.id === declarationId
          ? {
              ...d,
              statut: 'refusee' as const,
              motifRefus: motif?.trim() || null,
              validePar: valideurId,
              decidedAt: now,
            }
          : d
      ),
    };
    set({ foyer: sauver(next) });
    return null;
  },

  creditManuel(acteId, enfantIds, parentId) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer } = get();
    const parent = foyer.membres.find(
      m => m.id === parentId && m.role === 'parent'
    );
    if (!parent) return 'parent-inconnu';
    const acte = foyer.actes.find(a => a.id === acteId && a.actif);
    if (!acte) return 'acte-inconnu';
    if (enfantIds.length === 0) return 'enfants-requis';

    const now = new Date().toISOString();
    const { minutes, fromPoints } = minutesPourActe(
      acte,
      foyer.pointsTaux,
      foyer.minutesTaux
    );
    if (depassePlafond(foyer, enfantIds, minutes, jourParis(now))) {
      return 'plafond-jour';
    }

    const declaration: Declaration = {
      id: createId('decl'),
      acteId,
      declarePar: parentId,
      statut: 'validee',
      motifRefus: null,
      validePar: parentId,
      participants: enfantIds,
      createdAt: now,
      decidedAt: now,
    };

    const mouvements: MouvementSolde[] = [
      ...foyer.mouvements,
      ...enfantIds.map(enfantId => ({
        id: createId('mvt'),
        enfantId,
        type: 'credit_manuel' as const,
        minutes,
        pointsSource: fromPoints > 0 ? acte.points : null,
        declarationId: declaration.id,
        note: 'Crédit parent',
        createdAt: now,
        createdBy: parentId,
      })),
    ];

    const next: Foyer = {
      ...foyer,
      declarations: [declaration, ...foyer.declarations],
      mouvements,
    };
    set({ foyer: sauver(next) });
    return null;
  },

  consommer(enfantId, minutes, parentId) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer } = get();
    const parent = foyer.membres.find(
      m => m.id === parentId && m.role === 'parent'
    );
    if (!parent) return 'parent-inconnu';
    if (minutes <= 0) return 'minutes-invalides';
    const enfant = foyer.membres.find(
      m => m.id === enfantId && m.role === 'enfant'
    );
    if (!enfant) return 'enfant-inconnu';

    const dispo = soldeMinutes(foyer, enfantId);
    const debit = Math.min(minutes, dispo);
    if (debit <= 0) return 'solde-vide';

    const now = new Date().toISOString();
    const mouvement: MouvementSolde = {
      id: createId('mvt'),
      enfantId,
      type: 'consommation',
      minutes: -debit,
      pointsSource: null,
      declarationId: null,
      note: null,
      createdAt: now,
      createdBy: parentId,
    };
    const next: Foyer = {
      ...foyer,
      mouvements: [mouvement, ...foyer.mouvements],
    };
    set({ foyer: sauver(next) });
    return null;
  },

  solde(enfantId) {
    return soldeMinutes(get().foyer, enfantId);
  },

  deverrouillerParCode(code) {
    const c = code.trim().toUpperCase();
    if (c === MASQUE) return null;
    const { foyer } = get();
    if (c === foyer.codeEnfant.toUpperCase()) return { role: 'enfant' };
    if (c === foyer.codeCoparent.toUpperCase()) return { role: 'coparent' };
    if (foyer.codeLecture && c === foyer.codeLecture.toUpperCase()) {
      return { role: 'lecture' };
    }
    return null;
  },

  majFoyer(patch) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const next: Foyer = {
      ...foyer,
      nom: patch.nom?.trim() || foyer.nom,
      pointsTaux: patch.pointsTaux ?? foyer.pointsTaux,
      minutesTaux: patch.minutesTaux ?? foyer.minutesTaux,
      plafondMinutesJour:
        patch.plafondMinutesJour !== undefined
          ? patch.plafondMinutesJour
          : foyer.plafondMinutesJour,
      objectifMinutesSemaine:
        patch.objectifMinutesSemaine !== undefined
          ? patch.objectifMinutesSemaine
          : foyer.objectifMinutesSemaine,
      accentColor:
        patch.accentColor !== undefined ? patch.accentColor : foyer.accentColor,
    };
    if (next.pointsTaux <= 0) return 'taux-invalide';
    if (next.minutesTaux < 0) return 'taux-invalide';
    set({ foyer: sauver(next) });
    return null;
  },

  setPeutValider(membreId, peutValider) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const cible = foyer.membres.find(
      m => m.id === membreId && m.role === 'enfant'
    );
    if (!cible) return 'enfant-inconnu';
    const next: Foyer = {
      ...foyer,
      membres: foyer.membres.map(m =>
        m.id === membreId ? { ...m, peutValider } : m
      ),
    };
    set({ foyer: sauver(next) });
    return null;
  },

  creerFoyerPersonnalise({ nom, parentNom, enfants }) {
    get().soldUndo();
    const n = nom.trim() || 'Notre foyer';
    const pNom = parentNom.trim();
    if (!pNom) return 'nom-requis';
    const parent: Membre = {
      id: createId('membre'),
      role: 'parent',
      displayName: pNom,
      actif: true,
    };
    const kids: Membre[] = enfants
      .map(e => e.trim())
      .filter(Boolean)
      .map(displayName => ({
        id: createId('membre'),
        role: 'enfant' as const,
        displayName,
        actif: true,
      }));
    const next: Foyer = {
      id: createId('foyer'),
      nom: n,
      pointsTaux: 10,
      minutesTaux: 5,
      codeEnfant: nouveauCode(),
      codeCoparent: nouveauCode(),
      codeLecture: '',
      plafondMinutesJour: null,
      objectifMinutesSemaine: null,
      accentColor: null,
      membres: [parent, ...kids],
      actes: catalogueInitial(),
      declarations: [],
      mouvements: [],
      streaks: {},
      updatedAt: new Date().toISOString(),
    };
    ecrireSession(null);
    ecrireCodesRemplaces(false);
    set({ foyer: sauver(next), session: null, codesRemplaces: false });
    return null;
  },

  async definirPin(membreId, pin) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const cible = foyer.membres.find(
      m => m.id === membreId && m.role === 'enfant'
    );
    if (!cible) return 'enfant-inconnu';
    if (pin === null || pin === '') {
      const next: Foyer = {
        ...foyer,
        membres: foyer.membres.map(m =>
          m.id === membreId ? { ...m, pinHash: null } : m
        ),
      };
      set({ foyer: sauver(next) });
      return null;
    }
    if (!/^\d{4}$/.test(pin)) return 'pin-invalide';
    const pinHash = await hashCode(pin);
    const next: Foyer = {
      ...foyer,
      membres: foyer.membres.map(m =>
        m.id === membreId ? { ...m, pinHash } : m
      ),
    };
    set({ foyer: sauver(next) });
    return null;
  },

  async verifierPin(membreId, pin) {
    const { foyer } = get();
    const cible = foyer.membres.find(m => m.id === membreId);
    if (!cible?.pinHash) return true;
    if (!/^\d{4}$/.test(pin)) return false;
    const h = await hashCode(pin);
    return h === cible.pinHash;
  },

  majAvatar(membreId, patch) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session) return 'membre-inconnu';
    if (session.role === 'parent' || session.membreId === membreId) {
      const next: Foyer = {
        ...foyer,
        membres: foyer.membres.map(m =>
          m.id === membreId
            ? {
                ...m,
                avatarEmoji:
                  patch.avatarEmoji !== undefined
                    ? patch.avatarEmoji
                    : m.avatarEmoji,
                avatarColor:
                  patch.avatarColor !== undefined
                    ? patch.avatarColor
                    : m.avatarColor,
              }
            : m
        ),
      };
      set({ foyer: sauver(next) });
      return null;
    }
    return 'membre-inconnu';
  },

  regenererCode(quel) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const next: Foyer = {
      ...foyer,
      codeEnfant: quel === 'enfant' ? nouveauCode() : foyer.codeEnfant,
      codeCoparent: quel === 'coparent' ? nouveauCode() : foyer.codeCoparent,
      codeLecture:
        quel === 'lecture' ? nouveauCode() : (foyer.codeLecture ?? ''),
    };
    set({ foyer: sauver(next) });
    return null;
  },

  remplacerCodesCommuns() {
    const { foyer } = get();
    if (!porteCodesCommuns(foyer)) return false;
    ecrireCodesRemplaces(true);
    set({
      foyer: sauver(renouvelerCodesCommuns(foyer)),
      codesRemplaces: true,
    });
    return true;
  },

  acquitterCodesRemplaces() {
    ecrireCodesRemplaces(false);
    set({ codesRemplaces: false });
  },

  ajouterMembre(role, displayName) {
    const lecture = refuseSiLecture(get);
    if (lecture) return lecture;
    get().soldUndo();
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const nom = displayName.trim();
    if (!nom) return 'nom-requis';
    const membre: Membre = {
      id: createId('membre'),
      role,
      displayName: nom,
      actif: true,
    };
    const next: Foyer = { ...foyer, membres: [...foyer.membres, membre] };
    set({ foyer: sauver(next) });
    return null;
  },

  retirerMembre(membreId) {
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    if (membreId === session.membreId) return 'soi-interdit';
    const cible = foyer.membres.find(m => m.id === membreId);
    if (!cible) return 'membre-inconnu';
    const parentsActifs = foyer.membres.filter(
      m => m.role === 'parent' && m.actif && m.id !== membreId
    );
    if (cible.role === 'parent' && parentsActifs.length === 0) {
      return 'dernier-parent';
    }
    const next: Foyer = {
      ...foyer,
      membres: foyer.membres.map(m =>
        m.id === membreId ? { ...m, actif: false } : m
      ),
    };
    set({ foyer: sauver(next) });
    return null;
  },

  upsertActe(acteId, brouillon) {
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    const titre = brouillon.titre.trim();
    if (!titre) return 'titre-requis';
    if (brouillon.points < 0 || brouillon.minutesDirectes < 0) {
      return 'recompense-invalide';
    }

    let actes: Acte[];
    if (acteId) {
      if (!foyer.actes.some(a => a.id === acteId)) return 'acte-inconnu';
      actes = foyer.actes.map(a =>
        a.id === acteId
          ? {
              ...a,
              titre,
              description: brouillon.description.trim(),
              icone: brouillon.icone ?? a.icone ?? null,
              portee: brouillon.portee,
              points: brouillon.points,
              minutesDirectes: brouillon.minutesDirectes,
              streak: brouillon.streak,
              actif: brouillon.actif,
            }
          : a
      );
    } else {
      const ordre =
        foyer.actes.reduce((max, a) => Math.max(max, a.ordre), 0) + 1;
      actes = [
        ...foyer.actes,
        {
          id: createId('acte'),
          titre,
          description: brouillon.description.trim(),
          icone: brouillon.icone ?? null,
          portee: brouillon.portee,
          points: brouillon.points,
          minutesDirectes: brouillon.minutesDirectes,
          streak: brouillon.streak,
          actif: brouillon.actif,
          ordre,
        },
      ];
    }
    const next: Foyer = { ...foyer, actes };
    set({ foyer: sauver(next) });
    return null;
  },

  setActeActif(acteId, actif) {
    const { foyer, session } = get();
    if (!session || session.role !== 'parent') return 'parent-inconnu';
    if (!foyer.actes.some(a => a.id === acteId)) return 'acte-inconnu';
    const next: Foyer = {
      ...foyer,
      actes: foyer.actes.map(a => (a.id === acteId ? { ...a, actif } : a)),
    };
    set({ foyer: sauver(next) });
    return null;
  },

  creerEnfantApresCode(displayName) {
    const nom = displayName.trim();
    if (!nom) return 'nom-requis';
    const { foyer } = get();
    const membre: Membre = {
      id: createId('membre'),
      role: 'enfant',
      displayName: nom,
      actif: true,
    };
    const next: Foyer = { ...foyer, membres: [...foyer.membres, membre] };
    set({ foyer: sauver(next) });
    return membre.id;
  },

  appliquerFoyerDistant(foyer, opts) {
    const local = get().foyer;
    const distantAt = foyer.updatedAt ?? new Date(0).toISOString();
    const localAt = local.updatedAt ?? new Date(0).toISOString();
    if (!opts?.force && localAt > distantAt && local.id === foyer.id) {
      return 'conflit';
    }
    const normalized: Foyer = {
      ...completerCodes(foyer, local),
      updatedAt: foyer.updatedAt ?? distantAt,
    };
    foyerStore.save(normalized);
    set({ foyer: normalized });
    return 'ok';
  },

  exportJson() {
    return exportFoyer();
  },

  importJson(json) {
    try {
      const foyer = importFoyer(json);
      set({ foyer: sauver(foyer) });
      return foyer.membres.filter(m => m.role === 'enfant').length;
    } catch {
      return null;
    }
  },

  reset() {
    if (undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
    clearFoyer();
    ecrireSession(null);
    ecrireCodesRemplaces(false);
    set({
      foyer: foyerStore.load(),
      session: null,
      pendingUndo: null,
      conflict: null,
      codesRemplaces: false,
    });
  },
}));
