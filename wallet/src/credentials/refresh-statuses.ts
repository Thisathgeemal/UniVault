/**
 * Asks the issuers for the current statuses: of every credential (pull-to-refresh) or of one (Check now
 * on its detail screen). NOTHING YET: the status task fills it in (GET /status/:credentialId, stored in
 * the vault's index) and then makes statusChecksAvailable() true.
 */
export async function refreshStatuses(_id?: string): Promise<void> {}

/** False: Check now is disabled, with "Status checks are coming soon". */
export const statusChecksAvailable = (): boolean => false;
