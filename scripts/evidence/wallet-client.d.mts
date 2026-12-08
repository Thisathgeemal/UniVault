/** Types of wallet-client.mjs for issuer-portal/e2e/status-delivery.spec.ts. */
export interface HeldCredential {
  id: string;
  jwk: object;
  privateKey: unknown;
  /** The SD-JWT as issued (never print it). */
  credential: string;
}
export interface TestConnection {
  ws: WebSocket;
  /** Every message as it arrived. */
  messages: string[];
  /** Message number n (from 1), waiting up to 5 seconds for it. */
  message(n: number): Promise<string>;
}
export interface TestClient {
  /**
   * The seed record's claims every new holder starts from (synthetic; employee_id is replaced per holder). KYC claims
   * also hold an address object and a boolean: read only the text claims through this type.
   */
  claims: Record<string, string>;
  loginAs(who: 'officer' | 'admin'): Promise<string>;
  /** A new holder (the seed's claims with `overrides`) with a pending credential; the credential's id. */
  pending(token: string, overrides?: Record<string, unknown>): Promise<string>;
  collect(credentialId: string, token: string): Promise<HeldCredential>;
  listenTo(list: HeldCredential[]): Promise<TestConnection>;
  pull(ids: string[]): Promise<{ credentialId: string; status: string }[]>;
}
export function createTestClient(options: {
  origin: string;
  password: string;
  seedFile: string;
  issuerId?: string;
  domain?: string;
  keep?: (value: string) => string;
  /** The letters of the generated employee ids (KYC: customer numbers). */
  prefix?: string;
  /** Default EmploymentCredential; KYCCredential makes bank customers. */
  credentialType?: 'EmploymentCredential' | 'KYCCredential';
  /** A particular seed record (`record_id`) instead of the issuer's first one. */
  seedRecordId?: string;
}): TestClient;
export function printable(text: string): string;
