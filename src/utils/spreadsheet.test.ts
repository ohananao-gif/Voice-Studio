import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CHARACTERS } from '../types/studio';
import {
  parseSpreadsheetInput,
  resolveCharacterId,
  serializeSpreadsheet,
  splitCellSubLines,
} from './spreadsheet';

test('resolves character aliases and partial matches accurately', () => {
  assert.equal(resolveCharacterId('NAO', DEFAULT_CHARACTERS), 'NAO');
  assert.equal(resolveCharacterId('ナレ', DEFAULT_CHARACTERS), 'NARRATION');
  assert.equal(resolveCharacterId('ナレーション', DEFAULT_CHARACTERS), 'NARRATION');
  assert.equal(resolveCharacterId('TA-KA', DEFAULT_CHARACTERS), 'TAKA');
  assert.equal(resolveCharacterId('TAKA', DEFAULT_CHARACTERS), 'TAKA');
  assert.equal(resolveCharacterId('シェルフ', DEFAULT_CHARACTERS), 'SHELF');
  assert.equal(resolveCharacterId('店長', DEFAULT_CHARACTERS), 'TATU');
});

test('parses 6-column TSV with quoted in-cell newlines and header auto-skip without modifying text', () => {
  const tsv = [
    'キャラクター\t日本語（JP）\t英語（EN）\t韓国語（KO）\tフランス語（FR）\t演出・ト書き',
    'ナレ\t"1行目のセリフ。\n2行目のセリフ！"\t"First line.\nSecond line!"\t"첫 줄.\n둘째 줄!"\t"Première ligne.\nDeuxième ligne !"\t明るく軽快に',
    'TA-KA\tクールに行こう\tLet\'s stay cool\t쿨하게 가자\tRestons calmes\t落ち着いた声で',
  ].join('\n');

  const result = parseSpreadsheetInput(tsv, DEFAULT_CHARACTERS);
  assert.equal(result.detectedFormat, '6col');
  assert.equal(result.detectedDelimiter, '\t');
  assert.equal(result.skippedHeader, true);
  assert.equal(result.rows.length, 2);

  // Row 1 checks: auto sequential ID + alias mapping + exact multiline preservation
  assert.equal(result.rows[0].id, '001');
  assert.equal(result.rows[0].characterId, 'NARRATION');
  assert.equal(result.rows[0].text.ja, '1行目のセリフ。\n2行目のセリフ！');
  assert.equal(result.rows[0].text.en, 'First line.\nSecond line!');
  assert.equal(result.rows[0].text.ko, '첫 줄.\n둘째 줄!');
  assert.equal(result.rows[0].text.fr, 'Première ligne.\nDeuxième ligne !');
  assert.equal(result.rows[0].direction, '明るく軽快に');
  assert.deepEqual(splitCellSubLines(result.rows[0].text.ja), [
    '1行目のセリフ。',
    '2行目のセリフ！',
  ]);

  // Row 2 checks
  assert.equal(result.rows[1].id, '002');
  assert.equal(result.rows[1].characterId, 'TAKA');
});

test('parses legacy 3-column CSV without auto-translating EN/KO/FR', () => {
  const csv = [
    'キャラクター,セリフ,演出・ト書き',
    'NAO,"熱血で\n行くぞ！",元気よく',
    'OYA,まかせてください,ノリ良く',
  ].join('\n');

  const result = parseSpreadsheetInput(csv, DEFAULT_CHARACTERS);
  assert.equal(result.detectedFormat, '3col');
  assert.equal(result.skippedHeader, true);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].id, '001');
  assert.equal(result.rows[0].characterId, 'NAO');
  assert.equal(result.rows[0].text.ja, '熱血で\n行くぞ！');
  // Must remain empty — never auto-translated
  assert.equal(result.rows[0].text.en, '');
  assert.equal(result.rows[0].text.ko, '');
  assert.equal(result.rows[0].text.fr, '');
});

test('round-trips 6-column CSV/TSV export preserving quotes and multiline cells verbatim', () => {
  const tsv = [
    'キャラクター\t日本語（JP）\t英語（EN）\t韓国語（KO）\tフランス語（FR）\t演出・ト書き',
    'SHELF\t"「了解」\nすぐやるよ"\t"He said ""OK""\nRight away"\t"알겠어\n바로 할게"\t"D’accord,\ntout de suite"\tキュートに',
  ].join('\n');

  const parsed = parseSpreadsheetInput(tsv, DEFAULT_CHARACTERS);
  const csvOut = serializeSpreadsheet(parsed.rows, DEFAULT_CHARACTERS, ',', true);
  const reParsed = parseSpreadsheetInput(csvOut, DEFAULT_CHARACTERS);

  assert.equal(reParsed.detectedFormat, '6col');
  assert.equal(reParsed.rows.length, 1);
  assert.equal(reParsed.rows[0].id, '001');
  assert.equal(reParsed.rows[0].characterId, 'SHELF');
  assert.equal(reParsed.rows[0].text.ja, '「了解」\nすぐやるよ');
  assert.equal(reParsed.rows[0].text.en, 'He said "OK"\nRight away');
  assert.equal(reParsed.rows[0].text.fr, 'D’accord,\ntout de suite');
  assert.equal(reParsed.rows[0].direction, 'キュートに');
});
