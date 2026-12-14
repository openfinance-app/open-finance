import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { useState } from 'react';
import { useUnreadAlerts, useMarkAlertAsRead, useMarkAllAlertsAsRead } from '@/hooks/useAlerts';
import { getAlertSeverity, getAlertColor, type BudgetAlert } from '@/types/alert';
import { X, AlertTriangle, AlertCircle } from 'lucide-react';

/**
 * AlertBanner Component (Task 8.3.5)
 *
 * Displays budget warnings at the top of dashboard/budget pages.
 * Features:
 * - Shows top 3 most critical unread alerts
 * - Color-coded by severity (yellow warning, orange critical, red exceeded)
 * - "Mark as read" action per alert
 * - "Mark all as read" button
 * - Dismissable alerts (local state, doesn't mark as read)
 * - Slide-in animation
 * - Responsive design
 */
export function AlertBanner() {
  const { t } = useTranslation('common');
  const { data: alerts, isLoading } = useUnreadAlerts();
  const markAsRead = useMarkAlertAsRead();
  const markAllAsRead = useMarkAllAlertsAsRead();
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  if (isLoading) return null;
  if (!alerts || alerts.length === 0) return null;

  // Filter out dismissed alerts and show top 3 most critical
  const visibleAlerts = alerts.filter((alert: BudgetAlert) => !dismissed.has(alert.id)).slice(0, 3);

  if (visibleAlerts.length === 0) return null;

  const handleDismiss = (alertId: string) => {
    setDismissed(prev => new Set(prev).add(alertId));
  };

  const handleMarkAsRead = (alertId: string) => {
    markAsRead.mutate(alertId);
  };

  const handleMarkAllAsRead = () => {
    markAllAsRead.mutate();
  };

  return (
    <div className="fixed top-0 left-0 right-0 z-40 animate-slide-down">
      <div className="bg-surface border-b-2 border-red-500 shadow-xl">
        <div className="max-w-7xl mx-auto px-4 py-3">
          {/* Header with "Mark all as read" */}
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-500" />
              <span className="text-sm font-semibold text-text-primary">
                {t('notifications.budgetUnread', { count: alerts.length })}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleMarkAllAsRead}
              disabled={markAllAsRead.isPending}
              className="text-text-secondary"
            >
              {t('notifications.markAllRead')}
            </Button>
          </div>

          {/* Alert Items */}
          <div className="space-y-2">
            {visibleAlerts.map((alert: BudgetAlert) => (
              <AlertItem
                key={alert.id}
                alert={alert}
                onMarkRead={() => handleMarkAsRead(alert.id)}
                onDismiss={() => handleDismiss(alert.id)}
                isMarkingRead={markAsRead.isPending}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

interface AlertItemProps {
  alert: BudgetAlert;
  onMarkRead: () => void;
  onDismiss: () => void;
  isMarkingRead: boolean;
}

function AlertItem({ alert, onMarkRead, onDismiss, isMarkingRead }: AlertItemProps) {
  const { t } = useTranslation('common');
  const severity = getAlertSeverity(alert.threshold, alert.currentSpentPercentage);
  const severityColor = getAlertColor(severity);

  const Icon = severity === 'exceeded' ? AlertCircle : AlertTriangle;

  return (
    <div className="flex flex-wrap items-start gap-3 p-3 rounded-[10px] bg-surface border border-border shadow-plate transition-all hover:bg-surface-elevated">
      {/* Icon */}
      <Icon className="w-5 h-5 flex-shrink-0 mt-0.5" style={{ color: severityColor }} />

      {/* Alert Content */}
      <div className="min-w-0 flex-[1_1_10rem]">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-sm font-semibold text-text-primary truncate">
            {alert.budgetName} ({alert.categoryName})
          </span>
          <span
            className="text-xs font-bold px-2 py-0.5 rounded"
            style={{ backgroundColor: severityColor + '20', color: severityColor }}
          >
            {alert.currentSpentPercentage?.toFixed(0)}%
          </span>
        </div>
        <p className="text-xs text-text-secondary">
          {alert.message || t('notifications.budgetThreshold', { threshold: alert.threshold })}
        </p>
      </div>

      {/* Actions */}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onMarkRead}
          disabled={isMarkingRead}
          className="text-text-secondary"
        >
          {t('notifications.markRead')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onDismiss}
          aria-label={t('aria.dismissAlert')}
        >
          <X className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
