import { createHash } from "crypto";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/**
 * A throwaway minisign key pair made with WebCrypto, and a signer producing
 * minisign signature files: the default hashed format (`ED`), or another
 * algorithm id to test refusals. For the release signature tests (#513).
 */
export async function minisignKey(keyId = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])) {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const publicKey = b64(new Uint8Array([0x45, 0x64, ...keyId, ...raw]));
  const ed = async (m: Uint8Array) => new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, Uint8Array.from(m)));
  const sign = async (message: Uint8Array, trusted: string, alg = [0x45, 0x44]) => {
    const hashed = alg[1] === 0x44 ? new Uint8Array(createHash("blake2b512").update(message).digest()) : message;
    const sig = await ed(hashed);
    const global = await ed(new Uint8Array([...sig, ...new TextEncoder().encode(trusted)]));
    return [
      "untrusted comment: signature from minisign secret key",
      b64(new Uint8Array([...alg, ...keyId, ...sig])),
      `trusted comment: ${trusted}`,
      b64(global),
      "",
    ].join("\n");
  };
  return { publicKey, sign };
}
