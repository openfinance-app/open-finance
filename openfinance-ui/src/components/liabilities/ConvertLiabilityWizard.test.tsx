import { chooseOption } from '@/test/picker';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import type {
  ConversionPaymentCandidate,
  LiabilityConversionCandidate,
} from '@/hooks/useLiabilityConversion';
import { ConvertLiabilityWizard } from '@/components/liabilities/ConvertLiabilityWizard';

const state = vi.hoisted(() => ({
  conversionEnabled: true,
  data: [
    {
      accountId: 8,
      name: 'Imported mortgage',
      currency: 'EUR',
      outstandingBalance: 800,
      startDate: '2024-01-01',
      transactionCount: 5,
      sourceRevision: 'a'.repeat(64),
      exactValues: { outstandingBalance: '800.00' },
    },
  ] as (LiabilityConversionCandidate & { exactValues: Record<string, string> })[],
  payments: [] as ConversionPaymentCandidate[],
  paymentError: false,
  paymentPending: false,
  properties: [] as Array<{
    id: number;
    name: string;
    isActive: boolean;
    acquisitionType?: string;
    soldDate?: string;
    mortgageId?: number;
  }>,
  propertiesError: false,
  isPending: false,
  isError: false,
  refetch: vi.fn(),
  mutateAsync: vi.fn(),
}));
vi.mock('@/hooks/useLiabilityConversion', () => ({
  useLiabilityConversionEnabled: () => state.conversionEnabled,
  useLiabilityConversionCandidates: () => state,
  useLiabilityConversionPayments: () => ({
    data: { items: state.payments, truncated: false },
    isError: state.paymentError,
    isPending: state.paymentPending,
    isFetching: state.paymentPending,
    refetch: state.refetch,
  }),
  useConvertLiability: () => ({ mutateAsync: state.mutateAsync, isPending: false }),
}));
vi.mock('@/hooks/useRealEstate', () => ({
  useProperties: () => ({
    data: state.properties,
    isSuccess: !state.propertiesError,
    isError: state.propertiesError,
  }),
}));
vi.mock('@/components/ui/ConvertedAmount', () => ({
  ConvertedAmount: ({ amount, currency }: { amount: number; currency: string }) => (
    <span>
      {amount} {currency}
    </span>
  ),
}));

beforeEach(() => {
  mockAuthentication();
  vi.stubEnv('VITE_IMPORT_MORTGAGE_PRESET_ACCOUNT_NAME', '00000000001');
  vi.stubEnv('VITE_IMPORT_MORTGAGE_PRESET_PROPERTY_NAME', 'Example residence');
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  state.properties = [];
  state.propertiesError = false;
  state.data = [
    {
      accountId: 8,
      name: 'Imported mortgage',
      currency: 'EUR',
      outstandingBalance: 800,
      startDate: '2024-01-01',
      transactionCount: 5,
      sourceRevision: 'a'.repeat(64),
      exactValues: { outstandingBalance: '800.00' },
    },
  ];
  state.data[0].name = 'Imported mortgage';
  state.data[0].outstandingBalance = 800;
  state.data[0].exactValues.outstandingBalance = '800.00';
  state.payments = [];
  state.paymentError = false;
  state.paymentPending = false;
  state.conversionEnabled = true;
  state.isPending = false;
  state.isError = false;
  state.mutateAsync.mockReset().mockResolvedValue({ id: 42 });
  state.refetch.mockReset();
  vi.spyOn(window, 'confirm').mockReturnValue(false).mockClear();
});

afterEach(() => vi.unstubAllEnvs());

async function enterDetails() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('radio', { name: /Imported mortgage/ }));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  return user;
}

describe('Imported liability conversion', () => {
  it('reviews a closed loan with its existing transfers and a separate interest credit', async () => {
    const onConverted = vi.fn();
    const user = userEvent.setup();
    state.data[0] = {
      ...state.data[0],
      name: 'Car financing',
      outstandingBalance: 0,
      transactionCount: 3,
      exactValues: { outstandingBalance: '0.00' },
      settlement: {
        fundedPrincipal: 400,
        paidOffDate: '2024-02-05',
        interestCredit: 10,
        interestPaid: 9.4,
        totalPaid: 409.4,
        repayments: [
          {
            transactionId: 7,
            transferTransactionId: 9,
            date: '2024-02-04',
            amount: 409.4,
            principal: 390,
            interest: 19.4,
          },
        ],
      },
    };
    // No search or manual association is needed for an already paired payment.
    state.paymentError = true;
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={onConverted} />);
    await user.click(
      await screen.findByRole('radio', { name: /Car financing.*Paid off.*1 repayment/i })
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText('Agreed principal (EUR)')).toHaveValue('400');
    expect(screen.getByLabelText('Total already borrowed (EUR)')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('End date (optional)')).toHaveValue('02/05/2024');
    await user.selectOptions(screen.getByLabelText('Liability type'), 'AUTO_LOAN');
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    const rows = within(await screen.findByRole('region', { name: 'Existing loan payments' }));
    expect(rows.getAllByRole('row')).toHaveLength(2);
    expect(rows.getByText('409.4 EUR')).toBeVisible();
    expect(rows.getByText('390 EUR')).toBeVisible();
    expect(rows.getByText('19.4 EUR')).toBeVisible();
    expect(screen.getByText('9.4 EUR')).toBeVisible();
    expect(screen.getByText('10 EUR')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Review conversion' }));
    expect(await screen.findByText(/without another bank payment/i)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Convert to liability' }));
    await waitFor(() => expect(onConverted).toHaveBeenCalledWith(42));
    expect(state.mutateAsync.mock.calls[0][0]).toMatchObject({
      accountId: 8,
      fundedPrincipal: '400',
      payments: [],
      liability: {
        type: 'AUTO_LOAN',
        currentBalance: '0',
        principal: '400',
        startDate: '2024-01-01',
        endDate: '2024-02-05',
      },
    });
  });

  it('leaves terms unfilled when no mortgage preset is configured', async () => {
    vi.stubEnv('VITE_IMPORT_MORTGAGE_PRESET_ACCOUNT_NAME', '');
    state.data[0].name = '00000000001';
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /00000000001/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText(/Agreed principal/i)).toHaveValue('800');
    expect(screen.getByRole('button', { name: 'About Loan terms' })).toHaveAccessibleDescription(
      /Review the agreed principal and the total already borrowed/
    );
    expect(screen.getByLabelText('Liability type')).toHaveValue('LOAN');
    expect(
      screen.getByLabelText('Monthly payment, excluding insurance (optional) (EUR)')
    ).toHaveValue('');
  });
  it('is unavailable when Skrooge import is disabled', () => {
    state.conversionEnabled = false;
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('reviews the cutover and submits confirmed terms with the exact source balance', async () => {
    const onConverted = vi.fn();
    state.properties = [{ id: 3, name: 'Imported home', isActive: true }];
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={onConverted} />);
    const user = await enterDetails();
    await user.clear(screen.getByLabelText('Agreed principal (EUR)'));
    await user.type(screen.getByLabelText('Agreed principal (EUR)'), '2000');
    await user.clear(screen.getByLabelText('Total already borrowed (EUR)'));
    await user.type(screen.getByLabelText('Total already borrowed (EUR)'), '1200');
    await user.selectOptions(screen.getByLabelText('Liability type'), 'MORTGAGE');
    chooseOption(screen.getByLabelText(/Link to.*Property/i), 'Imported home');
    await user.type(screen.getByLabelText('First principal repayment'), '2025-07-15');
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    await user.click(await screen.findByRole('button', { name: 'Review conversion' }));
    expect(screen.getByText(/5 imported transactions remain available/)).toBeVisible();
    expect(screen.getByText('800 EUR')).toBeVisible();
    expect(screen.getByText('800.00 EUR')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Convert to liability' }));
    await waitFor(() => expect(onConverted).toHaveBeenCalledWith(42));
    expect(state.mutateAsync.mock.calls[0][0]).toMatchObject({
      accountId: 8,
      sourceRevision: 'a'.repeat(64),
      fundedPrincipal: '1200',
      liability: {
        name: 'Imported mortgage',
        type: 'MORTGAGE',
        realEstateId: 3,
        currentBalance: '800',
        principal: '2000',
        currency: 'EUR',
        startDate: '2024-01-01',
        amortizationStartDate: '2025-07-15',
      },
    });
  });
  it('prevents inconsistent terms and protects an edited draft', async () => {
    const onClose = vi.fn();
    renderWithProviders(<ConvertLiabilityWizard onClose={onClose} onConverted={vi.fn()} />);
    const user = await enterDetails();
    await user.clear(screen.getByLabelText('Total already borrowed (EUR)'));
    await user.type(screen.getByLabelText('Total already borrowed (EUR)'), '700');
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    expect(
      await screen.findByText('Total borrowed must cover the outstanding debt.')
    ).toBeVisible();
    expect(state.mutateAsync).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(window.confirm).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('retries an uncertain result with the identical request', async () => {
    state.mutateAsync.mockRejectedValueOnce(new Error('Network interrupted'));
    const onConverted = vi.fn();
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={onConverted} />);
    const user = await enterDetails();
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    await user.click(await screen.findByRole('button', { name: 'Review conversion' }));
    await user.click(screen.getByRole('button', { name: 'Convert to liability' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onConverted).toHaveBeenCalledWith(42));
    expect(state.mutateAsync.mock.calls[0][0]).toEqual(state.mutateAsync.mock.calls[1][0]);
  });
  it('does not permit cached source selection when loading fails', async () => {
    state.isError = true;
    renderWithProviders(
      <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
    );
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.refetch).toHaveBeenCalledOnce();
  });

  it('prefills the confirmed mortgage, links the configured property and submits reviewed charge splits atomically', async () => {
    state.data[0].name = '00000000001';
    state.data[0].outstandingBalance = 192500;
    state.data[0].exactValues.outstandingBalance = '192500.00';
    state.properties = [{ id: 3, name: 'Example residence', isActive: true }];
    state.payments = [
      {
        transactionId: 90,
        sourceRevision: 'b'.repeat(64),
        date: '2025-06-05',
        description: 'ECHEANCE PRET',
        accountName: '00000000002',
        currency: 'EUR',
        amount: 17.34,
        suggestedComponent: 'INSURANCE',
        categoryName: 'Assurance du Prêt',
        splits: [],
      },
      {
        transactionId: 91,
        sourceRevision: 'c'.repeat(64),
        date: '2025-07-07',
        description: 'ECHEANCE PRET',
        accountName: '00000000002',
        currency: 'EUR',
        amount: 1215.77,
        splits: [
          {
            splitId: 1,
            amount: 104.94,
            categoryName: 'Intérêts du Prêt',
            suggestedComponent: 'INTEREST',
          },
          {
            splitId: 2,
            amount: 35.83,
            categoryName: 'Assurance du Prêt',
            suggestedComponent: 'INSURANCE',
          },
          { splitId: 3, amount: 1075, categoryName: 'Frais de dossier', suggestedComponent: 'FEE' },
        ],
      },
    ];
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /00000000001/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText('Agreed principal (EUR)')).toHaveValue('215,000');
    expect(
      screen.getByLabelText('Monthly payment, excluding insurance (optional) (EUR)')
    ).toHaveValue('1,136.66');
    expect(screen.getByLabelText('Insurance Rate (% Annual)')).toHaveValue('0.20');
    await waitFor(() =>
      expect(screen.getByLabelText(/Link to.*Property/i)).toHaveTextContent('Example residence')
    );
    expect(screen.getByLabelText('First principal repayment')).toHaveValue('01/05/2027');
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    expect(await screen.findByText(/2 payments selected/)).toBeVisible();
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Review conversion' }));
    expect(screen.getByText('22500 EUR')).toBeVisible();
    expect(screen.getByText('Monthly insurance').parentElement).toHaveTextContent('35.83 EUR');
    expect(screen.getByText('1172.49 EUR')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Convert to liability' }));
    await waitFor(() => expect(state.mutateAsync).toHaveBeenCalledOnce());
    expect(state.mutateAsync.mock.calls[0][0]).toMatchObject({
      fundedPrincipal: '192500',
      liability: {
        principal: '215000',
        currentBalance: '192500',
        interestRate: 3.65,
        insurancePercentage: 0.2,
        minimumPayment: '1136.66',
        realEstateId: 3,
        startDate: '2025-06-17',
        amortizationStartDate: '2027-01-05',
        endDate: '2050-06-05',
      },
      payments: [
        { transactionId: 90, sourceRevision: 'b'.repeat(64), component: 'INSURANCE', splits: [] },
        {
          transactionId: 91,
          sourceRevision: 'c'.repeat(64),
          splits: [
            { splitId: 1, component: 'INTEREST' },
            { splitId: 2, component: 'INSURANCE' },
            { splitId: 3, component: 'FEE' },
          ],
        },
      ],
    });
  });

  it('requires unknown components to be reviewed and preserves exclusions when going back', async () => {
    state.payments = [
      {
        transactionId: 1,
        sourceRevision: 'c'.repeat(64),
        date: '2025-01-01',
        description: 'Unclear charge',
        accountName: 'Cash',
        currency: 'EUR',
        amount: 20,
        categoryName: 'Custom cost',
        splits: [],
      },
    ];
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    const user = await enterDetails();
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    await user.click(screen.getByRole('button', { name: 'Review conversion' }));
    expect(await screen.findByText(/Choose a component for every selected/)).toBeVisible();
    expect(state.mutateAsync).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText(/Custom cost/), 'INTEREST');
    await user.click(screen.getByRole('button', { name: 'Review conversion' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText(/Custom cost/)).toHaveValue('INTEREST');
    state.refetch.mockResolvedValue({ data: { items: state.payments }, isError: false });
    await user.click(screen.getByRole('button', { name: 'Reload payments' }));
    expect(screen.getByLabelText(/Custom cost/)).toHaveValue('INTEREST');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Reload payments' }));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Review conversion' }));
    await user.click(screen.getByRole('button', { name: 'Convert to liability' }));
    await waitFor(() =>
      expect(state.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ payments: [] }))
    );
  });

  it('blocks review while payment discovery fails', async () => {
    state.paymentError = true;
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    const user = await enterDetails();
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Payments could not be loaded');
    expect(screen.getByRole('button', { name: 'Review conversion' })).toBeDisabled();
    expect(state.mutateAsync).not.toHaveBeenCalled();
  });

  it('requires the configured property to be selected before leaving the prefilled mortgage terms', async () => {
    state.data[0].name = '00000000001';
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: /00000000001/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Review existing payments' }));
    expect(await screen.findByText('Select the property financed by this mortgage.')).toBeVisible();
    expect(state.mutateAsync).not.toHaveBeenCalled();
  });
});

it.each(['pending', 'empty', 'no-match'] as const)(
  'keeps source selection unavailable when %s',
  stateName => {
    if (stateName === 'pending') state.isPending = true;
    if (stateName === 'empty') state.data = [];
    renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
    if (stateName === 'no-match')
      fireEvent.change(screen.getByLabelText('Find an account'), {
        target: { value: 'Missing bank' },
      });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(state.mutateAsync).not.toHaveBeenCalled();
  }
);

it('searches candidates by currency as well as account name', () => {
  renderWithProviders(<ConvertLiabilityWizard onClose={vi.fn()} onConverted={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('Find an account'), { target: { value: 'eur' } });
  expect(screen.getByRole('radio', { name: /Imported mortgage/ })).toBeVisible();
});

it('closes from source selection without creating a draft', () => {
  const close = vi.fn();
  renderWithProviders(<ConvertLiabilityWizard onClose={close} onConverted={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(close).toHaveBeenCalledOnce();
  expect(window.confirm).not.toHaveBeenCalled();
});

it('refreshes candidates when returning from unchanged terms', async () => {
  renderWithProviders(
    <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('radio', { name: /Imported mortgage/ })).toBeChecked();
  expect(state.refetch).toHaveBeenCalledOnce();
});

it.each([
  ['Liability name', ' ', /enter a liability name/i],
  ['Agreed principal (EUR)', '799', /agreed principal.*already borrowed/i],
  ['Annual interest rate (optional) (%)', '-1', /rate.*0.*100|at least 0|no greater than 100/i],
  ['Annual interest rate (optional) (%)', '101', /rate.*0.*100|at least 0|no greater than 100/i],
  [
    'Monthly payment, excluding insurance (optional) (EUR)',
    '-1',
    /valid non-negative amount|at least 0/i,
  ],
  ['Insurance Rate (% Annual)', '101', /rate.*0.*100|at least 0|no greater than 100/i],
  ['Loan start date', '', /choose a loan start date no later than today/i],
  ['Loan start date', '2099-01-01', /choose a date on or before/i],
  ['End date (optional)', '2023-12-31', /choose a date on or after 01\/01\/2024/i],
  ['First principal repayment', '2023-12-31', /choose a date on or after 01\/01\/2024/i],
])('rejects invalid conversion terms: %s = %s', async (label, value, error) => {
  renderWithProviders(
    <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(
    screen.getByLabelText(text => text.startsWith(label)),
    { target: { value } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review existing payments' }));
  expect(await screen.findByText(error, { selector: '[role="alert"]' })).toBeVisible();
  expect(state.mutateAsync).not.toHaveBeenCalled();
});

it.each([
  { isActive: false },
  { acquisitionType: 'PLANNED' },
  { soldDate: '2025-01-01' },
  { mortgageId: 99 },
])('does not suggest or offer an unavailable property: %j', unavailable => {
  state.data[0].name = '00000000001';
  state.properties = [{ id: 3, name: 'Example residence', isActive: true, ...unavailable }];
  renderWithProviders(
    <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  const select = screen.getByRole('combobox', { name: /Link to.*Property/i });
  expect(select).toHaveTextContent('No property linked');
  fireEvent.click(select);
  expect(
    within(screen.getByRole('listbox')).queryByRole('option', { name: 'Example residence' })
  ).not.toBeInTheDocument();
});

it('requires an explicit property choice when the preset name is ambiguous', () => {
  state.data[0].name = '00000000001';
  state.properties = [
    { id: 3, name: 'Example residence', isActive: true },
    { id: 4, name: 'Example residence', isActive: true },
  ];
  renderWithProviders(
    <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('combobox', { name: /Link to.*Property/i })).toHaveTextContent(
    'No property linked'
  );
});

it('shows property loading errors in the mortgage terms', () => {
  state.propertiesError = true;
  renderWithProviders(
    <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(screen.getByLabelText('Liability type'), { target: { value: 'MORTGAGE' } });
  expect(screen.getByRole('alert')).toHaveTextContent(/properties/i);
});

it.each([400, 422, 499, 500, 503])(
  'allows correcting rejected requests but locks uncertain requests: HTTP %s',
  async status => {
    state.mutateAsync.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status, data: { message: 'Conversion rejected' } },
    });
    renderWithProviders(
      <ConvertLiabilityWizard initialAccountId={8} onClose={vi.fn()} onConverted={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review existing payments' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Review conversion' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Convert to liability' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Conversion rejected');
    expect(screen.getByRole('button', { name: 'Back' })).toHaveProperty('disabled', status >= 500);
  }
);
