/**
 * Changes that are about to be told by a toast: the banner leaves them out, so that nothing is told twice.
 * In memory only. After a lock the ones that were not shown are the banner's.
 */
import type { StatusChange } from '../vault/record';

const ids = new Set<string>();

export const announcing = {
  add: (changes: readonly StatusChange[]): void => {
    for (const { id } of changes) ids.add(id);
  },
  has: (id: string): boolean => ids.has(id),
  remove: (id: string): void => void ids.delete(id),
  clear: (): void => ids.clear(),
};

/** What the holder is told about: an expiry is on the card, and was known. */
export const isNews = ({ status }: StatusChange): boolean =>
  status === 'revoked' || status === 'superseded';
