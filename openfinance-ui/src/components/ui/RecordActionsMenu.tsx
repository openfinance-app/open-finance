import { Fragment, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';

export interface RecordAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

export function RecordActionsMenu({
  name,
  actions,
  identifier,
}: {
  name: string;
  actions: (RecordAction | false | undefined)[];
  identifier?: string;
}) {
  const { t } = useTranslation('common');
  const pendingAction = useRef<RecordAction | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = actions.filter((action): action is RecordAction => Boolean(action));
  if (!items.length) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 text-text-muted hover:bg-border data-[state=open]:bg-border data-[state=open]:text-text-primary md:size-11"
          data-record-actions={identifier ?? ''}
          aria-label={t('actionsFor', { name })}
          onClick={event => event.stopPropagation()}
        >
          <Ellipsis className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[calc(100vw-1rem)] overflow-y-auto border-border-strong"
        onClick={event => event.stopPropagation()}
        onCloseAutoFocus={event => {
          // A command may open a dialog. Release the menu’s pointer lock first.
          const action = pendingAction.current;
          pendingAction.current = null;
          if (action) {
            event.preventDefault();
            trigger.current?.focus({ preventScroll: true });
            action.onSelect();
          }
        }}
      >
        {items.map((action, index) => {
          const { label, icon: Icon, disabled, destructive } = action;
          return (
            <Fragment key={label}>
              {destructive && index > 0 && !items[index - 1].destructive && (
                <DropdownMenuSeparator className="bg-border" />
              )}
              <DropdownMenuItem
                disabled={disabled}
                className={`min-h-11 gap-3 ${destructive ? 'text-error focus:bg-error/10 focus:text-error' : 'focus:bg-border'}`}
                onSelect={() => {
                  pendingAction.current = action;
                }}
              >
                <Icon className="size-4 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{label}</span>
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
