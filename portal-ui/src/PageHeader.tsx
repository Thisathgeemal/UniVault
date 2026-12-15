import type { ReactNode } from 'react';

export interface PageHeaderProps {
  title: string;
  description?: string;
  /** A short line above the title, e.g. a greeting (already translated); not part of the heading. */
  eyebrow?: string;
  actions?: ReactNode;
}

/** The page's single <h1>, an optional line above it, a description and actions on the right. */
export function PageHeader({ title, description, eyebrow, actions }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        {eyebrow ? (
          <p className="text-body-sm font-medium text-text-muted" data-testid="page-eyebrow">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="text-h1 text-text">{title}</h1>
        {description ? <p className="text-body text-text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
