import { Button } from '@mister-guiiug/dev-pwa-config/react/button';
import { useI18n } from '../../i18n/index.ts';
import { useQuest } from './store.ts';

/**
 * Prévient le parent que ses codes d'invitation ont été remplacés (ADR 0020).
 * Une bannière et non un toast : les appareils des enfants sont coupés jusqu'à
 * ce que quelqu'un leur redonne le code.
 */
export function CodesBanner() {
  const { t } = useI18n();
  const foyer = useQuest(s => s.foyer);
  const session = useQuest(s => s.session);
  const codesRemplaces = useQuest(s => s.codesRemplaces);
  const acquitter = useQuest(s => s.acquitterCodesRemplaces);

  if (!codesRemplaces) return null;
  if (session?.role !== 'parent' || session.lectureSeule) return null;

  return (
    <div data-quest="auth-callout" role="status">
      <p data-quest="label">{t('quest.codesRemplacesTitle')}</p>
      <p data-quest="supporting">
        {t('quest.codesRemplacesBody', {
          enfant: foyer.codeEnfant,
          parent: foyer.codeCoparent,
        })}
      </p>
      <div data-quest="row">
        <Button size="sm" onClick={acquitter}>
          {t('quest.codesRemplacesOk')}
        </Button>
      </div>
    </div>
  );
}
