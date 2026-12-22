import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioTakeRecord,
  DEFAULT_CHARACTERS,
  PRIMARY_TTS_MODEL,
  ScriptRow,
  VOICE_OPTIONS,
} from '../types/studio';
import {
  computeAudioFingerprint,
  containsJapaneseCharacters,
  getAudioCellState,
  makeAudioKey,
  validateFullScript,
  validateScriptRow,
} from './validation';

const nao = DEFAULT_CHARACTERS.find((c) => c.id === 'NAO')!;

test('detects Japanese character contamination in EN and FR without altering text', () => {
  assert.equal(containsJapaneseCharacters('Hello world!'), false);
  assert.equal(containsJapaneseCharacters('Bonjour, c’est génial !'), false);
  assert.equal(containsJapaneseCharacters('Hello 世界'), true);
  assert.equal(containsJapaneseCharacters('Bonjour テスト'), true);
  assert.equal(containsJapaneseCharacters('Wait ちょっと'), true);

  const row: ScriptRow = {
    uid: 'u1',
    id: '001',
    characterId: 'NAO',
    text: {
      ja: '行くぞ！',
      en: 'Let’s go 行くぞ!',
      ko: '가자!',
      fr: '',
    },
    direction: '元気よく',
  };

  const validation = validateScriptRow(row);
  assert.equal(validation.hasContamination, true);
  assert.equal(validation.hasMissingAnyLang, true);
  assert.equal(
    validation.byLang.en.some((i) => i.kind === 'japanese_contamination'),
    true
  );
  assert.equal(
    validation.byLang.fr.some((i) => i.kind === 'empty'),
    true
  );
  // Original text must remain completely untouched
  assert.equal(row.text.en, 'Let’s go 行くぞ!');
  assert.equal(row.text.fr, '');
});

test('editing EN text invalidates ONLY EN audio cache while keeping JP/KO/FR ready', () => {
  const row: ScriptRow = {
    uid: 'u2',
    id: '002',
    characterId: 'NAO',
    text: {
      ja: 'おはよう！',
      en: 'Good morning!',
      ko: '좋은 아침!',
      fr: 'Bonjour !',
    },
    direction: '明るく',
  };

  const audioMap: Record<string, AudioTakeRecord> = {};
  for (const lang of ['ja', 'en', 'ko', 'fr'] as const) {
    const fp = computeAudioFingerprint({
      lang,
      text: row.text[lang],
      character: nao,
      direction: row.direction,
      ttsModel: PRIMARY_TTS_MODEL,
    });
    const key = makeAudioKey(row.uid, lang);
    audioMap[key] = {
      key,
      rowUid: row.uid,
      lang,
      wavBase64: 'AA==',
      durationSec: 1.5,
      fingerprint: fp,
      ttsModel: PRIMARY_TTS_MODEL,
      generatedAt: Date.now(),
    };
  }

  // Edit ONLY EN text
  const editedRow: ScriptRow = {
    ...row,
    text: {
      ...row.text,
      en: 'Good morning, everyone!',
    },
  };

  const stateJa = getAudioCellState({
    row: editedRow,
    lang: 'ja',
    character: nao,
    audioMap,
    generatingKeys: new Set(),
    errorMap: {},
  });
  const stateEn = getAudioCellState({
    row: editedRow,
    lang: 'en',
    character: nao,
    audioMap,
    generatingKeys: new Set(),
    errorMap: {},
  });
  const stateKo = getAudioCellState({
    row: editedRow,
    lang: 'ko',
    character: nao,
    audioMap,
    generatingKeys: new Set(),
    errorMap: {},
  });
  const stateFr = getAudioCellState({
    row: editedRow,
    lang: 'fr',
    character: nao,
    audioMap,
    generatingKeys: new Set(),
    errorMap: {},
  });

  assert.equal(stateJa, 'ready');
  assert.equal(stateKo, 'ready');
  assert.equal(stateFr, 'ready');
  assert.equal(stateEn, 'stale');
});

test('validateFullScript aggregates missing counts and duplicate IDs accurately', () => {
  const rows: ScriptRow[] = [
    {
      uid: 'a',
      id: '001',
      characterId: 'NAO',
      text: { ja: 'あ', en: 'A', ko: '', fr: 'A' },
      direction: '',
    },
    {
      uid: 'b',
      id: '001',
      characterId: 'OYA',
      text: { ja: 'い', en: 'B', ko: '나', fr: '' },
      direction: '',
    },
  ];
  const overview = validateFullScript(rows);
  assert.equal(overview.missingCountByLang.ko, 1);
  assert.equal(overview.missingCountByLang.fr, 1);
  assert.equal(overview.hasAnyMissingAcross4Langs, true);
  assert.deepEqual(overview.duplicateIds, ['001']);
});

test('VOICE_OPTIONS includes all 30 unique official Gemini TTS prebuilt voices and covers all default characters', () => {
  assert.equal(VOICE_OPTIONS.length, 30);
  const ids = VOICE_OPTIONS.map((v) => v.id);
  assert.equal(new Set(ids).size, 30);

  const maleCount = VOICE_OPTIONS.filter((v) => v.gender === 'male').length;
  const femaleCount = VOICE_OPTIONS.filter((v) => v.gender === 'female').length;
  assert.equal(maleCount, 16);
  assert.equal(femaleCount, 14);

  for (const ch of DEFAULT_CHARACTERS) {
    assert.equal(
      ids.includes(ch.voiceName),
      true,
      `Default character ${ch.id} voice ${ch.voiceName} must exist in VOICE_OPTIONS`
    );
  }
  assert.equal(ids.includes('Leda'), true);
  assert.equal(ids.includes('Algenib'), true);
  assert.equal(ids.includes('Sulafat'), true);
});

