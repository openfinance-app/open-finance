import { SectionTab } from '@/components/ui/SectionTab';
import { PageHeader } from '@/components/layout/PageHeader';
import { useViewState } from '@/hooks/useViewState';
/**
 * SettingsPage - User settings management
 *
 * Implements TASK-6.3:
 * - Tabbed interface for different settings categories
 * - General settings (base currency)
 * - Security settings (future: password change)
 * - Display settings (future: theme, date format)
 *
 * Requirements: REQ-6.3 (User Settings & Preferences)
 */
import { useState, useEffect } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { GeneralSettings } from '@/components/settings/GeneralSettings';
import { DisplaySettings } from '@/components/settings/DisplaySettings';
import { SecuritySettings } from '@/components/settings/SecuritySettings';
import { BackupSettings } from '@/components/settings/BackupSettings';

type SettingsTab = 'general' | 'security' | 'display' | 'backup';

/**
 * Main settings page with tabbed interface
 */
export default function SettingsPage() {
  const { t } = useTranslation('settings');
  const openSecurity = useLocation().state?.tab === 'security';
  const [activeTab, setActiveTab] = useViewState<SettingsTab>(
    'tab',
    openSecurity ? 'security' : 'general',
    openSecurity
  );
  const [generalHasChanges, setGeneralHasChanges] = useState(false);

  // Warn user before leaving the page via browser/tab close while unsaved changes exist
  useEffect(() => {
    if (!generalHasChanges) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [generalHasChanges]);

  const handleTabChange = (tab: SettingsTab) => {
    if (activeTab === 'general' && generalHasChanges && tab !== 'general') {
      if (!window.confirm(t('general.currencies.unsavedChangesWarning'))) return;
    }
    setActiveTab(tab);
  };

  return (
    <div className="min-h-screen bg-background xl:p-6">
      <div className="max-w-4xl mx-auto">
        <PageHeader title={t('title')} />

        {/* Tabs */}
        <div className="@container border-b border-border mb-6">
          <div
            role="group"
            aria-label={t('description')}
            className="page-actions grid grid-cols-2 items-stretch gap-x-2 gap-y-1 @max-[15rem]:grid-cols-1 @min-[38rem]:flex @min-[38rem]:flex-wrap @min-[38rem]:gap-x-5"
          >
            {(['general', 'security', 'display', 'backup'] as const).map(tab => (
              <SectionTab
                key={tab}
                selected={activeTab === tab}
                onClick={() => handleTabChange(tab)}
                className="min-w-0 px-2 text-xs font-semibold uppercase tracking-[0.12em] [overflow-wrap:anywhere]"
              >
                {t(`tabs.${tab}`)}
              </SectionTab>
            ))}
          </div>
        </div>

        {/* Tab Content */}
        <div>
          {activeTab === 'general' && <GeneralSettings onHasChanges={setGeneralHasChanges} />}

          {activeTab === 'security' && <SecuritySettings />}

          {activeTab === 'display' && <DisplaySettings />}

          {activeTab === 'backup' && <BackupSettings />}
        </div>
      </div>
    </div>
  );
}
