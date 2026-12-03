import { describe, it, expect } from "bun:test";
import { verifyMinisign } from "../src/update/signature";
import { minisignKey } from "./minisign-key";

// The release signature check (#513). Signatures are made here in minisign's
// format with WebCrypto. The parser was also checked against minisign 0.12's own
// signed release with minisign's published key when this was written.

const sums = new TextEncoder().encode("abc  mcp-recall-linux-x64\n");

describe("verifyMinisign", () => {
  it("accepts a good signature and returns its trusted comment", async () => {
    const k = await minisignKey();
    const sig = await k.sign(sums, "mcp-recall v1.2.3 SHA256SUMS");
    expect(await verifyMinisign(sums, sig, k.publicKey)).toBe("mcp-recall v1.2.3 SHA256SUMS");
  });

  it("accepts CRLF line endings", async () => {
    const k = await minisignKey();
    const sig = (await k.sign(sums, "t")).replace(/\n/g, "\r\n");
    expect(await verifyMinisign(sums, sig, k.publicKey)).toBe("t");
  });

  it("rejects a changed file", async () => {
    const k = await minisignKey();
    const sig = await k.sign(sums, "t");
    const changed = new TextEncoder().encode("abd  mcp-recall-linux-x64\n");
    await expect(verifyMinisign(changed, sig, k.publicKey)).rejects.toThrow("does not match the file");
  });

  it("rejects a trusted comment moved onto another signature", async () => {
    const k = await minisignKey();
    const lines = (await k.sign(sums, "mcp-recall v1.0.0 SHA256SUMS")).split("\n");
    lines[2] = "trusted comment: mcp-recall v9.0.0 SHA256SUMS";
    await expect(verifyMinisign(sums, lines.join("\n"), k.publicKey)).rejects.toThrow("trusted comment does not match");
  });

  it("rejects a signature from another key, by id and by key", async () => {
    const signer = await minisignKey();
    const sig = await signer.sign(sums, "t");
    const otherId = await minisignKey(new Uint8Array(8).fill(9));
    await expect(verifyMinisign(sums, sig, otherId.publicKey)).rejects.toThrow("different key");
    const sameId = await minisignKey();
    await expect(verifyMinisign(sums, sig, sameId.publicKey)).rejects.toThrow("does not match the file");
  });

  it("rejects minisign's legacy unhashed format", async () => {
    const k = await minisignKey();
    const sig = await k.sign(sums, "t", [0x45, 0x64]);
    await expect(verifyMinisign(sums, sig, k.publicKey)).rejects.toThrow("default (hashed) format");
  });

  it("rejects malformed input", async () => {
    const k = await minisignKey();
    await expect(verifyMinisign(sums, "", k.publicKey)).rejects.toThrow("not in minisign's format");
    await expect(verifyMinisign(sums, "a\nb\nc\nd", k.publicKey)).rejects.toThrow("not in minisign's format");
    await expect(verifyMinisign(sums, await k.sign(sums, "t"), "RWQ=")).rejects.toThrow("public key is not valid");
  });
});
