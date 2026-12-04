/** The built-in request templates and which ones the organisation uses (backend, docs/api/verifier-api.md). */
import type { ApiClient } from '@univault/portal-core';
import { z } from 'zod';

const textSchema = z.object({ en: z.string(), si: z.string() });
export type TemplateText = z.infer<typeof textSchema>;

const templateSchema = z.object({
  id: z.string(),
  version: z.number(),
  name: textSchema,
  purpose: textSchema,
  credentialTypes: z.array(z.object({ vct: z.string(), name: textSchema })),
  attributes: z.array(
    z.object({
      path: z.array(z.string()),
      label: textSchema,
      required: z.boolean(),
      reason: textSchema,
    }),
  ),
  acceptedIssuers: z.union([z.literal('any'), z.array(z.string())]),
  issuerLabel: textSchema.optional(),
  /** Decision 060: the template's own, stricter status age limit (seconds); absent = the platform's. */
  maxStatusAgeSeconds: z.number().int().positive().optional(),
  // only shown: what is in it is the backend's business
  dcql: z.record(z.string(), z.unknown()),
  enabled: z.boolean(),
  // newest first; no name = set up by UniVault
  history: z.array(
    z.object({ enabled: z.boolean(), staffName: z.string().nullable(), at: z.string() }),
  ),
});
export type RequestTemplate = z.infer<typeof templateSchema>;

export const TEMPLATES_QUERY_KEY = ['verifier', 'templates'] as const;

export async function fetchTemplates(
  api: ApiClient,
  signal: AbortSignal,
): Promise<RequestTemplate[]> {
  const body = await api.request<unknown>('/verifier/templates', { signal });
  return z.object({ templates: z.array(templateSchema) }).parse(body).templates;
}

export async function setTemplateEnabled(
  api: ApiClient,
  id: string,
  enabled: boolean,
): Promise<RequestTemplate> {
  const body = await api.request<unknown>(`/verifier/templates/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { enabled },
  });
  return z.object({ template: templateSchema }).parse(body).template;
}

/** vct → name, from the templates (each lists the types that answer it, with the schema's names). */
export function credentialTypeNames(templates: readonly RequestTemplate[]) {
  return new Map(
    templates.flatMap((template) => template.credentialTypes.map(({ vct, name }) => [vct, name])),
  );
}
