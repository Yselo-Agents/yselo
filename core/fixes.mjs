// Runnable hybrid migration code per rule family. Each snippet runs as-is and prints its check.
// Every snippet is executed by worker/test/fixcode.check.mjs; keep the trailing check line.

export const FIX_LANGS = { js: 'JavaScript', go: 'Go', py: 'Python', sh: 'OpenSSL' };

const SIG = {
  note: 'Hybrid signature: keep the classical key, add ML-DSA-65, accept only when both verify.',
  js: `// npm i @noble/post-quantum
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { generateKeyPairSync, sign, verify } from 'node:crypto';

// Keep the classical key you already use and add an ML-DSA-65 key next to it.
const classic = generateKeyPairSync('ed25519');
const pq = ml_dsa65.keygen();

export function hybridSign(msg) {
  return { classic: sign(null, msg, classic.privateKey), pq: ml_dsa65.sign(msg, pq.secretKey) };
}

// Valid only when both halves verify.
export function hybridVerify(msg, sig) {
  return verify(null, msg, classic.publicKey, sig.classic) && ml_dsa65.verify(sig.pq, msg, pq.publicKey);
}

const msg = new TextEncoder().encode('release 1.2.0');
console.log(hybridVerify(msg, hybridSign(msg))); // true
`,
  go: `// Go 1.27+: crypto/mldsa is in the standard library.
package main

import (
	"crypto/ed25519"
	"crypto/mldsa"
	"fmt"
)

type HybridSig struct{ Classic, PQ []byte }

func HybridSign(classic ed25519.PrivateKey, pq *mldsa.PrivateKey, msg []byte) (HybridSig, error) {
	s, err := pq.Sign(nil, msg, &mldsa.Options{})
	return HybridSig{ed25519.Sign(classic, msg), s}, err
}

// Valid only when both halves verify.
func HybridVerify(classic ed25519.PublicKey, pq *mldsa.PublicKey, msg []byte, s HybridSig) bool {
	return ed25519.Verify(classic, msg, s.Classic) && mldsa.Verify(pq, msg, s.PQ, nil) == nil
}

func main() {
	classicPub, classic, _ := ed25519.GenerateKey(nil)
	pq, _ := mldsa.GenerateKey(mldsa.MLDSA65())
	msg := []byte("release 1.2.0")
	s, err := HybridSign(classic, pq, msg)
	fmt.Println(err == nil && HybridVerify(classicPub, pq.PublicKey(), msg, s)) // true
}
`,
  py: `# pip install -U cryptography  (ML-DSA ships in recent releases; tested on 51)
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric import ed25519, mldsa

# Keep the classical key you already use and add an ML-DSA-65 key next to it.
classic = ed25519.Ed25519PrivateKey.generate()
pq = mldsa.MLDSA65PrivateKey.generate()


def hybrid_sign(msg: bytes) -> tuple[bytes, bytes]:
    return classic.sign(msg), pq.sign(msg)


def hybrid_verify(msg: bytes, sig: tuple[bytes, bytes]) -> bool:
    """Valid only when both halves verify."""
    try:
        classic.public_key().verify(sig[0], msg)
        pq.public_key().verify(sig[1], msg)
        return True
    except InvalidSignature:
        return False


msg = b"release 1.2.0"
print(hybrid_verify(msg, hybrid_sign(msg)))  # True
`,
};

const KEX = {
  note: 'Hybrid key agreement: ML-KEM-768 + X25519 in one KEM, so a recorded session stays closed if either half holds.',
  js: `// npm i @noble/post-quantum
// X-Wing: ML-KEM-768 + X25519 in one KEM.
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';

// Receiver: publish publicKey, keep secretKey.
const { publicKey, secretKey } = ml_kem768_x25519.keygen();

// Sender: get a fresh 32-byte key and send cipherText.
const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(publicKey);

// Receiver: recover the same key, then use it with AES-256-GCM or ChaCha20-Poly1305.
const received = ml_kem768_x25519.decapsulate(cipherText, secretKey);
console.log(Buffer.compare(sharedSecret, received) === 0); // true
`,
  go: `// Go 1.26+: HPKE (RFC 9180) with the ML-KEM-768 + X25519 hybrid KEM.
// For TLS nothing to write: crypto/tls negotiates X25519MLKEM768 by default since Go 1.24
// as long as Config.CurvePreferences is left empty.
package main

import (
	"crypto/hpke"
	"fmt"
)

func main() {
	// Receiver: publish recipient.PublicKey(), keep recipient.
	recipient, err := hpke.MLKEM768X25519().GenerateKey()
	if err != nil {
		panic(err)
	}
	info := []byte("app v1 key exchange")

	// Sender: encrypt to the receiver's public key.
	ct, err := hpke.Seal(recipient.PublicKey(), hpke.HKDFSHA256(), hpke.AES256GCM(), info, []byte("session key"))
	if err != nil {
		panic(err)
	}

	// Receiver: decrypt.
	pt, err := hpke.Open(recipient, hpke.HKDFSHA256(), hpke.AES256GCM(), info, ct)
	fmt.Println(err == nil && string(pt) == "session key") // true
}
`,
  py: `# pip install -U cryptography  (HPKE with ML-KEM ships in recent releases; tested on 51)
# Same suite as Go crypto/hpke: ML-KEM-768 + X25519, HKDF-SHA256, AES-256-GCM.
from cryptography.hazmat.primitives import hpke
from cryptography.hazmat.primitives.asymmetric import mlkem, x25519

suite = hpke.Suite(hpke.KEM.MLKEM768_X25519, hpke.KDF.HKDF_SHA256, hpke.AEAD.AES_256_GCM)

# Receiver: publish public_key, keep private_key.
private_key = hpke.MLKEM768X25519PrivateKey(
    mlkem.MLKEM768PrivateKey.generate(), x25519.X25519PrivateKey.generate()
)
public_key = private_key.public_key()
info = b"app v1 key exchange"

# Sender: encrypt to the receiver's public key. Receiver: decrypt.
ct = suite.encrypt(b"session key", public_key, info=info)
print(suite.decrypt(ct, private_key, info=info) == b"session key")  # True
`,
};

const JWT = {
  note: 'Issue ML-DSA-65 tokens and pin the algorithm list. During the switch, verify against a key set that holds both the old and the ML-DSA key, then drop the old one.',
  js: `// npm i jose  (6.3+, on a runtime with ML-DSA in WebCrypto; tested on Node 24.18)
import { SignJWT, jwtVerify, generateKeyPair } from 'jose';

const { privateKey, publicKey } = await generateKeyPair('ML-DSA-65');

const token = await new SignJWT({ sub: 'user-42' })
  .setProtectedHeader({ alg: 'ML-DSA-65' })
  .setIssuedAt()
  .setExpirationTime('15m')
  .sign(privateKey);

// Pin the algorithms: the token header never chooses them.
const { payload } = await jwtVerify(token, publicKey, { algorithms: ['ML-DSA-65'] });
console.log(payload.sub === 'user-42'); // true
`,
  go: `// Go 1.27+: compact JWS with alg ML-DSA-65 on crypto/mldsa, no dependencies.
package main

import (
	"crypto/mldsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

var b64 = base64.RawURLEncoding

const header = \`{"alg":"ML-DSA-65","typ":"JWT"}\`

func Sign(sk *mldsa.PrivateKey, claims any) (string, error) {
	body, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	input := b64.EncodeToString([]byte(header)) + "." + b64.EncodeToString(body)
	sig, err := sk.Sign(nil, []byte(input), &mldsa.Options{})
	return input + "." + b64.EncodeToString(sig), err
}

// Verify accepts only alg ML-DSA-65. Check exp, iss and aud on the returned claims as you do today.
func Verify(pk *mldsa.PublicKey, token string) ([]byte, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed token")
	}
	h, err := b64.DecodeString(parts[0])
	if err != nil {
		return nil, err
	}
	var hdr struct{ Alg string }
	if json.Unmarshal(h, &hdr) != nil || hdr.Alg != "ML-DSA-65" {
		return nil, errors.New("unexpected alg")
	}
	sig, err := b64.DecodeString(parts[2])
	if err != nil {
		return nil, err
	}
	if err := mldsa.Verify(pk, []byte(parts[0]+"."+parts[1]), sig, nil); err != nil {
		return nil, err
	}
	return b64.DecodeString(parts[1])
}

func main() {
	sk, _ := mldsa.GenerateKey(mldsa.MLDSA65())
	token, _ := Sign(sk, map[string]string{"sub": "user-42"})
	claims, err := Verify(sk.PublicKey(), token)
	fmt.Println(err == nil && string(claims) == \`{"sub":"user-42"}\`) // true
}
`,
  py: `# pip install -U cryptography  (tested on 51)
# Compact JWS with alg ML-DSA-65, no JOSE library needed.
import base64
import json

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric import mldsa


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign(sk: mldsa.MLDSA65PrivateKey, claims: dict) -> str:
    header = b64(json.dumps({"alg": "ML-DSA-65", "typ": "JWT"}).encode())
    body = b64(json.dumps(claims, separators=(",", ":")).encode())
    return f"{header}.{body}.{b64(sk.sign(f'{header}.{body}'.encode()))}"


def verify(pk: mldsa.MLDSA65PublicKey, token: str) -> dict:
    """Accepts only alg ML-DSA-65. Check exp, iss and aud on the result as you do today."""
    header, body, sig = token.split(".")
    if json.loads(unb64(header)).get("alg") != "ML-DSA-65":
        raise InvalidSignature("unexpected alg")
    pk.verify(unb64(sig), f"{header}.{body}".encode())
    return json.loads(unb64(body))


sk = mldsa.MLDSA65PrivateKey.generate()
print(verify(sk.public_key(), sign(sk, {"sub": "user-42"})) == {"sub": "user-42"})  # True
`,
};

const CERT = {
  note: 'Issue ML-DSA-65 roots and leaves next to the current chain and serve them to clients that support them.',
  sh: `# OpenSSL 3.5+: ML-DSA keys and certificates are built in.
openssl req -x509 -newkey ML-DSA-65 -noenc -keyout ca.key -out ca.crt -days 3650 \\
  -subj "/CN=Example Root" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign"
openssl req -newkey ML-DSA-65 -noenc -keyout leaf.key -out leaf.csr -subj "/CN=api.example.com"
printf "subjectAltName=DNS:api.example.com\\n" > leaf.ext
openssl x509 -req -in leaf.csr -CA ca.crt -CAkey ca.key -out leaf.crt -days 90 -extfile leaf.ext
openssl verify -CAfile ca.crt leaf.crt  # leaf.crt: OK
`,
  go: `// Go 1.27+: crypto/x509 signs and verifies with crypto/mldsa keys.
package main

import (
	"crypto/mldsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"time"
)

func main() {
	key, _ := mldsa.GenerateKey(mldsa.MLDSA65())
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "Example Root"},
		NotBefore:             time.Now(),
		NotAfter:              time.Now().AddDate(10, 0, 0),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign,
	}
	der, err := x509.CreateCertificate(nil, tmpl, tmpl, key.PublicKey(), key)
	if err != nil {
		panic(err)
	}
	cert, _ := x509.ParseCertificate(der)
	fmt.Println(cert.CheckSignatureFrom(cert) == nil) // true
}
`,
  py: `# pip install -U cryptography  (tested on 51)
import datetime as dt

from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import mldsa
from cryptography.x509.oid import NameOID

key = mldsa.MLDSA65PrivateKey.generate()
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Example Root")])
now = dt.datetime.now(dt.timezone.utc)
cert = (
    x509.CertificateBuilder()
    .subject_name(name)
    .issuer_name(name)
    .public_key(key.public_key())
    .serial_number(x509.random_serial_number())
    .not_valid_before(now)
    .not_valid_after(now + dt.timedelta(days=3650))
    .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
    .sign(key, None)  # ML-DSA takes no separate hash
)
cert.verify_directly_issued_by(cert)  # raises if the signature is wrong
print(isinstance(cert.public_key(), mldsa.MLDSA65PublicKey))  # True
`,
};

export const FIXES = { sig: SIG, kex: KEX, jwt: JWT, cert: CERT };

/** Hybrid fix for a rule, or null when there is no drop-in code path (EVM, post-quantum findings). */
export function fixFor(rule) {
  return FIXES[rule?.family] || null;
}

/** Default tab from the files a finding points at. */
export function langFor(fix, files = []) {
  const langs = Object.keys(fix).filter((k) => k in FIX_LANGS);
  const pick = files.some((f) => /\.go$/i.test(f)) ? 'go' : files.some((f) => /\.py$/i.test(f)) ? 'py' : 'js';
  return langs.includes(pick) ? pick : langs[0];
}
