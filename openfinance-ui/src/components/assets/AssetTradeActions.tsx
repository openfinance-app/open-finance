import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RecordActionsMenu, type RecordAction } from '@/components/ui/RecordActionsMenu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { AssetBuyForm } from '@/components/assets/AssetBuyForm';
import { AssetSaleForm, type SaleTarget } from '@/components/assets/AssetSaleForm';
import { decimalField } from '@/utils/exact-decimal';
import type { Asset } from '@/types/asset';

export function AssetTradeActions({
  asset,
  onCompletePurchase,
  actions = [],
}: {
  asset: Asset;
  actions?: RecordAction[];
  onCompletePurchase?: (asset: Asset) => void;
}) {
  const { t } = useTranslation('assets');
  const [action, setAction] = useState<'buy' | 'sell' | null>(null);
  const physical =
    asset.isPhysical ||
    ['VEHICLE', 'JEWELRY', 'COLLECTIBLE', 'ELECTRONICS', 'FURNITURE'].includes(asset.type);
  const property = asset.type === 'REAL_ESTATE';
  const financial = !physical && !property;
  const planned = asset.acquisitionType === 'PLANNED';
  const canBuy = planned
    ? asset.ownershipStatus !== 'ARCHIVED' && Boolean(onCompletePurchase)
    : financial && Boolean(asset.accountId);
  const canSell =
    !planned &&
    asset.ownershipStatus !== 'CLOSED' &&
    asset.quantity > 0 &&
    (!financial || Boolean(asset.accountId));
  const tradable = asset.isActive !== false && (!property || Boolean(asset.realEstateId));
  const target: SaleTarget = {
    // The ownership endpoint uses the backing asset ID for property sales too.
    id: asset.id,
    name: asset.name,
    currency: asset.currency,
    quantity: decimalField(asset, 'quantity'),
    currentValue: decimalField(asset, 'totalValue'),
    purchaseDate: asset.purchaseDate,
    financial,
    property,
    accountId: asset.accountId,
  };
  return (
    <span className="inline-flex items-center gap-1" onClick={event => event.stopPropagation()}>
      <RecordActionsMenu
        name={asset.name}
        actions={[
          tradable &&
            canBuy && {
              label: t(planned ? 'ownership.completePurchase' : 'ownership.buyMore'),
              icon: ArrowDownLeft,
              onSelect: () => (planned ? onCompletePurchase?.(asset) : setAction('buy')),
            },
          tradable &&
            canSell && {
              label: t('ownership.sell'),
              icon: ArrowUpRight,
              onSelect: () => setAction('sell'),
            },
          ...actions,
        ]}
      />
      <Dialog
        open={action !== null}
        onOpenChange={open => {
          if (!open) setAction(null);
        }}
      >
        <DialogContent className="sm:max-w-[650px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t(action === 'buy' ? 'ownership.buyMore' : 'ownership.sell')} · {asset.name}
            </DialogTitle>
          </DialogHeader>
          {action === 'buy' && <AssetBuyForm target={target} onClose={() => setAction(null)} />}
          {action === 'sell' && <AssetSaleForm target={target} onClose={() => setAction(null)} />}
        </DialogContent>
      </Dialog>
    </span>
  );
}
