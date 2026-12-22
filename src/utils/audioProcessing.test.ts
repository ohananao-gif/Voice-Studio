import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioTakeRecord, DEFAULT_CHARACTERS, ScriptRow } from '../types/studio';
import {
  buildWavFileName,
  bytesToBase64,
  DEFAULT_SAMPLE_RATE,
  encodeWav,
  generateFourLanguageScriptTxt,
  generateLanguageSrt,
  parseWavOrPcm,
  splitBatchAudioWithDP,
  splitWavBySubLines,
} from './audioProcessing';
import { makeAudioKey } from './validation';
import { buildZipManifestPreview } from './zipExporter';

/** Helper to synthesize a sine wave tone burst of durationSec seconds */
function makeToneSamples(durationSec: number, freqHz = 440, amplitude = 12000): Int16Array {
  const n = Math.floor(DEFAULT_SAMPLE_RATE * durationSec);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.round(Math.sin((2 * Math.PI * freqHz * i) / DEFAULT_SAMPLE_RATE) * amplitude);
  }
  return out;
}

function makeSilenceSamples(durationSec: number): Int16Array {
  return new Int16Array(Math.floor(DEFAULT_SAMPLE_RATE * durationSec));
}

function concatInt16(arrays: Int16Array[]): Int16Array {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const merged = new Int16Array(total);
  let offset = 0;
  for (const a of arrays) {
    merged.set(a, offset);
    offset += a.length;
  }
  return merged;
}

test('encodes and parses RIFF WAV with exact sample rate and duration', () => {
  const tone = makeToneSamples(1.5);
  const wav = encodeWav(tone, DEFAULT_SAMPLE_RATE);
  const parsed = parseWavOrPcm(wav);
  assert.equal(parsed.sampleRate, DEFAULT_SAMPLE_RATE);
  assert.equal(parsed.channels, 1);
  assert.equal(parsed.samples.length, tone.length);
  assert.ok(Math.abs(parsed.durationSec - 1.5) < 0.001);
});

test('splitBatchAudioWithDP accurately segments 3 utterances separated by 1.2s silence', () => {
  const combined = concatInt16([
    makeSilenceSamples(0.2),
    makeToneSamples(1.0, 440),
    makeSilenceSamples(1.2),
    makeToneSamples(1.6, 520),
    makeSilenceSamples(1.2),
    makeToneSamples(0.8, 600),
    makeSilenceSamples(0.2),
  ]);
  const batchWav = encodeWav(combined, DEFAULT_SAMPLE_RATE);
  const segments = splitBatchAudioWithDP(batchWav, [
    'こんにちは！',
    '今日も最高に楽しい収録を始めよう！',
    'いくぞ！',
  ]);

  assert.equal(segments.length, 3);
  // Each cut clip should closely match the original spoken tone duration (+small edge pad)
  assert.ok(segments[0].durationSec >= 0.9 && segments[0].durationSec <= 1.25);
  assert.ok(segments[1].durationSec >= 1.5 && segments[1].durationSec <= 1.85);
  assert.ok(segments[2].durationSec >= 0.7 && segments[2].durationSec <= 1.05);
});

test('splitWavBySubLines divides multi-line WAV proportionally by character ratio', () => {
  const wav = encodeWav(makeToneSamples(3.0), DEFAULT_SAMPLE_RATE);
  const subClips = splitWavBySubLines(wav, ['あああああ', 'いいいいいいいいいい']); // 5 : 10 => 1.0s : 2.0s
  assert.equal(subClips.length, 2);
  assert.ok(Math.abs(subClips[0].durationSec - 1.0) < 0.05);
  assert.ok(Math.abs(subClips[1].durationSec - 2.0) < 0.05);
});

test('buildWavFileName produces exact 3-digit sequential sanitized filename', () => {
  assert.equal(
    buildWavFileName(1, 'ここは東京・下町の小さな制作スタジオ。', 'ja'),
    '001_ここは東京・下町の小_JP.wav'
  );
  assert.equal(
    buildWavFileName(12, 'Wait: "Where?" / now!', 'en'),
    '012_Wait_Where_EN.wav'
  );
});

test('generateLanguageSrt keeps monotonic timestamps, verbatim text, and splits in-cell newlines', () => {
  const rows: ScriptRow[] = [
    {
      uid: 'r1',
      id: '001',
      characterId: 'NAO',
      text: {
        ja: '1行目\n2行目だよ',
        en: 'Line one\nLine two here',
        ko: '첫줄\n둘째줄',
        fr: 'Ligne un\nLigne deux',
      },
      direction: '',
    },
    {
      uid: 'r2',
      id: '002',
      characterId: 'OYA',
      text: {
        ja: '了解！',
        en: 'Got it!',
        ko: '알겠어!',
        fr: 'Compris !',
      },
      direction: '',
    },
  ];

  const wav1 = bytesToBase64(encodeWav(makeToneSamples(2.0), DEFAULT_SAMPLE_RATE));
  const wav2 = bytesToBase64(encodeWav(makeToneSamples(1.2), DEFAULT_SAMPLE_RATE));

  const audioMap: Record<string, AudioTakeRecord> = {
    [makeAudioKey('r1', 'en')]: {
      key: makeAudioKey('r1', 'en'),
      rowUid: 'r1',
      lang: 'en',
      wavBase64: wav1,
      durationSec: 2.0,
      fingerprint: 'fp1',
      ttsModel: 'gemini-3.8-flash-tts',
      generatedAt: 1,
    },
    [makeAudioKey('r2', 'en')]: {
      key: makeAudioKey('r2', 'en'),
      rowUid: 'r2',
      lang: 'en',
      wavBase64: wav2,
      durationSec: 1.2,
      fingerprint: 'fp2',
      ttsModel: 'gemini-3.8-flash-tts',
      generatedAt: 1,
    },
  };

  const srt = generateLanguageSrt({
    rows,
    lang: 'en',
    audioMap,
    interLineGapSec: 0.4,
  });

  assert.equal(srt.fileName, '全編字幕_EN.srt');
  assert.equal(srt.entries.length, 3);
  assert.equal(srt.entries[0].text, 'Line one');
  assert.equal(srt.entries[1].text, 'Line two here');
  assert.equal(srt.entries[2].text, 'Got it!');

  // Verify strict monotonic progression
  for (let i = 0; i < srt.entries.length; i++) {
    assert.ok(srt.entries[i].endSec > srt.entries[i].startSec);
    if (i > 0) {
      assert.ok(srt.entries[i].startSec >= srt.entries[i - 1].endSec);
    }
  }
  // Row 2 starts after Row 1 total (2.0s) + interLineGapSec (0.4s) = 2.4s
  assert.ok(Math.abs(srt.entries[2].startSec - 2.4) < 0.01);
});

test('generateFourLanguageScriptTxt ALWAYS includes all 4 languages even when only EN is selected', () => {
  const rows: ScriptRow[] = [
    {
      uid: 'r1',
      id: '001',
      characterId: 'NAO',
      text: {
        ja: '日本語セリフ',
        en: 'English line',
        ko: '한국어 대사',
        fr: 'Réplique française',
      },
      direction: '熱血で',
    },
  ];
  const wavEn = bytesToBase64(encodeWav(makeToneSamples(1.5), DEFAULT_SAMPLE_RATE));
  const audioMap: Record<string, AudioTakeRecord> = {
    [makeAudioKey('r1', 'en')]: {
      key: makeAudioKey('r1', 'en'),
      rowUid: 'r1',
      lang: 'en',
      wavBase64: wavEn,
      durationSec: 1.5,
      fingerprint: 'fp',
      ttsModel: 'gemini-3.8-flash-tts',
      generatedAt: 1,
    },
  };

  const txt = generateFourLanguageScriptTxt({
    rows,
    characters: DEFAULT_CHARACTERS,
    audioMap,
    selectedExportLangs: ['en'],
  });

  assert.ok(txt.includes('[JP] 日本語セリフ'));
  assert.ok(txt.includes('[EN] English line'));
  assert.ok(txt.includes('[FR] Réplique française'));
  assert.ok(txt.includes('[KO] 한국어 대사'));
  assert.ok(txt.includes('001_English_li_EN.wav'));
});

test('buildZipManifestPreview counts pending auto-generation rows and expected WAVs strictly for checked languages', () => {
  const rows: ScriptRow[] = [
    {
      uid: 'r1',
      id: '001',
      characterId: 'NAO',
      text: {
        ja: '1行目\n2行目',
        en: 'Line one\nLine two',
        ko: '첫줄\n둘째줄',
        fr: '',
      },
      direction: '元気よく',
    },
    {
      uid: 'r2',
      id: '002',
      characterId: 'OYA',
      text: {
        ja: '了解！',
        en: 'Got it!',
        ko: '알겠어!',
        fr: 'Compris !',
      },
      direction: '',
    },
  ];

  // Only EN is checked, and no audio is generated yet
  const manifest = buildZipManifestPreview({
    rows,
    characters: DEFAULT_CHARACTERS,
    selectedLangs: ['en'],
    audioMap: {},
  });

  // EN has 2 non-empty rows producing 3 expected WAV clips (2 + 1)
  assert.equal(manifest.pendingGenerationRowsByLang.en, 2);
  assert.equal(manifest.totalPendingGenerationRows, 2);
  assert.equal(manifest.wavFilesByLang.en.length, 3);
  assert.equal(manifest.totalWavCount, 3);
  // Unchecked languages must stay strictly 0
  assert.equal(manifest.pendingGenerationRowsByLang.ja, 0);
  assert.equal(manifest.wavFilesByLang.ja.length, 0);
  assert.deepEqual(manifest.srtFiles, ['全編字幕_EN.srt']);
});

