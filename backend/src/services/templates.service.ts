/**
 * Which verification templates an organisation uses (Decision 040, docs/verification/templates.md). The
 * templates are code (@univault/claims-validation/templates); the database only says which ones an organisation
 * has enabled, and no row means not enabled.
 */
import { CREDENTIAL_TYPES } from '@univault/claims-validation';
import {
  checkTemplate,
  currentTemplates,
  describeTemplate,
  findTemplate,
  VERIFICATION_TEMPLATES,
  type DescribedTemplate,
  type TemplateSchemas,
  type VerificationTemplate,
} from '@univault/claims-validation/templates';
import { and, desc, eq } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  organisations,
  organisationStaff,
  organisationTemplateEvents,
  organisationTemplates,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import type { CredentialSchemas } from './credential-schemas.js';

/** Enabled or disabled, by whom (null = the seed). */
export interface TemplateChange {
  enabled: boolean;
  staffName: string | null;
  at: Date;
}

const HISTORY_LIMIT = 5;

export interface OrganisationTemplate extends DescribedTemplate {
  enabled: boolean;
  /** When it was last enabled or disabled; null = never. */
  updatedAt: Date | null;
  /** The newest changes, newest first (the table keeps all). */
  history: TemplateChange[];
}

export type TemplatesService = ReturnType<typeof createTemplatesService>;

/** Throws when a template asks for something that the schema files do not have: the server does not start. */
export function createTemplatesService(
  db: Db,
  credentialSchemas: CredentialSchemas,
  options: { now: () => Date; templates?: readonly VerificationTemplate[] },
) {
  const all = options.templates ?? VERIFICATION_TEMPLATES;
  const schemas = Object.fromEntries(
    CREDENTIAL_TYPES.map((type) => [
      type,
      {
        ...credentialSchemas.metadata(type),
        claims: credentialSchemas.describe(type).fields.map((field) => field.name),
      },
    ]),
  ) as unknown as TemplateSchemas;
  for (const template of all) {
    const problems = checkTemplate(template, schemas);
    if (problems.length > 0)
      throw new Error(`Template ${template.id} v${template.version}: ${problems.join('; ')}`);
  }

  const known = (templateId: string) => {
    const template = findTemplate(templateId, undefined, all);
    if (!template) throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');
    return template;
  };
  const view = async (
    organisationId: string,
    template: VerificationTemplate,
  ): Promise<OrganisationTemplate> => {
    const [row] = await db
      .select()
      .from(organisationTemplates)
      .where(
        and(
          eq(organisationTemplates.organisationId, organisationId),
          eq(organisationTemplates.templateId, template.id),
        ),
      );
    const history = await db
      .select({
        enabled: organisationTemplateEvents.enabled,
        staffName: organisationStaff.displayName,
        at: organisationTemplateEvents.createdAt,
      })
      .from(organisationTemplateEvents)
      .leftJoin(organisationStaff, eq(organisationStaff.id, organisationTemplateEvents.staffId))
      .where(
        and(
          eq(organisationTemplateEvents.organisationId, organisationId),
          eq(organisationTemplateEvents.templateId, template.id),
        ),
      )
      .orderBy(desc(organisationTemplateEvents.createdAt))
      .limit(HISTORY_LIMIT);
    return {
      ...describeTemplate(template, schemas),
      enabled: row?.enabled ?? false,
      updatedAt: row?.updatedAt ?? null,
      history,
    };
  };

  return {
    /** A template (any version) with the labels of the schema files: for a verification's result. */
    describe: (template: VerificationTemplate): DescribedTemplate =>
      describeTemplate(template, schemas),

    /** Every built-in template (newest version), with whether the staff member's organisation uses it. */
    list: (staff: VerifierSession): Promise<OrganisationTemplate[]> =>
      Promise.all(currentTemplates(all).map((template) => view(staff.organisation.id, template))),

    /** Enables or disables a template for the staff member's own organisation, with its history entry. */
    async setEnabled(
      staff: VerifierSession,
      templateId: string,
      enabled: boolean,
    ): Promise<{ template: OrganisationTemplate; changed: boolean }> {
      const template = known(templateId);
      const organisationId = staff.organisation.id;
      const at = options.now();
      const values = { enabled, updatedBy: staff.id, updatedAt: at };
      // Saying it again is no change (nor is disabling what was never enabled): who decided, and when, stays
      const other = eq(organisationTemplates.enabled, !enabled);
      const changed = await db.transaction(async (tx) => {
        const rows = enabled
          ? await tx
              .insert(organisationTemplates)
              .values({ organisationId, templateId, ...values })
              .onConflictDoUpdate({
                target: [organisationTemplates.organisationId, organisationTemplates.templateId],
                set: values,
                setWhere: other,
              })
              .returning({ id: organisationTemplates.templateId })
          : await tx
              .update(organisationTemplates)
              .set(values)
              .where(
                and(
                  eq(organisationTemplates.organisationId, organisationId),
                  eq(organisationTemplates.templateId, templateId),
                  other,
                ),
              )
              .returning({ id: organisationTemplates.templateId });
        if (rows.length === 0) return false;
        await tx
          .insert(organisationTemplateEvents)
          .values({ organisationId, templateId, enabled, staffId: staff.id, createdAt: at });
        return true;
      });
      return { template: await view(organisationId, template), changed };
    },

    /**
     * THE check before a verification request: the template exists, and the organisation has enabled it (and may
     * still verify). Returns the template to compile, in its newest version.
     */
    async assertTemplateEnabled(
      organisationId: string,
      templateId: string,
    ): Promise<VerificationTemplate> {
      const template = known(templateId);
      const [row] = await db
        .select({ enabled: organisationTemplates.enabled })
        .from(organisationTemplates)
        .innerJoin(organisations, eq(organisations.id, organisationTemplates.organisationId))
        .where(
          and(
            eq(organisationTemplates.organisationId, organisationId),
            eq(organisationTemplates.templateId, templateId),
            eq(organisationTemplates.enabled, true),
            eq(organisations.canVerify, true),
          ),
        );
      if (!row)
        throw new AppError(
          403,
          'TEMPLATE_NOT_ENABLED',
          'This template is not enabled for your organisation',
        );
      return template;
    },
  };
}
