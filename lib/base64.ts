// Base64 for stored pictures, kept apart from the fetching so it can be tested on its own.
//
// A Worker builds a big picture's base64 piece by piece (one `btoa` call per piece, so no call gets
// a huge argument list). Each piece must be a multiple of 3 bytes: otherwise `btoa` pads the piece
// with `=` in the middle of the string, which `atob` — and every browser — refuses. That shipped
// once and made every cover over 24 KiB fail on the edge, so the shape is checked on both ends.

/** 24 KiB, a multiple of 3: every piece but the last ends on a whole 4-character group. */
const PIECE = 24_576;

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += PIECE) out += btoa(String.fromCharCode(...bytes.subarray(i, i + PIECE)));
  return out;
}

/** Bytes for a `Response` body. */
export function fromBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** True for one picture's base64: `=` only at the very end, and a length the decoder accepts. */
export function validPictureData(b64: unknown): b64 is string {
  const s = String(b64);
  return s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s);
}
