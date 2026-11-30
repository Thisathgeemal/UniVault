/**
 * "The status of this credential changed" inside the server (Decision 034). The credentials service
 * publishes after its transaction committed; the WebSocket channel subscribes.
 *
 * The interface is what a broker (Redis, PostgreSQL LISTEN/NOTIFY) would implement when there are
 * several server processes; this implementation reaches the connections of this process only. There
 * is no queue and no history: whoever is not subscribed now relies on the signed status pull.
 */
export interface StatusEventPublisher {
  /**
   * Call it only after the change was COMMITTED. Must not throw and must not wait: the change is done,
   * whether or not anybody is told.
   */
  publish(credentialId: string): void;
}

export type StatusEventListener = (credentialId: string) => void;

export interface StatusEvents extends StatusEventPublisher {
  /** Calls the listener for every change of this credential until the returned function is called. */
  subscribe(credentialId: string, listener: StatusEventListener): () => void;
}

export function createInProcessStatusEvents(): StatusEvents {
  const listeners = new Map<string, Set<StatusEventListener>>();
  return {
    publish(credentialId) {
      for (const listener of [...(listeners.get(credentialId) ?? [])]) {
        try {
          listener(credentialId);
        } catch {
          // one connection's problem is not the publisher's, nor the other connections'
        }
      }
    },
    subscribe(credentialId, listener) {
      const set = listeners.get(credentialId) ?? new Set();
      listeners.set(credentialId, set.add(listener));
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(credentialId) === set) listeners.delete(credentialId);
      };
    },
  };
}
