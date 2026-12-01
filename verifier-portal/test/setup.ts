import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { i18n, setupI18n } from '../src/i18n/index.js';
import { resetMockBackend, server } from './mock-backend.js';

// The first render of a file loads the whole page tree (1 s, the default, is too short under parallel load: Issue 31 and
// 36). findBy and waitFor return as soon as they can, so this is only how long a FAILING wait takes.
configure({ asyncUtilTimeout: 4000 });

setupI18n('en');

// Any request without a handler fails the test: nothing may reach a real server
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(async () => {
  cleanup();
  server.resetHandlers();
  resetMockBackend();
  window.sessionStorage.clear();
  window.localStorage.clear();
  await i18n.changeLanguage('en');
});
afterAll(() => server.close());
