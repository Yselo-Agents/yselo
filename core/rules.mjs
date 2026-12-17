const SIG_PATH = 'Hybrid signature: keep the classical scheme and add ML-DSA-65 (FIPS 204). Use SLH-DSA (FIPS 205) for long-lived roots.';
const KEX_PATH = 'Hybrid key agreement: X25519MLKEM768 (ML-KEM-768, FIPS 203). Traffic recorded today can be decrypted later, so this goes first.';
const JWT_PATH = 'Add an ML-DSA JOSE algorithm next to the classical one (draft-ietf-cose-dilithium) and keep an explicit alg allow-list.';
const EVM_PATH = 'No drop-in post-quantum path on EVM yet. Put signing behind an interface, prefer smart-account validation (ERC-4337 / EIP-7702) that can swap schemes, and rotate keys whose public key is already onchain.';
const BLS_PATH = 'Protocol-level: pairing-based BLS has no standard post-quantum replacement with the same aggregation. Ethereum research proposes hash-based signatures for consensus; keep key handling behind an interface so the scheme can change.';
const CERT_PATH = 'Plan ML-DSA or composite certificates; Chrome stops trusting ECDSA P-256 CA keys from 2027-03-15.';

export const FAMILIES = {
  kex: 'Key exchange',
  sig: 'Signatures',
  jwt: 'JWT / JOSE',
  evm: 'Web3 signing',
  cert: 'Certificates',
  pq: 'Post-quantum',
};

export const SEVERITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 };

export const RULES = [
  { id: 'kex-ecdh', family: 'kex', title: 'ECDH / X25519 key agreement', severity: 'critical', path: KEX_PATH,
    re: /\bcreateECDH\s*\(|\bdiffieHellman\s*\(|name\s*:\s*['"`](?:ECDH|X25519)['"`]|\bx25519\.getSharedSecret\b|\bscalarMult\s*\(|nacl\.box\b/g },
  { id: 'kex-rsa', family: 'kex', title: 'RSA encryption (key transport)', severity: 'critical', path: KEX_PATH,
    re: /\bpublicEncrypt\s*\(|['"`]RSA-OAEP(?:-256)?['"`]|\bRSA_PKCS1_OAEP_PADDING\b/g },
  { id: 'sig-node', family: 'sig', title: 'Node crypto sign / verify', severity: 'high', path: SIG_PATH,
    re: /\bcreateSign\s*\(|\bcreateVerify\s*\(|\bcrypto\.(?:sign|verify)\s*\(/g },
  { id: 'sig-keygen', family: 'sig', title: 'Classical key generation (RSA / EC / Ed25519)', severity: 'high', path: SIG_PATH,
    re: /generateKeyPair(?:Sync)?\s*\(\s*['"`](?:rsa|rsa-pss|ec|ed25519|ed448|dsa|x25519|x448)['"`]/g },
  { id: 'sig-webcrypto', family: 'sig', title: 'WebCrypto ECDSA / RSA / Ed25519', severity: 'high', path: SIG_PATH,
    re: /name\s*:\s*['"`](?:ECDSA|RSASSA-PKCS1-v1_5|RSA-PSS|Ed25519)['"`]/g },
  { id: 'sig-curves', family: 'sig', title: 'Elliptic-curve library (secp256k1 / P-256 / Ed25519)', severity: 'high', path: SIG_PATH,
    re: /@noble\/curves\/(?:secp256k1|p256|p384|p521|ed25519|ed448|nist)|new\s+(?:EC|elliptic\.ec|ec)\s*\(\s*['"`](?:secp256k1|p256|p384|p521|ed25519|curve25519)['"`]|\bsecp256k1\.sign\s*\(|\bed25519\.sign\s*\(|nacl\.sign\b/g },
  { id: 'sig-go-py', family: 'sig', title: 'Go / Python ECDSA, RSA and Ed25519 signing', severity: 'high', path: SIG_PATH,
    re: /\becdsa\.(?:Sign|SignASN1|GenerateKey|Verify|VerifyASN1)\s*\(|\brsa\.(?:SignPKCS1v15|SignPSS|GenerateKey|VerifyPKCS1v15|VerifyPSS|generate_private_key)\s*\(|\bed25519\.(?:Sign|GenerateKey|Verify)\s*\(|\bec\.(?:ECDSA|generate_private_key)\s*\(|\bEd25519PrivateKey\.generate\s*\(|\bSigningKey\.generate\s*\(|\bcrypto\.Sign\s*\(|\bsecp256k1\.Sign\s*\(/g },
  { id: 'kex-go-py', family: 'kex', title: 'Go / Python ECDH, X25519 and RSA-OAEP', severity: 'critical', path: KEX_PATH,
    re: /\becdh\.(?:P256|P384|P521|X25519)\s*\(\s*\)|\brsa\.EncryptOAEP\s*\(|\bX25519PrivateKey\.generate\s*\(|\bec\.ECDH\s*\(|\bpadding\.OAEP\s*\(/g },
  { id: 'sig-rust', family: 'sig', title: 'Rust ECDSA, Ed25519 and RSA crates', severity: 'high', path: SIG_PATH,
    re: /\bed25519_dalek::|\b(?:k256|p256|p384)::ecdsa\b|\bsecp256k1::(?:Secp256k1|SecretKey|ecdsa|Message)\b|\blibsecp256k1::|\brsa::(?:RsaPrivateKey|Pkcs1v15Sign|pss|pkcs1v15)\b|\bring::signature\b|\bsolana_(?:sdk::signature|signer|keypair)\b/g },
  { id: 'kex-rust', family: 'kex', title: 'Rust X25519 and ECDH crates', severity: 'critical', path: KEX_PATH,
    re: /\bx25519_dalek::|\bring::agreement\b|\b(?:k256|p256|p384)::ecdh\b/g },
  { id: 'sig-bls', family: 'sig', title: 'BLS12-381 signatures and pairings', severity: 'high', path: BLS_PATH,
    re: /@noble\/curves\/bls12-381|\bbls12_?381\b|\bBLS12-381\b|\bblst::|\bblst\.(?:SecretKey|PublicKey|Signature|P1|P2)\b|\bbls\.(?:Sign|Verify|AggregateVerify|FastAggregateVerify|SecretKeyFromBytes|PublicKeyFromBytes|SignatureFromBytes|AggregateSignatures|NewAggregatePubkey|RandKey)\s*\(|\buse\s+bls::|\bbls::(?:SecretKey|PublicKey|Signature|AggregateSignature|Keypair)\b/gi },
  { id: 'jwt-ec', family: 'jwt', title: 'JWT ECDSA (ES256 / ES256K / ES384 / ES512)', severity: 'medium', path: JWT_PATH,
    re: /['"`](?:ES256K?|ES384|ES512)['"`]/g },
  { id: 'jwt-rsa', family: 'jwt', title: 'JWT RSA (RS* / PS*)', severity: 'medium', path: JWT_PATH,
    re: /['"`](?:RS256|RS384|RS512|PS256|PS384|PS512)['"`]/g },
  { id: 'jwt-eddsa', family: 'jwt', title: 'JWT EdDSA', severity: 'medium', path: JWT_PATH,
    re: /['"`](?:EdDSA|Ed25519)['"`]\s*[,:)\]]/g },
  { id: 'evm-ecrecover', family: 'evm', title: 'ecrecover / signature recovery', severity: 'high', path: EVM_PATH,
    re: /\becrecover\s*\(|\brecoverAddress\s*\(|\brecoverMessageAddress\s*\(|\brecoverTypedDataAddress\s*\(|\brecoverPublicKey\s*\(|\brecover_signer(?:_unchecked)?\s*\(|\bcrypto\.(?:Ecrecover|SigToPub)\s*\(/g },
  { id: 'evm-712', family: 'evm', title: 'EIP-712 typed-data signing', severity: 'high', path: EVM_PATH,
    re: /\beth_signTypedData(?:_v[34])?\b|\b_?signTypedData\s*\(|['"`]EIP712Domain['"`]/g },
  { id: 'evm-permit', family: 'evm', title: 'Permit / gasless approval signatures', severity: 'high', path: EVM_PATH,
    re: /\bPERMIT_TYPEHASH\b|\bsignPermit\s*\(|\bPermit2\b|function\s+permit\s*\(/g },
  { id: 'evm-sign', family: 'evm', title: 'Wallet message / transaction signing', severity: 'high', path: EVM_PATH,
    re: /\bsignMessage\s*\(|\bsignTransaction\s*\(|\bpersonal_sign\b/g },
  { id: 'cert-curve', family: 'cert', title: 'P-256 / P-384 certificates and keys', severity: 'medium', path: CERT_PATH,
    re: /['"`](?:prime256v1|secp384r1|P-256|P-384|P-521)['"`]|\bnew\s+X509Certificate\s*\(/g },

  { id: 'pq-mldsa', family: 'pq', title: 'ML-DSA (FIPS 204)', severity: 'pq', path: '',
    re: /\bml_?dsa(?:44|65|87)\b|ML-DSA-(?:44|65|87)|\bmlDsa(?:44|65|87)?\b|\bdilithium[235]?\b/gi },
  { id: 'pq-slhdsa', family: 'pq', title: 'SLH-DSA (FIPS 205)', severity: 'pq', path: '',
    re: /\bslh_?dsa\b|SLH-DSA|\bslhDsa\w*|\bsphincs\b/gi },
  { id: 'pq-mlkem', family: 'pq', title: 'ML-KEM (FIPS 203) / hybrid KEM', severity: 'pq', path: '',
    re: /\bml_?kem(?:512|768|1024)(?:_?(?:x25519|p256|p384))?\b|\bx_?wing\b|ML-KEM-(?:512|768|1024)|\bmlKem(?:512|768|1024)?\b|X25519MLKEM768|\bkyber(?:512|768|1024)?\b/gi },
  { id: 'pq-falcon', family: 'pq', title: 'Falcon / FN-DSA', severity: 'pq', path: '',
    re: /\bfalcon(?:512|1024)\b|\bFN-DSA\b/gi },
  { id: 'pq-lib', family: 'pq', title: 'Post-quantum library import', severity: 'pq', path: '',
    re: /@noble\/post-quantum|\bliboqs\b|\boqs-provider\b|\bpqcrypto\b/g },
];

export const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));

const CODE_EXT = /\.(?:m?js|cjs|jsx|ts|tsx|mts|cts|sol|py|go|rs)$/i;
const SKIP_DIR = /(?:^|\/)(?:node_modules|test|tests|__tests__|spec|specs|example|examples|docs?|bench|benchmarks?|fixtures?|vendor|coverage|\.git|\.github)\//i;
const SKIP_FILE = /\.d\.[mc]?ts$|\.map$|\.test\.|\.spec\./i;

export function isScannable(path, size, maxSize = 1_500_000) {
  return CODE_EXT.test(path) && !SKIP_DIR.test(path) && !SKIP_FILE.test(path) && size > 0 && size <= maxSize;
}
