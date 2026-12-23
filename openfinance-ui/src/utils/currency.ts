import { preferredNumberFormat } from '@/utils/number-preference';
import { ExactDecimal } from '@/utils/exact-decimal';
import { createSearchMatcher } from '@/utils/searchMatch';
/**
 * Currency formatting and handling utilities
 * Task 2.2.14: Add currency formatting utility
 * Task 6.2.12: Enhanced currency formatting with multi-currency support
 * Task 6.3.15: Number format preferences (1,234.56 / 1.234,56 / 1 234,56)
 * Task 1.4.4 (i18n): Currency names resolved via i18n; useCurrencyName hook added
 */

import { useTranslation } from 'react-i18next';
import type { NumberFormat } from '@/context/NumberFormatContext';
import type { Currency } from '@/types/currency';
import type { TFunction } from 'i18next';

/** API decimal text must reach formatting without first passing through a JS number. */
export type MonetaryValue = number | string;

function monetaryDecimal(value: MonetaryValue): InstanceType<typeof ExactDecimal> {
  try {
    return new ExactDecimal(value);
  } catch {
    return new ExactDecimal(NaN);
  }
}

/** Crypto names are universal and come from the currency catalog. */
export function getCurrencyDisplayName(currency: Currency, t: TFunction<'currencies'>): string {
  return currency.type === 'CRYPTO'
    ? currency.name || currency.code
    : t(`currency.${currency.code}`, { defaultValue: currency.name || currency.code });
}

export function filterCurrencies(
  currencies: Currency[],
  query: string,
  t: TFunction<'currencies'>
): Currency[] {
  if (!query.trim()) return currencies;
  const matches = createSearchMatcher(query);
  return currencies.filter(currency =>
    matches(currency.code, getCurrencyDisplayName(currency, t), currency.name, currency.symbol)
  );
}

/**
 * Common currencies with their symbols and English name fallbacks.
 *
 * The `name` field here is an **English fallback** used in non-React contexts.
 * In React components, resolve the localised name with:
 *   const { t } = useTranslation('common');
 *   t(`currency.${code}`, { defaultValue: name })
 * or use the `useCurrencyName()` hook below.
 *
 * NOTE: This is a fallback list. The app fetches currencies from backend API.
 */
export const CURRENCIES = [
  { code: 'USD', symbol: '$', name: 'US Dollar' },
  { code: 'EUR', symbol: '€', name: 'Euro' },
  { code: 'GBP', symbol: '£', name: 'British Pound' },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen' },
  { code: 'CHF', symbol: 'CHF', name: 'Swiss Franc' },
  { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar' },
  { code: 'CNY', symbol: '¥', name: 'Chinese Yuan' },
  { code: 'BTC', symbol: '₿', name: 'Bitcoin' },
  { code: 'ETH', symbol: 'Ξ', name: 'Ethereum' },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]['code'];

/**
 * Application-wide default/fallback currency (ISO 4217).
 *
 * Single source of truth for the currency used when neither an explicit currency nor the user's
 * `baseCurrency` is available. Set to EUR to match the backend's default base currency
 * (`application.exchange-rates.base-currency`). Wherever a React context is available, prefer the
 * authenticated user's `baseCurrency` (via `useAuthContext()`) over this constant.
 */
export const DEFAULT_CURRENCY = 'EUR';

/**
 * Minimal bootstrap fallback for crypto classification, used only until the currencies API
 * populates the dynamic set via `setCryptoCurrencyCodes`.
 */
const CRYPTO_CURRENCIES = ['BTC', 'ETH'];

/**
 * Dynamic set of crypto currency codes sourced from the backend `type` field. `null` means
 * "not loaded yet — fall back to CRYPTO_CURRENCIES". Mirrors the `decimalPlacesOverride` pattern.
 */
let cryptoCurrencyCodes: Set<string> | null = null;

/**
 * Replace the dynamic crypto-code set. Called when the currencies query loads
 * (see CryptoCurrenciesProvider). Passing an empty array resets to the bootstrap fallback.
 */
export function setCryptoCurrencyCodes(codes: string[]): void {
  cryptoCurrencyCodes = codes && codes.length ? new Set(codes.map(c => c.toUpperCase())) : null;
}

/**
 * Currencies where symbol comes after the amount
 */
const SYMBOL_AFTER_CURRENCIES = ['CHF', 'SEK', 'NOK', 'DKK'];

/**
 * Get currency symbol from code
 */
export function getCurrencySymbol(code: string | null | undefined): string {
  code = code || DEFAULT_CURRENCY;
  const currency = CURRENCIES.find(c => c.code === code);
  return currency?.symbol ?? code;
}

/**
 * Get currency name from code (English fallback — non-React contexts).
 * In React components, prefer `useCurrencyName()` for a localised name.
 */
export function getCurrencyName(code: string | null | undefined): string {
  code = code || DEFAULT_CURRENCY;
  const currency = CURRENCIES.find(c => c.code === code);
  return currency?.name ?? code;
}

/**
 * React hook that returns a locale-aware currency name resolver.
 * Falls back to the English `name` field in `CURRENCIES` when the key is missing.
 *
 * Usage:
 *   const getCurrencyNameI18n = useCurrencyName();
 *   return <span>{getCurrencyNameI18n('USD')}</span>;
 */
export function useCurrencyName(): (code: string | null | undefined) => string {
  const { t } = useTranslation('common');
  return (code: string | null | undefined) => {
    const resolvedCode = code || DEFAULT_CURRENCY;
    const fallback = getCurrencyName(resolvedCode);
    return t(`currency.${resolvedCode}`, { defaultValue: fallback });
  };
}

/**
 * Validate if a currency code is supported
 */
export function isValidCurrency(code: string | null | undefined): boolean {
  if (!code) return false;
  return CURRENCIES.some(c => c.code === code);
}

/**
 * Module-level global decimal-places override (display preference).
 *
 * `null` (default) means "no override — use the smart per-currency decimals".
 * A value >= 1 forces that many fraction digits for EVERY currency. Values < 1 are
 * ignored (treated as no override) to prevent the zero-decimal clamp bug.
 *
 * Kept as module state (rather than a parameter) so all formatters that funnel through
 * `getCurrencyDecimals` honor the preference without call-site changes. It is synced from
 * the user's UserSettings by `DecimalPlacesContext`. An explicit `options.decimals`
 * argument to `formatCurrency`/`formatCurrencyCompact` still takes precedence.
 */
let decimalPlacesOverride: number | null = null;

/**
 * Set (or clear) the global decimal-places override. Called by DecimalPlacesContext.
 * @param value the number of fraction digits (>= 1) to force for all currencies, or null to clear
 */
export function setDecimalPlacesOverride(value: number | null): void {
  decimalPlacesOverride = value != null && value >= 1 ? Math.floor(value) : null;
}

/** Read the current global decimal-places override (mainly for tests/consumers). */
export function getDecimalPlacesOverride(): number | null {
  return decimalPlacesOverride;
}

/**
 * Get the number of decimal places for a currency
 *
 * @param currencyCode - Currency code (e.g., 'USD', 'BTC')
 * @returns Number of decimal places (0 for JPY, 8 for crypto, 2 for most)
 */
export function getCurrencyDecimals(currencyCode: string | null | undefined): number {
  if (decimalPlacesOverride !== null) {
    return decimalPlacesOverride;
  }
  return defaultCurrencyDecimals(currencyCode);
}

function defaultCurrencyDecimals(currencyCode: string | null | undefined): number {
  currencyCode = currencyCode || DEFAULT_CURRENCY;
  if (isCryptoCurrency(currencyCode)) {
    return 8;
  }
  return getMonetaryScale(currencyCode);
}

/** Precision for calculated money; display preferences must not change a posting. */
export function getMonetaryScale(currencyCode: string): number {
  if (isCryptoCurrency(currencyCode)) return 18;
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode }).resolvedOptions()
        .maximumFractionDigits ?? 18
    );
  } catch {
    return 18;
  }
}

/**
 * Check if a currency is a cryptocurrency
 */
export function isCryptoCurrency(currencyCode: string | null | undefined): boolean {
  currencyCode = currencyCode || DEFAULT_CURRENCY;
  const upper = currencyCode.toUpperCase();
  if (cryptoCurrencyCodes) {
    return cryptoCurrencyCodes.has(upper);
  }
  return CRYPTO_CURRENCIES.includes(upper);
}

/**
 * Format options for currency formatting
 */
export interface FormatCurrencyOptions {
  /** Show in compact format (1.5K, 2.3M, etc.) */
  compact?: boolean;
  /** Show currency symbol (default: true) */
  showSymbol?: boolean;
  /** Override decimal places; null uses currency defaults without the global override. */
  decimals?: number | null;
  /** Show positive sign for positive numbers */
  showPositiveSign?: boolean;
  /** Use accounting format (parentheses for negative) */
  accounting?: boolean;
  /**
   * Number format preference controlling thousand/decimal separators.
   * When omitted the default '1,234.56' (US/UK) style is used.
   *   '1,234.56'  — comma thousands, dot decimal   (en-US)
   *   '1.234,56'  — dot thousands, comma decimal   (de-DE / European)
   *   '1 234,56'  — space thousands, comma decimal (fr-FR / French)
   */
  numberFormat?: NumberFormat;
}

// ---------------------------------------------------------------------------
// Number format helpers
// ---------------------------------------------------------------------------

/**
 * Map from our NumberFormat preference strings to the matching BCP-47 locale
 * used by Intl.NumberFormat to produce the correct separators.
 * (Kept for reference; actual conversion uses applyNumberFormat token replacement.)
 */
const _NUMBER_FORMAT_TO_LOCALE: Record<NumberFormat, string> = {
  '1,234.56': 'en-US',
  '1.234,56': 'de-DE',
  '1 234,56': 'fr-FR',
};
void _NUMBER_FORMAT_TO_LOCALE; // suppress unused-variable warning

/**
 * Apply the user's number format preference to a raw numeric string produced
 * by Intl.NumberFormat('en-US', …).
 *
 * Instead of re-formatting the entire number (which would re-run the locale
 * logic), this helper converts only the separator characters so we don't
 * have to change every call-site.
 *
 * Conversion table:
 *   en-US (default)  →  no change
 *   de-DE            →  swap ',' ↔ '.'   (1,234.56 → 1.234,56)
 *   fr-FR            →  ',' → ' ', '.' → ','  (1,234.56 → 1 234,56)
 *
 * We use a placeholder token approach to avoid double-substitution:
 *   1. replace ',' with TOKEN_THOUSANDS
 *   2. replace '.' with TOKEN_DECIMAL
 *   3. replace tokens with target separators
 */
const TOKEN_THOUSANDS = '\x00T\x00';
const TOKEN_DECIMAL = '\x00D\x00';

export function applyNumberFormat(formattedEnUS: string, fmt: NumberFormat | undefined): string {
  if (!fmt || fmt === '1,234.56') return formattedEnUS; // already en-US

  // Tokenise the existing en-US separators
  const tokenised = formattedEnUS.replace(/,/g, TOKEN_THOUSANDS).replace(/\./g, TOKEN_DECIMAL);

  if (fmt === '1.234,56') {
    return tokenised
      .replace(new RegExp(TOKEN_THOUSANDS, 'g'), '.')
      .replace(new RegExp(TOKEN_DECIMAL, 'g'), ',');
  }

  // '1 234,56'  (fr-FR style — narrow non-breaking space \u202F or plain space)
  return tokenised
    .replace(new RegExp(TOKEN_THOUSANDS, 'g'), '\u202F')
    .replace(new RegExp(TOKEN_DECIMAL, 'g'), ',');
}

/**
 * Format a number as currency with proper symbol and formatting
 *
 * Handles all currency-specific rules:
 * - JPY, KRW: 0 decimals
 * - BTC, ETH: 8 decimals
 * - CHF, SEK: symbol after amount
 * - Negative amounts: proper sign handling
 * - Compact mode: 1.5K, 2.3M, 1.2B
 *
 * @param amount - The numeric amount to format
 * @param currencyCode - The currency code (e.g., 'USD', 'EUR', 'BTC')
 * @param options - Formatting options
 * @returns Formatted currency string (e.g., "$1,234.56", "€1.234,56", "₿0.00123456")
 */
export function formatCurrency(
  amount: MonetaryValue,
  currencyCode: string | null | undefined = DEFAULT_CURRENCY,
  options: FormatCurrencyOptions = {}
): string {
  currencyCode = currencyCode || DEFAULT_CURRENCY;
  const {
    compact = false,
    showSymbol = true,
    decimals,
    showPositiveSign = false,
    accounting = false,
    numberFormat = preferredNumberFormat(),
  } = options;

  // Handle invalid numbers
  const value = monetaryDecimal(amount);
  if (!value.isFinite()) return '—';

  // Determine decimal places
  const decimalPlaces =
    decimals === null
      ? defaultCurrencyDecimals(currencyCode)
      : (decimals ?? getCurrencyDecimals(currencyCode));

  // Format in compact mode
  if (compact) {
    return formatCurrencyCompact(amount, currencyCode, {
      showSymbol,
      decimals,
      numberFormat,
    });
  }

  // Format number with locale-appropriate separators (always en-US base, then convert)
  const [whole, fraction] = value
    .abs()
    .toFixed(decimalPlaces, ExactDecimal.ROUND_HALF_UP)
    .split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formattedNumber = applyNumberFormat(
    fraction === undefined ? grouped : `${grouped}.${fraction}`,
    numberFormat
  );

  // Handle sign
  let sign = '';
  if (value.isNegative() && !value.isZero()) {
    sign = accounting ? '(' : '-';
  } else if (value.gt(0) && showPositiveSign) {
    sign = '+';
  }

  // Get symbol
  const symbol = showSymbol ? getCurrencySymbol(currencyCode) : '';

  // Position symbol based on currency
  const symbolAfter = SYMBOL_AFTER_CURRENCIES.includes(currencyCode.toUpperCase());

  // Build formatted string
  let formatted: string;
  if (accounting && value.lt(0)) {
    // Accounting format: ($1,234.56)
    formatted = symbolAfter ? `(${formattedNumber} ${symbol})` : `(${symbol}${formattedNumber})`;
  } else {
    formatted = symbolAfter
      ? `${sign}${formattedNumber} ${symbol}`
      : `${sign}${symbol}${formattedNumber}`;
  }

  return formatted.trim();
}

/**
 * Format currency in compact notation (1.5K, 2.3M, 1.2B)
 *
 * @param amount - The numeric amount to format
 * @param currencyCode - The currency code
 * @param options - Formatting options
 * @returns Compact formatted string (e.g., "$1.5K", "€2.3M", "₿1.2B")
 */
export function formatCurrencyCompact(
  amount: MonetaryValue,
  currencyCode: string | null | undefined = DEFAULT_CURRENCY,
  options: { showSymbol?: boolean; decimals?: number | null; numberFormat?: NumberFormat } = {}
): string {
  currencyCode = currencyCode || DEFAULT_CURRENCY;
  const { showSymbol = true, numberFormat = preferredNumberFormat() } = options;
  const decimals =
    options.decimals === null
      ? defaultCurrencyDecimals(currencyCode)
      : (options.decimals ?? getCurrencyDecimals(currencyCode));

  // Handle invalid numbers
  const value = monetaryDecimal(amount);
  if (!value.isFinite()) return '—';

  const absAmount = value.abs();
  const sign = value.lt(0) ? '-' : '';
  const symbol = showSymbol ? getCurrencySymbol(currencyCode) : '';
  const symbolAfter = SYMBOL_AFTER_CURRENCIES.includes(currencyCode.toUpperCase());

  let scale: number;
  let suffix: string;

  if (absAmount.gte(1e9)) {
    scale = 1e9;
    suffix = 'B';
  } else if (absAmount.gte(1e6)) {
    scale = 1e6;
    suffix = 'M';
  } else if (absAmount.gte(1e3)) {
    scale = 1e3;
    suffix = 'K';
  } else {
    // For small amounts, show full value with proper decimals
    return formatCurrency(amount, currencyCode, { ...options, numberFormat, compact: false });
  }

  // Format with specified decimals; apply number format to decimal separator only
  // (compact suffixes like K/M/B don't have thousands separators)
  const rawFormatted = new ExactDecimal(absAmount)
    .div(scale)
    .toFixed(decimals, ExactDecimal.ROUND_HALF_UP);
  // For compact, only the decimal separator matters — apply format conversion
  const formatted = applyNumberFormat(rawFormatted, numberFormat);

  return symbolAfter
    ? `${sign}${formatted}${suffix} ${symbol}`.trim()
    : `${sign}${symbol}${formatted}${suffix}`;
}

/**
 * Parse a currency string to a number
 *
 * Removes currency symbols, commas, and other formatting
 *
 * @param value - Currency string (e.g., "$1,234.56", "€1.234,56")
 * @returns Parsed number or null if invalid
 */
export function parseCurrency(value: string): number | null {
  if (!value || typeof value !== 'string') {
    return null;
  }

  // Remove all non-numeric characters except decimal point, comma, minus, and parentheses
  let cleaned = value
    .replace(/[^\d.,\-()]/g, '') // Keep digits, dot, comma, minus, parentheses
    .replace(/,/g, ''); // Remove commas (thousand separators)

  // Handle accounting format with parentheses
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    cleaned = '-' + cleaned.slice(1, -1);
  }

  const parsed = parseFloat(cleaned);
  return isFinite(parsed) ? parsed : null;
}

/**
 * Format a currency amount with color coding based on positive/negative
 *
 * @param amount - Amount to format
 * @param currencyCode - Currency code
 * @param options - Formatting options
 * @returns Object with formatted string and CSS class
 */
export function formatCurrencyWithColor(
  amount: MonetaryValue,
  currencyCode: string | null | undefined = DEFAULT_CURRENCY,
  options: FormatCurrencyOptions = {}
): { formatted: string; className: string } {
  currencyCode = currencyCode || DEFAULT_CURRENCY;
  const formatted = formatCurrency(amount, currencyCode, {
    ...options,
    showPositiveSign: true,
  });

  let className: string;
  const value = monetaryDecimal(amount);
  if (value.gt(0)) {
    className = 'text-green-500';
  } else if (value.lt(0)) {
    className = 'text-red-500';
  } else {
    className = 'text-text-muted';
  }

  return { formatted, className };
}

/**
 * Formats an exchange rate number for display with enough precision to be
 * accurate regardless of magnitude.
 *
 * Uses 6 significant figures so that small rates like 0.00176385510712862
 * render as "0.00176386" rather than being truncated to "0.0018" (toFixed(4))
 * or "0.00176" (toPrecision(6) without adequate sig-fig handling).
 *
 * Examples:
 *   0.00176385510712862  → "0.00176386"
 *   1.08321              → "1.08321"
 *   95000.12             → "95000.1"
 *   1.0                  → "1"
 */
export function formatExchangeRate(rate: MonetaryValue): string {
  if (!isFinite(Number(rate)) || Number(rate) === 0) return '0';
  // toPrecision gives 6 significant figures; parseFloat strips trailing zeros.
  return new Intl.NumberFormat(
    { '1,234.56': 'en-US', '1.234,56': 'de-DE', '1 234,56': 'fr-FR' }[preferredNumberFormat()],
    { maximumSignificantDigits: 6, useGrouping: false }
  ).format(Number(rate));
}
