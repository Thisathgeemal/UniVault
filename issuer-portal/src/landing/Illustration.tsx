/**
 * The front page's illustration: two credentials floating in front of a soft glow, as a holder's
 * wallet shows them, with the QR code of an offer and a few sparkles. Original drawing in the
 * design tokens only (no photo, no third-party artwork). Decorative as a whole: the wrapper is ONE
 * image with a spoken description; everything inside is hidden from screen readers.
 */
import { StatusBadge, cn } from '@univault/portal-ui';
import { BriefcaseBusiness, CircleCheck, Fingerprint, ShieldCheck, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const QR_SIZE = 21;

/** A fixed, QR-like pattern (finder squares in three corners): decoration, it encodes nothing. */
function qrCells(): [number, number][] {
  const cells: [number, number][] = [];
  const finder = (x: number, y: number) =>
    x < 7 &&
    y < 7 &&
    (x === 0 || y === 0 || x === 6 || y === 6 || (x > 1 && x < 5 && y > 1 && y < 5));
  for (let y = 0; y < QR_SIZE; y += 1) {
    for (let x = 0; x < QR_SIZE; x += 1) {
      const corner = finder(x, y) || finder(QR_SIZE - 1 - x, y) || finder(x, QR_SIZE - 1 - y);
      const inFinderArea =
        (x < 8 && y < 8) || (x > QR_SIZE - 9 && y < 8) || (x < 8 && y > QR_SIZE - 9);
      const noise = ((x * 7 + y * 13 + x * y * 3) % 5 === 0) !== ((x + y) % 3 === 0);
      if (corner || (!inFinderArea && noise)) cells.push([x, y]);
    }
  }
  return cells;
}
const QR_CELLS = qrCells();

export function QrChip({ label, className }: { label: string; className?: string }) {
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-md bg-surface p-3 text-text shadow-lg ring-1 ring-border',
        className,
      )}
    >
      <svg
        viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`}
        className="h-14 w-14 text-brand"
        aria-hidden="true"
      >
        {QR_CELLS.map(([x, y]) => (
          <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" />
        ))}
      </svg>
      <span className="max-w-24 text-caption font-semibold">{label}</span>
    </div>
  );
}

/** The front credential: an Employment credential, Valid (its real status colours). */
export function EmploymentCard({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        'w-72 rounded-lg bg-surface p-5 text-text shadow-2xl ring-1 ring-border sm:w-80',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-md bg-brand-soft text-accent-text-on-soft">
            <BriefcaseBusiness className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-caption font-semibold uppercase tracking-wide text-text-muted">
            {t('landing.card.employment')}
          </span>
        </div>
        <StatusBadge status="valid" icon={CircleCheck}>
          {t('landing.card.valid')}
        </StatusBadge>
      </div>
      <p className="mt-5 text-h2 text-text">{t('landing.card.holder')}</p>
      <p className="text-body-sm text-text-muted">{t('landing.card.position')}</p>
      <div className="mt-5 flex items-center gap-2 border-t border-border pt-4 text-caption font-semibold text-accent-text">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        {t('landing.card.issuer')}
      </div>
    </div>
  );
}

/** The card behind: a KYC credential sharing one fact ("Over 18"). */
function KycCard({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        'w-64 rounded-lg bg-gradient-to-br from-accent to-tint-violet p-5 text-on-accent shadow-2xl sm:w-72',
        className,
      )}
    >
      <div className="flex items-center justify-between">
        <span className="text-caption font-semibold uppercase tracking-wide">
          {t('landing.card.kyc')}
        </span>
        <Fingerprint className="h-6 w-6" aria-hidden="true" />
      </div>
      <p className="mt-8 inline-flex rounded-pill bg-role-tag-bg px-3 py-1 text-label">
        {t('landing.card.over18')}
      </p>
      <p className="mt-3 text-caption">{t('landing.card.shared')}</p>
    </div>
  );
}

export function CredentialStack() {
  const { t } = useTranslation();
  return (
    <div
      role="img"
      aria-label={t('landing.hero.illustration')}
      className="relative mx-auto h-[24rem] w-full max-w-md sm:h-[27rem]"
    >
      <div aria-hidden="true" className="absolute inset-0">
        {/* the glow and its ring */}
        <div className="absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/30 blur-3xl" />
        <div className="absolute left-1/2 top-1/2 h-[22rem] w-[22rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-on-brand/10" />
        <KycCard className="absolute left-2 top-4 -rotate-6 sm:left-0" />
        <EmploymentCard className="landing-float absolute bottom-24 right-0 rotate-3 sm:bottom-10 sm:right-2" />
        <QrChip label={t('landing.card.scan')} className="absolute bottom-0 left-0 -rotate-2" />
        <Sparkles className="absolute right-10 top-2 h-6 w-6 text-accent-on-brand" />
        <Sparkles className="absolute bottom-2 right-8 h-4 w-4 text-on-brand-muted" />
      </div>
    </div>
  );
}
