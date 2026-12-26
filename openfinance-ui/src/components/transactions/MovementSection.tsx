import { QueryError } from '@/components/ui/QueryError';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useTranslation } from 'react-i18next';
import { useProperties } from '@/hooks/useRealEstate';
import { useAssets } from '@/hooks/useAssets';

interface Target {
  realEstateId?: number;
  assetId?: number;
}

interface Props extends Target {
  movementType?: string;
  date?: string;
  onChange: (target: Target) => void;
  error?: string;
  disabled?: boolean;
}

/** One target for the maintenance or improvement action selected by the parent form. */
export function MovementSection({
  realEstateId,
  assetId,
  onChange,
  error,
  disabled,
  movementType,
  date,
}: Props) {
  const { t } = useTranslation('transactions');
  const propertiesQuery = useProperties();
  const { data: properties = [] } = propertiesQuery;
  const assetsQuery = useAssets();
  const { data: assets = [] } = assetsQuery;
  const physicalAssets = assets.filter(asset => asset.isPhysical);
  const unavailable = (target: {
    acquisitionType?: string;
    isActive?: boolean;
    soldDate?: string;
    purchaseDate: string;
  }) =>
    target.isActive === false || (!!target.soldDate && !!date && date > target.soldDate)
      ? t('linkedOperation.inactiveTarget')
      : (movementType === 'CAPITAL_IMPROVEMENT' || movementType === 'MAINTENANCE') &&
          (target.acquisitionType === 'PLANNED' || (!!date && target.purchaseDate > date))
        ? t('linkedOperation.acquireFirst')
        : undefined;
  const value = realEstateId ? `property:${realEstateId}` : assetId ? `asset:${assetId}` : '';
  const targetOption = (
    kind: 'property' | 'asset',
    target: (typeof properties)[number] | (typeof physicalAssets)[number]
  ) => {
    const reason = unavailable(target);
    return {
      value: `${kind}:${target.id}`,
      label: reason ? `${target.name} — ${reason}` : target.name,
      disabled: !!reason,
      group:
        kind === 'property' ? t('linkedOperation.properties') : t('linkedOperation.physicalAssets'),
      keywords: [target.currency, 'address' in target ? target.address : target.symbol],
    };
  };
  return (
    <div className="space-y-1.5">
      <label htmlFor="operationTarget" className="block text-sm font-medium text-text-secondary">
        {t('linkedOperation.target')}
      </label>
      <SearchableSelect
        id="operationTarget"
        value={value}
        disabled={disabled || propertiesQuery.isLoading || assetsQuery.isLoading}
        aria-invalid={!!error}
        aria-describedby={error ? 'operation-target-error' : undefined}
        options={[
          { value: '', label: t('linkedOperation.selectTarget') },
          ...(realEstateId && !properties.some(property => property.id === realEstateId)
            ? [{ value, label: t('linkedOperation.existingProperty') }]
            : []),
          ...(assetId && !physicalAssets.some(asset => asset.id === assetId)
            ? [
                {
                  value,
                  label:
                    assets.find(asset => asset.id === assetId)?.name ??
                    t('linkedOperation.existingAsset'),
                },
              ]
            : []),
          ...properties.map(property => targetOption('property', property)),
          ...physicalAssets.map(asset => targetOption('asset', asset)),
        ]}
        onValueChange={target => {
          const [kind, id] = target.split(':');
          onChange(
            kind === 'property'
              ? { realEstateId: Number(id) }
              : kind === 'asset'
                ? { assetId: Number(id) }
                : {}
          );
        }}
      />
      {propertiesQuery.isError && (
        <QueryError
          message={t('realEstate:loadError')}
          onRetry={propertiesQuery.refetch}
          retrying={propertiesQuery.isFetching}
        />
      )}
      {assetsQuery.isError && (
        <QueryError
          message={t('assets:loadError')}
          onRetry={assetsQuery.refetch}
          retrying={assetsQuery.isFetching}
        />
      )}
      {error && (
        <p id="operation-target-error" className="text-sm text-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
