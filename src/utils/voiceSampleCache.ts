import { CharacterProfile, IntonationMode } from '../types/studio';

export const MAX_VOICE_SAMPLE_CACHE_ENTRIES = 48;

export interface VoiceSampleCacheRecord {
  /** Composite key: `${characterId}::${voiceName}::${speed.toFixed(2)}::${intonationMode}` */
  key: string;
  characterId: string;
  voiceName: string;
  speed: number;
  intonationMode: IntonationMode;
  introText: string;
  wavBase64: string;
  durationSec: number;
  ttsModel: string;
  createdAt: number;
  lastAccessedAt: number;
}

const PRESET_INTRO_LINES: Record<string, string> = {
  NAO: 'よし、俺がNAOだ！この声とテンポで、最高のアニメをみんなで作り上げるぞ！',
  OYA: 'おっしゃー、編集担当のOYAっす！この声のノリで元気よくしゃべりますよ！',
  JUN: '私がJUNだ。落ち着いたトーンと論理的なテンポで、わかりやすく解説しよう。',
  TAKA: 'やあ、TA-KAだよ。この声とリズムで、クールにスマートに届けるね。',
  SHELF: 'ふふん、ボクはデジタル妖精のSHELF！声のチェックはバッチリ任せといてよね！',
  TATU: 'がはは、居酒屋店長のTATUだ！この威勢のいい声でドーンと盛り上げるぜ！',
  NARRATION: 'こんにちは、ナレーション担当です。聞きやすく軽快なテンポで物語をご案内します。',
};

export function normalizeSampleSpeed(speed: number): number {
  const num = Number(speed);
  if (Number.isNaN(num) || !Number.isFinite(num)) return 1.0;
  return Math.round(Math.min(1.5, Math.max(0.7, num)) * 100) / 100;
}

/**
 * Builds the history cache key for a character's voice sample.
 * Includes characterId, voiceName, normalized speed, and intonationMode so that:
 * - Changing voice, speed, or intonation triggers a fresh sample only if unseen
 * - Reverting back to a previously auditioned combination immediately hits cache
 * - Minor edits to personality notes do not waste TTS quota
 */
export function buildCharacterSampleCacheKey(
  character: Pick<CharacterProfile, 'id' | 'voiceName' | 'speed' | 'intonationMode'>
): string {
  const normalizedSpeed = normalizeSampleSpeed(character.speed).toFixed(2);
  return `${character.id}::${character.voiceName}::${normalizedSpeed}::${character.intonationMode}`;
}

export function buildCharacterIntroText(
  character: Pick<CharacterProfile, 'id' | 'displayName'>
): string {
  const preset = PRESET_INTRO_LINES[character.id];
  if (preset) return preset;
  const label = character.displayName.trim() || character.id;
  return `こんにちは、${label}です。この声とテンポでセリフを読み上げます。よろしくお願いします！`;
}

export function buildCharacterIntroDirection(): string {
  return '自己紹介の音声サンプル。キャラクターらしい声質とテンポが伝わる自然な演技で。';
}

export function findVoiceSampleCacheEntry(
  cache: Record<string, VoiceSampleCacheRecord>,
  character: Pick<CharacterProfile, 'id' | 'voiceName' | 'speed' | 'intonationMode'>
): VoiceSampleCacheRecord | null {
  const key = buildCharacterSampleCacheKey(character);
  return cache[key] ?? null;
}

export function touchVoiceSampleCacheEntry(
  cache: Record<string, VoiceSampleCacheRecord>,
  key: string,
  now = Date.now()
): Record<string, VoiceSampleCacheRecord> {
  const existing = cache[key];
  if (!existing) return cache;
  return {
    ...cache,
    [key]: {
      ...existing,
      lastAccessedAt: now,
    },
  };
}

/**
 * Inserts or updates a cached sample and evicts least-recently-used entries
 * above `maxEntries` to keep browser IndexedDB storage bounded.
 */
export function upsertVoiceSampleCache(
  cache: Record<string, VoiceSampleCacheRecord>,
  entry: VoiceSampleCacheRecord,
  maxEntries = MAX_VOICE_SAMPLE_CACHE_ENTRIES
): Record<string, VoiceSampleCacheRecord> {
  const next: Record<string, VoiceSampleCacheRecord> = {
    ...cache,
    [entry.key]: entry,
  };

  const keys = Object.keys(next);
  if (keys.length <= maxEntries) {
    return next;
  }

  const sortedByRecency = keys
    .map((k) => next[k])
    .sort((a, b) => b.lastAccessedAt - a.lastAccessedAt)
    .slice(0, Math.max(1, maxEntries));

  const trimmed: Record<string, VoiceSampleCacheRecord> = {};
  for (const item of sortedByRecency) {
    trimmed[item.key] = item;
  }
  return trimmed;
}
