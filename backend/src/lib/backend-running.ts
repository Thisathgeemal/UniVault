/**
 * Whether a backend answers on this port (any HTTP answer counts); 1.5 s at most. The CLIs that must not run next to a
 * backend use it: PGlite is single-process, and some (keys:rotate-data-key) would race with it.
 */
export async function backendIsRunning(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}
