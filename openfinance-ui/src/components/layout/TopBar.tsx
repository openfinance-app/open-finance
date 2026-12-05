import { type RefObject } from 'react';
import { Eye, EyeOff, Search } from 'lucide-react';
import { Link } from 'react-router';
import { ROUTES } from '@/constants/routes';
import { useTranslation } from 'react-i18next';
import { NotificationBadge } from '@/components/alerts/NotificationBadge';
import { UserDropdownMenu } from './UserDropdownMenu';
import { GlobalSearch, type GlobalSearchHandle } from '@/components/search/GlobalSearch';
import { useVisibility } from '@/context/VisibilityContext';
import { cn } from '@/lib/utils';

interface TopBarProps {
  /** Optional ref forwarded to the GlobalSearch for programmatic focus (e.g. Ctrl+K) */
  searchRef?: RefObject<GlobalSearchHandle | null>;
}

/**
 * Top bar component
 * The Vault:
 * - 64px machined bar, engraved bottom hairline
 * - Center: Global search slot (TASK-12.4.5)
 * - Right: the vault lock (amounts privacy), notifications, user menu
 */
export function TopBar({ searchRef }: TopBarProps) {
  const { isAmountsVisible, toggleAmountsVisibility } = useVisibility();
  const { t } = useTranslation('navigation');

  return (
    <header
      className={cn(
        'sticky top-0 z-30',
        'h-16 shrink-0 flex items-center justify-between gap-4',
        'px-4 lg:px-6',
        'bg-background/95 backdrop-blur-sm border-b border-border',
        'shadow-[0_1px_0_0_rgb(255_255_255/0.03),0_8px_24px_-16px_rgb(0_0_0/0.6)]'
      )}
    >
      {/* Leave room for the fixed navigation drawer trigger. */}
      <div aria-hidden="true" className="w-11 shrink-0 lg:hidden" />

      {/* Center section - Global Search (TASK-12.4.5) */}
      <div className="hidden md:flex min-w-0 flex-1 max-w-2xl justify-center">
        <GlobalSearch ref={searchRef} />
      </div>

      {/* Right section - Actions */}
      <div className="ml-auto flex items-center gap-2 sm:gap-3 shrink-0">
        <Link
          to={ROUTES.SEARCH}
          aria-label={t('common:search')}
          className="flex size-11 items-center justify-center rounded-lg text-text-secondary hover:bg-surface md:hidden"
        >
          <Search size={20} />
        </Link>
        {/* The vault lock — one mechanical control masks every amount */}
        <div className="flex items-center">
          <button
            onClick={toggleAmountsVisibility}
            className={cn(
              'flex size-11 items-center justify-center rounded-lg border transition-all duration-200 md:size-10',
              isAmountsVisible
                ? 'border-transparent hover:bg-surface hover:border-border-strong text-text-secondary'
                : 'border-primary/40 bg-primary/15 text-primary shadow-[0_0_12px_-2px_rgb(197_162_84/0.4)] hover:bg-primary/20'
            )}
            aria-label={isAmountsVisible ? t('hideAmounts') : t('showAmounts')}
            aria-pressed={!isAmountsVisible}
            title={isAmountsVisible ? t('hideAmounts') : t('showAmounts')}
          >
            {isAmountsVisible ? <Eye size={20} /> : <EyeOff size={20} />}
          </button>
        </div>
        <NotificationBadge />

        {/* User dropdown menu (Task 4.3.13) */}
        <UserDropdownMenu />
      </div>
    </header>
  );
}
