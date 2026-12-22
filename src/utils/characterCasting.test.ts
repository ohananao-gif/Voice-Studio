import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CHARACTERS, VOICE_OPTIONS } from '../types/studio';
import {
  buildCharacterSlug,
  clampCastingSpeed,
  formatCharacterRoleSummary,
  getCandidateVoicesForCasting,
  normalizeCastingResult,
  selectFallbackCharacterCasting,
} from './characterCasting';

test('formatCharacterRoleSummary combines age and gender cleanly', () => {
  assert.equal(formatCharacterRoleSummary('female', '25'), '25歳・女性');
  assert.equal(formatCharacterRoleSummary('male', '32歳'), '32歳・男性');
  assert.equal(formatCharacterRoleSummary('female', '10代後半'), '10代後半・女性');
  assert.equal(formatCharacterRoleSummary('other', ''), 'その他・中性的');
});

test('getCandidateVoicesForCasting excludes already-used voices while matching gender', () => {
  const used = DEFAULT_CHARACTERS.map((c) => c.voiceName);
  const female = getCandidateVoicesForCasting('female', used);
  assert.equal(female.avoidedCollision, true);
  assert.equal(female.candidates.every((v) => v.gender === 'female'), true);
  assert.equal(female.candidates.some((v) => used.includes(v.id)), false);

  const male = getCandidateVoicesForCasting('male', used);
  assert.equal(male.avoidedCollision, true);
  assert.equal(male.candidates.every((v) => v.gender === 'male'), true);
  assert.equal(male.candidates.some((v) => used.includes(v.id)), false);

  // When all female voices are used, falls back to full female pool gracefully
  const allFemaleIds = VOICE_OPTIONS.filter((v) => v.gender === 'female').map((v) => v.id);
  const exhausted = getCandidateVoicesForCasting('female', allFemaleIds);
  assert.equal(exhausted.avoidedCollision, false);
  assert.equal(exhausted.candidates.length, 14);
});

test('normalizeCastingResult enforces unused voice, clamps speed, and deduplicates aliases', () => {
  const used = ['Kore', 'Leda', 'Zephyr', 'Fenrir', 'Puck', 'Charon', 'Algenib'];
  const normalized = normalizeCastingResult(
    {
      voiceName: 'Autonoe',
      speed: 1.8,
      intonationMode: 'high_tension',
      aliases: ['MIKA', 'ミカ', 'みか', 'mika'],
      reason: '明るくテンポの良い声質のためAutonoeを選定',
    },
    {
      name: 'MIKA',
      gender: 'female',
      age: '25歳',
      personality: '明るくツッコミ上手、テンポが良い',
      usedVoices: used,
    },
    'MIKA'
  );

  assert.equal(normalized.voiceName, 'Autonoe');
  assert.equal(normalized.speed, 1.5);
  assert.equal(normalized.intonationMode, 'high_tension');
  assert.deepEqual(normalized.aliases, ['MIKA', 'ミカ', 'みか']);
  assert.equal(normalized.reason.includes('Autonoe'), true);

  // If AI mistakenly picks an already-used or wrong-gender voice, normalizer repairs to unused gender-matched voice
  const repaired = normalizeCastingResult(
    {
      voiceName: 'Fenrir', // wrong gender AND already used
      speed: 0.4,
      intonationMode: 'invalid_mode',
      aliases: [],
      reason: '',
    },
    {
      name: 'MIKA',
      gender: 'female',
      age: '25歳',
      personality: '明るくツッコミ上手',
      usedVoices: used,
    },
    'MIKA'
  );

  assert.equal(used.includes(repaired.voiceName), false);
  assert.equal(
    VOICE_OPTIONS.find((v) => v.id === repaired.voiceName)?.gender,
    'female'
  );
  assert.equal(repaired.speed, 0.7);
  assert.equal(repaired.intonationMode, 'high_tension');
});

test('selectFallbackCharacterCasting picks unused voice and sensible speed/intonation', () => {
  const used = DEFAULT_CHARACTERS.map((c) => c.voiceName);
  const res = selectFallbackCharacterCasting({
    name: 'KENJI',
    gender: 'male',
    age: '48歳',
    personality: '渋くて落ち着いたベテラン刑事',
    usedVoices: used,
  });

  assert.equal(used.includes(res.voiceName), false);
  assert.equal(VOICE_OPTIONS.find((v) => v.id === res.voiceName)?.gender, 'male');
  assert.equal(res.speed, 0.9);
  assert.equal(res.intonationMode, 'serious');
  assert.equal(clampCastingSpeed('abc', 1.0), 1.0);
  assert.equal(buildCharacterSlug('NAO', ['NAO']), 'NAO_2');
});
