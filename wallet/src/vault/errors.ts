/** Vault errors: a fixed message per type, no cause, never plaintext, ids or key bytes. */
export class VaultError extends Error {}

/** The wallet is locked (or not set up): nothing may be decrypted or written. */
export class VaultLockedError extends VaultError {
  constructor() {
    super('The vault is locked');
    this.name = 'VaultLockedError';
  }
}

/** One record cannot be read: wrong tag, malformed file, wrong version or content. */
export class VaultRecordUnreadable extends VaultError {
  constructor() {
    super('This vault record cannot be read');
    this.name = 'VaultRecordUnreadable';
  }
}

/** Vault files exist but their key is gone or malformed: the Recovery screen. */
export class VaultKeyMissing extends VaultError {
  constructor() {
    super('The vault key is missing');
    this.name = 'VaultKeyMissing';
  }
}

/**
 * The index on disk is older than the last one saved, or its version and the counter cannot both be
 * right: somebody put an old file back, or the counter is gone. The Recovery screen.
 */
export class VaultRolledBack extends VaultError {
  constructor() {
    super('The vault index does not match its version');
    this.name = 'VaultRolledBack';
  }
}

/** The file system or the secure store failed; may work later. */
export class VaultStoreError extends VaultError {
  constructor() {
    super('The vault storage failed');
    this.name = 'VaultStoreError';
  }
}
