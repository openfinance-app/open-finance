import { SearchableSelect, type SearchableSelectProps } from '@/components/ui/SearchableSelect';
import type { Asset } from '@/types/asset';
import type { RealEstateProperty } from '@/types/realEstate';

interface AssetPickerProps extends Omit<SearchableSelectProps, 'options' | 'selectedValues'> {
  assets: readonly (Asset | RealEstateProperty)[];
  noneLabel?: string;
  /** Show a pre-existing link even when it is ineligible for a new selection. */
  existingLabel?: string;
}

export function AssetPicker({
  assets,
  noneLabel,
  existingLabel,
  value,
  ...props
}: AssetPickerProps) {
  return (
    <SearchableSelect
      {...props}
      value={value}
      options={[
        ...(noneLabel == null ? [] : [{ value: '', label: noneLabel }]),
        ...(value && existingLabel && !assets.some(asset => String(asset.id) === value)
          ? [{ value, label: existingLabel }]
          : []),
        ...assets.map(asset => {
          const detail = 'address' in asset ? asset.address : asset.accountName;
          const label =
            'symbol' in asset && asset.symbol ? `${asset.name} (${asset.symbol})` : asset.name;
          return {
            value: String(asset.id),
            label,
            keywords: [detail, asset.currency],
            content: (
              <span className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  {label}
                  {detail && <span className="block text-xs text-text-secondary">{detail}</span>}
                </span>
                <span className="text-xs text-text-secondary">{asset.currency}</span>
              </span>
            ),
          };
        }),
      ]}
    />
  );
}
