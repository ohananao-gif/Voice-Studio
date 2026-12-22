import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCharacterIntroText,
  buildCharacterSampleCacheKey,
  findVoiceSampleCacheEntry,
  touchVoiceSampleCacheEntry,
  upsertVoiceSampleCache,
  VoiceSampleCacheRecord,
} from './voiceSampleCache';
import { DEFAULT_CHARACTERS } from '../types/studio';

function makeRecord(
  id: string,
  voiceName: string,
  speed: number,
  intonationMode: VoiceSampleCacheRecord['intonationMode'],
  lastAccessedAt: number
): VoiceSampleCacheRecord {
  const key = buildCharacterSampleCacheKey({ id, voiceName, speed, intonationMode });
  return {
    key,
    characterId: id,
    voiceName,
    speed,
    intonationMode,
    introText: 'sample',
    wavBase64: 'UklGRg==',
    durationSec: 2.5,
    ttsModel: 'gemini-3.8-flash-tts',
    createdAt: lastAccessedAt,
    lastAccessedAt,
  };
}

test('buildCharacterSampleCacheKey tracks character, voice, speed, and intonationMode cleanly', () => {
  const k1 = buildCharacterSampleCacheKey({
    id: 'NAO',
    voiceName: 'Fenrir',
    speed: 1,
    intonationMode: 'anime_dramatic',
  });
  const k2 = buildCharacterSampleCacheKey({
    id: 'NAO',
    voiceName: 'Fenrir',
    speed: 1.0,
    intonationMode: 'anime_dramatic',
  });
  const kVoiceDiff = buildCharacterSampleCacheKey({
    id: 'NAO',
    voiceName: 'Puck',
    speed: 1.0,
    intonationMode: 'anime_dramatic',
  });
  const kSpeedDiff = buildCharacterSampleCacheKey({
    id: 'NAO',
    voiceName: 'Fenrir',
    speed: 1.1,
    intonationMode: 'anime_dramatic',
  });
  const kIntonationDiff = buildCharacterSampleCacheKey({
    id: 'NAO',
    voiceName: 'Fenrir',
    speed: 1.0,
    intonationMode: 'serious',
  });

  assert.equal(k1, k2);
  assert.notEqual(k1, kVoiceDiff);
  assert.notEqual(k1, kSpeedDiff);
  assert.notEqual(k1, kIntonationDiff);
});

test('buildCharacterIntroText returns tailored lines for all 7 presets and template for custom characters', () => {
  for (const ch of DEFAULT_CHARACTERS) {
    const intro = buildCharacterIntroText(ch);
    assert.ok(intro.length >= 15, `Expected intro for ${ch.id}`);
    assert.ok(!intro.includes('よろしくお願いします'), `Expected preset-specific intro for ${ch.id}`);
  }
  const customIntro = buildCharacterIntroText({ id: 'MIKA', displayName: 'MIKA' });
  assert.ok(customIntro.includes('MIKA'));
  assert.ok(customIntro.includes('こんにちは'));
});

test('history cache preserves previous voice combination when toggling and reverting back', () => {
  let cache: Record<string, VoiceSampleCacheRecord> = {};
  const recFenrir = makeRecord('NAO', 'Fenrir', 1.0, 'anime_dramatic', 1000);
  const recPuck = makeRecord('NAO', 'Puck', 1.0, 'anime_dramatic', 2000);

  cache = upsertVoiceSampleCache(cache, recFenrir);
  cache = upsertVoiceSampleCache(cache, recPuck);

  // Switching back to Fenrir should still hit cache with zero regeneration
  const hitFenrir = findVoiceSampleCacheEntry(cache, {
    id: 'NAO',
    voiceName: 'Fenrir',
    speed: 1.0,
    intonationMode: 'anime_dramatic',
  });
  assert.equal(hitFenrir?.voiceName, 'Fenrir');

  // Unseen intonation mode should miss cache
  const missSerious = findVoiceSampleCacheEntry(cache, {
    id: 'NAO',
    voiceName: 'Fenrir',
    speed: 1.0,
    intonationMode: 'serious',
  });
  assert.equal(missSerious, null);
});

test('upsertVoiceSampleCache enforces LRU eviction and touchVoiceSampleCacheEntry refreshes recency', () => {
  let cache: Record<string, VoiceSampleCacheRecord> = {};
  const r1 = makeRecord('NAO', 'Fenrir', 1.0, 'anime_dramatic', 100);
  const r2 = makeRecord('NAO', 'Puck', 1.0, 'anime_dramatic', 200);
  const r3 = makeRecord('NAO', 'Charon', 1.0, 'anime_dramatic', 300);

  cache = upsertVoiceSampleCache(cache, r1, 3);
  cache = upsertVoiceSampleCache(cache, r2, 3);
  cache = upsertVoiceSampleCache(cache, r3, 3);

  // Touch r1 so r2 becomes the least-recently-used entry
  cache = touchVoiceSampleCacheEntry(cache, r1.key, 400);

  const r4 = makeRecord('NAO', 'Algenib', 1.0, 'anime_dramatic', 500);
  cache = upsertVoiceSampleCache(cache, r4, 3);

  assert.equal(Object.keys(cache).length, 3);
  assert.ok(cache[r1.key], 'Recently touched r1 must remain cached');
  assert.equal(cache[r2.key], undefined, 'Least-recently-used r2 should be evicted');
  assert.ok(cache[r3.key]);
  assert.ok(cache[r4.key]);
});
