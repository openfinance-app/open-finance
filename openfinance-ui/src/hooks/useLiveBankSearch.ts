import { useEffect, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { bankService } from '@/services/bankService';
import {
  liveSearchTerm,
  mergeLiveMatches,
  serviceKeys,
  services,
  type BankService,
} from '@/utils/bank-discovery';

export function useLiveBankSearch(
  miss: string,
  preferredCountry?: string,
  directories?: BankService[]
) {
  const keys = directories ?? serviceKeys;
  const term = liveSearchTerm(miss);
  const [settled, setSettled] = useState('');
  const country =
    preferredCountry && /^[a-z]{2}$/i.test(preferredCountry)
      ? preferredCountry.toUpperCase()
      : undefined;
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(term), 500);
    return () => window.clearTimeout(timer);
  }, [term]);

  // Removing the observers also aborts outstanding requests on a new term,
  // a local hit, or closing the dialog. Do not retain a history of misses.
  const ready = term !== '' && (directories !== undefined || term === settled);
  const lookups = useQueries({
    queries: ready
      ? keys.map(service => ({
          queryKey: ['live-bank-search', service, term, country],
          queryFn: ({ signal }: { signal: AbortSignal }) =>
            bankService.discover(service, term, country, signal),
          retry: false,
          networkMode: 'always' as const,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
          gcTime: 0,
        }))
      : [],
  });
  const results = lookups.flatMap((lookup, i) =>
    lookup.data ? [{ service: keys[i], data: lookup.data }] : []
  );
  const failed = lookups.flatMap((lookup, i) => (lookup.isError ? [services[keys[i]].name] : []));
  return {
    matches: mergeLiveMatches(results, term, country),
    pending: !!term && (!ready || lookups.some(lookup => lookup.isFetching)),
    failed,
    limited: results.some(result => result.data.limited),
    retry: () => {
      for (const lookup of lookups) if (lookup.isError) void lookup.refetch();
    },
  };
}
