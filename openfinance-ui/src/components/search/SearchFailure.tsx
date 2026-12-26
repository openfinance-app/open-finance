import { useTranslation } from 'react-i18next';
import { QueryError } from '@/components/ui/QueryError';
import type { SearchResultType } from '@/types/search';

interface SearchFailureProps {
  incompleteTypes?: SearchResultType[];
  onRetry: () => void;
  retrying?: boolean;
}

export function SearchFailure({ incompleteTypes, onRetry, retrying }: SearchFailureProps) {
  const { t } = useTranslation('errors');
  const types = incompleteTypes?.map(type => t(`search.types.${type}`)).join(', ');
  return (
    <QueryError
      message={
        types ? (
          t('search.partial', { types })
        ) : (
          <>
            <strong className="block">{t('search.failed')}</strong>
            <span>{t('search.error')}</span>
          </>
        )
      }
      onRetry={onRetry}
      retrying={retrying}
    />
  );
}
