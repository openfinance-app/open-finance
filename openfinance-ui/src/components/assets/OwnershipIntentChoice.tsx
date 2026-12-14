import { CreationOption } from '@/components/assets/CreationOption';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';

export function OwnershipIntentChoice({
  onSelect,
  onBack,
}: {
  onSelect: (intent: 'PURCHASE' | 'BUY' | 'GIFT' | 'PLANNED') => void;
  onBack: () => void;
}) {
  const { t } = useTranslation('assets');
  return (
    <div className="space-y-4">
      <p className="text-sm text-text-secondary">{t('ownership.intentPrompt')}</p>
      <div className="space-y-2">
        {(['PURCHASE', 'BUY', 'GIFT', 'PLANNED'] as const).map(intent => (
          <CreationOption
            key={intent}
            label={t(`ownership.intents.${intent}`)}
            description={t(`ownership.intentHints.${intent}`)}
            onSelect={() => onSelect(intent)}
          />
        ))}
      </div>
      <Button type="button" variant="secondary" onClick={onBack}>
        {t('ownership.previous')}
      </Button>
    </div>
  );
}
