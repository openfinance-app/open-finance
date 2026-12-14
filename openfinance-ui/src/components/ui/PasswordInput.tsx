import { Button } from '@/components/ui/Button';
import { forwardRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input, type InputProps } from '@/components/ui/Input';

interface PasswordInputProps extends Omit<InputProps, 'type' | 'trailingAction'> {
  visible: boolean;
  onToggle: () => void;
  toggleLabel: string;
}

/** Anchor the reveal control to the input even when labels or errors wrap. */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ visible, onToggle, toggleLabel, ...props }, ref) => {
    const Icon = visible ? EyeOff : Eye;
    return (
      <Input
        {...props}
        ref={ref}
        type={visible ? 'text' : 'password'}
        trailingAction={
          <Button
            variant="ghost"
            size="icon"
            type="button"
            disabled={props.disabled}
            aria-label={toggleLabel}
            aria-pressed={visible}
            onClick={onToggle}
            className="absolute right-0 top-0 size-10 text-text-secondary hover:text-text-primary"
          >
            <Icon className="size-5" aria-hidden="true" />
          </Button>
        }
      />
    );
  }
);
PasswordInput.displayName = 'PasswordInput';
