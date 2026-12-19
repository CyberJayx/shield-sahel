/**
 * Stellar StrKey validation implemented from scratch (base32 + CRC16-XModem)
 * so the risk engine stays dependency-free.
 * A public key is 56 chars, starts with "G", version byte 48 (6 << 3),
 * followed by 32 key bytes and a 2-byte little-endian CRC16 checksum.
 */

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function crc16Xmodem(data: Uint8Array): number {
  let crc = 0x0000;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function isValidStellarPublicKey(address: string): boolean {
  if (!/^G[A-Z2-7]{55}$/.test(address)) return false;
  const decoded = base32Decode(address);
  if (!decoded || decoded.length !== 35) return false;
  if (decoded[0] !== 48) return false; // version byte for ed25519 public key
  const payload = decoded.subarray(0, 33);
  const checksum = decoded[33] | (decoded[34] << 8); // little-endian
  return crc16Xmodem(payload) === checksum;
}

/** Looks like a Stellar secret seed (starts with S). Never ask for these. */
export function looksLikeSecretSeed(input: string): boolean {
  return /^S[A-Z2-7]{55}$/.test(input.trim());
}

export function shortenAddress(address: string, chars = 6): string {
  if (address.length <= chars * 2 + 1) return address;
  return `${address.slice(0, chars)}…${address.slice(-chars)}`;
}
