import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useAuthContext } from '@/context/AuthContext';
import { useAssetLogo, type AssetLogoIdentity } from '@/hooks/useAssetLogo';
import { useInstitutions } from '@/hooks/useInstitutions';
import type { HoldingContributor } from '@/types/dashboard';
import { decimalValue } from '@/utils/exact-decimal';

function HoldingImage({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState<string>();
  if (!src || src === failed) return null;
  return (
    <img
      src={src}
      alt=""
      width={24}
      height={24}
      className="size-6 shrink-0 rounded object-contain"
      onError={() => setFailed(src)}
    />
  );
}

function MarketLogo({ asset }: { asset: AssetLogoIdentity }) {
  const { data } = useAssetLogo(asset);
  return <HoldingImage src={data} />;
}

interface HoldingListProps {
  contributors: HoldingContributor[];
  currency: string;
  getHref: (item: HoldingContributor) => string;
}

export function HoldingList({ contributors, currency, getHref }: HoldingListProps) {
  const { t } = useTranslation('dashboard');
  const { user } = useAuthContext();
  const { data: institutions } = useInstitutions(
    contributors.some(item => item.institutionId != null)
  );
  const institutionLogos = new Map(
    institutions?.map(institution => [institution.id, institution.logo])
  );
  return (
    <div className="min-h-0 overflow-y-auto">
      {(['ACCOUNT', 'ASSET', 'LIABILITY'] as const).map(kind => {
        const items = contributors.filter(item => item.kind === kind);
        if (!items.length) return null;
        return (
          <section key={kind} className="mb-4 last:mb-0">
            <h3 className="plate-label mb-1">
              {t(`contributors.${kind}`, { count: items.length })}
            </h3>
            <ul className="divide-y divide-border">
              {items.map(item => (
                <li key={item.id}>
                  <Link
                    to={getHref(item)}
                    className="flex min-h-11 items-center gap-2 rounded px-2 py-2 hover:bg-surface-elevated focus-visible:outline-primary"
                  >
                    {item.kind === 'ASSET' && item.assetType && user ? (
                      <MarketLogo
                        asset={{
                          id: item.id,
                          name: item.name,
                          type: item.assetType,
                          symbol: item.symbol,
                          userId: user.id,
                        }}
                      />
                    ) : (
                      <HoldingImage
                        src={
                          item.institutionId == null
                            ? item.institutionLogo
                            : institutionLogos.get(item.institutionId)
                        }
                      />
                    )}
                    <span className="min-w-0 flex-1 break-words text-sm">{item.name}</span>
                    {item.value != null && (
                      <span className="font-mono text-sm">
                        <ConvertedAmount
                          amount={decimalValue(item, 'value') ?? item.value}
                          currency={currency}
                          inline
                        />
                      </span>
                    )}
                    <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
