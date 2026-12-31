/**
 * InsightsCard component
 * TASK-11.4.5: Display AI-Powered Insights in Dashboard
 *
 * Displays top 3 AI-powered insights with:
 * - Priority badges (HIGH/MEDIUM/LOW)
 * - Insight icons based on type
 * - Dismiss functionality
 * - Generate new insights button
 * - Empty, loading, and error states
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { DISMISS_ANIMATION_DELAY_MS } from '@/constants/timing';
import { buildTransactionsLink } from '@/utils/navigation';
import {
  AlertTriangle,
  AlertCircle,
  PiggyBank,
  TrendingDown,
  TrendingUp,
  CreditCard,
  Target,
  Calculator,
  Trophy,
  Lightbulb,
  X,
  Sparkles,
  RefreshCw,
  Globe,
  Receipt,
  FileText,
  ListX,
} from 'lucide-react';
import {
  useTopInsights,
  useGenerateInsights,
  useDismissInsight,
  useDismissAllInsights,
} from '@/hooks/useInsights';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { Card, CardAction, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { InsightType, InsightPriority, type Insight } from '@/types/insight';
import { formatDistanceToNow } from 'date-fns';
import { fr, enUS } from 'date-fns/locale';
import { useTranslation } from 'react-i18next';

/**
 * Get icon component for insight type
 */
const getInsightIcon = (type: InsightType) => {
  switch (type) {
    case InsightType.UNUSUAL_TRANSACTION:
    case InsightType.SPENDING_ANOMALY:
      return <AlertTriangle className="h-5 w-5 text-primary" />;
    case InsightType.BUDGET_WARNING:
      return <AlertCircle className="h-5 w-5 text-primary" />;
    case InsightType.SAVINGS_OPPORTUNITY:
      return <PiggyBank className="h-5 w-5 text-primary" />;
    case InsightType.CASH_FLOW_WARNING:
      return <TrendingDown className="h-5 w-5 text-primary" />;
    case InsightType.INVESTMENT_SUGGESTION:
      return <TrendingUp className="h-5 w-5 text-primary" />;
    case InsightType.DEBT_ALERT:
      return <CreditCard className="h-5 w-5 text-primary" />;
    case InsightType.BUDGET_RECOMMENDATION:
      return <Target className="h-5 w-5 text-primary" />;
    case InsightType.TAX_OPTIMIZATION:
      return <Calculator className="h-5 w-5 text-primary" />;
    case InsightType.GOAL_PROGRESS:
      return <Trophy className="h-5 w-5 text-primary" />;
    case InsightType.GENERAL_TIP:
      return <Lightbulb className="h-5 w-5 text-primary" />;
    case InsightType.REGION_COMPARISON:
      return <Globe className="h-5 w-5 text-primary" />;
    case InsightType.TAX_OBLIGATION:
      return <FileText className="h-5 w-5 text-primary" />;
    case InsightType.RECURRING_BILLING:
      return <Receipt className="h-5 w-5 text-primary" />;
    default:
      return <Lightbulb className="h-5 w-5 text-primary" />;
  }
};

/**
 * Get badge variant for priority
 */
const getPriorityVariant = (priority: InsightPriority): 'error' | 'warning' | 'info' => {
  switch (priority) {
    case InsightPriority.HIGH:
      return 'error';
    case InsightPriority.MEDIUM:
      return 'warning';
    case InsightPriority.LOW:
      return 'info';
    default:
      return 'info';
  }
};

function InsightTransactionLink({ insight }: { insight: Insight }) {
  const { t } = useTranslation('dashboard');
  const { transactionId } = insight;
  if (
    insight.type !== InsightType.UNUSUAL_TRANSACTION ||
    transactionId == null ||
    !Number.isSafeInteger(transactionId) ||
    transactionId <= 0
  )
    return null;

  return (
    <Link
      className="text-link relative z-10 inline-flex min-h-6 items-center"
      to={buildTransactionsLink({ recordId: transactionId })}
    >
      {t('transactions.viewTransaction')}
    </Link>
  );
}

interface InsightItemProps {
  insight: Insight;
  onDismiss: (id: number) => Promise<boolean>;
  onClick: () => void;
  isDismissing: boolean;
  t: (key: string) => string;
}

function InsightItem({ insight, onDismiss, onClick, isDismissing, t }: InsightItemProps) {
  const [isExiting, setIsExiting] = useState(false);
  const { i18n } = useTranslation('dashboard');
  const dateLocale = (i18n.resolvedLanguage ?? i18n.language)?.startsWith('fr') ? fr : enUS;

  const handleDismiss = () => {
    setIsExiting(true);
    // Wait for animation before calling onDismiss
    setTimeout(async () => {
      if (!(await onDismiss(insight.id))) setIsExiting(false);
    }, DISMISS_ANIMATION_DELAY_MS);
  };

  return (
    <div
      className={`
        group relative @container rounded-lg border border-border bg-surface-elevated p-3
        hover:bg-surface-elevated/70 transition duration-300
        ${isExiting ? 'opacity-0 scale-95 -translate-x-4' : 'opacity-100 scale-100 translate-x-0'}
      `}
    >
      {/* Dismiss button */}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('insightsCard.dismiss')}
        onClick={handleDismiss}
        disabled={isDismissing}
        className="absolute top-1 right-1 z-10 text-text-secondary hover:text-text-primary"
        title={t('insightsCard.dismiss')}
      >
        <X className="h-4 w-4 text-text-secondary hover:text-text-primary" />
      </Button>

      <div className="flex items-start gap-3 pr-10 md:pr-7">
        {/* Icon */}
        <div className="mt-0.5 hidden shrink-0 @xs:block" aria-hidden="true">
          {getInsightIcon(insight.type)}
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          {/* Title and Priority Badge */}
          <div className="mb-1 flex flex-col items-start gap-1 @xs:flex-row @xs:gap-2">
            <h4 className="min-w-0 text-sm font-semibold text-text-primary leading-tight flex-1">
              <CardAction onClick={onClick} aria-haspopup="dialog">
                {insight.title}
              </CardAction>
            </h4>
            <Badge
              variant={getPriorityVariant(insight.priority)}
              size="sm"
              className="shrink-0 uppercase"
            >
              {insight.priority
                ? t(`insightsCard.priority.${insight.priority.toLowerCase()}`)
                : insight.priority}
            </Badge>
          </div>

          <p className="flex flex-wrap items-center gap-x-3 text-xs text-text-muted">
            <span>
              {formatDistanceToNow(new Date(insight.createdAt), {
                addSuffix: true,
                locale: dateLocale,
              })}
            </span>
            <InsightTransactionLink insight={insight} />
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * InsightsCard component
 */
export default function InsightsCard() {
  const { t, i18n } = useTranslation('dashboard');
  const dateLocale = (i18n.resolvedLanguage ?? i18n.language)?.startsWith('fr') ? fr : enUS;
  const { data, isLoading, error, refetch } = useTopInsights(3);
  const insights = data?.insights;
  const generateInsights = useGenerateInsights();
  const dismissInsight = useDismissInsight();
  const dismissAllInsights = useDismissAllInsights();
  const [confirmClear, setConfirmClear] = useState(false);
  const isMutating =
    generateInsights.isPending || dismissInsight.isPending || dismissAllInsights.isPending;
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selectedInsight = insights?.find(insight => insight.id === selectedId);

  const [mutationError, setMutationError] = useState<string | null>(null);

  const handleGenerate = async () => {
    setMutationError(null);
    try {
      await generateInsights.mutateAsync();
    } catch {
      setMutationError(t('insightsCard.refreshFailed'));
    }
  };

  const handleDismiss = async (id: number): Promise<boolean> => {
    setMutationError(null);
    try {
      await dismissInsight.mutateAsync(id);
      return true;
    } catch {
      setMutationError(t('insightsCard.dismissFailed'));
      return false;
    }
  };

  const handleRetry = () => {
    refetch();
  };

  const handleClearAll = async (): Promise<void> => {
    setMutationError(null);
    try {
      await dismissAllInsights.mutateAsync();
      setSelectedId(null);
      setConfirmClear(false);
    } catch {
      setMutationError(t('insightsCard.clearFailed'));
    }
  };

  // Loading state
  if (isLoading) {
    return (
      <Card className="h-full flex flex-col">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              {t('insightsCard.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
          {!!generateInsights.unavailableSources?.length && (
            <p role="status" className="mb-3 text-sm text-text-secondary">
              {t('insightsCard.partialRefresh')}
            </p>
          )}
          {mutationError && (
            <p role="alert" className="mb-3 text-sm text-error">
              {mutationError}
            </p>
          )}
          <div className="space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="animate-pulse">
                <div className="h-24 bg-surface-elevated rounded-lg"></div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  // Error state
  if (error) {
    return (
      <Card className="h-full flex flex-col">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              {t('insightsCard.title')}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
          {!!generateInsights.unavailableSources?.length && (
            <p role="status" className="mb-3 text-sm text-text-secondary">
              {t('insightsCard.partialRefresh')}
            </p>
          )}
          {mutationError && (
            <p role="alert" className="mb-3 text-sm text-error">
              {mutationError}
            </p>
          )}
          <div className="text-center py-8">
            <AlertCircle className="h-12 w-12 text-error mx-auto mb-3" />
            <p className="text-error font-semibold mb-4">{t('insightsCard.loadFailed')}</p>
            <Button onClick={handleRetry} variant="secondary" size="sm">
              <RefreshCw className="h-4 w-4 mr-2" />
              {t('insightsCard.retry')}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Empty state
  if (!insights || insights.length === 0) {
    const partialRefresh = Boolean(generateInsights.unavailableSources?.length);
    return (
      <Card className="@container flex h-full min-h-0 min-w-0 flex-col">
        <CardHeader className="shrink-0 pb-2 @xs:pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pe-3">
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              {t('insightsCard.title')}
            </CardTitle>
            <Button
              onClick={handleGenerate}
              isLoading={generateInsights.isPending}
              aria-label={t('insightsCard.generate')}
              variant="secondary"
              size="sm"
            >
              <span className="@xs:hidden">{t('insightsCard.generateShort')}</span>
              <span className="hidden @xs:inline">{t('insightsCard.generate')}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto text-center">
          <div className="my-auto shrink-0 space-y-1 @xs:space-y-2">
            <p className="flex items-center justify-center gap-2 text-sm font-medium text-text-primary">
              <Lightbulb className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              {t('insightsCard.noInsights')}
            </p>
            {partialRefresh && (
              <p role="status" className="text-sm text-text-secondary">
                {t('insightsCard.partialRefresh')}
              </p>
            )}
            {mutationError && (
              <p role="alert" className="text-sm text-error">
                {mutationError}
              </p>
            )}
            {!partialRefresh && !mutationError && (
              <p className="mx-auto max-w-xs text-xs text-text-muted">
                {t('insightsCard.generatePrompt')}
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  // Success state with insights
  return (
    <Card className="h-full flex flex-col">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <CardTitle>{t('insightsCard.title')}</CardTitle>
            <HelpTooltip text={t('insightsCard.tooltip')} side="right" />
            {data.total !== undefined && (
              <span className="text-xs text-text-secondary tabular-nums">
                {data.total > insights.length
                  ? t('insightsCard.shownOfTotal', { shown: insights.length, total: data.total })
                  : t('insightsCard.total', { count: data.total })}
              </span>
            )}
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <Button
              onClick={() => {
                setMutationError(null);
                setConfirmClear(true);
              }}
              disabled={isMutating}
              aria-label={t('insightsCard.clearAll')}
              title={t('insightsCard.clearAll')}
              variant="ghost"
              size="icon-sm"
              className="text-text-secondary hover:text-error"
            >
              <ListX className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              onClick={handleGenerate}
              disabled={isMutating}
              aria-busy={generateInsights.isPending}
              aria-label={t('insightsCard.refresh')}
              title={t('insightsCard.refresh')}
              variant="ghost"
              size="icon-sm"
              className="text-text-secondary hover:text-text-primary"
            >
              <RefreshCw
                className={`h-4 w-4 ${generateInsights.isPending ? 'animate-spin motion-reduce:animate-none' : ''}`}
                aria-hidden="true"
              />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 overflow-y-auto scrollbar-thin min-h-0 pr-2">
        {!!generateInsights.unavailableSources?.length && (
          <p role="status" className="mb-3 text-sm text-text-secondary">
            {t('insightsCard.partialRefresh')}
          </p>
        )}
        {mutationError && !confirmClear && (
          <p role="alert" className="mb-3 text-sm text-error">
            {mutationError}
          </p>
        )}
        <div className="space-y-3">
          {insights.map(insight => (
            <InsightItem
              key={insight.id}
              insight={insight}
              onDismiss={handleDismiss}
              onClick={() => setSelectedId(insight.id)}
              isDismissing={isMutating}
              t={t}
            />
          ))}
        </div>
      </CardContent>

      <Dialog open={!!selectedInsight} onOpenChange={open => !open && setSelectedId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex flex-row items-start gap-3 pr-6">
              <div className="flex-shrink-0 mt-0.5">
                {selectedInsight && getInsightIcon(selectedInsight.type)}
              </div>
              <div className="flex-1 leading-tight mt-0.5">{selectedInsight?.title}</div>
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2 text-sm">
            <p className="text-sm text-text-secondary leading-relaxed">
              {selectedInsight?.description}
            </p>
            {selectedInsight && <InsightTransactionLink insight={selectedInsight} />}
          </div>
          <div className="flex items-center justify-between mt-1">
            <span className="text-xs text-text-muted">
              {selectedInsight &&
                formatDistanceToNow(new Date(selectedInsight.createdAt), {
                  addSuffix: true,
                  locale: dateLocale,
                })}
            </span>
            {selectedInsight?.priority && (
              <Badge
                variant={getPriorityVariant(selectedInsight.priority)}
                size="sm"
                className="uppercase"
              >
                {t(`insightsCard.priority.${selectedInsight.priority.toLowerCase()}`)}
              </Badge>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmationDialog
        open={confirmClear}
        onOpenChange={open => {
          if (!dismissAllInsights.isPending) setConfirmClear(open);
        }}
        onConfirm={handleClearAll}
        title={t('insightsCard.clearTitle')}
        description={t('insightsCard.clearDescription')}
        confirmText={t('insightsCard.clearConfirm')}
        loading={dismissAllInsights.isPending}
      >
        {mutationError && (
          <p role="alert" className="text-sm text-error">
            {mutationError}
          </p>
        )}
      </ConfirmationDialog>
    </Card>
  );
}
