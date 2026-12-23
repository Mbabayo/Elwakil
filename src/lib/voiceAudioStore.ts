// Persistent browser IndexedDB store for:
// 1. Cached AI Hausa Voiceover audio (so generated student calls replay forever with 0 quota usage)
// 2. Teacher-recorded Natural Hausa Voice clips (phrase prompts + per-student name pronunciations)

const DB_NAME = 'gcdss_voice_audio_store_v1';
const STORE_NAME = 'clips';
const DB_VERSION = 1;

export type NaturalHausaPhraseKey =
  | 'ask_male'
  | 'ask_female'
  | 'confirm_p_m'
  | 'confirm_p_f'
  | 'confirm_a_m'
  | 'confirm_a_f'
  | 'confirm_l_m'
  | 'confirm_l_f';

export const NATURAL_HAUSA_PHRASES: ReadonlyArray<{
  key: NaturalHausaPhraseKey;
  label: string;
  script: string;
}> = [
  { key: 'ask_male', label: 'Ask Male Student', script: 'Kana nan?' },
  { key: 'ask_female', label: 'Ask Female Student', script: 'Kina nan?' },
  { key: 'confirm_p_m', label: 'Present (Male)', script: 'Madalla, yana nan.' },
  { key: 'confirm_p_f', label: 'Present (Female)', script: 'Madalla, tana nan.' },
  { key: 'confirm_a_m', label: 'Absent (Male)', script: 'An rubuta ba ya nan.' },
  { key: 'confirm_a_f', label: 'Absent (Female)', script: 'An rubuta ba ta nan.' },
  { key: 'confirm_l_m', label: 'Late (Male)', script: 'An rubuta ya yi latti.' },
  { key: 'confirm_l_f', label: 'Late (Female)', script: 'An rubuta ta yi latti.' },
];

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openAudioDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function getStoredAudioClip(key: string): Promise<string | null> {
  const db = await openAudioDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setStoredAudioClip(key: string, dataUrl: string): Promise<void> {
  const db = await openAudioDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteStoredAudioClip(key: string): Promise<void> {
  const db = await openAudioDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listStoredClipKeys(prefix: string): Promise<string[]> {
  const db = await openAudioDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => {
        const all = Array.isArray(req.result) ? req.result : [];
        resolve(all.map(String).filter((k) => k.startsWith(prefix)));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export function phraseClipKey(schoolId: number, userId: number, phrase: NaturalHausaPhraseKey): string {
  return `natural_phrase:${schoolId}:${userId}:${phrase}`;
}

export function studentClipKey(schoolId: number, userId: number, studentId: number): string {
  return `natural_student:${schoolId}:${userId}:${studentId}`;
}

export function ttsPersistKey(cacheKey: string): string {
  return `ai_tts:${cacheKey}`;
}

export const VOICE_CLONE_CONSENT_STATEMENT =
  'I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.';

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Decodes any browser audio blob (webm/ogg/mp4/mp3/wav) and resamples it to
 * 24 kHz mono 16-bit signed little-endian PCM WAV as required by Gemini Voice Replication.
 */
export async function encodeBlobToWav24kMonoBase64(
  blob: Blob,
  options?: { maxDurationSec?: number },
): Promise<{ base64: string; durationSec: number; dataUrl: string }> {
  if (!blob || blob.size === 0) {
    throw new Error('Recorded audio is empty.');
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('This browser does not support Web Audio conversion.');
  }

  const arrayBuffer = await blob.arrayBuffer();
  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    void decodeCtx.close().catch(() => undefined);
  }

  const targetRate = 24000;
  const maxDur = options?.maxDurationSec ?? 28;
  const durationSec = Math.min(decoded.duration, maxDur);
  const targetLength = Math.max(1, Math.floor(durationSec * targetRate));

  // Downmix channels to mono before resampling
  const offline = new OfflineAudioContext(1, targetLength, targetRate);
  const source = offline.createBufferSource();
  const monoBuffer = offline.createBuffer(1, Math.min(decoded.length, Math.ceil(durationSec * decoded.sampleRate)), decoded.sampleRate);
  const monoData = monoBuffer.getChannelData(0);
  const numChannels = decoded.numberOfChannels || 1;
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = decoded.getChannelData(ch);
    const len = monoData.length;
    for (let i = 0; i < len; i++) {
      monoData[i] += chData[i] / numChannels;
    }
  }
  source.buffer = monoBuffer;
  source.connect(offline.destination);
  source.start(0);

  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);

  // Build 44-byte RIFF/WAVE header + 16-bit signed LE PCM payload
  const dataByteLength = samples.length * 2;
  const wavBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetRate, true); // 24 kHz sample rate
  view.setUint32(28, targetRate * 2, true); // byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // 16-bit depth
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  const base64 = uint8ToBase64(new Uint8Array(wavBuffer));
  return {
    base64,
    durationSec: Number(durationSec.toFixed(1)),
    dataUrl: `data:audio/wav;base64,${base64}`,
  };
}

