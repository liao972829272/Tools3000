import { md5, sha1 } from '@noble/hashes/legacy';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';

const algorithms = { MD5: md5, SHA1: sha1, SHA224: sha224, SHA256: sha256, SHA384: sha384, SHA512: sha512 };
export type Digest = { label: string; value: string };

export function digestStream() {
  const states = Object.entries(algorithms).map(([label, fn]) => ({ label, state: fn.create() }));
  return {
    update(bytes: Uint8Array) {
      for (const { state } of states) state.update(bytes);
    },
    finish(): Digest[] {
      return states.map(({ label, state }) => ({ label, value: bytesToHex(state.digest()) }));
    },
  };
}

export function digestText(text: string): Digest[] {
  const hash = digestStream();
  hash.update(new TextEncoder().encode(text));
  return hash.finish();
}
