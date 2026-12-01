/** Photograph in the holder form: choose a JPEG or PNG, see the reduced photo, remove it. */
import { dataUriKilobytes } from '@univault/claims-validation';
import { Button, Input, type FormControlProps } from '@univault/portal-ui';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PORTRAIT_ACCEPT,
  PortraitError,
  portraitFromFile,
  portraitKilobytes,
  type PortraitProblem,
} from './portrait.js';

export interface PortraitFieldProps {
  control: FormControlProps;
  /** The data URI, or '' without a photo. */
  value: string;
  /** The schema's maxLength. */
  maxLength: number;
  onChange: (value: string) => void;
  /** While a photo is being reduced the form must not be sent. */
  onBusy: (busy: boolean) => void;
}

export function PortraitField({ control, value, maxLength, onChange, onBusy }: PortraitFieldProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<PortraitProblem | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Only the latest choice counts; none after the form was left. */
  const choice = useRef(0);
  useEffect(
    () => () => {
      choice.current += 1;
    },
    [],
  );

  const working = (now: boolean) => {
    setBusy(now);
    onBusy(now);
  };

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // the same file can be chosen again
    if (!file) return;
    choice.current += 1;
    const mine = choice.current;
    setProblem(null);
    working(true);
    try {
      const photo = await portraitFromFile(file, maxLength);
      if (mine === choice.current) onChange(photo);
    } catch (error) {
      if (mine === choice.current) {
        setProblem(error instanceof PortraitError ? error.problem : 'unreadable');
      }
    }
    if (mine === choice.current) working(false);
  };

  const remove = () => {
    choice.current += 1;
    setProblem(null);
    working(false);
    onChange('');
    input.current?.focus(); // the button that was pressed is gone
  };

  const problemId = `${control.id}-problem`;
  const describedBy =
    [control['aria-describedby'], problem ? problemId : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className="flex flex-col items-start gap-3">
      <Input
        {...control}
        ref={input}
        type="file"
        accept={PORTRAIT_ACCEPT}
        aria-invalid={control['aria-invalid'] ?? (problem ? true : undefined)}
        aria-describedby={describedBy}
        aria-busy={busy || undefined}
        onChange={(event) => void choose(event)}
      />
      {problem ? (
        <p id={problemId} role="alert" className="text-body-sm font-medium text-status-revoked">
          {t(`holders.photo.problems.${problem}`, { kilobytes: dataUriKilobytes(maxLength) })}
        </p>
      ) : null}
      <p role="status" className="text-body-sm text-text-muted">
        {busy
          ? t('holders.photo.working')
          : value
            ? t('holders.photo.ready', { kilobytes: portraitKilobytes(value) })
            : t('holders.photo.none')}
      </p>
      {value ? (
        <>
          <img
            src={value}
            alt={t('holders.photo.previewAlt')}
            className="max-h-48 max-w-48 rounded-md border border-border"
          />
          <Button type="button" variant="secondary" size="sm" onClick={remove}>
            {t('holders.photo.remove')}
          </Button>
        </>
      ) : null}
    </div>
  );
}
