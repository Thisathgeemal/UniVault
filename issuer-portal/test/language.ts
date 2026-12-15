/**
 * Switches the open page to Sinhala, as choosing "සිංහල" in Settings does (that choice itself is
 * tested in settings.test.tsx). The language is reset to English after every test (setup.ts).
 */
import { act } from '@testing-library/react';
import { i18n } from '../src/i18n/index.js';

export async function switchToSinhala(): Promise<void> {
  await act(async () => {
    await i18n.changeLanguage('si');
  });
}
