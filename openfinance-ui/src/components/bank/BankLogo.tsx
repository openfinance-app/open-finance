import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useInstitutions } from '@/hooks/useInstitutions';
import { cn } from '@/lib/utils';
import type { BankProvider } from '@/types/bank';

const providerIcons: Record<BankProvider, string> = {
  ENABLE_BANKING: 'enable-banking.webp',
  SOPHTRON: 'sophtron.ico',
  SIMPLEFIN: 'simplefin.png',
};

const brands: Record<string, string> = {
  lunchflow: 'lunch-flow.ico',
  banksync: 'banksync.png',
  simplefinbridge: 'simplefin.png',
  chase: 'chase.ico',
  chasebank: 'chase.ico',
  jpmorganchase: 'chase.ico',
  jpmorganchasebank: 'chase.ico',
  bankofamerica: 'bankofamerica.ico',
  wellsfargo: 'wellsfargo.ico',
  wellsfargobank: 'wellsfargo.ico',
  citi: 'citi.ico',
  citibank: 'citi.ico',
  capitalone: 'capitalone.ico',
  capitalonebank: 'capitalone.ico',
  usbank: 'usbank.ico',
  ally: 'ally.png',
  allybank: 'ally.png',
  americanexpress: 'americanexpress.png',
  americanexpressnationalbank: 'americanexpress.png',
  discover: 'discover.ico',
  discoverbank: 'discover.ico',
};

// Regional portals may share their group's artwork. A shared logo has no
// bearing on provider coverage or which institution the user authorizes.
const regionalGroups = new Set([
  'creditagricole',
  'creditmutuel',
  'banquepopulaire',
  'caissedepargne',
]);

function normalize(name: string) {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const Logos = createContext<ReadonlyMap<string, string>>(new Map());

/** Match the provider's bank name locally. Never send a user's bank search to a logo service. */
export function BankLogoDirectory({ children }: { children: ReactNode }) {
  const { data } = useInstitutions();
  const logos = useMemo(() => {
    const matches = new Map<string, string>();
    for (const institution of data ?? []) {
      const key = normalize(institution.name);
      if (key && institution.logo) matches.set(key, institution.logo);
    }
    return matches;
  }, [data]);
  return <Logos.Provider value={logos}>{children}</Logos.Provider>;
}

export function BankLogo({
  name,
  logo,
  provider,
  className,
}: {
  name: string;
  logo?: string;
  provider?: BankProvider;
  className?: string;
}) {
  const directory = useContext(Logos);
  const [failed, setFailed] = useState<string>();
  const key = normalize(name);
  const base = normalize(name.split(/\s+(?:[-–—]|\()|\s*•/)[0]);
  const icon = Object.hasOwn(brands, key)
    ? brands[key]
    : Object.hasOwn(brands, base)
      ? brands[base]
      : provider && providerIcons[provider];
  const words = name.trim().split(/\s+/, 2);
  const group = normalize(words.join(' '));
  const candidate =
    logo ||
    directory.get(key) ||
    directory.get(base) ||
    (regionalGroups.has(group) && directory.get(group));
  const source =
    candidate && /^(?:\/(?![/\\])|data:image\/)/i.test(candidate)
      ? candidate
      : icon && '/logos/bank-sync/' + icon;
  const showImage = source && source !== failed;
  // The BankSync mark includes its own background and wide internal padding.
  const insetIcon = showImage && source === '/logos/bank-sync/banksync.png';
  const initials = words
    .map(word => word[0])
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-lg',
        showImage
          ? 'bg-white p-1'
          : 'bg-surface-elevated text-text-secondary text-xs font-semibold border border-border-strong',
        className,
        insetIcon && 'overflow-hidden p-0'
      )}
    >
      {showImage ? (
        <img
          src={source}
          alt=""
          className={cn('size-full object-contain', insetIcon && 'scale-140')}
          loading="lazy"
          onError={() => setFailed(source)}
        />
      ) : (
        initials
      )}
    </span>
  );
}
