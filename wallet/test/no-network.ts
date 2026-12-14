/**
 * The no-network test mode: every way JavaScript can reach the network fails at once and is recorded.
 * test/setup.ts switches it on for the files in NO_NETWORK_TESTS and fails a test in which anything
 * tried (what works offline must not even try). Native requests (fonts, images) cannot be seen in Jest:
 * test/offline.test.tsx checks the source for those.
 */
import { basename } from 'node:path';

/** Unlock (PIN and biometric), list, detail, photo, the History (Decision 090), and what is drawn around them. */
export const NO_NETWORK_TESTS: readonly string[] = [
  'app-lock.test.tsx',
  'biometrics.test.tsx',
  'claim-view.test.ts',
  'credential-detail.test.tsx',
  'credential-list.test.tsx',
  'credential-sections.test.ts',
  'history-record.test.ts',
  'history-ui.test.tsx',
  'history-vault.test.ts',
  'navigation.test.tsx',
  'offline.test.tsx',
  'onboarding.test.tsx',
  'pin-check.test.tsx',
  'routes.test.tsx',
  'vault-ui.test.tsx',
  'vault.test.ts',
];

export const isNoNetworkTest = (path: string | undefined): boolean =>
  path !== undefined && NO_NETWORK_TESTS.includes(basename(path));

let attempts: string[] = [];

/** What tried to use the network since the last call. */
export function takeNetworkAttempts(): string[] {
  const taken = attempts;
  attempts = [];
  return taken;
}

type Globals = {
  fetch: unknown;
  XMLHttpRequest?: unknown;
  WebSocket?: unknown;
  EventSource?: unknown;
};

/** fetch, XMLHttpRequest, WebSocket and EventSource: each fails like a phone in flight mode. */
export function blockNetwork(): () => void {
  const scope = globalThis as unknown as Globals;
  const { fetch, XMLHttpRequest, WebSocket, EventSource } = scope;
  const refuse = (how: string) => {
    attempts.push(how);
    return new TypeError('Network request failed');
  };
  scope.fetch = (input: unknown) => Promise.reject(refuse(`fetch ${String(input)}`));
  const socket = (name: string) =>
    function blocked() {
      throw refuse(name);
    };
  scope.XMLHttpRequest = socket('XMLHttpRequest');
  scope.WebSocket = socket('WebSocket');
  scope.EventSource = socket('EventSource');
  return () => {
    scope.fetch = fetch;
    scope.XMLHttpRequest = XMLHttpRequest;
    scope.WebSocket = WebSocket;
    scope.EventSource = EventSource;
  };
}
