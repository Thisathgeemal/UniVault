/** The server's clock for countdowns: a wrong PC clock must not show a QR code that the server has already expired. */

/**
 * The difference between the server's clock and this browser's (ms; add it to Date.now()).
 * The server time is compared with the middle of the request, so network delay counts half.
 */
export function measureClockOffset(serverTime: string, sentAt: number, receivedAt: number): number {
  return Date.parse(serverTime) - (sentAt + receivedAt) / 2;
}

/** A value from the server and the clock offset measured with it. */
export interface Timed<T> {
  value: T;
  offsetMs: number;
}

/** Runs a call whose answer has a `serverTime`, and measures the offset with it. */
export async function timed<T extends { serverTime: string }>(
  call: () => Promise<T>,
): Promise<Timed<T>> {
  const sentAt = Date.now();
  const value = await call();
  return { value, offsetMs: measureClockOffset(value.serverTime, sentAt, Date.now()) };
}
