/** Small pieces shared by the public pages (front page, access request, sign-in panel). */
import { cn } from '@univault/portal-ui';
import { Certificate } from 'lucide-react';

/** The portal's mark on navy: the certificate icon in an azure tile and the name. */
export function PortalLogo({ label, className }: { label: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-accent text-on-accent">
        <Certificate className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="text-h3 text-on-brand">{label}</span>
    </span>
  );
}
