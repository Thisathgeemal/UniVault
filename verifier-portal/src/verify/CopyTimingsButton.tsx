/**
 * DEVELOPMENT ONLY (rendered behind an inline `import.meta.env.DEV`): copies the NFR-07 display timings of this page
 * (perf-log.ts) as JSON, read at the moment of the click. Small and quiet on purpose: a tester's tool, not a feature.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { displayTimings, displayTimingsExport } from './perf-log.js';

export function CopyTimingsButton() {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<number | null>(null);
  return (
    <button
      type="button"
      data-testid="copy-timings"
      className="self-start text-caption text-text-muted underline hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      onClick={() => {
        const count = displayTimings().length;
        void navigator.clipboard?.writeText(displayTimingsExport()).then(
          () => setCopied(count),
          () => setCopied(null),
        );
      }}
    >
      {copied === null ? t('verify.perf.copy') : t('verify.perf.copied', { count: copied })}
    </button>
  );
}
