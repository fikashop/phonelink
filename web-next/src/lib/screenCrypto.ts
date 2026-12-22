// Browser side of the screen-stream E2E protocol:
// ephemeral ECDH (P-256) + HKDF-SHA256 -> AES-256-GCM, matching the phone's
// ScreenCrypto.kt exactly (raw uncompressed EC points, salt = SHA-256(session
// id), info = "phonelink-screen-e2e-v1", AAD = "<kind>:<sessionId>:<seq>").

const INFO = 'phonelink-screen-e2e-v1';

export interface E2eSession {
  sessionId: string;
  keyPair: CryptoKeyPair;
  pubB64: string;
  phonePubB64: string | null;
  aesKey: CryptoKey | null;
  lastSeq: number;
}

export function b64ToBytes(value: string): Uint8Array {
  let v = String(value).trim().replace(/-/g, '+').replace(/_/g, '/');
  while (v.length % 4 !== 0) v += '=';
  const binary = atob(v);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToB64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createE2eSession(): Promise<E2eSession> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
  const sessionId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : bytesToB64Url(crypto.getRandomValues(new Uint8Array(16)));
  return {
    sessionId,
    keyPair,
    pubB64: bytesToB64Url(rawPub),
    phonePubB64: null,
    aesKey: null,
    lastSeq: -1,
  };
}

export async function deriveSessionKey(
  session: E2eSession,
  peerPubB64: string,
): Promise<CryptoKey> {
  const peerBytes = b64ToBytes(peerPubB64);
  const peer = await crypto.subtle.importKey(
    'raw',
    peerBytes.buffer as ArrayBuffer,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peer },
    session.keyPair.privateKey,
    256,
  );
  const salt = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(session.sessionId));
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: new TextEncoder().encode(INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

export async function decryptChunkBytes(
  session: E2eSession,
  kind: 'frame' | 'audio',
  seq: number,
  iv: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  if (!session.aesKey) throw new Error('E2E key not negotiated yet');
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
      additionalData: new TextEncoder().encode(`${kind}:${session.sessionId}:${seq}`),
    },
    session.aesKey,
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
  );
  return new Uint8Array(plain);
}

export async function decryptChunk(
  session: E2eSession,
  kind: 'frame' | 'audio',
  msg: { seq: number; iv: string; data: string },
): Promise<Uint8Array> {
  return decryptChunkBytes(session, kind, Number(msg.seq) || 0, b64ToBytes(msg.iv), b64ToBytes(msg.data));
}
