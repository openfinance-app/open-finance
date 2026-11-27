import type { Element, Root, Text } from 'hast';
import type { VFile } from 'vfile';
import { CURRENCIES, getMonetaryScale, isCryptoCurrency } from '@/utils/currency';

const supportedCurrencies = Intl.supportedValuesOf?.('currency');
const currencyCodes = new Set<string>([
  ...(supportedCurrencies ?? []),
  ...CURRENCIES.map(({ code }) => code),
]);
const fallbackNames =
  !supportedCurrencies && Intl.DisplayNames
    ? new Intl.DisplayNames(['en'], { type: 'currency', fallback: 'none' })
    : undefined;
const symbols: Record<string, string> = {
  '€': 'EUR',
  $: 'USD',
  US$: 'USD',
  '£': 'GBP',
  '¥': 'JPY',
  'CN¥': 'CNY',
  C$: 'CAD',
  CA$: 'CAD',
  A$: 'AUD',
  AU$: 'AUD',
  NZ$: 'NZD',
  HK$: 'HKD',
  '₹': 'INR',
  '₿': 'BTC',
  Ξ: 'ETH',
};
const unit =
  Object.keys(symbols)
    .sort((a, b) => b.length - a.length)
    .map(symbol => symbol.replaceAll('$', '\\$'))
    .join('|') + '|[A-Z]{3,10}';
const prefix = new RegExp('(?<![\\p{L}\\p{N}_])([+−-]?)(' + unit + ')[ \\u00a0\\u202f]*$', 'u');
const suffix = new RegExp('^[ \\u00a0\\u202f]*(' + unit + ')(?![\\p{L}\\p{N}_])', 'u');
const numbers = /[+−-]?\d+(?:[.,]\d+|[ \u00a0\u202f’']\d{3}(?!\d))*/gu;

function currencyCode(token?: string): string | undefined {
  if (!token) return undefined;
  if (symbols[token]) return symbols[token];
  if (currencyCodes.has(token) || isCryptoCurrency(token)) return token;
  return /^[A-Z]{3}$/.test(token) && fallbackNames?.of(token) ? token : undefined;
}

/** New replies use ungrouped decimal text. Older replies can use English or French grouping. */
function decimalText(raw: string, currency: string): string | undefined {
  const value = raw.replace(/[ \u00a0\u202f’']/g, '').replace('−', '-');
  const comma = value.lastIndexOf(',');
  const dot = value.lastIndexOf('.');
  if (comma < 0 && dot < 0) return value;
  const separator = comma > dot ? ',' : '.';
  const parts = value.split(separator);
  if (parts.length > 2) {
    return /^[+-]?\d{1,3}([,.])\d{3}(?:\1\d{3})*$/.test(value) ? parts.join('') : undefined;
  }
  // A lone comma in a historical amount such as €100,000 XOF is a thousands separator.
  if (
    dot < 0 &&
    /^[+-]?[1-9]\d{0,2},\d{3}$/.test(value) &&
    getMonetaryScale(currency) !== 3 &&
    !isCryptoCurrency(currency)
  ) {
    return parts.join('');
  }
  const grouping = separator === ',' ? '.' : ',';
  const integer = parts[0];
  if (integer.includes(grouping) && !/^[+-]?\d{1,3}([,.])\d{3}(?:\1\d{3})*$/.test(integer)) {
    return undefined;
  }
  return integer.replaceAll(grouping, '') + '.' + parts[1];
}

function amountNodes(node: Text, source: string): (Text | Element)[] {
  const text = node.value;
  const children: (Text | Element)[] = [];
  let cursor = 0;
  let sourceCursor = node.position?.start.offset ?? 0;
  const sourceEnd = node.position?.end.offset ?? source.length;
  for (const match of text.matchAll(numbers)) {
    const index = match.index;
    const end = index + match[0].length;
    const left = prefix.exec(text.slice(Math.max(cursor, index - 20), index));
    const right = suffix.exec(text.slice(end, end + 20));
    const before = currencyCode(left?.[2]);
    const after = currencyCode(right?.[1]);
    const currency = after ?? before;
    if (
      !currency ||
      (!before && /[\p{L}\p{N}_]/u.test(text[index - 1] ?? '')) ||
      (!after && /[\p{L}\p{N}_]/u.test(text[end] ?? ''))
    )
      continue;
    const amount = decimalText((before ? (left?.[1] ?? '') : '') + match[0], currency);
    if (!amount || !/^[+-]?\d+(?:\.\d+)?$/.test(amount)) continue;

    const start = before && left ? index - left[0].length : index;
    const stop = after && right ? end + right[0].length : end;
    const original = text.slice(start, stop);
    const offset = source.indexOf(original, sourceCursor);
    const properties: Element['properties'] = {
      dataChatAmount: amount,
      dataChatCurrency: currency,
    };
    if (offset >= 0 && offset + original.length <= sourceEnd) {
      sourceCursor = offset + original.length;
      properties.dataChatStart = offset;
      properties.dataChatEnd = sourceCursor;
      // A single date immediately after an amount qualifies a posting or valuation.
      const date = /^(?:[*_]{1,3})?\s*\((\d{4}-\d{2}-\d{2})\)/.exec(
        source.slice(sourceCursor, sourceCursor + 24)
      );
      if (date) properties.dataChatDate = date[1];
    }
    if (start > cursor) children.push({ type: 'text', value: text.slice(cursor, start) });
    children.push({
      type: 'element',
      tagName: 'span',
      properties,
      children: [{ type: 'text', value: original }],
    });
    cursor = stop;
  }
  if (!children.length) return [node];
  if (cursor < text.length) children.push({ type: 'text', value: text.slice(cursor) });
  return children;
}

/** Transform Markdown prose only, leaving link targets, code and raw markup untouched. */
export function chatAmounts() {
  return (root: Root, file: VFile): void => {
    const source = String(file.value);
    function visit(parent: Element | Root): void {
      for (let i = parent.children.length - 1; i >= 0; i--) {
        const child = parent.children[i];
        if (child.type === 'text') parent.children.splice(i, 1, ...amountNodes(child, source));
        else if (child.type === 'element' && !['code', 'pre', 'a'].includes(child.tagName))
          visit(child);
      }
    }
    visit(root);
  };
}

/** Keep the original Markdown while copying each monetary value exactly as displayed. */
export function displayedChatMarkdown(source: string, container: HTMLElement | null): string {
  const amounts = container?.querySelectorAll<HTMLElement>('[data-chat-start][data-chat-end]');
  if (!amounts) return source;
  let text = source;
  for (const el of Array.from(amounts).reverse()) {
    const displayed = el.textContent?.replace(/\s*·\s*/g, ' · ');
    if (displayed)
      text =
        text.slice(0, Number(el.dataset.chatStart)) +
        displayed +
        text.slice(Number(el.dataset.chatEnd));
  }
  return text;
}
