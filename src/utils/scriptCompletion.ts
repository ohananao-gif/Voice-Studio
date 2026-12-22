import { ALL_LANGUAGES, LanguageCode, ScriptRow } from '../types/studio';
import {
  applyLeadingEmotion,
  extractLeadingEmotion,
  inferEmotionFromDirectionText,
  normalizeEmotionId,
} from './emotion';
import { splitCellSubLines } from './spreadsheet';

export interface BlankCompletionOptions {
  fillLanguages: boolean;
  fillDirections: boolean;
}

export interface BlankCompletionSummary {
  missingLangCells: number;
  missingDirectionCells: number;
  /** Rows that already have free-text direction, but have no leading 【感情】 preset tag yet */
  missingEmotionRows: number;
  rowsNeedingWork: number;
  targetRowUids: string[];
}

export interface CompletedRowSuggestion {
  rowUid: string;
  emotion?: string;
  direction?: string;
  ja?: string;
  en?: string;
  ko?: string;
  fr?: string;
}

/**
 * Picks the best available non-empty language text for a row to determine source
 * wording and expected line count (prioritizing Japanese -> English -> Korean -> French).
 */
export function getRowPrimarySourceText(row: ScriptRow): {
  lang: LanguageCode;
  text: string;
} | null {
  for (const lang of ALL_LANGUAGES) {
    const val = row.text[lang];
    if (val && val.trim().length > 0) {
      return { lang, text: val };
    }
  }
  return null;
}

/**
 * Counts how many blank cells and unset emotion tags are eligible for AI completion.
 * Only rows that already have at least one non-empty language line can be completed.
 */
export function countFillableBlanks(
  rows: ScriptRow[],
  targetLangs: LanguageCode[],
  options: BlankCompletionOptions = { fillLanguages: true, fillDirections: true }
): BlankCompletionSummary {
  let missingLangCells = 0;
  let missingDirectionCells = 0;
  let missingEmotionRows = 0;
  const targetRowUids: string[] = [];

  for (const row of rows) {
    const source = getRowPrimarySourceText(row);
    if (!source) continue;

    let rowNeedsWork = false;

    if (options.fillLanguages) {
      for (const lang of targetLangs) {
        if (!row.text[lang] || row.text[lang].trim() === '') {
          missingLangCells++;
          rowNeedsWork = true;
        }
      }
    }

    if (options.fillDirections) {
      if (!row.direction || row.direction.trim() === '') {
        missingDirectionCells++;
        rowNeedsWork = true;
      } else if (extractLeadingEmotion(row.direction) === '') {
        missingEmotionRows++;
        rowNeedsWork = true;
      }
    }

    if (rowNeedsWork) {
      targetRowUids.push(row.uid);
    }
  }

  return {
    missingLangCells,
    missingDirectionCells,
    missingEmotionRows,
    rowsNeedingWork: targetRowUids.length,
    targetRowUids,
  };
}

/**
 * Splits target row UIDs into output chunks (default 15 rows per output chunk)
 * while the full script context is passed alongside each request so story flow never breaks.
 */
export function chunkTargetRowUids(rowUids: string[], chunkSize = 15): string[][] {
  if (rowUids.length === 0) return [];
  const size = Math.max(1, chunkSize);
  const chunks: string[][] = [];
  for (let i = 0; i < rowUids.length; i += size) {
    chunks.push(rowUids.slice(i, i + size));
  }
  return chunks;
}

/**
 * Aligns line break count of a newly generated translation to match the source cell's line count.
 * - If source has 1 line, collapses accidental newlines into single spaces.
 * - If source has N lines and generated has > N lines, joins trailing lines cleanly.
 */
export function normalizeLineCountToSource(
  translatedText: string,
  sourceText: string
): string {
  const cleaned = translatedText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) return '';

  const sourceLineCount = splitCellSubLines(sourceText).length;
  if (sourceLineCount <= 1) {
    return cleaned
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' ');
  }

  const lines = cleaned
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  if (lines.length <= sourceLineCount) {
    return lines.join('\n');
  }

  const head = lines.slice(0, sourceLineCount - 1);
  const tail = lines.slice(sourceLineCount - 1).join(' ');
  return [...head, tail].join('\n');
}

/**
 * Merges AI-generated suggestions into ScriptRow[] STRICTLY for currently blank cells
 * and unset leading emotion tags.
 * - Existing non-empty language cells are NEVER overwritten.
 * - Existing free-text direction wording is NEVER overwritten (only a missing leading
 *   `【感情】` tag may be prepended when the emotion dropdown is currently "指定なし").
 * - Rows that already start with a valid `【感情】` tag are completely untouched.
 */
export function mergeBlankCompletionResults(params: {
  rows: ScriptRow[];
  targetLangs: LanguageCode[];
  suggestions: CompletedRowSuggestion[];
  options?: BlankCompletionOptions;
}): {
  rows: ScriptRow[];
  filledLangCells: number;
  filledDirections: number;
  filledEmotions: number;
  updatedRowCount: number;
} {
  const options = params.options ?? { fillLanguages: true, fillDirections: true };
  const targetLangSet = new Set<LanguageCode>(params.targetLangs);
  const suggestionMap = new Map<string, CompletedRowSuggestion>();
  for (const s of params.suggestions) {
    if (s && s.rowUid) {
      suggestionMap.set(s.rowUid, s);
    }
  }

  let filledLangCells = 0;
  let filledDirections = 0;
  let filledEmotions = 0;
  let updatedRowCount = 0;

  const nextRows = params.rows.map((row) => {
    const sug = suggestionMap.get(row.uid);
    if (!sug) return row;

    const source = getRowPrimarySourceText(row);
    if (!source) return row;

    let changed = false;
    let nextText = row.text;
    let nextDirection = row.direction;

    if (options.fillLanguages) {
      for (const lang of ALL_LANGUAGES) {
        if (!targetLangSet.has(lang)) continue;
        // Strict non-overwrite guarantee: skip any cell that already has user text
        if (row.text[lang] && row.text[lang].trim().length > 0) continue;

        const candidate = sug[lang];
        if (typeof candidate === 'string' && candidate.trim().length > 0) {
          const normalized = normalizeLineCountToSource(candidate, source.text);
          if (normalized.length > 0) {
            if (nextText === row.text) {
              nextText = { ...row.text };
            }
            nextText[lang] = normalized;
            filledLangCells++;
            changed = true;
          }
        }
      }
    }

    if (options.fillDirections) {
      const existingDir = (row.direction ?? '').trim();
      const existingEmotion = extractLeadingEmotion(existingDir);

      if (!existingDir) {
        // Blank direction cell: fill both emotion tag and acting direction
        const rawDir = (sug.direction ?? '').trim();
        const resolvedEmotion =
          normalizeEmotionId(sug.emotion ?? '') ||
          extractLeadingEmotion(rawDir) ||
          inferEmotionFromDirectionText(rawDir);

        const combined = resolvedEmotion
          ? applyLeadingEmotion(rawDir, resolvedEmotion)
          : rawDir;

        if (combined.trim().length > 0) {
          nextDirection = combined;
          filledDirections++;
          if (resolvedEmotion) filledEmotions++;
          changed = true;
        }
      } else if (!existingEmotion) {
        // Existing free-text direction WITHOUT leading 【感情】 tag:
        // preserve the user's original wording verbatim and prepend ONLY the inferred 【感情】 tag!
        const resolvedEmotion =
          normalizeEmotionId(sug.emotion ?? '') ||
          inferEmotionFromDirectionText(existingDir);

        if (resolvedEmotion) {
          nextDirection = applyLeadingEmotion(row.direction, resolvedEmotion);
          filledEmotions++;
          changed = true;
        }
      }
      // If existingEmotion is already set, leave both emotion and direction completely untouched.
    }

    if (!changed) return row;
    updatedRowCount++;
    return {
      ...row,
      text: nextText,
      direction: nextDirection,
    };
  });

  return {
    rows: nextRows,
    filledLangCells,
    filledDirections,
    filledEmotions,
    updatedRowCount,
  };
}

export interface FillBlanksRowInputLike {
  rowUid: string;
  characterId: string;
  text: Record<LanguageCode, string>;
  direction: string;
}

export interface Pass1RowNeed {
  langs: LanguageCode[];
  needsDirection: boolean;
  needsEmotionOnly: boolean;
  isInternalEnPivot: boolean;
}

export interface FillBlanksExecutionPlan {
  needsPass1: boolean;
  pass1TargetRowUids: string[];
  pass1RowNeeds: Record<string, Pass1RowNeed>;
  needsPass2FrPivot: boolean;
  pass2FrTargetRowUids: string[];
}

/**
 * Plans the 2-pass strict English-pivot completion pipeline:
 * - Pass 1 generates non-FR target languages (JP/EN/KO), blank directions + emotions,
 *   missing emotions on existing plain-text directions, AND an internal English pivot
 *   whenever FR is requested on a row whose EN cell is currently blank.
 * - Pass 2 ALWAYS generates FR strictly from finalized English (existing EN or Pass 1 EN pivot).
 * - If FR is not requested (or already filled), Pass 2 is skipped completely.
 * - If only FR is requested and all target rows already have EN & leading emotion tags, Pass 1 is skipped.
 */
export function planFillBlanksPasses(params: {
  targetLangs: LanguageCode[];
  fillLanguages: boolean;
  fillDirections: boolean;
  fullScript: FillBlanksRowInputLike[];
  targetRowUids: string[];
}): FillBlanksExecutionPlan {
  const rowMap = new Map(params.fullScript.map((r) => [r.rowUid, r]));
  const pass1TargetRowUids: string[] = [];
  const pass1RowNeeds: Record<string, Pass1RowNeed> = {};
  const pass2FrTargetRowUids: string[] = [];

  for (const rowUid of params.targetRowUids) {
    const row = rowMap.get(rowUid);
    if (!row) continue;

    const hasAnySource = ALL_LANGUAGES.some(
      (lang) => Boolean(row.text[lang] && row.text[lang].trim().length > 0)
    );
    if (!hasAnySource) continue;

    const missingLangs = params.fillLanguages
      ? params.targetLangs.filter((l) => !row.text[l] || row.text[l].trim() === '')
      : [];

    const needsFr = missingLangs.includes('fr');
    const hasExistingEn = Boolean(row.text.en && row.text.en.trim().length > 0);
    const isDirectionBlank = !row.direction || row.direction.trim() === '';
    const needsDirection = params.fillDirections && isDirectionBlank;
    const needsEmotionOnly =
      params.fillDirections &&
      !isDirectionBlank &&
      extractLeadingEmotion(row.direction) === '';

    // Pass 1 never generates FR directly; FR is strictly deferred to Pass 2 (EN -> FR).
    const pass1Langs: LanguageCode[] = missingLangs.filter((l) => l !== 'fr');
    let isInternalEnPivot = false;

    if (needsFr && !hasExistingEn && !pass1Langs.includes('en')) {
      pass1Langs.push('en');
      isInternalEnPivot = true;
    }

    if (pass1Langs.length > 0 || needsDirection || needsEmotionOnly) {
      pass1TargetRowUids.push(rowUid);
      pass1RowNeeds[rowUid] = {
        langs: pass1Langs,
        needsDirection,
        needsEmotionOnly,
        isInternalEnPivot,
      };
    }

    if (needsFr) {
      pass2FrTargetRowUids.push(rowUid);
    }
  }

  return {
    needsPass1: pass1TargetRowUids.length > 0,
    pass1TargetRowUids,
    pass1RowNeeds,
    needsPass2FrPivot: pass2FrTargetRowUids.length > 0,
    pass2FrTargetRowUids,
  };
}

/**
 * Resolves the finalized English pivot text and finalized acting direction for every row
 * in the script by layering Pass 1 outputs onto existing non-empty cells.
 */
export function resolveEnglishPivotMap(params: {
  fullScript: FillBlanksRowInputLike[];
  pass1Items: CompletedRowSuggestion[];
}): Record<string, { en: string; direction: string }> {
  const pass1Map = new Map(params.pass1Items.map((it) => [it.rowUid, it]));
  const result: Record<string, { en: string; direction: string }> = {};

  for (const row of params.fullScript) {
    const p1 = pass1Map.get(row.rowUid);
    const existingEn = (row.text.en ?? '').trim();
    const resolvedEn = existingEn || (p1?.en ?? '').trim();

    const existingDir = (row.direction ?? '').trim();
    const existingEmotion = extractLeadingEmotion(existingDir);
    let resolvedDir = existingDir;

    if (!resolvedDir && p1) {
      const rawDir = (p1.direction ?? '').trim();
      const resolvedEmotion =
        normalizeEmotionId(p1.emotion ?? '') ||
        extractLeadingEmotion(rawDir) ||
        inferEmotionFromDirectionText(rawDir);
      resolvedDir = resolvedEmotion ? applyLeadingEmotion(rawDir, resolvedEmotion) : rawDir;
    } else if (resolvedDir && !existingEmotion && p1) {
      const resolvedEmotion =
        normalizeEmotionId(p1.emotion ?? '') ||
        inferEmotionFromDirectionText(resolvedDir);
      if (resolvedEmotion) {
        resolvedDir = applyLeadingEmotion(resolvedDir, resolvedEmotion);
      }
    }

    result[row.rowUid] = {
      en: resolvedEn,
      direction: resolvedDir,
    };
  }

  return result;
}

/**
 * Combines Pass 1 and Pass 2 (EN->FR) suggestions into the final API response items,
 * stripping any internal English pivot when 'en' was NOT in targetLangs.
 */
export function combineFillBlanksPassResults(params: {
  targetRowUids: string[];
  targetLangs: LanguageCode[];
  fillLanguages: boolean;
  fillDirections: boolean;
  pass1Items: CompletedRowSuggestion[];
  pass2FrItems: CompletedRowSuggestion[];
}): CompletedRowSuggestion[] {
  const allowedLangs = new Set<LanguageCode>(
    params.fillLanguages ? params.targetLangs : []
  );
  const pass1Map = new Map(params.pass1Items.map((it) => [it.rowUid, it]));
  const pass2Map = new Map(params.pass2FrItems.map((it) => [it.rowUid, it]));

  const combined: CompletedRowSuggestion[] = [];

  for (const rowUid of params.targetRowUids) {
    const p1 = pass1Map.get(rowUid);
    const p2 = pass2Map.get(rowUid);
    if (!p1 && !p2) continue;

    const item: CompletedRowSuggestion = { rowUid };

    if (params.fillDirections && p1) {
      const normalizedEmotion = normalizeEmotionId(p1.emotion ?? '');
      if (normalizedEmotion) item.emotion = normalizedEmotion;
      if (p1.direction && p1.direction.trim()) item.direction = p1.direction.trim();
    }

    if (allowedLangs.has('ja') && p1?.ja?.trim()) item.ja = p1.ja;
    if (allowedLangs.has('en') && p1?.en?.trim()) item.en = p1.en;
    if (allowedLangs.has('ko') && p1?.ko?.trim()) item.ko = p1.ko;
    if (allowedLangs.has('fr') && p2?.fr?.trim()) item.fr = p2.fr;

    combined.push(item);
  }

  return combined;
}


