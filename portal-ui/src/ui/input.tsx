import type { ComponentProps } from 'react';
import { cn } from '../cn.js';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'flex min-h-10 w-full rounded-sm border border-border-strong bg-surface px-3 py-2 text-body text-text placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-[invalid=true]:border-status-revoked disabled:opacity-60',
        className,
      )}
      {...props}
    />
  );
}

/** A multi-line Input: the same border, focus ring and invalid state; at least three lines. */
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'flex min-h-24 w-full rounded-sm border border-border-strong bg-surface px-3 py-2 text-body text-text placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-[invalid=true]:border-status-revoked disabled:opacity-60',
        className,
      )}
      {...props}
    />
  );
}
