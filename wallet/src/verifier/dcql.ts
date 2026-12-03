/**
 * What a verification request asks for (DCQL, OpenID4VP 1.0 section 6), and which credentials answer it. Pure.
 *
 * Strict: whatever this wallet does not support is refused as a whole, never left out silently, because the holder
 * must see everything that is asked for. Unknown properties are ignored (section 6). Supported: `dc+sd-jwt`
 * credentials of UniVault's types, claims at the top level (a claim is disclosed as a whole), `claim_sets`. Not
 * supported: `credential_sets`, `trusted_authorities` and `values` (which would tell the verifier something about a
 * claim that was not shared, section 15.4.1).
 *
 * claim_sets (Decision 047, mobile-wallet.md §31.1): required = the claims in EVERY set, optional = the others. The
 * holder turns optional claims on one by one, so every choice must be a listed set: only claim_sets that list EVERY
 * combination of the optional claims (each with all required ones, each once, in any order) are supported, as
 * UniVault's templates make them (toDcqlQuery()). Others (alternatives such as "a and b, or c") are refused as a whole
 * with their own check code, `dcql-claim-sets-unsupported`, never answered with a set the holder did not choose.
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

/** Why a query is not supported: the DCQL as a whole, or only its claim_sets. */
export type DcqlProblem = 'dcql-unsupported' | 'dcql-claim-sets-unsupported';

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

/** A set as a comparable key (order does not matter). */
const keyOf = (set: readonly string[]) => JSON.stringify([...set].sort());

/**
 * Whether the sets are exactly every combination of the optional claims with all the required ones, each once: then
 * any choice of optional claims is a listed set. Every set holds all required claims (that is how they were found) and
 * nothing but required and optional claims; so 2^n DIFFERENT sets without a repeated claim are all n-combinations.
 */
function everyCombination(sets: readonly (readonly string[])[], optional: readonly string[]) {
  return (
    sets.every(unique) &&
    sets.length === 2 ** optional.length &&
    new Set(sets.map(keyOf)).size === sets.length
  );
}

function readCredential(query: z.infer<typeof credentialSchema>): CredentialQuery | DcqlProblem {
  const claims = query.claims ?? [];
  const names = claims.map(({ path }) => path[0]);
  const ids = claims.flatMap((claim) => (claim.id === undefined ? [] : [claim.id]));
  if (!unique(names) || !unique(ids)) return 'dcql-unsupported'; // sections 6.1 and 6.3
  let sets: string[][] = [names];
  if (query.claim_sets) {
    // section 6.3: every claim needs an id then, and a set names claims of the query
    if (ids.length !== claims.length) return 'dcql-claim-sets-unsupported';
    const nameOf = new Map(claims.map((claim) => [claim.id!, claim.path[0]]));
    if (!query.claim_sets.flat().every((claimId) => nameOf.has(claimId)))
      return 'dcql-claim-sets-unsupported';
    sets = query.claim_sets.map((set) => set.map((claimId) => nameOf.get(claimId)!));
    const required = names.filter((name) => sets.every((set) => set.includes(name)));
    const optional = names.filter(
      (name) => !required.includes(name) && sets.some((set) => set.includes(name)),
    );
    if (!everyCombination(sets, optional)) return 'dcql-claim-sets-unsupported';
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

/** The queries of a request, or why it is not supported. */
export function readDcql(
  value: unknown,
): { ok: true; queries: CredentialQuery[] } | { ok: false; problem: DcqlProblem } {
  const parsed = querySchema.safeParse(value);
  if (!parsed.success) return { ok: false, problem: 'dcql-unsupported' };
  const read = parsed.data.credentials.map(readCredential);
  const problem = read.find((query): query is DcqlProblem => typeof query === 'string');
  if (problem) return { ok: false, problem };
  const queries = read as CredentialQuery[];
  return unique(queries.map((query) => query.id))
    ? { ok: true, queries }
    : { ok: false, problem: 'dcql-unsupported' };
}

/** The queries of a request, all of which have to be answered (section 6.4.2); null = not supported. */
export function parseDcql(value: unknown): CredentialQuery[] | null {
  const read = readDcql(value);
  return read.ok ? read.queries : null;
}

/** The names of the required claims of a query (in every set). */
export const requiredClaims = (query: CredentialQuery): string[] =>
  query.claims.filter(({ required }) => required).map(({ name }) => name);

/** The names of the optional claims of a query (in some sets only). */
export const optionalClaims = (query: CredentialQuery): string[] =>
  query.claims.filter(({ required }) => !required).map(({ name }) => name);

/** Whether these claims are exactly one of the query's sets (order does not matter). */
export const isClaimSet = (query: CredentialQuery, names: readonly string[]): boolean =>
  unique(names) && query.sets.some((set) => keyOf(set) === keyOf(names));

/**
 * Whether a credential with these claims answers a query: its type, and every REQUIRED claim; optional ones may be
 * missing (every combination is a listed set, see above). Local: no network.
 */
export const answers = (
  query: CredentialQuery,
  credential: { vct: unknown; claims: ReadonlySet<string> },
): boolean =>
  typeof credential.vct === 'string' &&
  query.vcts.includes(credential.vct) &&
  requiredClaims(query).every((name) => credential.claims.has(name));
