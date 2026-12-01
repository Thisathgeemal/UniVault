/** The enabled templates as a radio group of cards: name, purpose and what is asked for. */
import { Badge, cn } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import type { RequestTemplate, TemplateText } from '../api/templates.js';

export function TemplateChoice({
  templates,
  selected,
  onSelect,
}: {
  templates: RequestTemplate[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const text = (value: TemplateText) => (i18n.language === 'si' ? value.si : value.en);
  return (
    <fieldset className="w-full">
      <legend className="mb-3 text-h3">{t('verify.choose')}</legend>
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {templates.map((template) => (
          <div
            key={template.id}
            className={cn(
              'relative flex gap-3 rounded-md border p-4 has-focus-visible:ring-2 has-focus-visible:ring-focus-ring',
              selected === template.id
                ? 'border-brand bg-brand-soft'
                : 'border-border bg-surface hover:bg-surface-sunken',
            )}
          >
            <input
              type="radio"
              id={`template-${template.id}`}
              aria-describedby={`purpose-${template.id}`}
              name="template"
              className="mt-1 h-4 w-4 shrink-0 accent-accent"
              checked={selected === template.id}
              onChange={() => onSelect(template.id)}
            />
            <div className="flex flex-col gap-2">
              {/* the label covers the whole card */}
              <label
                htmlFor={`template-${template.id}`}
                className="cursor-pointer text-h3 after:absolute after:inset-0"
              >
                {text(template.name)}
              </label>
              <p id={`purpose-${template.id}`} className="text-body-sm text-text-muted">
                {text(template.purpose)}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {template.attributes.map((attribute) => (
                  <Badge key={attribute.path.join('.')} variant="outline" className="bg-surface">
                    {text(attribute.label)}
                    {attribute.required ? null : ` (${t('templates.optional')})`}
                  </Badge>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
