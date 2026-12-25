import type { AmountCurrencyMode } from '@/types/amount-filter';
/**
 * Liability Type Definitions
 * Task 6.2: Frontend implementation for Liability Management
 */

export type LiabilityType =
  | 'MORTGAGE'
  | 'LOAN'
  | 'CREDIT_CARD'
  | 'STUDENT_LOAN'
  | 'AUTO_LOAN'
  | 'PERSONAL_LOAN'
  | 'OTHER';

export interface Liability {
  archivedOn?: string | null;
  exactValues?: Record<string, string>;
  id: number;
  name: string;
  type: LiabilityType;
  principal: number;
  currentBalance: number;
  interestRate?: number;
  startDate: string; // ISO date string
  endDate?: string; // ISO date string
  amortizationStartDate?: string;
  minimumPayment?: number;
  effectiveMonthlyPayment?: number | null;
  currency: string;
  notes?: string;
  institution?: {
    id: number;
    name: string;
    bic?: string;
    country?: string;
    logo?: string;
  };
  linkedPropertyId?: number | null;
  linkedPropertyName?: string;
  // Requirement 1.1: Insurance percentage and additional fees fields
  insurancePercentage?: number;
  additionalFees?: number;
  // Requirement 1.2: Computed cost fields
  monthlyInsuranceCost?: number;
  totalInsuranceCost?: number;
  totalCost?: number;
  principalPaid?: number | null;
  fundedAmount?: number | null;
  approvedAmount?: number;
  creditLimit?: number;
  fundingStatus?: 'UNDRAWN' | 'ACTIVE' | 'PAID' | 'NO_BALANCE';
  balanceLocked?: boolean;
  convertedFromAccountId?: number;
  balanceStartDate?: string;
  representedByAccountId?: number;
  interestPaid?: number;
  createdAt: string;
  updatedAt: string;

  // Requirement REQ-2.3: Currency conversion fields
  balanceInBaseCurrency?: number;
  baseCurrency?: string;
  exchangeRate?: number;
  isConverted?: boolean;
  // Requirement REQ-3.5: Secondary currency conversion fields
  balanceInSecondaryCurrency?: number;
  secondaryCurrency?: string;
  secondaryExchangeRate?: number;
}

export interface LiabilityRequest {
  financedAssetId?: number;
  name: string;
  type: LiabilityType;
  // Exact decimal strings as entered by the user — never JS numbers.
  principal: string;
  creditLimit?: string;
  previouslyFunded?: boolean;
  representedByAccountId?: number;
  currentBalance: string;
  interestRate?: number;
  startDate: string; // ISO date string (YYYY-MM-DD)
  endDate?: string; // ISO date string (YYYY-MM-DD)
  amortizationStartDate?: string;
  minimumPayment?: string;
  currency: string;
  notes?: string;
  institutionId?: number;
  // Requirement 1.1: Insurance percentage and additional fees fields
  insurancePercentage?: number;
  additionalFees?: string;
  /** Optional real estate property ID to link this mortgage to on creation */
  realEstateId?: number | null;
  assetId?: number | null;
}

export interface AmortizationPayment {
  transactionId?: number;
  feePayment?: number;
  otherCharges?: number;
  paymentNumber: number;
  paymentDate: string; // ISO date string
  paymentAmount: number;
  principalPayment: number;
  interestPayment: number;
  insurancePayment?: number;
  remainingBalance: number;
  /** True while a DRAWN interest-only tranche window is active (Phase 1 of a two-phase schedule). */
  interestOnlyPhase?: boolean;
}

export interface AmortizationSchedule {
  fundingStatus?: Liability['fundingStatus'];
  currentBalance?: number;
  liabilityId: number;
  liabilityName: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  monthlyPayment: number;
  totalPayments: number;
  totalInterest: number;
  totalAmount: number;
  currency: string;
  payments: AmortizationPayment[];
  history?: AmortizationPayment[];
}

export interface LiabilityTotals {
  [currency: string]: {
    totalLiabilities: number;
    totalPrincipal: number;
    totalInterest: number;
    averageInterestRate: number;
    count: number;
  };
}

// UI Filter state
export interface LiabilityFilters {
  archiveStatus?: 'active' | 'archived' | 'all';
  recordId?: number;
  balanceMin?: number | string;
  balanceMax?: number | string;
  balanceExact?: number | string;
  amountCurrencyMode?: AmountCurrencyMode;
  type?: LiabilityType;
  search?: string;
  /** When true, `search` is treated as a regular expression instead of a plain substring. */
  searchRegex?: boolean;
  page?: number;
  size?: number;
  sort?: string;
}

/**
 * Requirement 2.1: Detailed cost breakdown response for a liability.
 * Returned by GET /api/v1/liabilities/{id}/breakdown
 */
export interface LiabilityBreakdown {
  exactValues?: Record<string, string>;
  liabilityId: number;
  name: string;
  currency: string;
  institution?: {
    id: number;
    name: string;
    bic?: string;
    country?: string;
    logo?: string;
  };
  // Balances
  currentBalance: number;
  principal: number;
  principalPaid: number;
  // Amounts paid to date (from linked transactions)
  interestPaid: number;
  insurancePaid: number;
  feesPaid: number;
  otherChargesPaid?: number;
  totalPaid: number;
  // Projections
  forecastAvailable?: boolean;
  projectedInterest: number | null;
  projectedInsurance: number | null;
  projectedFees: number | null;
  totalProjectedCost: number | null;
  // Linked transactions summary
  linkedTransactionCount: number;
  linkedTransactionsTotalAmount: number;
}

/** Lifecycle status of a liability tranche (staged drawdown). */
export type TrancheStatus = 'PLANNED' | 'DRAWN' | 'CANCELLED';

/**
 * A single tranche (planned drawdown) of a staged liability.
 * Returned by GET /api/v1/liabilities/{id}/tranches.
 */
export interface LiabilityTranche {
  exactValues?: Record<string, string>;
  id: number;
  liabilityId: number;
  /** 1-based position of the tranche in the drawdown plan (T1, T2, …) */
  trancheNo: number;
  plannedAmount: number;
  drawnAmount?: number | null;
  capitalizedAmount?: number | null;
  valuationChange?: number | null;
  remaining: number;
  plannedDate?: string | null;
  drawnDate?: string | null;
  directDisbursement?: boolean;
  reversedDate?: string | null;
  fee?: number | null;
  interestOnly?: boolean | null;
  interestOnlyUntil?: string | null;
  status: TrancheStatus;
  realEstateId?: number | null;
  assetId?: number | null;
  notes?: string | null;
  currency: string;
}
