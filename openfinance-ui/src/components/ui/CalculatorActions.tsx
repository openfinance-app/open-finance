import { Calculator, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';

interface CalculatorActionsProps {
  /** Omit for calculators that submit a form. */
  onCalculate?: () => void;
  onReset: () => void;
  loadingLabel?: string;
}

export function CalculatorActions({ onCalculate, onReset, loadingLabel }: CalculatorActionsProps) {
  const { t } = useTranslation('tools');
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
      <Button
        type={onCalculate ? 'button' : 'submit'}
        onClick={onCalculate}
        isLoading={Boolean(loadingLabel)}
        className="flex-auto md:flex-none"
      >
        {!loadingLabel && <Calculator className="mr-2 size-4" aria-hidden="true" />}
        {loadingLabel ?? t('common.calculate')}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={Boolean(loadingLabel)}
        onClick={onReset}
        className="flex-auto md:flex-none"
      >
        <RefreshCw className="mr-2 size-4" aria-hidden="true" />
        {t('common.reset')}
      </Button>
    </div>
  );
}
