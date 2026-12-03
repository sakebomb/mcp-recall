/**
 * Checks a minisign signature (#513) with only what Bun ships: Ed25519 from
 * WebCrypto and BLAKE2b-512 from node:crypto, so `mcp-recall update` needs no
 * `gh`, `minisign` or `cosign` to check a release it downloads.
 *
 * Only minisign's default format is accepted: algorithm `ED`, which signs the
 * BLAKE2b-512 hash of the file. Both of its signatures are checked: the one
 * over the file, and the one over that signature and the trusted comment, so a
 * trusted comment cannot be swapped onto another file's signature.
 *
 * Formats (https://jedisct1.github.io/minisign/):
 *   public key: base64( "Ed" | key id (8) | Ed25519 public key (32) )
 *   signature:  untrusted comment line
 *               base64( "ED" | key id (8) | Ed25519 signature (64) )
 *               "trusted comment: " + text
 *               base64( Ed25519 signature over (signature (64) | text) )
 */
import { createHash } from "crypto";

export class SignatureError extends Error {}

const PUBLIC_KEY_BYTES = 42;
const SIGNATURE_BYTES = 74;
const TRUSTED_PREFIX = "trusted comment: ";

function decode(b64: string, bytes: number, what: string): Uint8Array {
  const raw = Buffer.from(b64.trim(), "base64");
  if (raw.length !== bytes || raw.toString("base64") !== b64.trim()) {
    throw new SignatureError(`the ${what} is not valid minisign base64`);
  }
  return new Uint8Array(raw);
}

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

async function ed25519(publicKey: Uint8Array, signature: Uint8Array, message: Uint8Array): Promise<boolean> {
  // Copies: WebCrypto's types take an ArrayBuffer-backed view, not a subarray of any buffer.
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(publicKey), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, Uint8Array.from(signature), Uint8Array.from(message));
}

/**
 * Verifies `message` against a minisign signature file made with `publicKey`
 * (the base64 line minisign prints), and returns its trusted comment. Throws
 * SignatureError on any mismatch.
 */
export async function verifyMinisign(message: Uint8Array, signatureFile: string, publicKey: string): Promise<string> {
  const pk = decode(publicKey, PUBLIC_KEY_BYTES, "public key");
  if (pk[0] !== 0x45 || pk[1] !== 0x64) throw new SignatureError("the public key is not an Ed25519 minisign key");

  const lines = signatureFile.replace(/\r\n/g, "\n").split("\n");
  const [, sigLine, trustedLine, globalLine] = lines;
  if (!sigLine || !trustedLine?.startsWith(TRUSTED_PREFIX) || !globalLine) {
    throw new SignatureError("the signature file is not in minisign's format");
  }
  const sig = decode(sigLine, SIGNATURE_BYTES, "signature");
  if (sig[0] !== 0x45 || sig[1] !== 0x44) {
    throw new SignatureError("the signature is not in minisign's default (hashed) format");
  }
  if (!equal(sig.subarray(2, 10), pk.subarray(2, 10))) {
    throw new SignatureError("the signature was made with a different key");
  }
  const key = pk.subarray(10);
  const signature = sig.subarray(10);
  const hash = new Uint8Array(createHash("blake2b512").update(message).digest());
  if (!(await ed25519(key, signature, hash))) throw new SignatureError("the signature does not match the file");

  const trusted = trustedLine.slice(TRUSTED_PREFIX.length);
  const signed = new Uint8Array([...signature, ...new TextEncoder().encode(trusted)]);
  if (!(await ed25519(key, decode(globalLine, 64, "trusted comment signature"), signed))) {
    throw new SignatureError("the trusted comment does not match its signature");
  }
  return trusted;
}
