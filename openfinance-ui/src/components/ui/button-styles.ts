import { cn } from '@/lib/utils';

const primary =
  'bg-primary bg-linear-to-b from-brass-bright to-primary text-primary-foreground font-semibold shadow-[inset_0_1px_0_0_rgb(255_255_255/0.28),0_1px_2px_0_rgb(0_0_0/0.45)] hover:brightness-[1.07] active:brightness-95 active:translate-y-px';
const danger =
  'bg-error-surface text-white font-semibold hover:brightness-105 active:brightness-95';
const pressed =
  'aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary-strong aria-pressed:hover:bg-primary/15 aria-pressed:active:bg-primary/20';
const variants = {
  primary,
  default: primary,
  choice: `border border-transparent text-text-secondary hover:bg-border/60 hover:text-text-primary aria-[current=page]:border-primary aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary-strong ${pressed}`,
  secondary:
    'bg-surface-elevated text-text-primary border border-border-strong shadow-slot hover:bg-border active:bg-border-strong/60',
  ghost: 'bg-transparent text-text-primary hover:bg-border/60 active:bg-border',
  outline: `border border-border-strong bg-transparent text-text-primary hover:bg-border/60 active:bg-border ${pressed}`,
  danger,
  destructive: danger,
  'danger-ghost':
    'bg-transparent text-error hover:bg-error/10 hover:text-error-strong active:bg-error/15 active:text-error-strong',
};

// Let translated labels wrap and grow past the minimum control height.
const sizes = {
  sm: 'min-h-11 px-3 py-1 text-sm md:min-h-8',
  md: 'min-h-11 px-4 py-1.5 text-base md:min-h-10',
  lg: 'min-h-12 px-6 py-2 text-lg',
  icon: 'size-11 shrink-0 p-0 md:size-10',
  'icon-sm': 'size-11 shrink-0 p-0 md:size-8',
  'inline-icon': 'size-6 shrink-0 rounded-md p-0',
};

export interface ButtonStyleProps {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  className?: string;
}

/** Share the action treatment with links without nesting interactive elements. */
export function buttonStyles({
  variant = 'primary',
  size = 'md',
  className,
}: ButtonStyleProps = {}) {
  return cn(
    'inline-flex max-w-full items-center justify-center rounded-lg text-center font-medium whitespace-normal [overflow-wrap:anywhere] [&>svg]:shrink-0',
    'transition duration-150 ease-in-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-50',
    variants[variant],
    sizes[size],
    className
  );
}
