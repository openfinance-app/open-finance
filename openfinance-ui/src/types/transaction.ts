import type { AmountCurrencyMode } from '@/types/amount-filter';
/**
 * Transaction-related types
 */

export type TransactionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';

/**
 * Classification of a financial movement linked to a liability, asset or
 * real estate property (mirrors the backend MovementType enum).
 */
export type MovementType =
  | 'DISBURSEMENT'
  | 'REPAYMENT'
  | 'INTEREST'
  | 'INSURANCE'
  | 'FEE'
  | 'CAPITAL_IMPROVEMENT'
  | 'MAINTENANCE'
  | 'REVALUATION';

/**
 * Payment method used for a transaction
 */
export type PaymentMethod =
  | 'CASH'
  | 'CHEQUE'
  | 'CREDIT_CARD'
  | 'DEBIT_CARD'
  | 'BANK_TRANSFER'
  | 'DEPOSIT'
  | 'STANDING_ORDER'
  | 'DIRECT_DEBIT'
  | 'ONLINE'
  | 'OTHER';

export interface Category {
  id: number;
  userId: number;
  name: string;
  parentId?: number | null;
  icon?: string;
  color?: string;
  mccCode?: string;
  isSystem?: boolean;
  subcategoryCount?: number;
  /** i18n key of a system category's name (e.g. "category.interest.expense") */
  nameKey?: string;
}

/**
 * Category tree node for hierarchical display
 */
export interface CategoryTreeNode {
  exactValues?: Record<string, string>;
  id: number;
  name: string;
  icon?: string;
  color?: string;
  mccCode?: string;
  parentId?: number | null;
  subcategories: CategoryTreeNode[];
  /** Retains subtree identity when search flattens the displayed rows. */
  hasSubcategories?: boolean;
  directAmount?: number;
  directTransactionCount?: number;
  transactionCount?: number;
  totalAmount?: number;
  incomeAmount?: number;
  expenseAmount?: number;
  currency?: string;
  isSystem?: boolean;
}

/**
 * Request payload for a single transaction split line.
 * Requirement REQ-SPL-3.1, REQ-SPL-3.2
 */
export type LoanComponent = 'PRINCIPAL' | 'INTEREST' | 'INSURANCE' | 'FEE' | 'OTHER';

export type SplitDirection = 'EXPENSE' | 'INCOME';

interface SplitPosting {
  /** Omit to use the parent transaction's direction. */
  direction?: SplitDirection;
  /** Counterparty account. Present for both transfer directions. */
  toAccountId?: number;
  transferTransactionId?: number;
}

export interface TransactionSplitRequest extends SplitPosting {
  transferAmount?: number | string;
  loanComponent?: LoanComponent;
  /** Tags belonging to this part only; an empty array clears them. */
  tags?: string[];
  /** Optional category to assign to this split */
  categoryId?: number;
  /** Amount for this split — must be > 0 */
  amount: number | string;
  /** Optional description for this split (max 255 chars) */
  description?: string;
}

/**
 * Response for a single transaction split line, with denormalized category data.
 * Requirement REQ-SPL-4.3
 */
export interface TransactionSplitResponse extends SplitPosting {
  transferAmount?: number;
  transferCurrency?: string;
  toAccountName?: string;
  loanComponent?: LoanComponent;
  exactValues?: Record<string, string>;
  tags?: string[];
  id: number;
  transactionId: number;
  categoryId?: number;
  /** Denormalized category name */
  categoryName?: string;
  /** Denormalized category icon */
  categoryIcon?: string;
  /** Denormalized category color */
  categoryColor?: string;
  amount: number;
  description?: string;
}

export interface Transaction {
  bankSynced?: boolean;
  bankReviewPending?: boolean;
  aiReviewPending?: boolean;
  exactValues?: Record<string, string>;
  id: number;
  userId: number;
  accountId: number;
  toAccountId?: number;
  type: TransactionType;
  amount: number;
  currency: string;
  categoryId?: number;
  date: string;
  description?: string;
  notes?: string;
  payee?: string;
  tags?: string[];
  paymentMethod?: PaymentMethod | null;
  isReconciled: boolean;
  createdAt: string;
  updatedAt?: string;
  // Requirement 3.1: Optional link to a liability for loan payment tracking
  liabilityId?: number;
  // Classification of the financial movement (disbursement, repayment, costs…)
  movementType?: MovementType;
  valuationChange?: number;
  principalAmount?: number;
  principalAllocations?: { trancheId: number | null; amount: number }[];
  // Optional ID of the liability tranche this movement is allocated to
  trancheId?: number;
  // Optional ID of the real estate property this movement is linked to
  realEstateId?: number;
  // Optional ID of the asset this movement is linked to
  assetId?: number;
  investmentQuantity?: number | null;
  investmentCash?: boolean;
  investmentValue?: number;
  saleFees?: number;
  investmentPrice?: number;
  investmentPriceDate?: string;
  investmentPriceSource?: 'HISTORICAL_CLOSE' | 'RECORDED';
  investmentCurrency?: string;
  assetName?: string;
  // Original (pre-conversion) values — set only when the transaction was entered in a currency
  // different from its account currency. Used by the edit form to restore what the user typed.
  /** Pre-conversion amount in originalCurrency (e.g. 100) */
  accountAmount?: number;
  accountCurrency?: string;
  originalAmount?: number;
  /** Currency originally entered (e.g. "USD") */
  originalCurrency?: string;
  /** Applied rate: 1 originalCurrency = conversionRate * currency (e.g. 0.9) */
  conversionRate?: number;

  // Denormalized fields from backend
  accountName?: string;
  toAccountName?: string;
  categoryName?: string;
  categoryIcon?: string;
  categoryColor?: string;
  transferId?: string;
  splitParentId?: number;
  /** Historical terms for a transfer that buys units on the receiving account. */
  investmentReceipt?: {
    assetId: number;
    exchangeRate: number;
    quantity: number;
    unitsPerAmount: number;
    exactValues?: Record<string, string>;
  };
  transferAmount?: number;
  transferCurrency?: string;
  transferDate?: string;
  transferInvestmentQuantity?: number;
  transferAssetId?: number;
  transferOriginalAmount?: number;
  transferOriginalCurrency?: string;
  transferConversionRate?: number;
  isDeleted?: boolean;

  // Populated fields (for local use)
  account?: { id: number; name: string };
  toAccount?: { id: number; name: string };
  category?: Category;

  // Split transaction fields — Requirement REQ-SPL-4.1, REQ-SPL-4.2
  /** True if this transaction has one or more split lines */
  hasSplits?: boolean;
  /** Split lines; populated when hasSplits is true */
  splits?: TransactionSplitResponse[];

  // Currency conversion fields — Requirement REQ-9.1
  /** Transaction amount converted to the user's base currency */
  amountInBaseCurrency?: number;
  /** The user's base currency at the time the response was built */
  baseCurrency?: string;
  /** Exchange rate used: 1 unit of currency = exchangeRate units of baseCurrency */
  exchangeRate?: number;
  /** True when currency differs from baseCurrency and conversion succeeded */
  isConverted?: boolean;
}

/** Preserve the statement entry unless the user also corrected fields in the editor. */
export interface TransferConversionRequest {
  otherAccountId: number;
  otherCurrency: string;
  otherAmount?: string;
  updatedAt?: string;
  changes?: TransactionRequest;
}

export type CorrectionAction = 'PRICE' | 'FINANCING' | 'PAYMENT';

/** Server-owned values for reviewing an existing payment or draw. */
export interface TransactionCorrection {
  kind: 'NONE' | 'LOCKED' | 'PURCHASE' | 'CONVERTED_DRAW' | 'PAYMENT_ONLY';
  currency: string;
  amount: number;
  purchasePrice?: number;
  loanId?: number;
  balance?: number;
  draw?: number;
  minDraw?: number;
  maxDraw?: number;
  earliestDate?: string;
  latestDate?: string;
  exactValues?: Record<string, string>;
}

export interface CorrectionChoice {
  action: CorrectionAction;
  amount: string;
  purchasePrice?: string;
  loanId?: number;
  balance?: string;
  draw?: string;
}

export type TradeSource = 'RECORDED' | 'HISTORICAL' | 'MANUAL';

export interface TradeExecution {
  source: TradeSource;
  fixed: 'SENT' | 'RECEIVED' | 'BOTH';
  rate: string;
  fee: string;
}

export interface TradeQuote {
  date: string;
  recordedDate?: string;
  source: TradeSource;
  recordedSource: TradeSource;
  rate: number;
  fee: number;
  recordedRate: number;
  historicalRate?: number;
  discrepancy: boolean;
  cashDecimals: number;
  maximumSent?: number;
  minimumReceived?: number;
  exactValues?: Record<string, string>;
}

interface PostingCorrection {
  execution?: TradeExecution;
  receiptDate?: string;
  receivedAmount?: string;
  receivedQuantity?: string;
  correction?: CorrectionChoice;
}

export interface TransactionRequest extends PostingCorrection {
  investment?: InvestmentMovementRequest | null;
  accountId: number;
  toAccountId?: number;
  type: TransactionType;
  amount: number | string;
  currency: string;
  categoryId?: number;
  explicitlyUncategorized?: boolean;
  date: string;
  description?: string;
  notes?: string;
  payee?: string;
  tags?: string[];
  paymentMethod?: PaymentMethod | null;
  // Requirement 3.1: Optional link to a liability for EXPENSE transactions
  liabilityId?: number;
  // Optional instrument links: tranche (repayment allocation), property/asset
  // (improvement & maintenance movements) — at most one instrument per transaction.
  trancheId?: number;
  realEstateId?: number;
  assetId?: number;
  movementType?: MovementType;
  valuationChange?: number | string;
  principalAmount?: number | string;
  // Original (pre-conversion) values, submitted together when a conversion was applied.
  originalAmount?: number | string;
  originalCurrency?: string;
  conversionRate?: number | string;
  // Requirement REQ-SPL-2.1, REQ-SPL-2.2: Split lines for INCOME/EXPENSE transactions
  splits?: TransactionSplitRequest[];
}

/**
 * Request type for updating an existing transfer transaction.
 * Both sides of the transfer (source EXPENSE and destination INCOME) are updated atomically.
 */
export interface TransferUpdateRequest extends PostingCorrection {
  investment?: InvestmentMovementRequest | null;
  fromAccountId: number;
  toAccountId: number;
  amount: number | string;
  currency: string;
  originalAmount?: number | string;
  originalCurrency?: string;
  conversionRate?: number | string;
  date: string;
  description?: string;
  notes?: string;
  payee?: string | null;
  tags?: string[];
  paymentMethod?: PaymentMethod | null;
  isReconciled?: boolean;
}

export interface InvestmentMovementRequest {
  assetId: number;
  operation: 'ADD' | 'REMOVE' | 'BUY' | 'SELL';
  pricing: 'QUANTITY' | 'HISTORICAL';
  /** Positive, lossless units. The operation controls sign and cash effects. */
  quantity?: string;
}

export interface InvestmentQuote {
  exactValues?: Record<string, string>;
  assetId: number;
  quantity: number | string;
  availableQuantity?: number | string;
  price: number | string;
  value: number | string;
  currency: string;
  priceDate: string;
  source: string;
}

export interface PendingTransactionEdit {
  id: number;
  transactionId: number;
  stale: boolean;
  changes: {
    field:
      | 'description'
      | 'payee'
      | 'notes'
      | 'tags'
      | 'category'
      | 'isReconciled'
      | 'amount'
      | 'date'
      | 'paymentMethod';
    before: string;
    after: string;
  }[];
}

export interface TransactionFilters {
  bankSynced?: boolean;
  bankReviewPending?: boolean;
  aiReviewPending?: boolean;
  hasSplits?: boolean;
  recordId?: number;
  includeSubcategories?: boolean;
  payeeExact?: boolean;
  excludeTransfers?: boolean;
  accountId?: number;
  type?: TransactionType;
  categoryId?: number;
  /** Multiple named categories are matched as alternatives. */
  categoryIds?: number[];
  /** Select uncategorized allocations, alone or with named categories. */
  noCategory?: boolean;
  payee?: string;
  /** When true, filter to show only transactions without a payee assigned */
  noPayee?: boolean;
  dateFrom?: string;
  dateTo?: string;
  keyword?: string;
  /** When true, `keyword` is treated as a regular expression instead of a plain substring. */
  keywordRegex?: boolean;
  tag?: string;
  minAmount?: number | string;
  maxAmount?: number | string;
  exactAmount?: number | string;
  amountCurrencyMode?: AmountCurrencyMode;
  page?: number;
  size?: number;
  sort?: string; // e.g., "date,desc" or "amount,asc"
  /** Only transactions linked to this real estate property */
  realEstateId?: number;
  /** Only postings from this import. */
  importSessionId?: number;
  /** Only transactions linked to this asset */
  assetId?: number;
  /** Only transactions linked to this liability (repayments, disbursements…) */
  liabilityId?: number;
}

export interface TransactionSummary {
  transactionCount: number;
  currency: string;
  incomeAmount: number | null;
  expenseAmount: number | null;
  transferNetAmount: number | null;
  netAmount: number | null;
}
