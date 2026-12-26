import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';

interface QueryErrorProps {
  message: ReactNode;
  onRetry: () => void;
  retrying?: boolean;
}

/** Replace only the failed part of a view, keeping its filters and other data usable. */
export function QueryError({ message, onRetry, retrying }: QueryErrorProps) {
  const { t } = useTranslation('common');
  return (
    <Alert variant="error" className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="min-w-0 [overflow-wrap:anywhere]">{message}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        isLoading={retrying}
        onClick={() => onRetry()}
      >
        {t('retry')}
      </Button>
    </Alert>
  );
}
