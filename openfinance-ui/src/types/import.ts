/**
 * Import-related type definitions
 * Task 7.1.8: Create file upload types
 * Task 7.4.9-7.4.14: Extended types for import wizard and session management
 */

/**
 * File upload response from the backend
 */
export interface FileUploadResponse {
  uploadId: string | null;
  fileName: string;
  fileSize: number;
  fileType: string;
  status: 'VALIDATED' | 'INVALID' | 'ERROR';
  message: string;
  uploadedAt: string;
  recordCount: number | null;
}

/**
 * File upload status
 */
export type UploadStatus = 'idle' | 'uploading' | 'success' | 'error';

/**
 * File upload error
 */
export interface FileUploadError {
  message: string;
  status?: number;
}

/**
 * Import session status
 */
export type ImportSessionStatus =
  | 'PENDING'
  | 'PARSING'
  | 'PARSED'
  | 'REVIEWING'
  | 'IMPORTING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

/**
 * File format types
 */
export type FileFormat = 'QIF' | 'OFX' | 'CSV' | 'JSON' | 'BATCH' | 'BANK';

/** Live work counters; rows are committed when the import session completes. */
export interface ImportProgressResponse {
  phase: 'IDLE' | 'PREPARING' | 'AI_CATEGORIZING' | 'IMPORTING' | 'FINALIZING';
  processed: number;
  total: number;
}

/**
 * Import session response from backend
 */
export interface ImportSessionResponse {
  id: number;
  uploadId: string;
  userId: number;
  fileName: string;
  fileFormat: FileFormat;
  accountId: number | null;
  suggestedAccountName: string | null;
  status: ImportSessionStatus;
  totalTransactions: number;
  importedCount: number;
  errorCount: number;
  duplicateCount: number;
  skippedCount: number;
  errorMessage: string | null;
  metadata: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  terminal: boolean;
  cancellable: boolean;
  readyForReview: boolean;
  confirmable: boolean;
}

/**
 * Import split transaction
 */
export interface ImportSplit {
  direction?: 'INCOME' | 'EXPENSE' | null;
  transferLine?: boolean;
  sourceCategoryId?: number | null;
  tags?: string[];
  category: string;
  /** Preserve server decimal strings when reviewed rows are submitted again. */
  amount: string | number | null;
  memo: string;
}

/**
 * Import transaction DTO
 */
export interface ImportTransactionDTO {
  exactValues?: Record<string, string>;
  tags?: string[];
  transfer?: boolean;
  transferGroupKey?: string | null;
  toAccountName?: string | null;
  transferAmount?: string | number | null;
  sourceAccountBalanceDelta?: string | number | null;
  openingBalance?: boolean;
  transactionDate: string | null;
  payee: string;
  /** Original payee from the import file before any auto-categorization replacement. */
  originalPayee?: string | null;
  description?: string | null;
  /** Decimal strings retain source precision; numbers support older API responses. */
  amount: string | number | null;
  currency: string;
  originalAmount?: string | number | null;
  originalCurrency?: string | null;
  conversionRate?: string | number | null;
  investmentUnitId?: number | null;
  investmentQuantity?: string | number | null;
  investmentSecurity?: string | null;
  investmentName?: string | null;
  investmentType?: string | null;
  investmentPrice?: string | number | null;
  investmentCash?: boolean;
  /** Server-resolved source currency for review, including implicit account currency. */
  reviewCurrency?: string;
  memo: string | null;
  category: string | null;
  clearedStatus: string;
  referenceNumber: string | null;
  accountName: string | null;
  lineNumber: number | null;
  splits: ImportSplit[];
  validationErrors: string[];
  potentialDuplicate: boolean;
  sourceFileName: string;
  sourceUploadId?: string;
  rawData: string | null;
  splitTransaction?: boolean;
}

/**
 * Request to start import process
 */
export interface ImportProcessRequest {
  uploadId: string;
  accountId: number | null;
  /** Original filename shown to the user; used to name auto-created accounts */
  originalFileName?: string;
}

/** All files share one account-selection step, preview and confirmation. */
export type StartImportRequest = ImportProcessRequest | { files: ImportProcessRequest[] };

export interface ImportSourceFile {
  uploadId: string;
  fileName: string;
  fileFormat: FileFormat;
  accountId: number | null;
  suggestedAccountName: string | null;
  totalTransactions: number;
  metadata?: string;
}

/**
 * Request to confirm import
 */
export interface ImportConfirmRequest {
  /** Optional — when null the backend auto-creates an account from the session's suggestedAccountName */
  accountId: number | null;
  categoryMappings: Record<string, number>;
  skipDuplicates: boolean;
}

export interface ImportReviewOptions {
  categoryMappings: Record<string, number>;
  skipDuplicates: boolean;
  bankOpeningBalance?: string;
}

/**
 * Category mapping for import
 */
export interface CategoryMapping {
  sourceCategory: string;
  targetCategoryId: number | null;
  transactionCount: number;
}

/**
 * Import wizard step
 * Steps: upload → account → review → confirm → progress
 * (Category mapping has been merged into the review step)
 */
export type ImportWizardStep = 'upload' | 'account' | 'review' | 'confirm' | 'progress';

/**
 * Import wizard state
 */
export interface ImportWizardState {
  currentStep: ImportWizardStep;
  uploadId: string | null;
  accountId: number | null;
  sessionId: number | null;
  categoryMappings: Record<string, number>;
  skipDuplicates: boolean;
}
