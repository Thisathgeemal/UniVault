/**
 * Export recovery cases (administrators): a period in Colombo days, then the CSV as a download. The file never holds
 * claims, references or holder data (backend rule, docs/api/recovery-cases-api.md).
 */
import { Alert, Button, Dialog, FormField, Input, useToast } from '@univault/portal-ui';
import { apiErrorMessage } from '@univault/portal-core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exportRecoveryCases } from '../api/recovery-cases.js';
import { useAuth } from '../portal.js';
import {
  defaultExportPeriod,
  EXPORT_MAX_DAYS,
  exportFileName,
  exportPeriodProblem,
  saveTextFile,
} from './export.js';

export interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ExportDialog({ open, onClose }: ExportDialogProps) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState(() => defaultExportPeriod(new Date()));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const problem = exportPeriodProblem(period.from, period.to);
  const shown = tried ? problem : null;

  const submit = async () => {
    setTried(true);
    if (problem || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const csv = await exportRecoveryCases(api, period.from, period.to);
      saveTextFile(csv, exportFileName(period.from, period.to));
      toast.show({ message: t('recovery.export.done') });
      onClose();
    } catch (error) {
      setFailure(apiErrorMessage(error, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      title={t('recovery.export.title')}
      description={t('recovery.export.description')}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('recovery.export.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={busy} aria-busy={busy || undefined}>
            {busy ? t('recovery.export.downloading') : t('recovery.export.download')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {failure ? (
          <Alert variant="destructive" role="alert">
            {failure}
          </Alert>
        ) : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField id="recovery-export-from" label={t('recovery.export.from')} required>
            {(control) => (
              <Input
                {...control}
                type="date"
                value={period.from}
                onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))}
              />
            )}
          </FormField>
          <FormField id="recovery-export-to" label={t('recovery.export.to')} required>
            {(control) => (
              <Input
                {...control}
                type="date"
                value={period.to}
                onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))}
              />
            )}
          </FormField>
        </div>
        {shown ? (
          <p role="alert" className="text-body-sm text-status-revoked-text">
            {t(`recovery.export.errors.${shown}`, { max: EXPORT_MAX_DAYS })}
          </p>
        ) : null}
        <p className="text-body-sm text-text-muted">{t('recovery.export.contents')}</p>
      </div>
    </Dialog>
  );
}
