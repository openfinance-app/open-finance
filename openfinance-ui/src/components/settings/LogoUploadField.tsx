import type { ChangeEventHandler, RefObject } from 'react';
import { Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { buttonStyles } from '@/components/ui/button-styles';

interface LogoUploadFieldProps {
  namespace: 'institutions' | 'payees';
  id: string;
  inputRef: RefObject<HTMLInputElement | null>;
  accept: string;
  preview: string | null;
  error: string | null;
  onUpload: ChangeEventHandler<HTMLInputElement>;
  onRemove: () => void;
}

export function LogoUploadField({
  namespace,
  id,
  inputRef,
  accept,
  preview,
  error,
  onUpload,
  onRemove,
}: LogoUploadFieldProps) {
  const { t } = useTranslation(namespace);
  return (
    <div className="space-y-1">
      <div className="text-sm font-medium text-text-primary">{t('form.logo')}</div>
      <div className="flex flex-wrap items-center gap-2">
        {preview && (
          <img
            src={preview}
            alt={t('form.logoPreview')}
            className="size-12 rounded-lg border border-border object-contain bg-white p-1"
          />
        )}
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={accept}
          onChange={onUpload}
          className="peer sr-only"
          aria-invalid={Boolean(error)}
          aria-describedby={id + (error ? '-error' : '-help')}
        />
        <label
          htmlFor={id}
          className={buttonStyles({
            variant: 'outline',
            size: 'sm',
            className:
              'cursor-pointer gap-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary',
          })}
        >
          <Upload className="size-4" aria-hidden="true" />
          {preview ? t('form.changeLogo') : t('form.uploadLogo')}
        </label>
        {preview && (
          <Button type="button" size="sm" variant="danger-ghost" onClick={onRemove}>
            {t('form.removeLogo')}
          </Button>
        )}
      </div>
      <p id={id + '-help'} className="text-xs text-text-secondary">
        {t('form.logoHelp')}
      </p>
      {error && (
        <p id={id + '-error'} className="text-xs text-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
