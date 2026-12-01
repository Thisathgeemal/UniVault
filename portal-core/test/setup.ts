import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { i18n, mergeMessages, setupPortalI18n, sharedEn, sharedSi } from '../src/index.js';
import { resetMockBackend, server } from './mock-backend.js';

configure({ asyncUtilTimeout: 4000 });

/** What every portal adds: its name, the role tag and the words of its own pages. */
setupPortalI18n(
  {
    en: mergeMessages(sharedEn, { app: { roleTag: 'Test portal' }, nav: { home: 'Home' } }),
    si: mergeMessages(sharedSi, { app: { roleTag: 'පරීක්ෂණ ද්වාරය' }, nav: { home: 'මුල' } }),
  },
  'en',
);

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
