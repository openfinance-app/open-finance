import { useState } from 'react';

export function PayeeLabel({ name, logo }: { name: string; logo?: string }) {
  const [failedLogo, setFailedLogo] = useState<string>();

  return (
    <span className="flex min-w-0 items-center gap-2">
      {logo && logo !== failedLogo && (
        <img
          src={logo}
          alt=""
          width={20}
          height={20}
          loading="lazy"
          decoding="async"
          className="size-5 shrink-0 rounded bg-white object-contain"
          onError={() => setFailedLogo(logo)}
        />
      )}
      <span className="min-w-0 break-words" title={name}>
        {name}
      </span>
    </span>
  );
}
