import type { UseQueryResult } from '@tanstack/react-query';

type Read = Pick<UseQueryResult, 'error' | 'isFetching' | 'isLoading' | 'refetch'>;

/** Show one error for a shared outage. Keep successful rows or totals and retry only failed reads. */
export function listQueries(list: Read, ...totals: (Read | false)[]) {
  const failed = [list, ...totals].filter((query): query is Read => !!query && !!query.error);
  const totalsFailed = totals.some(query => query && !!query.error);
  return {
    totalsFailed,
    totalsReady: !totalsFailed && !totals.some(query => query && query.isLoading),
    retrying: failed.some(query => query.isFetching),
    retry: () => failed.forEach(query => void query.refetch()),
  };
}
