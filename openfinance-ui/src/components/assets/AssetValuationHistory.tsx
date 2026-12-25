import { assetChartTooltipStyle } from '@/components/assets/asset-chart';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { AssetValuationForm } from '@/components/assets/AssetValuationForm';
import { PropertyEstimate } from '@/components/real-estate/PropertyEstimate';
import type { RealEstateProperty } from '@/types/realEstate';
import { Button } from '@/components/ui/Button';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useVisibility } from '@/context/VisibilityContext';
import { useAssetValuations, useChangeAssetValuation } from '@/hooks/use-asset-valuations';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import type {
  Asset,
  AssetValuation,
  AssetValuationRequest,
  AssetValuationHistory as History,
} from '@/types/asset';
import { apiErrorMessage } from '@/utils/api-error';
import { DepreciationEstimate } from '@/components/assets/DepreciationEstimate';
import { decimalField } from '@/utils/exact-decimal';

function ValuationChart({ history, quarterly }: { history: History; quarterly: boolean }) {
  const { t } = useTranslation('assets');
  const { date } = useDateFormatter();
  const { format, formatCompact } = useFormatCurrency();
  const { isAmountsVisible } = useVisibility();
  if (!isAmountsVisible || history.points.length < 2) return null;
  const points = history.points.map(point => ({ ...point, timestamp: Date.parse(point.date) }));
  // Prefer effective dates over the day-before samples used to draw a step.
  const markers = new Set(history.entries.map(entry => entry.effectiveDate));
  const ticks = points.filter(
    (point, index) =>
      !index ||
      index === points.length - 1 ||
      markers.has(point.date) ||
      (point.valuationMode === 'AUTOMATIC' && !markers.has(points[index + 1]?.date))
  );
  const label = (timestamp: number): string =>
    Number.isFinite(timestamp) ? date(new Date(timestamp).toISOString().slice(0, 10)) : '';
  const { currency } = history;
  return (
    <figure className="min-w-0 overflow-x-clip">
      <figcaption className="mb-1 text-sm text-text-secondary">
        {t('valuation.valueChart', { currency })}
      </figcaption>
      <div className="h-[clamp(7.5rem,21dvh,12rem)] md:max-h-36">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={points} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis
              type="number"
              dataKey="timestamp"
              domain={['dataMin', 'dataMax']}
              tickFormatter={label}
              ticks={ticks.map(point => point.timestamp)}
              interval="preserveStartEnd"
              minTickGap={32}
              tickMargin={8}
              stroke="var(--color-text-secondary)"
              fontSize={11}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              tickFormatter={(value: number) => formatCompact(value, currency)}
              width={74}
              stroke="var(--color-text-secondary)"
              fontSize={11}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={assetChartTooltipStyle}
              labelFormatter={value => label(Number(value))}
              formatter={(_value, _key, item) => [
                format(decimalField(item.payload, 'value'), currency),
                t(`valuation.modes.${item.payload.valuationMode}`),
              ]}
            />
            <Line
              type={quarterly ? 'stepAfter' : 'linear'}
              dataKey="value"
              stroke="var(--color-primary)"
              strokeWidth={2}
              dot={points.length <= 12}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

type Editor = { action: 'add' } | { action: 'edit' | 'delete'; entry: AssetValuation };

export function AssetValuationHistory({ asset }: { asset: Asset | RealEstateProperty }) {
  const { t } = useTranslation('assets');
  const isProperty = 'propertyType' in asset;
  const { t: tr } = useTranslation('realEstate');
  const { date } = useDateFormatter();
  const [editor, setEditor] = useState<Editor>();
  const [message, setMessage] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const change = useChangeAssetValuation(asset);
  const { data: history, isLoading, refetch } = useAssetValuations(asset);

  useEffect(() => {
    if (editor) {
      panel.current?.scrollIntoView?.({ block: 'nearest' });
      const input = panel.current?.querySelector<HTMLElement>('#valuation-value');
      const fallback = panel.current?.querySelector<HTMLElement>(
        editor.action === 'delete' ? 'button' : '#valuation-date'
      );
      const field = input ?? fallback;
      field?.focus({ preventScroll: true });
      field?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    } else if (trigger.current) {
      // Inline editing replaces the pencil button. Restore focus to its new instance.
      const target = trigger.current.isConnected
        ? trigger.current
        : (document.getElementById(trigger.current.id) ?? heading.current);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      trigger.current = null;
    }
  }, [editor]);

  if (isLoading) return <LoadingSkeleton className="h-52" />;
  if (!history)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        {t('valuation.loadError')}
        <Button type="button" variant="secondary" onClick={() => void refetch()}>
          {t('valuation.retry')}
        </Button>
      </div>
    );

  // A refresh can remove the open row or replace it with a new revision on the same date.
  if (
    editor &&
    editor.action !== 'add' &&
    !change.isPending &&
    !history.entries.some(
      row => row.effectiveDate === editor.entry.effectiveDate && row.id === editor.entry.id
    )
  ) {
    setEditor(undefined);
    setMessage(t('valuation.changed', { date: date(editor.entry.effectiveDate) }));
  }

  const closed = asset.ownershipStatus === 'CLOSED' || !!asset.soldDate;
  const latest = history.entries[0];
  const automatic = latest?.valuationMode === 'AUTOMATIC';
  const method = t(automatic ? 'valuation.automaticLabel' : 'valuation.manualLabel');
  const current = history.points.at(-1);
  const open = (next: Editor, button: HTMLButtonElement): void => {
    trigger.current = button;
    change.reset();
    setMessage(undefined);
    setEditor(next);
  };
  const cancel = (): void => {
    if (!change.isPending) setEditor(undefined);
  };
  const done = (text: string): void => {
    setMessage(text);
    setEditor(undefined);
  };
  const form = (entry?: AssetValuation) => (
    <div ref={panel}>
      <AssetValuationForm
        asset={asset}
        history={history}
        entry={entry}
        onCancel={cancel}
        onSave={(request: AssetValuationRequest) => {
          change.mutate(entry ? { action: 'edit', entry, request } : { action: 'add', request }, {
            onSuccess: () => done(t('valuation.saved', { date: date(request.effectiveDate) })),
          });
        }}
        saving={change.isPending}
        error={change.error}
      />
    </div>
  );

  return (
    <div className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
            <h3 className="text-sm text-text-secondary">
              {closed
                ? t('valuation.closedValue')
                : isProperty && !asset.isActive
                  ? tr('market.inactive')
                  : t('valuation.netWorth')}
            </h3>
            <div className="my-1 font-mono text-2xl font-semibold tabular-nums text-text-primary">
              <ConvertedAmount
                amount={
                  current
                    ? decimalField(current, 'value')
                    : isProperty
                      ? decimalField(asset, 'currentValue')
                      : decimalField(asset, 'totalValue')
                }
                currency={history.currency}
                conversionDate={history.asOf}
              />
            </div>
            <p className="text-balance text-sm text-text-secondary">
              {!latest
                ? t('valuation.acquisitionFallback')
                : isProperty && latest.id == null
                  ? tr('market.legacy', { date: date(latest.effectiveDate) })
                  : t('valuation.activeSince', { method, date: date(latest.effectiveDate) })}
            </p>
          </div>
          {!closed && (
            <Button
              type="button"
              disabled={!!editor}
              onClick={event => open({ action: 'add' }, event.currentTarget)}
            >
              <Plus className="mr-1.5 size-4" aria-hidden="true" />
              {t('valuation.add')}
            </Button>
          )}
        </div>
        {!closed && automatic && !isProperty && asset.automaticValue != null && (
          <DepreciationEstimate asset={asset} history={history} />
        )}
        {automatic && isProperty && !editor && (
          <div className="mt-2 sm:mt-0">
            <PropertyEstimate estimate={history.estimate} />
          </div>
        )}
      </div>
      {editor?.action === 'add' && !closed && form()}
      <ValuationChart history={history} quarterly={isProperty} />
      <div>
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold" ref={heading} tabIndex={-1}>
            {t('valuation.recorded')}
          </h3>
          {message && (
            <p role="status" className="text-sm text-text-secondary">
              {message}
            </p>
          )}
        </div>
        {!history.entries.length && (
          <p className="text-sm text-text-secondary">{t('valuation.empty')}</p>
        )}
        <ol className="divide-y divide-border">
          {history.entries.map((entry, index) => {
            const day = date(entry.effectiveDate);
            const previous = history.entries[index + 1];
            const next = history.entries[index - 1];
            const active =
              !closed &&
              editor &&
              editor.action !== 'add' &&
              editor.entry.effectiveDate === entry.effectiveDate
                ? editor
                : undefined;
            const edit = t('valuation.editRow', { date: day });
            const remove = t('valuation.deleteRow', { date: day });
            return (
              <li key={entry.effectiveDate} className="min-w-0 text-sm">
                {active?.action === 'edit' ? (
                  form(active.entry)
                ) : (
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-1.5 sm:grid-cols-[7rem_minmax(0,1fr)_auto_auto] sm:gap-x-3 md:py-1">
                    <time dateTime={entry.effectiveDate} className="font-medium tabular-nums">
                      {day}
                    </time>
                    <div className="col-start-1 row-start-2 text-text-secondary sm:col-start-auto sm:row-start-auto">
                      <span className="block">{t(`valuation.modes.${entry.valuationMode}`)}</span>
                    </div>
                    <ConvertedAmount
                      amount={decimalField(entry, 'value')}
                      currency={entry.currency ?? history.currency}
                      conversionDate={entry.effectiveDate}
                      className="min-w-0 text-right font-mono font-medium tabular-nums [overflow-wrap:anywhere]"
                    />
                    {!closed && (
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          id={`edit-valuation-${asset.id}-${entry.effectiveDate}`}
                          title={edit}
                          aria-label={edit}
                          disabled={!!editor}
                          onClick={event => open({ action: 'edit', entry }, event.currentTarget)}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="danger-ghost"
                          size="icon"
                          title={remove}
                          aria-label={remove}
                          disabled={!!editor}
                          onClick={event => open({ action: 'delete', entry }, event.currentTarget)}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {active?.action === 'delete' && (
                  <div
                    ref={panel}
                    role="group"
                    aria-label={remove}
                    className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-3"
                    onKeyDown={event => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        cancel();
                      }
                    }}
                  >
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="font-medium">{t('valuation.confirmDelete', { date: day })}</p>
                      <p className="mt-1 text-text-secondary">
                        {previous
                          ? t('valuation.previousFallback', { date: date(previous.effectiveDate) })
                          : t('valuation.acquisitionFallback')}
                        {entry.valuationMode === 'MANUAL' &&
                          next?.valuationMode === 'AUTOMATIC' &&
                          next.depreciationRate == null &&
                          ' ' + t('valuation.recalculate')}
                      </p>
                      {change.isError && (
                        <p role="alert" className="mt-2 text-error">
                          {apiErrorMessage(change.error, t('valuation.deleteError'))}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={change.isPending}
                        onClick={cancel}
                      >
                        {t('form.cancel')}
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        isLoading={change.isPending}
                        onClick={() =>
                          change.mutate(
                            { action: 'delete', entry: active.entry },
                            {
                              onSuccess: () => done(t('valuation.deleted', { date: day })),
                            }
                          )
                        }
                      >
                        {t('valuation.delete')}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
