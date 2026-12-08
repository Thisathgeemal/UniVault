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
  /** The seed employee's claims every new holder starts from (synthetic; employee_id is replaced per holder). */
  claims: Record<string, string>;
  loginAs(who: 'officer' | 'admin'): Promise<string>;
  pending(token: string): Promise<string>;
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
  /** The letters of the generated employee ids. */
  prefix?: string;
}): TestClient;
export function printable(text: string): string;
