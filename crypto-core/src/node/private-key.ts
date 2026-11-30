import { createPrivateKey, type KeyObject } from 'node:crypto';

/** An RSA private key for signing; anything else is refused. Not exported from the package. */
export function toPrivateKeyObject(key: KeyObject | string): KeyObject {
  const keyObject = typeof key === 'string' ? createPrivateKey(key) : key;
  if (keyObject.type !== 'private' || keyObject.asymmetricKeyType !== 'rsa') {
    throw new Error('Issuer signing key must be an RSA private key');
  }
  return keyObject;
}
