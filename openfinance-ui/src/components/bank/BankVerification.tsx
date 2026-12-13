import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { SimpleSelect } from '@/components/ui/SimpleSelect';
import type { BankChallenge } from '@/types/bank';

export function BankVerification({
  challenge,
  busy,
  submit,
}: {
  challenge: BankChallenge;
  busy: boolean;
  submit: (answers: string[]) => void;
}) {
  const { t } = useTranslation('bank');
  const id = useId();
  const { kind, prompts } = challenge;
  const prompt = t('verification.' + kind);
  const image =
    kind === 'CAPTCHA' ? prompts[0]?.replace(/^data:image\/(?:png|jpeg|gif);base64,/, '') : null;
  return (
    <form
      autoComplete="off"
      className="max-w-xl space-y-3"
      onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const answers = new FormData(form).getAll('answer').map(String);
        submit(answers);
        form.reset();
      }}
    >
      {kind === 'METHOD' ? (
        <div>
          <label htmlFor={id} className="text-sm block mb-1.5">
            {prompt}
          </label>
          <SimpleSelect name="answer" id={id} required>
            {prompts.map((option, i) => (
              <option value={option} key={i}>
                {option}
              </option>
            ))}
          </SimpleSelect>
        </div>
      ) : kind === 'PHONE' ? (
        <div>
          <p className="text-sm">{prompt}</p>
          <p className="font-mono text-lg my-2">{prompts[0]}</p>
          <input type="hidden" name="answer" value="true" />
        </div>
      ) : kind === 'QUESTIONS' ? (
        prompts.map((label, i) => (
          <Input
            label={label}
            key={i}
            id={id + i}
            type="password"
            name="answer"
            required
            maxLength={1024}
            autoComplete="off"
          />
        ))
      ) : (
        <>
          {image && /^[A-Za-z0-9+/=]+$/.test(image) && (
            <img className="max-w-full" alt={prompt} src={'data:image/png;base64,' + image} />
          )}
          <Input
            label={prompt}
            id={id}
            name="answer"
            type="password"
            required
            maxLength={1024}
            autoComplete="one-time-code"
          />
        </>
      )}
      <Button type="submit" isLoading={busy}>
        {t(kind === 'PHONE' ? 'verification.verified' : 'verification.submit')}
      </Button>
    </form>
  );
}
