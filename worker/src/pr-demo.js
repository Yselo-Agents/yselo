import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';

export function sessionKey(peerPublicKey) {
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(peerPublicKey);
  return { cipherText, sharedSecret };
}
