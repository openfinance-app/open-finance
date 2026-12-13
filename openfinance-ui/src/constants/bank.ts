import type { BankProvider, BankReview } from '@/types/bank';
import { ROUTES } from '@/constants/routes';

export const providerNames: Record<BankProvider, string> = {
  ENABLE_BANKING: 'Enable Banking',
  SOPHTRON: 'Sophtron',
  SIMPLEFIN: 'SimpleFIN',
};

export const consentKey = 'bank-consent-connection';
export const bankConnectionPath = (accountId: number) =>
  ROUTES.BANK_CONNECTIONS + '?highlight=' + accountId;
export const bankReviewAction = (review: BankReview) =>
  review.importing ? 'review.progress' : review.count ? 'review.open' : 'opening.review';
export const bankReviewPath = (id: number) => ROUTES.BANK_CONNECTIONS + '?review=' + id;
export const postedBankReviewPath = (accountId?: number | null) =>
  ROUTES.BANK_CONNECTIONS + '?review=posted' + (accountId ? '&accountId=' + accountId : '');
