import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge that knows the design system's type steps (`text-display` … `text-mono`, from
 * tokens.ts `typeScale`) are font sizes. Without this it takes them for colours, so
 * `cn('text-label', 'text-brand')` silently dropped `text-label`.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        { text: ['display', 'h1', 'h2', 'h3', 'body', 'body-sm', 'label', 'caption', 'mono'] },
      ],
    },
  },
});

/** Joins class names and resolves conflicting Tailwind utilities (shadcn/ui convention). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
