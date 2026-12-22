import test from 'node:test';
import assert from 'node:assert/strict';
import { ScriptRow } from '../types/studio';
import {
  chunkTargetRowUids,
  combineFillBlanksPassResults,
  countFillableBlanks,
  mergeBlankCompletionResults,
  normalizeLineCountToSource,
  planFillBlanksPasses,
  resolveEnglishPivotMap,
} from './scriptCompletion';

function makeRow(partial: Partial<ScriptRow> & { uid: string; id: string }): ScriptRow {
  return {
    characterId: 'NAO',
    text: { ja: '', en: '', ko: '', fr: '' },
    direction: '',
    ...partial,
  };
}

test('countFillableBlanks counts ONLY checked-language blanks and blank directions on non-empty rows', () => {
  const rows: ScriptRow[] = [
    makeRow({
      uid: 'r1',
      id: '001',
      text: { ja: 'こんにちは', en: '', ko: '', fr: '' },
      direction: '',
    }),
    makeRow({
      uid: 'r2',
      id: '002',
      text: { ja: '完了済み', en: 'Already done', ko: '', fr: '' },
      direction: '【喜び】明るく',
    }),
    makeRow({
      uid: 'r3',
      id: '003',
      // Completely empty row has no source text and cannot be translated
      text: { ja: '', en: '', ko: '', fr: '' },
      direction: '',
    }),
  ];

  // Only EN checked: r1 needs EN + direction, r2 is already complete for EN + direction, r3 has no source
  const summary = countFillableBlanks(rows, ['en']);
  assert.equal(summary.missingLangCells, 1);
  assert.equal(summary.missingDirectionCells, 1);
  assert.equal(summary.rowsNeedingWork, 1);
  assert.deepEqual(summary.targetRowUids, ['r1']);
});

test('mergeBlankCompletionResults fills blank cells, prepends missing emotion without overwriting plain direction text, and leaves tagged directions untouched', () => {
  const rows: ScriptRow[] = [
    makeRow({
      uid: 'r1',
      id: '001',
      text: {
        ja: '1行目\n2行目',
        en: 'Existing manual EN',
        ko: '',
        fr: '',
      },
      direction: '【冷静】既存の演出指示',
    }),
    makeRow({
      uid: 'r2',
      id: '002',
      text: {
        ja: 'よし行くぞ！',
        en: '',
        ko: '',
        fr: '',
      },
      direction: '',
    }),
    makeRow({
      uid: 'r3',
      id: '003',
      text: {
        ja: 'えっ、待って！',
        en: 'Wait a second!',
        ko: '잠깐만!',
        fr: 'Attends !',
      },
      // Plain-text direction with NO 【感情】 tag yet
      direction: '少し慌てて言い訳する',
    }),
  ];

  const merged = mergeBlankCompletionResults({
    rows,
    targetLangs: ['en', 'ko'], // FR is NOT checked!
    suggestions: [
      {
        rowUid: 'r1',
        emotion: '怒り',
        direction: '勝手に上書きしようとする演出',
        ja: '勝手に上書きしようとするJP',
        en: 'Attempted overwrite EN',
        ko: '첫째 줄\n둘째 줄\n여분의 줄', // 3 lines -> must collapse to 2 lines matching JP
        fr: 'Should not be written because FR is unchecked',
      },
      {
        rowUid: 'r2',
        emotion: '【興奮】', // Even if AI wraps emotion in brackets, it must normalize cleanly!
        direction: '拳を突き上げて勢いよく',
        en: 'Let us go!\nExtra line', // 2 lines -> must collapse to 1 line matching JP
        ko: '자 가자!',
        fr: 'Allons-y !',
      },
      {
        rowUid: 'r3',
        emotion: '焦り',
        direction: 'AIが勝手に書いた別の演出（無視されるべき）',
      },
    ],
  });

  // Row 1: existing JP, EN, and 【冷静】tagged direction MUST stay 100% untouched; KO filled with 2 lines; FR untouched
  assert.equal(merged.rows[0].text.ja, '1行目\n2行目');
  assert.equal(merged.rows[0].text.en, 'Existing manual EN');
  assert.equal(merged.rows[0].text.ko, '첫째 줄\n둘째 줄 여분의 줄');
  assert.equal(merged.rows[0].text.fr, '');
  assert.equal(merged.rows[0].direction, '【冷静】既存の演出指示');

  // Row 2: EN (1 line) & KO filled; FR untouched; direction gets clean 【興奮】 prefix (no double brackets)
  assert.equal(merged.rows[1].text.en, 'Let us go! Extra line');
  assert.equal(merged.rows[1].text.ko, '자 가자!');
  assert.equal(merged.rows[1].text.fr, '');
  assert.equal(merged.rows[1].direction, '【興奮】拳を突き上げて勢いよく');

  // Row 3: existing plain-text direction wording is 100% preserved, with ONLY 【焦り】 prepended!
  assert.equal(merged.rows[2].direction, '【焦り】少し慌てて言い訳する');

  assert.equal(merged.filledLangCells, 3);
  assert.equal(merged.filledDirections, 1);
  assert.equal(merged.filledEmotions, 2);
  assert.equal(merged.updatedRowCount, 3);
});

test('chunkTargetRowUids splits cleanly into batches of 15 and normalizeLineCountToSource aligns newlines', () => {
  const ids = Array.from({ length: 32 }, (_, i) => `r${i + 1}`);
  const chunks = chunkTargetRowUids(ids, 15);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 15);
  assert.equal(chunks[1].length, 15);
  assert.equal(chunks[2].length, 2);

  assert.equal(normalizeLineCountToSource('Line A\nLine B', '1行だけ'), 'Line A Line B');
  assert.equal(
    normalizeLineCountToSource('Line A\nLine B\nLine C', '1行目\n2行目'),
    'Line A\nLine B Line C'
  );
});

test('planFillBlanksPasses enforces internal EN pivot when FR is checked without EN, and strips internal EN on combine', () => {
  const fullScript = [
    {
      rowUid: 'r1',
      characterId: 'NAO',
      text: { ja: 'マジかよ！', en: '', ko: '', fr: '' },
      direction: '【驚き】目を見開いて',
    },
    {
      rowUid: 'r2',
      characterId: 'MIKI',
      text: { ja: '落ち着いて。', en: 'Calm down.', ko: '', fr: '' },
      direction: '【冷静】淡々と',
    },
  ];

  // User checked ONLY FR (EN is unchecked!)
  const plan = planFillBlanksPasses({
    targetLangs: ['fr'],
    fillLanguages: true,
    fillDirections: true,
    fullScript,
    targetRowUids: ['r1', 'r2'],
  });

  // r1 lacks EN -> Pass 1 must generate internal EN pivot for r1 ONLY; r2 already has EN & 【冷静】 so skipped in Pass 1
  assert.equal(plan.needsPass1, true);
  assert.deepEqual(plan.pass1TargetRowUids, ['r1']);
  assert.deepEqual(plan.pass1RowNeeds.r1, {
    langs: ['en'],
    needsDirection: false,
    needsEmotionOnly: false,
    isInternalEnPivot: true,
  });
  // Both r1 and r2 need FR in Pass 2
  assert.equal(plan.needsPass2FrPivot, true);
  assert.deepEqual(plan.pass2FrTargetRowUids, ['r1', 'r2']);

  // Resolve English pivot map for Pass 2
  const pivotMap = resolveEnglishPivotMap({
    fullScript,
    pass1Items: [{ rowUid: 'r1', en: 'No way!' }],
  });
  assert.equal(pivotMap.r1.en, 'No way!');
  assert.equal(pivotMap.r2.en, 'Calm down.');

  // Combine Pass 1 (internal EN) + Pass 2 (FR): internal EN MUST be stripped because 'en' is NOT in targetLangs!
  const combined = combineFillBlanksPassResults({
    targetRowUids: ['r1', 'r2'],
    targetLangs: ['fr'],
    fillLanguages: true,
    fillDirections: true,
    pass1Items: [{ rowUid: 'r1', en: 'No way!' }],
    pass2FrItems: [
      { rowUid: 'r1', fr: 'Pas possible !' },
      { rowUid: 'r2', fr: 'Calme-toi.' },
    ],
  });

  assert.deepEqual(combined, [
    { rowUid: 'r1', fr: 'Pas possible !' },
    { rowUid: 'r2', fr: 'Calme-toi.' },
  ]);
});

test('planFillBlanksPasses detects missingEmotionRows on plain-text directions, skips Pass 1 when FR rows already have EN & emotion, and skips Pass 2 when FR is unchecked', () => {
  const fullScript = [
    {
      rowUid: 'r1',
      characterId: 'NAO',
      text: { ja: '行くぞ！', en: "Let's go!", ko: '', fr: '' },
      direction: '【興奮】元気よく',
    },
    {
      rowUid: 'r2',
      characterId: 'JUN',
      text: { ja: 'まあ待て。', en: 'Hold on.', ko: '잠깐.', fr: 'Attends.' },
      direction: '静かに制止する', // plain-text direction without 【感情】 tag
    },
  ];

  // Case A: Only FR checked on r1 (EN+【興奮】 already exist) -> skip Pass 1, run Pass 2 directly
  const frOnlyPlan = planFillBlanksPasses({
    targetLangs: ['fr'],
    fillLanguages: true,
    fillDirections: true,
    fullScript,
    targetRowUids: ['r1'],
  });
  assert.equal(frOnlyPlan.needsPass1, false);
  assert.deepEqual(frOnlyPlan.pass1TargetRowUids, []);
  assert.equal(frOnlyPlan.needsPass2FrPivot, true);
  assert.deepEqual(frOnlyPlan.pass2FrTargetRowUids, ['r1']);

  // Case B: Row r2 has all 4 languages filled + plain-text direction without 【感情】 -> Pass 1 must run with needsEmotionOnly=true
  const emotionOnlyPlan = planFillBlanksPasses({
    targetLangs: ['ja', 'en', 'ko', 'fr'],
    fillLanguages: true,
    fillDirections: true,
    fullScript,
    targetRowUids: ['r2'],
  });
  assert.equal(emotionOnlyPlan.needsPass1, true);
  assert.deepEqual(emotionOnlyPlan.pass1TargetRowUids, ['r2']);
  assert.deepEqual(emotionOnlyPlan.pass1RowNeeds.r2, {
    langs: [],
    needsDirection: false,
    needsEmotionOnly: true,
    isInternalEnPivot: false,
  });
  assert.equal(emotionOnlyPlan.needsPass2FrPivot, false);
});


