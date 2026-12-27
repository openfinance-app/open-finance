import { describe, expect, it } from 'vitest';
import { buildTransactionRequest, reconstructInitialSplits } from '@/utils/transaction-request';
import type { Transaction } from '@/types/transaction';

function context(transaction?: Transaction): Parameters<typeof buildTransactionRequest>[0] {
  return {
    transaction,
    data: {
      accountId: 1,
      type: 'EXPENSE',
      amount: '10006858.9112567483',
      currency: 'XOF',
      date: '2026-01-01',
      description: 'Updated notes',
    },
    splits: [],
    splitMode: false,
    tags: [],
    categories: [],
    inputCurrency: 'XOF',
    accountCurrency: 'XOF',
    needsConversion: false,
    needsLiabilityFx: false,
    applyRepaymentSplit: false,
    linkedLiability: false,
  };
}

it('omits hidden fields when switching between an expense and a transfer', () => {
  const draft = context();
  draft.data.categoryId = 7;
  draft.data.toAccountId = 2;
  expect(buildTransactionRequest(draft)).toMatchObject({ categoryId: 7, toAccountId: undefined });
  draft.data.type = 'TRANSFER';
  expect(buildTransactionRequest(draft)).toMatchObject({ categoryId: undefined, toAccountId: 2 });
});

it('preserves the income target on a clone and only suppresses the payee default for a blank category', () => {
  const draft = context();
  draft.data.type = 'INCOME';
  draft.data.payee = 'Tenant';
  draft.data.realEstateId = 9;
  expect(buildTransactionRequest(draft).explicitlyUncategorized).toBeUndefined();
  draft.cloneFrom = {
    id: 8,
    userId: 1,
    accountId: 1,
    amount: 300,
    currency: 'XOF',
    date: '2025-12-01',
    type: 'INCOME',
    payee: 'Tenant',
    realEstateId: 9,
    isReconciled: true,
    createdAt: '2025-12-01',
  };
  expect(buildTransactionRequest(draft)).toMatchObject({
    explicitlyUncategorized: true,
    realEstateId: 9,
  });
  draft.data.categoryId = 33;
  expect(buildTransactionRequest(draft).explicitlyUncategorized).toBeUndefined();
});

describe('transaction decimal precision', () => {
  it('restores exact foreign transfer values and keeps the original posting on edit', () => {
    const stored = {
      accountId: 1,
      type: 'INCOME',
      amount: 196787.81,
      currency: 'XOF',
      date: '2026-01-01',
      hasSplits: true,
      splits: [
        {
          id: 42,
          transactionId: 50,
          direction: 'INCOME',
          amount: 199346.04,
          toAccountId: 2,
          transferTransactionId: 51,
          transferAmount: 303.9,
          transferCurrency: 'EUR',
          exactValues: { transferAmount: '303.90', amount: '199346.04' },
        },
        { id: 43, transactionId: 50, direction: 'EXPENSE', amount: 2558.23, categoryId: 7 },
      ],
    } as Transaction;
    const edit = context(stored);
    Object.assign(edit.data, { type: 'INCOME', amount: '196787.81' });
    edit.splitMode = true;
    edit.splits = reconstructInitialSplits(stored);
    edit.splits[0].description = 'Updated transfer';
    expect(buildTransactionRequest(edit).splits).toMatchObject([
      {
        direction: 'INCOME',
        amount: '199346.04',
        toAccountId: 2,
        transferTransactionId: 51,
        transferAmount: '303.90',
        description: 'Updated transfer',
      },
      { direction: 'EXPENSE', amount: 2558.23, categoryId: 7 },
    ]);
    edit.splits[0].transferAmount = '305.80';
    expect(buildTransactionRequest(edit).splits?.[0].transferAmount).toBe('305.80');
  });
  it('never submits an unappliable estimate as actual principal', () => {
    const draft = context();
    Object.assign(draft, {
      applyRepaymentSplit: true,
      linkedLiability: true,
      repaymentPreview: {
        total: 250,
        principal: 0,
        interest: 218.75,
        insurance: 20.83,
        interestOnly: true,
        status: 'INTEREST_ONLY_DIFFERENCE',
      },
    });
    expect(() => buildTransactionRequest(draft)).toThrow(/actual repayment allocation/);
  });
  it('links historical foreign-currency payments without recalculating their booked cash amount', () => {
    const stored = {
      id: 1,
      accountId: 1,
      type: 'EXPENSE',
      currency: 'XOF',
      date: '2026-01-01',
      amount: 10006858.91125675,
      exactValues: { amount: '10006858.9112567483' },
      originalAmount: 500,
      originalCurrency: 'EUR',
      conversionRate: 20013.7178,
    } as Transaction;
    const edit = context(stored);
    Object.assign(edit.data, {
      amount: '500',
      currency: 'EUR',
      liabilityId: 2,
      movementType: 'REPAYMENT',
      principalAmount: '80',
    });
    Object.assign(edit, {
      inputCurrency: 'EUR',
      needsConversion: true,
      rate: '20013.7178',
      linkedLiability: true,
      liabilityCurrency: 'EUR',
    });
    expect(buildTransactionRequest(edit)).toMatchObject({
      amount: '10006858.9112567483',
      originalAmount: 500,
      conversionRate: 20013.7178,
      liabilityId: 2,
      principalAmount: '80',
    });
  });
  it('keeps an improvement valuation increase in the item currency when cash is converted', () => {
    const request = context();
    Object.assign(request.data, {
      amount: '100',
      currency: 'USD',
      movementType: 'CAPITAL_IMPROVEMENT',
      assetId: 8,
      valuationChange: '7.125',
    });
    Object.assign(request, {
      inputCurrency: 'USD',
      accountCurrency: 'EUR',
      needsConversion: true,
      rate: '0.8',
    });
    expect(buildTransactionRequest(request)).toMatchObject({
      amount: '80',
      originalAmount: '100',
      valuationChange: '7.125',
      assetId: 8,
    });
  });

  it('retains the property link when editing sale income', () => {
    const stored = {
      id: 2,
      accountId: 1,
      type: 'INCOME',
      amount: 100,
      currency: 'EUR',
      date: '2026-01-01',
      realEstateId: 9,
    } as Transaction;
    const edit = context(stored);
    Object.assign(edit.data, { type: 'INCOME', amount: '100', currency: 'EUR', realEstateId: 9 });
    Object.assign(edit, { inputCurrency: 'EUR', accountCurrency: 'EUR' });
    expect(buildTransactionRequest(edit)).toMatchObject({ realEstateId: 9, type: 'INCOME' });
  });
  it.each([undefined, 'INTEREST'] as const)(
    'retains the exact FX booking when toggling interest credit from %s',
    movementType => {
      const stored = {
        id: 1,
        accountId: 1,
        type: 'INCOME',
        currency: 'XOF',
        date: '2026-01-01',
        amount: 10006858.91125675,
        exactValues: { amount: '10006858.9112567483' },
        originalAmount: 500,
        originalCurrency: 'EUR',
        conversionRate: 20013.7178,
        movementType,
      } as Transaction;
      const edit = context(stored);
      edit.data.type = 'INCOME';
      edit.data.amount = '500';
      edit.data.currency = 'EUR';
      edit.data.movementType = movementType == null ? 'INTEREST' : undefined;
      edit.inputCurrency = 'EUR';
      edit.needsConversion = true;
      edit.rate = '20013.7178';
      expect(buildTransactionRequest(edit)).toMatchObject({
        amount: '10006858.9112567483',
        originalAmount: 500,
        originalCurrency: 'EUR',
        conversionRate: 20013.7178,
        movementType: edit.data.movementType,
      });
    }
  );

  it('preserves the exact amount on create and metadata edits after JSON parsing', () => {
    const stored = JSON.parse(
      '{"id":1,"accountId":1,"type":"EXPENSE","amount":10006858.9112567483,"exactValues":{"amount":"10006858.9112567483"},"currency":"XOF","date":"2026-01-01"}'
    );
    expect(buildTransactionRequest(context()).amount).toBe('10006858.9112567483');
    expect(buildTransactionRequest(context(stored)).amount).toBe('10006858.9112567483');
  });

  it('detects a deliberate change below JavaScript number precision', () => {
    const stored = {
      ...context().data,
      id: 1,
      amount: 10006858.91125675,
      exactValues: { amount: '10006858.9112567483' },
    } as Transaction;
    const edit = context(stored);
    edit.data.amount = '10006858.9112567484';
    expect(buildTransactionRequest(edit).amount).toBe('10006858.9112567484');
  });

  it('preserves nested split values and their exact sum', () => {
    const stored = {
      ...context().data,
      id: 1,
      hasSplits: true,
      amount: 10006858.91125675,
      exactValues: { amount: '10006858.9112567483' },
      splits: [
        {
          id: 1,
          transactionId: 1,
          amount: 10006858.91125675,
          exactValues: { amount: '10006858.9112567482' },
        },
        { id: 2, transactionId: 1, amount: 1e-10, exactValues: { amount: '0.0000000001' } },
      ],
    } as Transaction;
    const edit = context(stored);
    edit.splits = reconstructInitialSplits(stored);
    edit.splitMode = true;
    const result = buildTransactionRequest(edit);
    expect(result.splits?.map(split => split.amount)).toEqual([
      '10006858.9112567482',
      '0.0000000001',
    ]);
  });

  it('converts using the exact rate and retains the original amount', () => {
    const edit = context();
    edit.needsConversion = true;
    edit.rate = '0.123456789012345678';
    edit.accountCurrency = 'EUR';
    const result = buildTransactionRequest(edit);
    expect(result.originalAmount).toBe('10006858.9112567483');
    expect(result.conversionRate).toBe('0.123456789012345678');
    expect(result.amount).toBe('1235414.67');
  });

  it('preserves exact principal from the repayment preview', () => {
    const edit = context();
    edit.data.liabilityId = 1;
    edit.linkedLiability = true;
    edit.applyRepaymentSplit = true;
    edit.repaymentPreview = {
      principal: 10006858.91125675,
      interest: 0,
      insurance: 0,
      total: 10006858.91125675,
      interestOnly: false,
      exactValues: { principal: '10006858.9112567483' },
    };
    expect(buildTransactionRequest(edit).principalAmount).toBe('10006858.9112567483');
  });
});
