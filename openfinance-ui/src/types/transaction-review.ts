import type { ReviewCategory } from '@/types/bank';
import type { Transaction } from '@/types/transaction';

export type ReviewReason = 'uncategorized' | 'missing-payee';

export interface TransactionReviewEntry {
  transaction: Transaction;
  category?: string | null;
  categoryId?: number | null;
  payee?: string | null;
  validationErrors: string[];
}

export interface TransactionReviewPage {
  content: TransactionReviewEntry[];
  number: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface ReviewedAssignment {
  id: number;
  accountId: number;
  updatedAt: string;
  payee?: string;
  category?: ReviewCategory;
  splits?: { id: number; category: ReviewCategory }[];
}
