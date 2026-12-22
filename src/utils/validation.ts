import {
  ALL_LANGUAGES,
  AudioCellState,
  AudioTakeRecord,
  CharacterProfile,
  LanguageCode,
  PRIMARY_TTS_MODEL,
  RowCellError,
  ScriptRow,
} from '../types/studio';
import { countCellLines } from './spreadsheet';

/**
 * Matches Hiragana, Katakana, Half-width Katakana, or CJK Unified Ideographs (Kanji).
 */
const JAPANESE_CHAR_REGEX = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF\uFF65-\uFF9F\u4E00-\u9FFF\u3400-\u4DBF]/;

export function containsJapaneseCharacters(text: string): boolean {
  if (!text) return false;
  return JAPANESE_CHAR_REGEX.test(text);
}

export interface CellValidationIssue {
  kind: 'empty' | 'japanese_contamination' | 'line_count_mismatch';
  severity: 'error' | 'warning';
  message: string;
}

export interface RowValidationSummary {
  byLang: Record<LanguageCode, CellValidationIssue[]>;
  hasAnyIssue: boolean;
  hasMissingAnyLang: boolean;
  hasContamination: boolean;
}

/**
 * Validates a single row across all 4 languages without EVER mutating or auto-fixing text.
 */
export function validateScriptRow(row: ScriptRow): RowValidationSummary {
  const byLang: Record<LanguageCode, CellValidationIssue[]> = {
    ja: [],
    en: [],
    ko: [],
    fr: [],
  };

  const jaLines = countCellLines(row.text.ja);

  for (const lang of ALL_LANGUAGES) {
    const val = row.text[lang] ?? '';
    if (val.trim().length === 0) {
      byLang[lang].push({
        kind: 'empty',
        severity: 'warning',
        message: '未入力（音声生成対象外）',
      });
      continue;
    }

    if ((lang === 'en' || lang === 'fr') && containsJapaneseCharacters(val)) {
      byLang[lang].push({
        kind: 'japanese_contamination',
        severity: 'error',
        message: `${lang.toUpperCase()} に日本語文字が混入しています（手動で確認してください）`,
      });
    }

    if (lang !== 'ja' && jaLines > 0) {
      const langLines = countCellLines(val);
      if (langLines !== jaLines) {
        byLang[lang].push({
          kind: 'line_count_mismatch',
          severity: 'warning',
          message: `改行数がJP(${jaLines}行)と一致しません（現在${langLines}行）`,
        });
      }
    }
  }

  const hasMissingAnyLang = ALL_LANGUAGES.some((l) =>
    byLang[l].some((issue) => issue.kind === 'empty')
  );
  const hasContamination =
    byLang.en.some((i) => i.kind === 'japanese_contamination') ||
    byLang.fr.some((i) => i.kind === 'japanese_contamination');
  const hasAnyIssue = ALL_LANGUAGES.some((l) => byLang[l].length > 0);

  return {
    byLang,
    hasAnyIssue,
    hasMissingAnyLang,
    hasContamination,
  };
}

export interface ScriptValidationOverview {
  totalRows: number;
  missingCountByLang: Record<LanguageCode, number>;
  contaminationCountByLang: { en: number; fr: number };
  lineMismatchCount: number;
  duplicateIds: string[];
  hasAnyMissingAcross4Langs: boolean;
}

export function validateFullScript(rows: ScriptRow[]): ScriptValidationOverview {
  const missingCountByLang: Record<LanguageCode, number> = {
    ja: 0,
    en: 0,
    ko: 0,
    fr: 0,
  };
  const contaminationCountByLang = { en: 0, fr: 0 };
  let lineMismatchCount = 0;

  const idCounts = new Map<string, number>();

  for (const row of rows) {
    const trimmedId = row.id.trim();
    if (trimmedId) {
      idCounts.set(trimmedId, (idCounts.get(trimmedId) ?? 0) + 1);
    }

    const res = validateScriptRow(row);
    for (const lang of ALL_LANGUAGES) {
      if (res.byLang[lang].some((i) => i.kind === 'empty')) {
        missingCountByLang[lang]++;
      }
      if (res.byLang[lang].some((i) => i.kind === 'line_count_mismatch')) {
        lineMismatchCount++;
      }
    }
    if (res.byLang.en.some((i) => i.kind === 'japanese_contamination')) {
      contaminationCountByLang.en++;
    }
    if (res.byLang.fr.some((i) => i.kind === 'japanese_contamination')) {
      contaminationCountByLang.fr++;
    }
  }

  const duplicateIds = Array.from(idCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([id]) => id);

  const hasAnyMissingAcross4Langs = ALL_LANGUAGES.some(
    (lang) => missingCountByLang[lang] > 0
  );

  return {
    totalRows: rows.length,
    missingCountByLang,
    contaminationCountByLang,
    lineMismatchCount,
    duplicateIds,
    hasAnyMissingAcross4Langs,
  };
}

/**
 * Deterministic FNV-1a 64-bit-like hex hash (fast, synchronous, works identically
 * in Node tests and browsers).
 */
function fnv1aHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function makeAudioKey(rowUid: string, lang: LanguageCode): string {
  return `${rowUid}::${lang}`;
}

/**
 * Computes the audio validity fingerprint for a specific (row, language).
 * Strictly depends on:
 * - Dialogue text for that specific language ONLY (editing EN never invalidates JP/KO/FR!)
 * - Character ID
 * - Voice name
 * - Speaking speed
 * - Intonation mode
 * - Direction (演出・ト書き)
 * - Target TTS model
 */
export function computeAudioFingerprint(params: {
  lang: LanguageCode;
  text: string;
  character: CharacterProfile;
  direction: string;
  ttsModel?: string;
}): string {
  const payload = JSON.stringify({
    v: 1,
    lang: params.lang,
    text: params.text,
    characterId: params.character.id,
    voiceName: params.character.voiceName,
    speed: Number(params.character.speed.toFixed(2)),
    intonationMode: params.character.intonationMode,
    direction: params.direction,
    ttsModel: params.ttsModel ?? PRIMARY_TTS_MODEL,
  });
  return fnv1aHash(payload);
}

/**
 * Resolves the UI state of a specific (row, language) audio cell:
 * - 'empty': dialogue text is blank (cannot generate)
 * - 'generating': actively being synthesized
 * - 'error': last generation failed
 * - 'ready': cached audio exists and fingerprint matches current settings/text
 * - 'stale': cached audio exists, but text/voice/speed/direction/model changed -> 再生成必要
 * - 'ungenerated': no audio cached yet
 */
export function getAudioCellState(params: {
  row: ScriptRow;
  lang: LanguageCode;
  character: CharacterProfile;
  audioMap: Record<string, AudioTakeRecord>;
  generatingKeys: Set<string>;
  errorMap: Record<string, RowCellError>;
  preferredTtsModel?: string;
}): AudioCellState {
  const text = params.row.text[params.lang] ?? '';
  if (text.trim().length === 0) {
    return 'empty';
  }

  const key = makeAudioKey(params.row.uid, params.lang);
  if (params.generatingKeys.has(key)) {
    return 'generating';
  }
  if (params.errorMap[key]) {
    return 'error';
  }

  const cached = params.audioMap[key];
  if (!cached) {
    return 'ungenerated';
  }

  // Validate against both primary model and the model that actually produced it (in case of fallback)
  const expectedWithStoredModel = computeAudioFingerprint({
    lang: params.lang,
    text,
    character: params.character,
    direction: params.row.direction,
    ttsModel: cached.ttsModel,
  });
  const expectedWithPreferredModel = computeAudioFingerprint({
    lang: params.lang,
    text,
    character: params.character,
    direction: params.row.direction,
    ttsModel: params.preferredTtsModel ?? PRIMARY_TTS_MODEL,
  });

  if (
    cached.fingerprint === expectedWithStoredModel ||
    cached.fingerprint === expectedWithPreferredModel
  ) {
    return 'ready';
  }

  return 'stale';
}
