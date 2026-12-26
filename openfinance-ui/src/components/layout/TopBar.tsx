import { buttonStyles } from '@/components/ui/button-styles';
import { Button } from '@/components/ui/Button';
import { type ReactNode, type RefObject } from 'react';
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
  children?: ReactNode;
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
export function TopBar({ searchRef, children }: TopBarProps) {
  const { isAmountsVisible, toggleAmountsVisibility } = useVisibility();
  const { t } = useTranslation('navigation');

  return (
    <header
      className={cn(
        'sticky top-0 z-30 @container/topbar [--spacing:min(0.25rem,4px)] [--menu-height:calc(100dvh-var(--spacing-topbar)-1rem)]',
        'h-topbar shrink-0 flex items-center justify-between gap-[8px] sm:gap-4',
        'px-[12px] sm:px-4 lg:px-6',
        'bg-background/95 backdrop-blur-sm border-b border-border',
        'shadow-[0_1px_0_0_rgb(255_255_255/0.03),0_8px_24px_-16px_rgb(0_0_0/0.6)]'
      )}
    >
      {/* Leave room for the fixed navigation drawer trigger. */}
      <div aria-hidden="true" className="w-[44px] shrink-0 lg:hidden" />

      {/* Center section - Global Search (TASK-12.4.5) */}
      <div className="hidden md:flex min-w-0 flex-1 justify-center">
        <GlobalSearch ref={searchRef} />
      </div>

      {/* Right section - Actions */}
      <div className="ml-auto flex items-center gap-[4px] sm:gap-2 lg:gap-3 shrink-0">
        <Link
          to={ROUTES.SEARCH}
          aria-label={t('common:search')}
          className={buttonStyles({
            variant: 'ghost',
            size: 'icon',
            className: 'size-[44px] text-text-secondary hover:text-text-primary md:hidden',
          })}
        >
          <Search size={20} />
        </Link>
        {/* The vault lock — one mechanical control masks every amount */}
        <div className="flex items-center">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={toggleAmountsVisibility}
            className="max-md:size-[44px] border border-transparent text-text-secondary hover:border-border-strong hover:text-text-primary aria-pressed:border-primary/40 aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:shadow-[0_0_12px_-2px_rgb(197_162_84/0.4)] aria-pressed:hover:bg-primary/20"
            aria-label={isAmountsVisible ? t('hideAmounts') : t('showAmounts')}
            aria-pressed={!isAmountsVisible}
            title={isAmountsVisible ? t('hideAmounts') : t('showAmounts')}
          >
            {isAmountsVisible ? <Eye size={20} /> : <EyeOff size={20} />}
          </Button>
        </div>
        {children}
        <NotificationBadge />

        {/* User dropdown menu (Task 4.3.13) */}
        <UserDropdownMenu />
      </div>
    </header>
  );
}
