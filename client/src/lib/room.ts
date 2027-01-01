/** 32 symbols (no 0, O, 1, I), so `byte % 32` is unbiased. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;

export const createRoomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % 32]).join('');

/** Accepts a bare 6-character code or any URL containing ?room=CODE. */
export function parseRoom(text: string): string | null {
  const value = text.trim();
  try {
    const room = new URL(value).searchParams.get('room')?.toUpperCase();
    return room && CODE_RE.test(room) ? room : null;
  } catch {
    const code = value.toUpperCase();
    return CODE_RE.test(code) ? code : null;
  }
}
