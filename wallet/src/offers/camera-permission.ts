/**
 * What the Scan tab shows for a camera permission (expo-camera):
 *   not read yet                      → loading
 *   never asked                       → explain  (Continue → the system prompt)
 *   refused, the system may ask again → denied   (Try again → the system prompt)
 *   refused for good                  → blocked  (Open settings)
 *   allowed                           → granted  (the scanner)
 */
export type PermissionStep = 'loading' | 'explain' | 'denied' | 'blocked' | 'granted';

export interface PermissionLike {
  granted: boolean;
  status: string;
  canAskAgain: boolean;
}

export function permissionStep(permission: PermissionLike | null): PermissionStep {
  if (!permission) return 'loading';
  if (permission.granted) return 'granted';
  if (permission.status === 'undetermined') return 'explain';
  return permission.canAskAgain ? 'denied' : 'blocked';
}
