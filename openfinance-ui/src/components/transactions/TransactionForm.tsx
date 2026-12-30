import { validationProps } from '@/utils/validation-props';
import { FieldError } from '@/components/ui/ValidatedForm';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { FinanceForm } from '@/components/ui/FinanceForm';
import { useToday } from '@/hooks/useReportingCalendar';
import { FormSection } from '@/components/ui/FormSection';
import { OptionalDetails } from '@/components/ui/OptionalDetails';
import { useFormDraft } from '@/hooks/useFormDraft';
import { decimalField, decimalValue, equalDecimals, ExactDecimal } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
import { CURRENCY_CODE_PATTERN } from '@/utils/currency-code';
/**
 * TransactionForm Component
 * Task 3.2.14: Create TransactionForm component
 * Task 12.3.5: Add tags to TransactionForm
 *
 * Dynamic form for creating/editing transactions with validation and tags.
 * Attachments are managed in the TransactionDetailModal, not here.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Sparkles, X, Scissors } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { TagInput } from './TagInput';
import { PayeeSelector } from '@/components/ui/PayeeSelector';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { AccountSelector } from '@/components/ui/AccountSelector';
import { LiabilitySelector } from '@/components/ui/LiabilitySelector';
import { SplitTransactionForm } from './SplitTransactionForm';
import { SplitDetail } from '@/components/transactions/SplitDetail';
import { isMixed, splitError } from '@/utils/split-postings';
import { MovementSection } from '@/components/transactions/MovementSection';
import { ImprovementValuationFields } from '@/components/assets/ImprovementValuationFields';
import { LinkedOperationSection } from '@/components/transactions/LinkedOperationSection';
import {
  initialLinkedOperation,
  isInvestmentOperation,
  linkedOperations,
  type LinkedOperation,
} from '@/utils/linked-operation';
import { InvestmentMovementFields } from '@/components/transactions/InvestmentMovementFields';
import { useTradeEditor } from '@/hooks/useTradeEditor';
import { useTransactionCorrection } from '@/hooks/useTransactionCorrection';
import { LinkedCorrection } from '@/components/transactions/LinkedCorrection';
import { TradeFields } from '@/components/transactions/TradeFields';
import { transferTrade } from '@/utils/transfer-trade';
import { swapValue } from '@/utils/trade-editor';
import { TransferReceipt } from '@/components/transactions/TransferReceipt';
import { TransferConversionAmount } from '@/components/transactions/TransferConversionAmount';
import { canConvertToTransfer, transferConversion } from '@/utils/transfer-conversion';
import { useAssets } from '@/hooks/useAssets';
import { useInvestmentQuote } from '@/hooks/useInvestmentQuote';
import { investmentInstruction, validInvestmentQuantity } from '@/utils/investment-movement';
import { useTagSuggestions } from '@/hooks/useTransactionTags';
import { useActivePayees } from '@/hooks/usePayees';
import { useLiabilities, useRepaymentPreview } from '@/hooks/useLiabilities';
import type {
  Transaction,
  TransactionRequest,
  TransferConversionRequest,
  TransactionType,
  Category,
  PaymentMethod,
  TransactionSplitRequest,
} from '@/types/transaction';
import type { Account } from '@/types/account';
import { formatDateForInput } from '@/utils/date';
import { DEFAULT_CURRENCY, getMonetaryScale, getCurrencyDecimals } from '@/utils/currency';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { ExchangeRateInline } from '@/components/ui/ExchangeRateDisplay';
import { useExchangeRate } from '@/hooks/useCurrency';
import { isValidDecimalString } from '@/utils/money';
import {
  buildTransactionRequest,
  reconstructInitialSplits,
  submitGuardError,
} from '@/utils/transaction-request';

const optionalNumber = z
  .preprocess(value => {
    if (value === '' || value === null || value === undefined) {
      return undefined;
    }
    if (typeof value === 'number' && Number.isNaN(value)) {
      return undefined;
    }
    return value;
  }, z.number().optional())
  .optional() as z.ZodType<number | undefined>;

const transactionSchema = (tValidation: (key: string) => string) =>
  z
    .object({
      accountId: z.preprocess(
        val =>
          val === '' ||
          val === null ||
          val === undefined ||
          (typeof val === 'number' && Number.isNaN(val))
            ? undefined
            : val,
        z
          .number({ error: tValidation('form.validation.selectAccount') })
          .min(1, tValidation('form.validation.selectAccount'))
      ),
      toAccountId: optionalNumber,
      otherAmount: z.string().optional(),
      type: z.preprocess(
        val => (typeof val === 'string' ? val.toUpperCase() : val),
        z.enum(['INCOME', 'EXPENSE', 'TRANSFER'])
      ),
      amount: z
        .string()
        .refine(
          v => isValidDecimalString(v) && new ExactDecimal(v).gt(0),
          tValidation('form.validation.amountPositive')
        ),
      currency: z
        .string()
        .regex(CURRENCY_CODE_PATTERN, tValidation('form.validation.currencyCode')),
      categoryId: optionalNumber,
      date: z.string().min(1, tValidation('form.validation.dateRequired')),
      description: z
        .string()
        .max(255, tValidation('form.validation.descriptionTooLong'))
        .optional(),
      notes: z.string().max(1000, tValidation('form.validation.notesTooLong')).optional(),
      payee: z.string().max(100, tValidation('form.validation.payeeTooLong')).optional(),
      tags: z.array(z.string()).optional(),
      paymentMethod: z
        .enum([
          'CASH',
          'CHEQUE',
          'CREDIT_CARD',
          'DEBIT_CARD',
          'BANK_TRANSFER',
          'DEPOSIT',
          'STANDING_ORDER',
          'DIRECT_DEBIT',
          'ONLINE',
          'OTHER',
        ])
        .optional(),
      // Requirement 3.1: Optional link to a liability (EXPENSE transactions only)
      liabilityId: optionalNumber,
      // Manual movement entry: improvement/maintenance classification with exactly
      // one target (property or physical asset) — mirrors the backend @AssertTrue.
      movementType: z
        .enum([
          'DISBURSEMENT',
          'REPAYMENT',
          'INTEREST',
          'INSURANCE',
          'FEE',
          'CAPITAL_IMPROVEMENT',
          'MAINTENANCE',
          'REVALUATION',
        ])
        .optional(),
      trancheId: optionalNumber,
      valuationChange: z
        .string()
        .refine(value => isValidDecimalString(value) && new ExactDecimal(value).gte(0))
        .optional(),
      principalAmount: z.preprocess(
        v => (v === '' || v == null ? undefined : String(v)),
        z
          .string()
          .refine(v => isValidDecimalString(v) && new ExactDecimal(v).gte(0))
          .optional()
      ),
      realEstateId: optionalNumber,
      assetId: optionalNumber,
    })
    .superRefine((data, ctx) => {
      // Transfers must move funds between two different accounts.
      if (data.type === 'TRANSFER' && (!data.toAccountId || data.accountId === data.toAccountId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['toAccountId'],
          message: tValidation(
            data.toAccountId ? 'form.validation.sameAccount' : 'form.validation.selectAccount'
          ),
        });
      }
      // Movement coherence: an improvement/maintenance movement must target
      // exactly one property or physical asset (backend @AssertTrue mirror).
      const improvementMovement =
        data.movementType === 'CAPITAL_IMPROVEMENT' || data.movementType === 'MAINTENANCE';
      const hasProperty = data.realEstateId !== undefined;
      const hasAsset = data.assetId !== undefined;
      if (improvementMovement && !hasProperty && !hasAsset) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['movementType'],
          message: tValidation('form.validation.movementTargetRequired'),
        });
      }
      if (hasProperty && hasAsset) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['realEstateId'],
          message: tValidation('form.validation.movementSingleTarget'),
        });
      }
      // Multi-instrument guard: a transaction can reference a liability OR a
      // property/asset, never both (backend singleInstrument @AssertTrue mirror).
      if (data.type === 'EXPENSE' && data.liabilityId !== undefined && (hasProperty || hasAsset)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['liabilityId'],
          message: tValidation('form.validation.movementLiabilityExclusive'),
        });
      }
    });

type TransactionFormData = z.infer<ReturnType<typeof transactionSchema>>;

interface TransactionFormProps {
  transaction?: Transaction;
  /** Seed the add form without treating the original as the entry being edited. */
  cloneFrom?: Transaction;
  accounts: Account[];
  categories: Category[];
  onSubmit: (data: TransactionRequest) => void;
  onConvert?: (request: TransferConversionRequest) => void;
  onCancel: () => void;
  serverError?: string | null;
  isLoading?: boolean;
}

const TRANSACTION_TYPES: TransactionType[] = ['INCOME', 'EXPENSE', 'TRANSFER'];
const PAYMENT_METHOD_VALUES: Array<PaymentMethod | ''> = [
  '',
  'CASH',
  'CHEQUE',
  'CREDIT_CARD',
  'DEBIT_CARD',
  'BANK_TRANSFER',
  'DEPOSIT',
  'STANDING_ORDER',
  'DIRECT_DEBIT',
  'ONLINE',
  'OTHER',
];

export function TransactionForm({
  transaction,
  cloneFrom,
  accounts,
  categories,
  onSubmit,
  onConvert,
  onCancel,
  serverError,
  isLoading,
}: TransactionFormProps) {
  const today = useToday();
  const isEditing = !!transaction;
  const initial = transaction ?? cloneFrom;
  const { t } = useTranslation('transactions');

  // Fetch popular tags for autocomplete
  const tagSuggestions = useTagSuggestions();

  // State for tags (not managed by react-hook-form due to complex interaction)
  const [tags, setTags] = useState<string[]>(initial?.tags || []);
  const [investment, setInvestment] = useState(() => investmentInstruction(initial));
  const trade = transferTrade(transaction);
  const [receiptOverride, setReceiptOverride] = useState<string>();
  const [linkedOperation, setLinkedOperation] = useState<LinkedOperation>(() =>
    initialLinkedOperation(initial)
  );
  const { data: investmentAssets = [], isSuccess: holdingsLoaded } = useAssets();

  // State for split mode — REQ-SPL-1.5, REQ-SPL-3.1
  const [initialSplits] = useState(() =>
    reconstructInitialSplits(initial, cloneFrom ? 'clone' : 'edit')
  );
  const initiallySplit = !!(initial?.hasSplits && initialSplits.length);
  const [splitMode, setSplitMode] = useState(initiallySplit);
  const [splits, setSplits] = useState<TransactionSplitRequest[]>(initialSplits);

  // State for auto-filled category from payee
  const [autoFilledCategory, setAutoFilledCategory] = useState<number | null>(null);
  const [autoFilledFromPayee, setAutoFilledFromPayee] = useState<string | null>(null);
  const [isMovementOpen, setIsMovementOpen] = useState(linkedOperation !== 'NONE');

  // Fetch liabilities for the liability selector (Requirement 3.1)
  const { data: liabilities = [] } = useLiabilities();

  const {
    register,
    handleSubmit,
    formState: { errors, submitCount, isDirty },
    watch,
    setValue,
    setError,
    clearErrors,
    trigger,
    control,
  } = useForm<TransactionFormData>({
    shouldFocusError: false,
    resolver: zodResolver(transactionSchema(t)) as any,
    mode: 'onChange',
    defaultValues: initial
      ? {
          accountId: initial.accountId,
          toAccountId: initial.toAccountId,
          type: initial.transferId ? 'TRANSFER' : initial.type,
          amount: decimalField(
            initial,
            initial.originalCurrency && initial.originalAmount != null ? 'originalAmount' : 'amount'
          ),
          currency: initial.originalCurrency ?? initial.currency,
          categoryId: initial.categoryId,
          date: transaction ? formatDateForInput(transaction.date) : today,
          description: initial.description || '',
          notes: initial.notes || '',
          payee: initial.payee || '',
          tags: initial.tags || [],
          paymentMethod: initial.paymentMethod || undefined,
          liabilityId: initial.liabilityId,
          movementType: initial.movementType ?? undefined,
          valuationChange:
            initial.valuationChange == null ? '0' : decimalField(initial, 'valuationChange'),
          trancheId: initial.trancheId,
          principalAmount:
            initial.principalAmount == null ? undefined : decimalField(initial, 'principalAmount'),
          realEstateId: initial.realEstateId,
          assetId: initial.investmentQuantity == null ? initial.assetId : undefined,
        }
      : {
          accountId: undefined as any,
          toAccountId: undefined,
          type: 'EXPENSE',
          amount: '0',
          currency: DEFAULT_CURRENCY,
          categoryId: undefined,
          date: today,
          description: '',
          notes: '',
          payee: '',
          tags: [],
          paymentMethod: undefined,
          liabilityId: undefined,
          movementType: undefined,
          valuationChange: '0',
          realEstateId: undefined,
          assetId: undefined,
        },
  });

  const hasMovementErrors = !!(
    errors.valuationChange ||
    errors.liabilityId ||
    errors.movementType ||
    errors.realEstateId ||
    errors.assetId ||
    errors.principalAmount
  );

  const selectedType = watch('type');
  const cashToUnits = !!transaction?.investmentReceipt;
  const eligible = transaction && onConvert && canConvertToTransfer(transaction, accounts);
  const converting = eligible && selectedType === 'TRANSFER' ? transaction : undefined;
  const incoming = converting?.type === 'INCOME';
  const selectedAccountId = watch('accountId');
  const destinationId = watch('toAccountId');
  const currentCategoryId = watch('categoryId');

  const inputCurrency = watch('currency');
  const transactionDate = watch('date');
  const pairedDates = !!transaction?.transferId && !!transaction.transferDate;
  const receiptDate = pairedDates
    ? (receiptOverride ??
      (transaction.transferDate === transaction.date ? transactionDate : transaction.transferDate))
    : undefined;
  const pricing = useTradeEditor(transaction, trade, transactionDate, receiptDate);
  const { editor } = pricing;
  const tradeEdited = !!editor?.edited || pricing.pendingEdit;
  const formAmount = watch('amount');
  const [customSwapValue, setCustomSwapValue] = useState(false);
  const projectedValue = customSwapValue
    ? undefined
    : swapValue(transaction, trade, editor?.current.sent);
  const amountValue = editor?.pair.purchase ? editor.current.sent : (projectedValue ?? formAmount);

  const selectedAccount = accounts.find(a => a.id === selectedAccountId);
  const destination = accounts.find(a => a.id === destinationId);
  const convertedSource =
    !!transaction && !!accounts.find(a => a.id === transaction.accountId)?.liabilityConvertedAt;
  const frozenStatement =
    !!transaction &&
    (transaction.transferId
      ? !!accounts.find(a => a.id === transaction.toAccountId)?.liabilityConvertedAt
      : convertedSource);
  const convertedLoan = !!transaction?.transferId && convertedSource && !frozenStatement;
  const fixedRoute = cashToUnits || !!trade || convertedLoan || frozenStatement;
  const fixedAccountStyle = fixedRoute
    ? 'disabled:opacity-100 disabled:bg-surface disabled:shadow-none disabled:text-text-secondary'
    : undefined;
  const accountCurrency =
    converting?.currency ?? selectedAccount?.currency ?? transaction?.currency ?? DEFAULT_CURRENCY;
  const needsOtherAmount =
    !!converting &&
    !!destination &&
    destination.currency !== accountCurrency &&
    destination.currency !== inputCurrency;
  const showCurrency =
    selectedType !== 'TRANSFER' ||
    !!initial?.originalCurrency ||
    (!!converting && inputCurrency !== accountCurrency);

  // Repayment auto-split preview (Task 5): fetched when an EXPENSE is linked to a liability
  // and amount/date are filled. Since Task 9 the FX case is supported: when the paying account's
  // currency differs from the liability currency the total is converted to the liability currency
  // first (client-side, with the same rate the submit payload will store) and the preview rows are
  // shown in the liability currency.
  const liabilityIdValue = selectedType === 'EXPENSE' ? watch('liabilityId') : undefined;
  const selectedLiability = liabilities.find(l => l.id === liabilityIdValue);
  const liabilityCurrency = selectedLiability?.currency;
  const linkedLiability = !!liabilityIdValue && selectedType === 'EXPENSE';
  const needsLiabilityFx =
    linkedLiability && !!liabilityCurrency && accountCurrency !== liabilityCurrency;

  // Debounce the watched amount so rapid keystrokes fire a single preview request.
  const [debouncedAmount, setDebouncedAmount] = useState('0');
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedAmount(Number(amountValue) > 0 ? String(amountValue) : '0');
    }, 400);
    return () => clearTimeout(timer);
  }, [amountValue]);

  // Account-currency → liability-currency rate for the FX preview/payload. Only needed when the
  // input is in the account currency (when the input IS the liability currency the existing
  // account-conversion machinery already stores the liability view).
  const investmentQuote = useInvestmentQuote(
    trade ? null : investment,
    amountValue,
    inputCurrency,
    transactionDate,
    transaction
  );
  const selectedHolding = investmentAssets.find(asset => asset.id === investment?.assetId);
  const removalQuantity =
    investment?.pricing === 'HISTORICAL'
      ? investmentQuote.data && decimalField(investmentQuote.data, 'quantity')
      : investment?.quantity;
  const exceedsAvailable =
    investment &&
    ['REMOVE', 'SELL'].includes(investment.operation) &&
    investmentQuote.data?.availableQuantity != null &&
    validInvestmentQuantity(removalQuantity) &&
    new ExactDecimal(removalQuantity!).gt(decimalField(investmentQuote.data, 'availableQuantity'));
  const investmentError =
    trade || !isInvestmentOperation(linkedOperation)
      ? undefined
      : !investment
        ? t('linkedOperation.holdingRequired')
        : splitMode
          ? t('linkedOperation.splitHint')
          : holdingsLoaded && (!selectedHolding || selectedHolding.accountId !== selectedAccountId)
            ? t('investment.accountMismatch')
            : investment.pricing === 'QUANTITY' && !validInvestmentQuantity(investment.quantity)
              ? t('investment.quantityInvalid')
              : exceedsAvailable
                ? t(
                    investment.pricing === 'HISTORICAL'
                      ? 'investment.estimateExceedsAvailable'
                      : 'investment.quantityExceedsAvailable'
                  )
                : undefined;
  const investmentBlocked =
    editor?.blocked ||
    pricing.pendingEdit ||
    (!trade &&
      isInvestmentOperation(linkedOperation) &&
      (!!investmentError ||
        !investment ||
        (investment.pricing === 'HISTORICAL' &&
          (!investmentQuote.data ||
            (!investmentQuote.isSaved &&
              (investmentQuote.isFetching || investmentQuote.isError))))));
  const linkedOperationError =
    linkedOperation === 'LOAN_PAYMENT' && !liabilityIdValue
      ? t('linkedOperation.loanRequired')
      : undefined;
  const operationChoices = linkedOperations(
    selectedType,
    liabilities.length > 0 || linkedOperation === 'LOAN_PAYMENT',
    !!selectedAccount?.isInterestEnabled || linkedOperation === 'INTEREST'
  );
  const historicalQuoteFailed =
    !trade &&
    isInvestmentOperation(linkedOperation) &&
    investment?.pricing === 'HISTORICAL' &&
    investmentQuote.isError &&
    !investmentQuote.isSaved;
  useEffect(() => {
    if (hasMovementErrors || investmentError || linkedOperationError || historicalQuoteFailed)
      setIsMovementOpen(true);
  }, [
    hasMovementErrors,
    investmentError,
    linkedOperationError,
    historicalQuoteFailed,
    submitCount,
  ]);
  const { data: liabilityRateData } = useExchangeRate(
    accountCurrency,
    liabilityCurrency ?? '',
    transactionDate,
    !!transactionDate && needsLiabilityFx && inputCurrency === accountCurrency
  );
  const accountToLiabilityRate = liabilityRateData?.rate;

  // The preview total expressed in the liability currency:
  // - input == liability currency → the entered amount as-is
  // - input == account currency ≠ liability → converted with the fetched rate
  // - otherwise no coherent liability view exists → preview stays hidden
  const liabilityInputSupported =
    !liabilityCurrency || inputCurrency === liabilityCurrency || inputCurrency === accountCurrency;
  const liabilityPreviewTotal =
    !liabilityInputSupported || Number(debouncedAmount) <= 0
      ? undefined
      : needsLiabilityFx && inputCurrency === accountCurrency
        ? accountToLiabilityRate
          ? new ExactDecimal(debouncedAmount)
              .times(
                liabilityRateData ? decimalField(liabilityRateData, 'rate') : accountToLiabilityRate
              )
              .toDecimalPlaces(getMonetaryScale(liabilityCurrency!))
              .toFixed()
          : undefined
        : debouncedAmount;

  const {
    data: repaymentPreview,
    error: repaymentPreviewError,
    isFetching: repaymentLoading,
    isPlaceholderData: repaymentStale,
  } = useRepaymentPreview(
    !splitMode &&
      (watch('movementType') ?? 'REPAYMENT') === 'REPAYMENT' &&
      liabilityPreviewTotal != null &&
      Number(liabilityPreviewTotal) > 0
      ? liabilityIdValue
      : undefined,
    liabilityPreviewTotal ?? 0,
    watch('date')
  );

  // Auto-split toggle (Task 9): on by default — the submit includes the preview legs as splits.
  const [applyRepaymentSplit, setApplyRepaymentSplit] = useState(!initial);
  const repaymentNeedsActual =
    repaymentPreview?.status != null && repaymentPreview.status !== 'READY';
  const enterActualRepayment = () => {
    setApplyRepaymentSplit(false);
    setSplitMode(true);
    setSplits([
      { amount: 0, loanComponent: 'INTEREST' },
      { amount: 0, loanComponent: 'INSURANCE' },
    ]);
    clearErrors('principalAmount');
    setTimeout(() => document.getElementById('loan-component-0')?.focus(), 0);
  };

  // Converted transfer instructions need the same exact source-to-account conversion.
  const needsConversion =
    showCurrency && !!inputCurrency && !!accountCurrency && inputCurrency !== accountCurrency;
  const statementLabel = incoming ? 'form.receivedAmount' : 'form.sentAmount';
  const oppositeLabel = incoming ? 'form.sentAmount' : 'form.receivedAmount';
  const amountLabel =
    converting && needsConversion
      ? inputCurrency === destination?.currency
        ? oppositeLabel
        : 'form.amount'
      : statementLabel;

  // When editing a previously-converted transaction, reuse the STORED historical rate as long as
  // the date and currency pair are unchanged; otherwise fetch the rate for the selected date.
  const storedOriginalCurrency = transaction?.originalCurrency;
  const storedConversionRate = transaction?.conversionRate;
  const storedAccountCurrency = transaction?.currency;
  const useStoredRate =
    isEditing &&
    !!storedOriginalCurrency &&
    storedConversionRate != null &&
    inputCurrency === storedOriginalCurrency &&
    accountCurrency === storedAccountCurrency &&
    (transactionDate === transaction?.date || !!trade || cashToUnits);

  const { data: liveExchangeRate } = useExchangeRate(
    inputCurrency,
    accountCurrency,
    transactionDate,
    !!transactionDate && needsConversion && !useStoredRate
  );

  const effectiveRate = useStoredRate
    ? decimalValue(transaction, 'conversionRate')
    : decimalValue(liveExchangeRate, 'rate');

  const conversionSource = converting ?? (cashToUnits ? transaction : undefined);
  const recordedAmount =
    conversionSource &&
    useStoredRate &&
    conversionSource.originalAmount != null &&
    equalDecimals(amountValue, decimalField(conversionSource, 'originalAmount'))
      ? decimalField(conversionSource, 'amount')
      : undefined;
  const convertedPreview =
    recordedAmount ??
    (needsConversion &&
    effectiveRate != null &&
    Number.isFinite(Number(amountValue)) &&
    Number(amountValue) > 0
      ? new ExactDecimal(amountValue).times(effectiveRate).toFixed()
      : undefined);

  const correction = useTransactionCorrection({
    transaction,
    converted: convertedLoan,
    amount: !needsConversion
      ? amountValue
      : !convertedPreview
        ? undefined
        : useStoredRate &&
            transaction &&
            equalDecimals(amountValue, decimalField(transaction, 'originalAmount'))
          ? decimalField(transaction, 'amount')
          : new ExactDecimal(convertedPreview)
              .toDecimalPlaces(getMonetaryScale(accountCurrency))
              .toFixed(),
    date: transactionDate,
    receiptDate,
  });
  const readOnlyPosting = frozenStatement || correction.readOnly;
  const blocked =
    investmentBlocked ||
    !!linkedOperationError ||
    correction.blocked ||
    (pairedDates && !receiptDate);

  // Clear ONLY the manual "rate unavailable" error we set, once conversion is no longer needed or
  // the rate loads. Scoped to type === 'manual' so it never masks a zod validation error.
  useEffect(() => {
    if (errors.currency?.type === 'manual' && (!needsConversion || effectiveRate != null)) {
      clearErrors('currency');
    }
  }, [errors.currency?.type, needsConversion, effectiveRate, clearErrors]);

  // Get payees for auto-fill logic
  const { data: payees = [] } = useActivePayees();

  // Get selected payee
  const selectedPayeeName = watch('payee');
  const selectedPayee = payees.find(p => p.name === selectedPayeeName);

  // Auto-fill category from payee when payee changes
  useEffect(() => {
    // Keep the copied category, including a blank one, until the payee changes.
    const canSuggest =
      autoFilledCategory || (!currentCategoryId && selectedPayeeName !== cloneFrom?.payee);
    if (selectedPayee?.categoryId && !transaction && canSuggest) {
      const category = categories.find(c => c.id === selectedPayee.categoryId);
      if (category) {
        setValue('categoryId', category.id, { shouldValidate: true });
        setAutoFilledCategory(category.id);
        setAutoFilledFromPayee(selectedPayee.name);
      }
    }
    // When payee is cleared, remove auto-fill state
    if (!selectedPayeeName && autoFilledCategory) {
      setAutoFilledCategory(null);
      setAutoFilledFromPayee(null);
      setValue('categoryId', undefined, { shouldValidate: true });
    }
  }, [
    selectedPayeeName,
    selectedPayee,
    selectedType,
    categories,
    setValue,
    transaction,
    cloneFrom,
    autoFilledCategory,
    currentCategoryId,
  ]);

  function changeLinkedOperation(next: LinkedOperation): void {
    if (next === linkedOperation || (splitMode && isInvestmentOperation(next))) return;
    const keepTarget =
      ['MAINTENANCE', 'CAPITAL_IMPROVEMENT'].includes(next) &&
      ['MAINTENANCE', 'CAPITAL_IMPROVEMENT'].includes(linkedOperation);
    setLinkedOperation(next);
    setIsMovementOpen(true);
    setInvestment(current =>
      isInvestmentOperation(next) && current ? { ...current, operation: next } : null
    );
    clearErrors([
      'liabilityId',
      'trancheId',
      'principalAmount',
      'movementType',
      'realEstateId',
      'assetId',
    ]);
    setValue('liabilityId', undefined, { shouldDirty: true });
    setValue('trancheId', undefined, { shouldDirty: true });
    setValue('principalAmount', undefined, { shouldDirty: true });
    setValue('valuationChange', '0', { shouldDirty: true });
    setValue(
      'movementType',
      next === 'MAINTENANCE' || next === 'CAPITAL_IMPROVEMENT' || next === 'INTEREST'
        ? next
        : undefined,
      { shouldDirty: true }
    );
    if (!keepTarget) {
      setValue('realEstateId', undefined, { shouldDirty: true });
      setValue('assetId', undefined, { shouldDirty: true });
    }
    if (next === 'LOAN_PAYMENT') setApplyRepaymentSplit(!transaction && !splitMode);
  }

  function changeTransactionType(type: TransactionType): void {
    setValue('type', type, { shouldDirty: true, shouldValidate: true });
    if (
      (transaction && type === 'TRANSFER') ||
      !linkedOperations(type, true, true).includes(linkedOperation)
    )
      changeLinkedOperation('NONE');
    clearErrors(['toAccountId', 'otherAmount']);
    setValue('otherAmount', undefined);
    if (type === 'TRANSFER') {
      if (transaction) setValue('accountId', transaction.accountId);
      setSplitMode(false);
      setSplits([]);
    } else {
      setValue('toAccountId', undefined);
    }
  }

  // Default the input currency to the selected account's currency, but only when the account
  // actually changes — so a manual currency choice is not clobbered on unrelated re-renders.
  const prevAccountIdRef = useRef<number | undefined>(selectedAccountId);
  useEffect(() => {
    if (selectedAccountId && selectedAccountId !== prevAccountIdRef.current) {
      const account = accounts.find(a => a.id === selectedAccountId);
      if (account) {
        setValue('currency', account.currency);
      }
    }
    prevAccountIdRef.current = selectedAccountId;
  }, [selectedAccountId, accounts, setValue]);

  const cancelWithGuard = useFormDraft(
    isDirty ||
      tradeEdited ||
      (pairedDates && receiptDate !== transaction?.transferDate) ||
      JSON.stringify(tags) !== JSON.stringify(initial?.tags || []) ||
      JSON.stringify(investment) !== JSON.stringify(investmentInstruction(initial)) ||
      linkedOperation !== initialLinkedOperation(initial) ||
      applyRepaymentSplit !== !initial ||
      splitMode !== initiallySplit ||
      JSON.stringify(splits) !== JSON.stringify(initialSplits),
    !!isLoading,
    onCancel
  );

  const handleFormSubmit = (formData: TransactionFormData) => {
    if (blocked) return;
    const data =
      editor?.pair.purchase || projectedValue !== undefined
        ? { ...formData, amount: amountValue }
        : formData;
    if (splitMode) {
      const problem = splitError(
        splits,
        data.type,
        data.amount,
        data.accountId,
        accountCurrency,
        accounts,
        linkedOperation !== 'NONE'
      );
      if (problem) {
        setError('amount', { type: 'manual', message: t(`form.validation.${problem}`) });
        return;
      }
    }
    // The backend requires transaction.currency === account.currency for INCOME/EXPENSE, so
    // convert the entered amount (and any split amounts) into the account currency first.
    const rate = needsConversion
      ? useStoredRate && transaction
        ? decimalValue(transaction, 'conversionRate')
        : liveExchangeRate
          ? decimalValue(liveExchangeRate, 'rate')
          : undefined
      : undefined;
    const liabilityRate =
      needsLiabilityFx && inputCurrency === accountCurrency && liabilityRateData
        ? decimalValue(liabilityRateData, 'rate')
        : undefined;

    const guardKey = submitGuardError({
      linkedLiability,
      liabilityCurrency,
      inputCurrency,
      accountCurrency,
      needsConversion,
      rate,
      needsLiabilityFx,
      liabilityRate,
    });
    if (guardKey) {
      setError('currency', { type: 'manual', message: t(guardKey) });
      return;
    }

    if (
      data.liabilityId &&
      data.type === 'EXPENSE' &&
      (data.movementType ?? 'REPAYMENT') === 'REPAYMENT' &&
      applyRepaymentSplit &&
      !splitMode &&
      (!repaymentPreview ||
        repaymentLoading ||
        repaymentStale ||
        repaymentNeedsActual ||
        repaymentPreviewError ||
        repaymentPreview.principal > (selectedLiability?.currentBalance ?? Infinity))
    ) {
      setError('principalAmount', { type: 'manual', message: t('form.repaymentUnavailable') });
      return;
    }
    const request = buildTransactionRequest({
      data: {
        ...data,
        // Build any simultaneous edits in the original statement's direction and currency.
        ...(converting && {
          type: converting.type,
          toAccountId: undefined,
          categoryId: converting.categoryId,
        }),
        investment: investment
          ? {
              ...investment,
              quantity: investment.pricing === 'QUANTITY' ? investment.quantity : undefined,
            }
          : transaction?.investmentQuantity != null
            ? null
            : undefined,
      },
      transaction,
      cloneFrom,
      splits,
      splitMode,
      tags,
      categories,
      inputCurrency,
      accountCurrency,
      needsConversion,
      rate,
      needsLiabilityFx,
      liabilityCurrency,
      liabilityRate,
      applyRepaymentSplit,
      repaymentPreview,
      linkedLiability,
    });
    if (converting) {
      if (!destination || !onConvert) {
        setError('toAccountId', { message: t('form.validation.selectAccount') });
        return;
      }
      if (
        needsOtherAmount &&
        (!data.otherAmount ||
          !isValidDecimalString(data.otherAmount) ||
          !new ExactDecimal(data.otherAmount).gt(0))
      ) {
        setError('otherAmount', { message: t('form.validation.amountPositive') });
        return;
      }
      onConvert(
        transferConversion(
          converting,
          request,
          destination,
          needsOtherAmount ? data.otherAmount : undefined
        )
      );
      return;
    }
    if (correction.correction) request.correction = correction.correction;
    if (receiptOverride != null) request.receiptDate = receiptOverride;
    if (
      cashToUnits &&
      transaction &&
      transaction.originalCurrency &&
      equalDecimals(amountValue, decimalField(transaction, 'originalAmount'))
    ) {
      request.amount = decimalField(transaction, 'amount');
      request.originalAmount = decimalValue(transaction, 'originalAmount');
      request.originalCurrency = transaction.originalCurrency;
      request.conversionRate = decimalValue(transaction, 'conversionRate');
    }
    if (editor?.execution) {
      request.execution = editor.execution;
      if (editor.pair.purchase) request.receivedQuantity = editor.current.received;
    }
    if (trade && transaction && investment) {
      // The bank's proceeds are the editable amount. Preserve the existing source valuation until
      // the server converts a changed receipt at its historical rate.
      if (!trade.swap) {
        request.amount = decimalField(transaction, 'amount');
        request.originalAmount = decimalValue(transaction, 'originalAmount');
        request.originalCurrency = transaction.originalCurrency;
        request.conversionRate = decimalValue(transaction, 'conversionRate');
      }
      const economicEdit =
        tradeEdited ||
        transactionDate !== transaction.date ||
        receiptDate !== transaction.transferDate ||
        !equalDecimals(request.amount, decimalField(transaction, 'amount'));
      if (economicEdit || investment.pricing === 'QUANTITY') {
        request.investment = {
          ...investment,
          pricing: 'QUANTITY',
          quantity: editor?.current.sent ?? trade.sent,
        };
        const received = editor?.current.received ?? trade.received;
        if (trade.swap) request.receivedQuantity = received;
        else request.receivedAmount = received;
      } else request.investment = undefined;
    }
    onSubmit(request);
  };

  const convertedAmountPreview = convertedPreview !== undefined && (
    <p className="text-xs text-text-secondary mt-1">
      {converting && `${t(statementLabel)} `}
      {recordedAmount == null && '≈ '}
      <ConvertedAmount amount={convertedPreview} currency={accountCurrency} inline />
    </p>
  );
  const conversionDetails = (
    <>
      <FieldError id="currency" message={errors.currency?.message} />
      {needsConversion && (
        <div className="mt-1.5">
          <ExchangeRateInline
            from={inputCurrency}
            to={accountCurrency}
            rate={effectiveRate}
            fetchRate={false}
            hint={t('form.rateAtTransactionTime')}
          />
        </div>
      )}
    </>
  );
  return (
    <FinanceForm
      onSubmit={handleSubmit(handleFormSubmit)}
      error={serverError}
      actions={
        <>
          <Button variant="ghost" type="button" onClick={cancelWithGuard} disabled={isLoading}>
            {t('form.cancel')}
          </Button>
          <Button variant="primary" type="submit" isLoading={isLoading} disabled={blocked}>
            {converting
              ? t('form.convertToTransfer')
              : isEditing
                ? t('form.updateTransaction')
                : t('form.createTransaction')}
          </Button>
        </>
      }
    >
      {/* Row 1: Type & Date */}
      <div
        className={
          pairedDates
            ? 'grid gap-4 min-[448px]:grid-cols-2'
            : 'grid grid-cols-1 min-[375px]:grid-cols-[minmax(0,1fr)_minmax(10rem,1fr)] gap-4'
        }
      >
        {!pairedDates && (
          <div>
            <label
              htmlFor="transaction-type"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.type')} <span aria-hidden="true">*</span>
            </label>
            <select
              id="transaction-type"
              {...register('type')}
              disabled={frozenStatement}
              onChange={event => changeTransactionType(event.target.value as TransactionType)}
              aria-required="true"
              aria-invalid={errors.type ? 'true' : 'false'}
              aria-describedby={errors.type ? 'transaction-type-error' : undefined}
              className="w-full h-10 px-3 sm:pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {TRANSACTION_TYPES.filter(
                type =>
                  !transaction ||
                  eligible ||
                  (transaction.transferId ? type === 'TRANSFER' : type !== 'TRANSFER')
              ).map(type => (
                <option key={type} value={type}>
                  {t(`form.types.${type}`)}
                </option>
              ))}
            </select>
            {errors.type && (
              <p id="transaction-type-error" className="mt-1 text-sm text-error" role="alert">
                {errors.type.message}
              </p>
            )}
          </div>
        )}
        {/* Date */}
        <div>
          <label htmlFor="date" className="block text-sm font-medium text-text-primary mb-1.5">
            {t(pairedDates ? 'trade.sentDate' : 'form.date')} <span aria-hidden="true">*</span>
          </label>
          <Controller
            name="date"
            control={control}
            render={({ field }) => (
              <DateInput
                id="date"
                disabled={readOnlyPosting}
                min={correction.review?.earliestDate}
                max={correction.review?.latestDate}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                error={errors.date?.message}
              />
            )}
          />
        </div>
        {pairedDates && (
          <div className="min-w-0">
            <label
              htmlFor="receiptDate"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('trade.receivedDate')} <span aria-hidden="true">*</span>
            </label>
            <DateInput
              id="receiptDate"
              required
              value={receiptDate}
              onChange={setReceiptOverride}
              disabled={readOnlyPosting}
            />
          </div>
        )}
      </div>
      {pricing.loading && (
        <p role="status" className="text-sm text-text-secondary">
          {t('trade.loading')}
        </p>
      )}
      {pricing.error && (
        <p role="alert" className="text-sm text-warning">
          {t('trade.unavailable')}{' '}
          <button type="button" className="text-link" onClick={() => void pricing.retry()}>
            {t('correction.retry')}
          </button>
        </p>
      )}
      {editor && (
        <TradeFields
          editor={editor}
          onRestore={
            trade?.swap && transaction && customSwapValue
              ? () => {
                  setValue(
                    'amount',
                    decimalField(
                      transaction,
                      transaction.originalCurrency ? 'originalAmount' : 'amount'
                    ),
                    { shouldDirty: true, shouldValidate: true }
                  );
                  setCustomSwapValue(false);
                }
              : undefined
          }
          from={selectedHolding?.name ?? transaction?.assetName ?? transaction?.accountName}
          to={
            investmentAssets.find(
              a =>
                a.id === (transaction?.investmentReceipt?.assetId ?? transaction?.transferAssetId)
            )?.name ?? transaction?.toAccountName
          }
          disabled={isLoading || readOnlyPosting}
        />
      )}
      {editor?.pair.purchase && needsConversion && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {convertedAmountPreview}
          {conversionDetails}
        </div>
      )}
      {(!trade || trade.swap) && !editor?.pair.purchase && (
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 items-start gap-4">
          {/* Amount */}
          <div className={!showCurrency ? 'min-[360px]:col-span-2' : undefined}>
            <label htmlFor="amount" className="block text-sm font-medium text-text-primary mb-1.5">
              {selectedType === 'TRANSFER'
                ? `${t(trade?.swap ? 'trade.value' : amountLabel)} (${inputCurrency})`
                : t('form.amount')}{' '}
              <span aria-hidden="true">*</span>
            </label>
            <Controller
              name="amount"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  id="amount"
                  aria-describedby={trade?.swap ? 'trade-value-hint' : undefined}
                  readOnly={
                    readOnlyPosting ||
                    ((cashToUnits || !!trade) && (pricing.loading || pricing.error)) ||
                    (!!trade && !!transaction?.originalCurrency)
                  }
                  value={
                    projectedValue ??
                    (field.value !== undefined && !Number.isNaN(field.value)
                      ? String(field.value)
                      : '')
                  }
                  onChange={val => {
                    if (trade?.swap) setCustomSwapValue(true);
                    field.onChange(val);
                  }}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.amount?.message}
                  required
                  min="0"
                />
              )}
            />
            {trade?.swap && (
              <p id="trade-value-hint" className="mt-1 text-sm text-text-secondary">
                {t(
                  !customSwapValue && !transaction?.originalCurrency
                    ? 'trade.valueLinked'
                    : 'trade.valueHint'
                )}
              </p>
            )}
            {convertedAmountPreview}
          </div>
          {/* Keep a converted transfer's input currency visible while editing. */}
          {showCurrency && (
            <div>
              <label
                htmlFor="currency"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.currency')} <span aria-hidden="true">*</span>
              </label>
              <Controller
                name="currency"
                control={control}
                render={({ field }) => (
                  <CurrencySelector
                    id="currency"
                    ref={field.ref}
                    disabled={fixedRoute}
                    aria-required
                    {...validationProps('currency', errors.currency?.message)}
                    value={field.value}
                    onValueChange={field.onChange}
                    placeholder={t('form.currency')}
                    className="w-full"
                  />
                )}
              />
              {conversionDetails}
            </div>
          )}
        </div>
      )}
      {frozenStatement ? (
        <p className="text-sm text-text-secondary">{t('correction.locked')}</p>
      ) : (
        <LinkedCorrection state={correction} disabled={isLoading} failed={!!serverError} />
      )}
      <FormSection title={t('common:formLayout.transactionContext')}>
        {/* Row 3: Accounts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Account */}
          <div>
            <label
              htmlFor="accountId"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {selectedType === 'TRANSFER'
                ? t(incoming ? 'form.toAccount' : 'form.fromAccount')
                : t('form.account')}{' '}
              <span aria-hidden="true">*</span>
            </label>
            <Controller
              name="accountId"
              control={control}
              render={({ field }) => (
                <AccountSelector
                  id="accountId"
                  ref={field.ref}
                  disabled={!!converting || fixedRoute}
                  className={fixedAccountStyle}
                  aria-required
                  {...validationProps('accountId', errors.accountId?.message)}
                  accountType={initial && selectedAccount?.isActive === false ? 'all' : 'active'}
                  value={field.value}
                  onValueChange={field.onChange}
                  placeholder={t('form.account')}
                  allowNone={false}
                  excludeAccountId={selectedType === 'TRANSFER' ? destinationId : undefined}
                />
              )}
            />
            <FieldError id="accountId" message={errors.accountId?.message} />
          </div>

          {selectedType !== 'TRANSFER' && (
            <>
              {/* Payee */}
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <label htmlFor="payee" className="block text-sm font-medium text-text-secondary">
                    {t('form.payee')}
                  </label>
                  <HelpTooltip text={t('form.payeeHint')} side="right" />
                </div>
                <Controller
                  name="payee"
                  control={control}
                  render={({ field }) => (
                    <PayeeSelector
                      id="payee"
                      value={field.value?.toString()}
                      onValueChange={field.onChange}
                      placeholder={t('form.payeePlaceholder')}
                      allowNewPayee={true}
                    />
                  )}
                />
              </div>
            </>
          )}
          {/* To Account (for transfers) */}
          {selectedType === 'TRANSFER' && (
            <div className={incoming ? 'order-first' : undefined}>
              <label
                htmlFor="toAccountId"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t(incoming ? 'form.fromAccount' : 'form.toAccount')}{' '}
                <span aria-hidden="true">*</span>
              </label>
              <Controller
                name="toAccountId"
                control={control}
                render={({ field }) => (
                  <AccountSelector
                    id="toAccountId"
                    ref={field.ref}
                    disabled={fixedRoute}
                    className={fixedAccountStyle}
                    aria-required
                    {...validationProps('toAccountId', errors.toAccountId?.message)}
                    accountType={initial && destination?.isActive === false ? 'all' : 'active'}
                    value={field.value}
                    onValueChange={value => {
                      if (field.value !== value) {
                        setValue('otherAmount', undefined);
                        clearErrors('otherAmount');
                      }
                      field.onChange(value);
                    }}
                    placeholder={t('form.account')}
                    allowNone={false}
                    excludeAccountId={selectedAccountId}
                  />
                )}
              />
              <FieldError id="toAccountId" message={errors.toAccountId?.message} />
            </div>
          )}
        </div>

        {needsOtherAmount && destination && (
          <Controller
            name="otherAmount"
            control={control}
            render={({ field }) => (
              <TransferConversionAmount
                incoming={incoming}
                amount={amountValue}
                currency={inputCurrency}
                date={transactionDate}
                otherCurrency={destination.currency}
                value={field.value}
                onChange={field.onChange}
                error={errors.otherAmount?.message}
              />
            )}
          />
        )}
        {converting && (
          <p role="status" className="text-sm text-text-secondary">
            {t(incoming ? 'form.convertIncome' : 'form.convertExpense')}{' '}
            {converting.categoryId != null && t('form.removeCategory')}
          </p>
        )}

        {selectedType === 'TRANSFER' &&
          transaction?.transferId &&
          (!trade || (!trade.swap && trade.currency !== transaction.transferCurrency)) && (
            <TransferReceipt
              transaction={transaction}
              proceeds={trade ? (editor?.current.received ?? trade.received) : undefined}
              unitsEditable={editor?.pair.purchase}
              enteredAmount={amountValue}
              sentAmount={needsConversion ? convertedPreview : amountValue}
            />
          )}

        <div className="grid grid-cols-1 md:grid-cols-2 items-end gap-4">
          {/* Category / Split section */}
          {selectedType !== 'TRANSFER' && (
            <div className={splitMode ? 'space-y-3 md:col-span-2' : 'space-y-1.5'}>
              {/* Split toggle button */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={splitMode ? undefined : 'categoryId'}
                  className="block text-sm font-medium text-text-primary"
                >
                  {splitMode ? t('form.splitTransaction') : t('form.category')}
                </label>
                {!frozenStatement && (
                  <HelpTooltip text={t(splitMode ? 'form.removeSplitHint' : 'form.splitHint')}>
                    <Button
                      type="button"
                      variant="choice"
                      size="sm"
                      disabled={isInvestmentOperation(linkedOperation)}
                      className="gap-1.5 text-xs"
                      onClick={() => {
                        const entering = !splitMode;
                        setSplitMode(entering);
                        if (entering && splits.length === 0) {
                          setSplits([
                            { categoryId: undefined, amount: 0, description: undefined },
                            { categoryId: undefined, amount: 0, description: undefined },
                          ]);
                        }
                        if (!entering) {
                          setSplits([]);
                        }
                      }}
                      aria-pressed={splitMode}
                    >
                      <Scissors className={splitMode ? 'hidden size-3.5 sm:block' : 'size-3.5'} />
                      {splitMode ? t('form.removeSplit') : t('form.splitTransaction')}
                    </Button>
                  </HelpTooltip>
                )}
              </div>

              {/* When NOT in split mode: standard category picker */}
              {!splitMode && (
                <div>
                  <Controller
                    name="categoryId"
                    control={control}
                    render={({ field }) => (
                      <CategorySelect
                        id="categoryId"
                        ref={field.ref}
                        {...validationProps('categoryId', errors.categoryId?.message)}
                        value={field.value}
                        onValueChange={value => {
                          // Clear auto-fill indicator if user manually changes category
                          if (autoFilledCategory && value !== autoFilledCategory) {
                            setAutoFilledCategory(null);
                            setAutoFilledFromPayee(null);
                          }
                          field.onChange(value);
                        }}
                        placeholder={t('form.selectCategory')}
                        allowNone={true}
                        allowCreateNew={true}
                        allowCreateInline
                        onCreateNew={() => {
                          // Could open a dialog to create new category
                          // For now, just clear the category
                        }}
                      />
                    )}
                  />
                  {/* Auto-fill indicator */}
                  {autoFilledFromPayee && (
                    <div className="mt-1.5 flex items-center gap-1.5 rounded-md bg-success/10 border border-success/20 px-2.5 py-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-success shrink-0" />
                      <p className="text-xs text-success flex-1">
                        {t('form.autoFilledFrom')}{' '}
                        <span className="font-medium">{autoFilledFromPayee}</span>
                      </p>
                      <Button
                        variant="ghost"
                        size="inline-icon"
                        type="button"
                        onClick={() => {
                          setAutoFilledCategory(null);
                          setAutoFilledFromPayee(null);
                        }}
                        className="text-success hover:bg-success/10"
                        aria-label={t('form.dismissAutoFill')}
                      >
                        <X className="h-3 w-3 text-success" />
                      </Button>
                    </div>
                  )}
                  <FieldError id="categoryId" message={errors.categoryId?.message} />
                </div>
              )}

              {/* When in split mode: SplitTransactionForm */}
              {splitMode && frozenStatement && transaction?.splits && (
                <SplitDetail
                  splits={transaction.splits}
                  categories={categories}
                  transaction={transaction}
                  currency={transaction.currency}
                />
              )}
              {splitMode && !frozenStatement && (
                <SplitTransactionForm
                  statementType={selectedType}
                  accountId={selectedAccountId}
                  accounts={linkedOperation === 'NONE' ? accounts : undefined}
                  loanPayment={
                    linkedLiability && (watch('movementType') ?? 'REPAYMENT') === 'REPAYMENT'
                  }
                  totalAmount={watch('amount') || 0}
                  currency={inputCurrency || DEFAULT_CURRENCY}
                  accountCurrency={accountCurrency}
                  exchangeRate={needsConversion ? effectiveRate : undefined}
                  splits={splits}
                  tagSuggestions={tagSuggestions}
                  onChange={setSplits}
                />
              )}
            </div>
          )}

          {/* Description */}
          <div className={selectedType === 'TRANSFER' ? 'md:col-span-2' : undefined}>
            <label
              htmlFor="description"
              className="block text-sm font-medium text-text-secondary mb-1.5"
            >
              {t('form.description')}
            </label>
            <Input
              id="description"
              {...register('description')}
              placeholder={t('form.descriptionPlaceholder')}
              error={errors.description?.message}
            />
            <FormFieldLinks control={control} name="description" />
          </div>
        </div>
      </FormSection>
      <OptionalDetails
        title={t('common:formLayout.additionalDetails')}
        description={t('common:formLayout.transactionDetailsHint')}
        defaultOpen={!!(initial?.notes || initial?.paymentMethod || initial?.tags?.length)}
        hasErrors={!!(errors.notes || errors.paymentMethod || errors.tags || errors.payee)}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Payment Method */}
          <div>
            <div className="flex items-center gap-1 mb-1.5">
              <label
                htmlFor="paymentMethod"
                className="block text-sm font-medium text-text-secondary"
              >
                {t('form.paymentMethod')}
              </label>
              <HelpTooltip text={t('form.paymentMethodHint')} side="right" />
            </div>
            <Controller
              name="paymentMethod"
              control={control}
              render={({ field }) => (
                <select
                  id="paymentMethod"
                  value={field.value || ''}
                  onChange={field.onChange}
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
                >
                  {PAYMENT_METHOD_VALUES.map(method => (
                    <option key={method} value={method}>
                      {method === ''
                        ? t('form.selectPaymentMethod')
                        : t(`form.paymentMethods.${method}`)}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>
          {/* Tags */}
          <div>
            <div className="flex items-center gap-1 mb-1.5">
              <label className="block text-sm font-medium text-text-secondary">
                {t('form.tags')}
              </label>
              <HelpTooltip text={t('form.tagsHint')} side="right" />
            </div>
            <TagInput
              aria-label={t('form.tags')}
              value={tags}
              onChange={setTags}
              suggestions={tagSuggestions}
              placeholder={t('form.tagsPlaceholder')}
              maxTags={10}
              disabled={isLoading}
            />
          </div>
        </div>
        {selectedType === 'TRANSFER' && (
          <>
            {' '}
            {/* Payee */}
            <div>
              <div className="flex items-center gap-1 mb-1.5">
                <label htmlFor="payee" className="block text-sm font-medium text-text-secondary">
                  {t('form.payee')}
                </label>
                <HelpTooltip text={t('form.payeeHint')} side="right" />
              </div>
              <Controller
                name="payee"
                control={control}
                render={({ field }) => (
                  <PayeeSelector
                    id="payee"
                    value={field.value?.toString()}
                    onValueChange={field.onChange}
                    placeholder={t('form.payeePlaceholder')}
                    allowNewPayee={true}
                  />
                )}
              />
            </div>
          </>
        )}
        {/* Notes */}
        <div>
          <label htmlFor="notes" className="block text-sm font-medium text-text-secondary mb-1.5">
            {t('form.notes')}
          </label>
          <textarea
            id="notes"
            {...register('notes')}
            rows={3}
            placeholder={t('form.notesPlaceholder')}
            aria-invalid={errors.notes ? 'true' : 'false'}
            aria-describedby={errors.notes ? 'notes-error' : undefined}
            className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-text-primary placeholder:text-text-muted text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150 resize-none"
          />
          <FormFieldLinks control={control} name="notes" />
          {errors.notes && (
            <p id="notes-error" className="mt-1 text-sm text-error" role="alert">
              {errors.notes.message}
            </p>
          )}
        </div>
      </OptionalDetails>
      <LinkedOperationSection
        type={selectedType}
        operation={linkedOperation}
        options={converting || fixedRoute ? [] : operationChoices}
        onChange={changeLinkedOperation}
        open={isMovementOpen}
        onOpenChange={setIsMovementOpen}
        targetName={
          investment ? (selectedHolding?.name ?? initial?.assetName) : selectedLiability?.name
        }
        hasError={
          hasMovementErrors ||
          !!investmentError ||
          !!linkedOperationError ||
          !!historicalQuoteFailed
        }
        splitMode={splitMode}
        mixedPayment={splitMode && isMixed(splits, selectedType)}
        disabled={isLoading}
      >
        {isInvestmentOperation(linkedOperation) && (
          <InvestmentMovementFields
            value={investment}
            onChange={setInvestment}
            operation={linkedOperation}
            accountId={selectedAccountId}
            assets={investmentAssets}
            originalAssetName={initial?.assetName}
            quote={investmentQuote.data}
            quoteLoading={!investmentQuote.isSaved && investmentQuote.isFetching}
            quoteError={!investmentQuote.isSaved && investmentQuote.isError}
            savedQuote={investmentQuote.isSaved}
            error={investmentError}
            disabled={isLoading}
          />
        )}
        {linkedOperation === 'LOAN_PAYMENT' && (
          <div className="space-y-1.5">
            <label htmlFor="liabilityId" className="block text-sm font-medium text-text-secondary">
              {t('linkedOperation.loan')}
            </label>
            <Controller
              name="liabilityId"
              control={control}
              render={({ field }) => (
                <LiabilitySelector
                  id="liabilityId"
                  value={field.value}
                  disabled={isLoading}
                  allowNone={false}
                  onValueChange={value => {
                    if (value !== field.value) {
                      setValue('trancheId', undefined);
                      setValue('principalAmount', undefined);
                      setValue('movementType', undefined);
                      setApplyRepaymentSplit(!transaction && !splitMode);
                    }
                    field.onChange(value);
                  }}
                  placeholder={t('form.selectLiability')}
                />
              )}
            />
            {(errors.liabilityId || linkedOperationError) && (
              <p className="text-sm text-error" role="alert">
                {errors.liabilityId?.message ?? linkedOperationError}
              </p>
            )}
            {liabilityIdValue && (
              <div className="pt-2">
                <label
                  htmlFor="loanPaymentType"
                  className="mb-1.5 block text-sm font-medium text-text-secondary"
                >
                  {t('form.loanPaymentType')}
                </label>
                <select
                  id="loanPaymentType"
                  className="w-full h-10 px-3 rounded-lg border border-border bg-surface text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  value={watch('movementType') ?? 'REPAYMENT'}
                  onChange={event => {
                    setValue(
                      'movementType',
                      event.target.value as 'REPAYMENT' | 'INTEREST' | 'INSURANCE' | 'FEE',
                      { shouldDirty: true }
                    );
                    setValue('principalAmount', undefined, { shouldDirty: true });
                    setApplyRepaymentSplit(false);
                  }}
                >
                  {(['REPAYMENT', 'INTEREST', 'INSURANCE', 'FEE'] as const).map(type => (
                    <option key={type} value={type}>
                      {t(`form.loanPaymentTypes.${type}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
        {(linkedOperation === 'MAINTENANCE' ||
          linkedOperation === 'CAPITAL_IMPROVEMENT' ||
          (linkedOperation === 'EXISTING' && (watch('realEstateId') || watch('assetId')))) && (
          <MovementSection
            movementType={watch('movementType')}
            date={watch('date')}
            realEstateId={watch('realEstateId')}
            assetId={watch('assetId')}
            onChange={target => {
              setValue('realEstateId', target.realEstateId, { shouldDirty: true });
              setValue('assetId', target.assetId, { shouldDirty: true });
              void trigger(['movementType', 'realEstateId', 'assetId']);
            }}
            error={
              errors.movementType?.message ??
              errors.realEstateId?.message ??
              errors.assetId?.message
            }
            disabled={isLoading || linkedOperation === 'EXISTING'}
          />
        )}
        {linkedOperation === 'CAPITAL_IMPROVEMENT' && (
          <Controller
            name="valuationChange"
            control={control}
            render={({ field }) => (
              <ImprovementValuationFields
                amount={watch('amount')}
                currency={watch('currency')}
                cashEffect={
                  needsConversion
                    ? { amount: convertedPreview ?? null, currency: accountCurrency }
                    : undefined
                }
                value={field.value ?? '0'}
                onChange={field.onChange}
                disabled={isLoading}
                error={errors.valuationChange?.message}
              />
            )}
          />
        )}
        {linkedOperation === 'EXISTING' && watch('liabilityId') && (
          <div className="space-y-1.5">
            <p className="text-sm text-text-secondary">{t('linkedOperation.loan')}</p>
            <LiabilitySelector
              aria-label={t('linkedOperation.loan')}
              value={watch('liabilityId')}
              onValueChange={() => {}}
              disabled
            />
          </div>
        )}
        {(linkedOperation !== 'NONE' || selectedType === 'TRANSFER') && (
          <div
            className="space-y-3 border-t border-border/60 pt-3"
            role="region"
            aria-label={t('linkedOperation.effect')}
          >
            <p className="text-sm text-text-secondary">
              {t(
                selectedType === 'TRANSFER'
                  ? linkedOperation === 'REMOVE'
                    ? 'linkedOperation.effects.holdingTransfer'
                    : 'linkedOperation.effects.cashTransfer'
                  : `linkedOperation.effects.${linkedOperation}`,
                {
                  holding:
                    selectedHolding?.name ??
                    initial?.assetName ??
                    t('linkedOperation.selectedHolding'),
                  destination: destination?.name ?? t('linkedOperation.destinationAccount'),
                }
              )}
            </p>
            {/* Repayment auto-split preview (Task 5) — read-only breakdown of the repayment total,
           expressed in the LIABILITY currency (FX totals converted client-side since Task 9).
           When the Apply split toggle is on (default) the submit includes the preview legs as a
           splits[] payload: principal uncategorized, interest/insurance categorized. */}
            {liabilityIdValue &&
              !splitMode &&
              liabilityPreviewTotal != null &&
              (watch('movementType') ?? 'REPAYMENT') === 'REPAYMENT' && (
                <div
                  data-testid="repayment-preview"
                  className="rounded-lg border border-border bg-surface p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-text-primary">
                      {t('form.repaymentPreviewTitle')}
                      {liabilityCurrency ? ` (${liabilityCurrency})` : ''}
                    </p>
                    <label className="flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          applyRepaymentSplit && !repaymentNeedsActual && !repaymentPreviewError
                        }
                        onChange={e => setApplyRepaymentSplit(e.target.checked)}
                        disabled={
                          isLoading ||
                          repaymentLoading ||
                          repaymentNeedsActual ||
                          !!repaymentPreviewError
                        }
                      />
                      {t('form.repaymentApplySplit')}
                    </label>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-text-secondary">
                    <dt>{t('form.repaymentPreviewPrincipal')}</dt>
                    <dd className="text-right text-text-primary">
                      {repaymentPreview
                        ? formatDecimal(
                            repaymentPreview?.principal ?? 0,
                            getCurrencyDecimals(liabilityCurrency)
                          )
                        : '—'}
                    </dd>
                    <dt>{t('form.repaymentPreviewInterest')}</dt>
                    <dd className="text-right text-text-primary">
                      {repaymentPreview
                        ? formatDecimal(
                            repaymentPreview?.interest ?? 0,
                            getCurrencyDecimals(liabilityCurrency)
                          )
                        : '—'}
                    </dd>
                    <dt>{t('form.repaymentPreviewInsurance')}</dt>
                    <dd className="text-right text-text-primary">
                      {repaymentPreview
                        ? formatDecimal(
                            repaymentPreview?.insurance ?? 0,
                            getCurrencyDecimals(liabilityCurrency)
                          )
                        : '—'}
                    </dd>
                  </dl>
                  {repaymentNeedsActual && !repaymentLoading && (
                    <p role="status" className="text-sm text-text-secondary">
                      {t(`form.repaymentStatus.${repaymentPreview.status}`)}
                    </p>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={enterActualRepayment}
                    disabled={isLoading}
                  >
                    {t('form.repaymentEnterActual')}
                  </Button>
                  {repaymentPreview &&
                    selectedLiability &&
                    repaymentPreview.principal > selectedLiability.currentBalance && (
                      <p role="alert" className="text-error">
                        {t('form.repaymentExceedsDebt')}
                      </p>
                    )}
                  {repaymentPreviewError && applyRepaymentSplit && (
                    <p role="alert" className="text-sm text-error">
                      {t('form.repaymentUnavailable')}
                    </p>
                  )}
                  {!applyRepaymentSplit && !splitMode && (
                    <div>
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <label htmlFor="principalAmount">
                          {t('form.manualPrincipal', { currency: liabilityCurrency })}
                        </label>
                        <HelpTooltip text={t('form.manualPrincipalHint')} className="shrink-0" />
                      </div>
                      <Controller
                        name="principalAmount"
                        control={control}
                        render={({ field }) => (
                          <NumberInput
                            calculable
                            id="principalAmount"
                            maxFractionDigits={2}
                            value={field.value}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            min="0"
                            error={errors.principalAmount?.message}
                          />
                        )}
                      />
                    </div>
                  )}
                  {errors.principalAmount && applyRepaymentSplit && (
                    <p role="alert" className="text-sm text-error">
                      {errors.principalAmount.message}
                    </p>
                  )}
                </div>
              )}
          </div>
        )}
      </LinkedOperationSection>
    </FinanceForm>
  );
}
