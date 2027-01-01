/** Reading signed authorization entries, and sending them as text. */
import {
  buildAuthorizationEntryPreimage,
  hash,
  inspectAuthEntry,
  Keypair,
  type xdr,
} from "@stellar/stellar-sdk";
import { sameBytes } from "./seal.ts";

/** A signed message is broken, or is not what it claims to be. */
export class BadSignature extends Error {
  override name = "BadSignature";
}

/**
 * Check that an entry is a real signature on exactly `expected`, for this
 * network. Returns who signed it and how long it lasts.
 */
export function readAuth(
  auth: xdr.SorobanAuthorizationEntry,
  expected: xdr.SorobanAuthorizedInvocation,
  passphrase: string,
): { by: string; expiresLedger: number; nonce: bigint } {
  const info = inspectAuthEntry(auth);
  const { address: by, nonce, signatureExpirationLedger: expiresLedger } = info;
  if (by === null || nonce === null || expiresLedger === null) {
    throw new BadSignature("it does not say who signed it");
  }
  if (!by.startsWith("G")) throw new BadSignature("only account signers (G...) are supported");
  if (!sameBytes(info.invocation.toXdr(), expected.toXdr())) {
    throw new BadSignature("the signature is for something else");
  }
  const payload = hash(buildAuthorizationEntryPreimage(auth, expiresLedger, passphrase).toXdr());
  const key = Keypair.fromPublicKey(by);
  const signatures = info.signers.flatMap((signer) => signer.signatures ?? []);
  if (!signatures.some((s) => s.publicKey === by && key.verify(payload, s.signature))) {
    throw new BadSignature("the signature does not match");
  }
  return { by, expiresLedger, nonce };
}

export function toBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
