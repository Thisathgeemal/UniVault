/**
 * Pull-to-refresh asks the issuers for the current statuses here. NOTHING YET: the status task fills it
 * in (GET /status/:credentialId, stored in the vault's index). Until then a refresh re-reads the vault.
 */
export async function refreshStatuses(): Promise<void> {}
