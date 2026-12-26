import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { TagInput } from '@/components/transactions/TagInput';
import { useTagSuggestions } from '@/hooks/useTransactionTags';

type Props = Pick<
  ComponentProps<typeof TagInput>,
  'id' | 'aria-label' | 'aria-invalid' | 'aria-describedby' | 'disabled' | 'className' | 'onChange'
> & {
  defaultValue?: string[];
};

/** The draft includes the last tag even if Apply is pressed without Enter or a comma. */
export function BulkTagInput({ defaultValue = [], onChange, ...props }: Props) {
  const { t } = useTranslation('import');
  const suggestions = useTagSuggestions();
  const [selected, setSelected] = useState(defaultValue);
  return (
    <TagInput
      {...props}
      value={selected}
      maxTags={Infinity}
      onChange={tags => {
        setSelected(tags);
        onChange(tags);
      }}
      placeholder={t('review.details.tagPlaceholder')}
      suggestions={suggestions}
    />
  );
}
