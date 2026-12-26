import { useState, type ReactElement } from 'react';
import { Wallet } from 'lucide-react';

export function AccountIcon({ logo }: { logo?: string }): ReactElement {
  const [failedLogo, setFailedLogo] = useState<string>();

  if (logo && logo !== failedLogo) {
    return (
      <img
        src={logo}
        alt=""
        className="h-5 w-5 shrink-0 rounded bg-white object-contain"
        onError={() => setFailedLogo(logo)}
      />
    );
  }

  return <Wallet className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />;
}
