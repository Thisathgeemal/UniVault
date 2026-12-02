/**
 * What a verification request asks for (DCQL, OpenID4VP 1.0 section 6), and which credentials answer it. Pure.
 *
 * Strict: whatever this wallet does not support is refused as a whole, never left out silently, because the holder
 * must see everything that is asked for. Unknown properties are ignored (section 6). Supported: `dc+sd-jwt`
 * credentials of UniVault's types, claims at the top level (a claim is disclosed as a whole), `claim_sets`. Not
 * supported: `credential_sets`, `trusted_authorities` and `values` (which would tell the verifier something about a
 * claim that was not shared, section 15.4.1).
 */
import { z } from 'zod';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../credentials/types';

const MAX_QUERIES = 5;
const MAX_CLAIMS = 30;
const MAX_SETS = 16;

export interface RequestedClaim {
  /** The claim's name in the credential. */
  name: string;
  /** In every combination that answers the request. */
  required: boolean;
}

export interface CredentialQuery {
  id: string;
  /** One of these answers it. */
  vcts: readonly string[];
  types: readonly CredentialTypeKey[];
  /** In the order of the request. */
  claims: readonly RequestedClaim[];
  /** Combinations of claim names, the verifier's preferred one first (section 6.4.1). */
  sets: readonly (readonly string[])[];
}

/** The wallet's type of a vct of UniVault's, or null. */
export const typeOfVct = (vct: string): CredentialTypeKey | null =>
  CREDENTIAL_TYPES.find((type) => vct === `urn:univault:vct:${type}:1`) ?? null;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const absent = z.undefined().optional();

const claimSchema = z.object({
  id: id.optional(),
  path: z.tuple([z.string().min(1).max(100)]),
  values: absent,
});
const credentialSchema = z.object({
  id,
  format: z.literal('dc+sd-jwt'),
  multiple: z.boolean().optional(),
  meta: z.object({
    vct_values: z.array(z.string().refine((vct) => typeOfVct(vct) !== null)).min(1),
  }),
  trusted_authorities: absent,
  require_cryptographic_holder_binding: z.boolean().optional(),
  claims: z.array(claimSchema).min(1).max(MAX_CLAIMS).optional(),
  claim_sets: z.array(z.array(id).min(1)).min(1).max(MAX_SETS).optional(),
});
const querySchema = z.object({
  credentials: z.array(credentialSchema).min(1).max(MAX_QUERIES),
  credential_sets: absent,
});

const unique = (values: readonly unknown[]) => new Set(values).size === values.length;

function readCredential(query: z.infer<typeof credentialSchema>): CredentialQuery | null {
  const claims = query.claims ?? [];
  const names = claims.map(({ path }) => path[0]);
  const ids = claims.flatMap((claim) => (claim.id === undefined ? [] : [claim.id]));
  if (!unique(names) || !unique(ids)) return null; // sections 6.1 and 6.3
  let sets: string[][] = [names];
  if (query.claim_sets) {
    if (ids.length !== claims.length) return null; // section 6.3: every claim needs an id then
    const nameOf = new Map(claims.map((claim) => [claim.id!, claim.path[0]]));
    if (!query.claim_sets.flat().every((claimId) => nameOf.has(claimId))) return null;
    sets = query.claim_sets.map((set) => set.map((claimId) => nameOf.get(claimId)!));
  }
  return {
    id: query.id,
    vcts: query.meta.vct_values,
    types: [...new Set(query.meta.vct_values.map((vct) => typeOfVct(vct)!))],
    // a claim in no combination is not asked for
    claims: names
      .filter((name) => sets.some((set) => set.includes(name)))
      .map((name) => ({ name, required: sets.every((set) => set.includes(name)) })),
    sets,
  };
}

/** The queries of a request, all of which have to be answered (section 6.4.2); null = not supported. */
export function parseDcql(value: unknown): CredentialQuery[] | null {
  const parsed = querySchema.safeParse(value);
  if (!parsed.success) return null;
  const queries = parsed.data.credentials.map(readCredential);
  if (queries.some((query) => query === null)) return null;
  const read = queries as CredentialQuery[];
  return unique(read.map((query) => query.id)) ? read : null;
}

/** Whether a credential with these claims answers a query. */
export const answers = (
  query: CredentialQuery,
  credential: { vct: unknown; claims: ReadonlySet<string> },
): boolean =>
  typeof credential.vct === 'string' &&
  query.vcts.includes(credential.vct) &&
  query.sets.some((set) => set.every((name) => credential.claims.has(name)));
