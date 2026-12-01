/**
 * The git commit this bundle is made from, for Settings → About (device test reports name it). Read by app.config.ts on
 * the computer that starts Metro or builds; it never runs on the phone.
 *
 * Nothing secret: a short hash and the commit's date. Without git (an export of the sources, a build server without the
 * repository) both are "unknown"; that never stops a build.
 */
import { execFileSync } from 'node:child_process';

/** Always texts: they travel to the app in the config (`extra.build`). */
export interface CommitInfo {
  /** e.g. "69f7d7b"; "69f7d7b-dirty" when files under version control differ from that commit. */
  commit: string;
  /** The commit's date, YYYY-MM-DD. */
  committedAt: string;
}

export const UNKNOWN = 'unknown';

function git(...args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

export function readCommitInfo(): CommitInfo {
  const hash = git('rev-parse', '--short', 'HEAD');
  if (!hash || !/^[0-9a-f]{4,40}$/.test(hash)) return { commit: UNKNOWN, committedAt: UNKNOWN };
  const date = git('show', '--no-patch', '--format=%cs', 'HEAD');
  // A hash alone would claim that the bundle IS that commit. Files git does not know do not count
  const changed = git('status', '--porcelain', '--untracked-files=no');
  return {
    commit: changed ? `${hash}-dirty` : hash,
    committedAt: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : UNKNOWN,
  };
}
