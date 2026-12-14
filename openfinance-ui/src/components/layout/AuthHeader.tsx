import { AppLogo } from '@/components/ui/AppLogo';
import { LanguageSelector } from '@/components/settings/LanguageSelector';

/** On small screens the language picker and mark share one row above the form. */
export function AuthHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="mb-5 text-center sm:mb-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-5 sm:justify-center">
        <AppLogo size={44} showText={false} />
        <div className="sm:absolute sm:right-4 sm:top-4">
          <LanguageSelector />
        </div>
      </div>
      <h1 className="font-display text-[26px] uppercase leading-tight tracking-[0.08em] text-text-primary [text-wrap:balance] sm:text-[32px]">
        {title}
      </h1>
      {subtitle && <p className="mt-2 text-sm text-text-secondary sm:text-base">{subtitle}</p>}
    </header>
  );
}
