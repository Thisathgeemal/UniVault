import { useId, type ReactNode } from 'react';
import { cn } from './cn.js';
import { ChevronDown } from './icons.js';

export interface LanguageOption {
  /** The language code ("en", "si"). */
  value: string;
  /** The language's own name ("English", "සිංහල"), shown in that language. */
  label: string;
}

export interface LanguageSelectProps {
  /** The accessible name ("Language"), visually hidden. */
  label: string;
  value: string;
  options: readonly LanguageOption[];
  onChange: (value: string) => void;
  /** Decorative icon before the name (e.g. a globe), aria-hidden. */
  icon?: ReactNode;
  /** Outlined in on-brand-muted on navy (on-brand text and focus ring); otherwise outlined on surface. */
  onBrand?: boolean;
  className?: string;
}

/**
 * The language choice as a pill (Decision 094): a native <select> (keyboard, screen readers and the phone's own
 * picker as usual) with a hidden label, an optional icon and a chevron. Every option carries its own `lang`, so
 * "සිංහල" is spoken and drawn as Sinhala in an English page. App-agnostic: labels come from the app.
 */
export function LanguageSelect({
  label,
  value,
  options,
  onChange,
  icon,
  onBrand = false,
  className,
}: LanguageSelectProps) {
  const id = useId();
  const iconTone = onBrand ? 'text-on-brand' : 'text-text-muted';
  return (
    <div className={cn('relative w-fit', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {icon ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-3 top-1/2 flex h-4 w-4 -translate-y-1/2',
            iconTone,
          )}
        >
          {icon}
        </span>
      ) : null}
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'min-h-10 cursor-pointer appearance-none rounded-pill border pr-9 text-label font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2',
          icon ? 'pl-9' : 'pl-4',
          onBrand
            ? 'border-on-brand-muted bg-transparent text-on-brand hover:bg-brand-hover focus-visible:ring-focus-ring-on-brand'
            : 'border-border-strong bg-surface text-text hover:bg-surface-sunken focus-visible:ring-focus-ring',
        )}
      >
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
            lang={option.value}
            className="bg-surface text-text"
          >
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        className={cn(
          'pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2',
          iconTone,
        )}
      />
    </div>
  );
}
