import {
  ALL_LANGUAGES,
  CharacterProfile,
  LanguageCode,
  ScriptRow,
} from '../types/studio';

export type DelimiterType = '\t' | ',';

export interface ParsedSpreadsheetResult {
  rows: ScriptRow[];
  detectedFormat: '6col' | '3col';
  detectedDelimiter: DelimiterType;
  skippedHeader: boolean;
  warnings: string[];
}

/**
 * Generates a stable unique identifier for React keys and IndexedDB records.
 */
export function createRowUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Auto-detects whether input text is tab-separated (TSV, e.g., copy-pasted from
 * Google Sheets / Excel) or comma-separated (CSV), taking quoted strings into account.
 */
export function detectDelimiter(raw: string): DelimiterType {
  const sample = raw.slice(0, 4000);
  let inQuotes = false;
  let tabs = 0;
  let commas = 0;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\t') tabs++;
      else if (ch === ',') commas++;
    }
  }
  return tabs >= commas && tabs > 0 ? '\t' : ',';
}

/**
 * RFC-4180 compliant delimiter-separated values parser.
 * Preserves in-cell newlines (\n), escaped double quotes (""), and exact text
 * without trimming internal content or altering user wording.
 */
export function parseDelimitedText(
  rawInput: string,
  delimiter?: DelimiterType
): { records: string[][]; delimiter: DelimiterType } {
  // Strip UTF-8 BOM if present, normalize CRLF / CR to LF
  const cleaned = rawInput.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const sep = delimiter ?? detectDelimiter(cleaned);

  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStartedWithQuote = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"' && currentField.length === 0 && !fieldStartedWithQuote) {
        inQuotes = true;
        fieldStartedWithQuote = true;
      } else if (ch === sep) {
        currentRow.push(currentField);
        currentField = '';
        fieldStartedWithQuote = false;
      } else if (ch === '\n') {
        currentRow.push(currentField);
        records.push(currentRow);
        currentRow = [];
        currentField = '';
        fieldStartedWithQuote = false;
      } else {
        currentField += ch;
      }
    }
  }

  // Flush last field/row if non-empty
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    records.push(currentRow);
  }

  // Drop trailing completely-empty rows caused by trailing newlines
  while (
    records.length > 0 &&
    records[records.length - 1].every((cell) => cell === '')
  ) {
    records.pop();
  }

  return { records, delimiter: sep };
}

/**
 * Checks whether the first row looks like a header row for either the 6-column
 * standard format or legacy 3-column format.
 */
export function isLikelyHeaderRow(row: string[]): boolean {
  if (!row || row.length === 0) return false;
  const normalized = row.map((cell) => cell.trim().toLowerCase());
  const first = normalized[0] ?? '';
  const second = normalized[1] ?? '';
  const third = normalized[2] ?? '';

  const charHeaders = [
    'キャラクター',
    'キャラ',
    'キャラクター名',
    'キャラ名',
    '話者',
    'character',
    'speaker',
    'cast',
  ];
  const jpHeaders = [
    '日本語',
    '日本語（jp）',
    '日本語(jp)',
    'jp',
    'ja',
    'セリフ',
    '台詞',
    '本文',
    'japanese',
    'dialogue',
    'script',
  ];
  const enHeaders = ['英語', '英語（en）', '英語(en)', 'en', 'english'];

  const firstIsChar = charHeaders.some(
    (h) => first === h || first.includes('キャラ') || first.includes('speaker')
  );
  const secondIsJp = jpHeaders.some(
    (h) => second === h || second.includes('セリフ') || second.includes('日本語')
  );
  const thirdIsEn =
    third.length > 0 && enHeaders.some((h) => third === h || third.includes('英語'));

  if (firstIsChar && (secondIsJp || thirdIsEn)) return true;
  if (secondIsJp && thirdIsEn) return true;
  return false;
}

/**
 * Resolves a speaker label from a spreadsheet into a registered characterId
 * using exact ID match, display name match, alias match, and partial match.
 */
export function resolveCharacterId(
  rawSpeaker: string,
  characters: CharacterProfile[]
): string {
  const trimmed = rawSpeaker.trim();
  if (!trimmed) {
    return characters[0]?.id ?? 'NAO';
  }
  const lower = trimmed.toLowerCase();
  const compact = lower.replace(/[\s\-_・]/g, '');

  // 1. Exact ID or displayName or name match
  for (const ch of characters) {
    if (
      ch.id.toLowerCase() === lower ||
      ch.name.toLowerCase() === lower ||
      ch.displayName.toLowerCase() === lower
    ) {
      return ch.id;
    }
  }

  // 2. Exact alias match (including compact hyphen-less comparison e.g. TA-KA / TAKA)
  for (const ch of characters) {
    for (const alias of ch.aliases) {
      const aliasLower = alias.toLowerCase();
      const aliasCompact = aliasLower.replace(/[\s\-_・]/g, '');
      if (aliasLower === lower || aliasCompact === compact) {
        return ch.id;
      }
    }
  }

  // 3. Partial match against aliases, ID, and displayName
  for (const ch of characters) {
    const candidates = [ch.id, ch.name, ch.displayName, ...ch.aliases]
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    if (candidates.some((c) => lower.includes(c) || c.includes(lower))) {
      return ch.id;
    }
  }

  return characters[0]?.id ?? 'NAO';
}

/**
 * Detects whether parsed records represent the 6-column standard 4-language format
 * (Character / JP / EN / KO / FR / Direction) or the legacy 3-column (Character / JP / Direction) format.
 */
function detectColumnLayout(
  records: string[][],
  headerRow: string[] | null
): '6col' | '3col' {
  if (headerRow) {
    const joined = headerRow.map((h) => h.trim().toLowerCase()).join('|');
    if (
      headerRow.length >= 4 &&
      (joined.includes('英語') ||
        joined.includes('en') ||
        joined.includes('韓国') ||
        joined.includes('ko') ||
        joined.includes('フランス') ||
        joined.includes('fr'))
    ) {
      return '6col';
    }
    if (headerRow.length <= 3) {
      return '3col';
    }
  }

  const maxCols = records.reduce((max, r) => Math.max(max, r.length), 0);
  return maxCols <= 3 ? '3col' : '6col';
}

/**
 * Parses a pasted TSV or uploaded CSV/TSV into ScriptRow[] without modifying any
 * script text. Supports 6-column (Character, JP, EN, KO, FR, Direction) and
 * legacy 3-column (Character, JP, Direction) with EN/KO/FR left blank (never translated).
 */
export function parseSpreadsheetInput(
  rawInput: string,
  characters: CharacterProfile[],
  forcedFormat?: 'auto' | '6col' | '3col'
): ParsedSpreadsheetResult {
  const warnings: string[] = [];
  const { records, delimiter } = parseDelimitedText(rawInput);

  if (records.length === 0) {
    return {
      rows: [],
      detectedFormat: '6col',
      detectedDelimiter: delimiter,
      skippedHeader: false,
      warnings: ['取り込むデータが空です。'],
    };
  }

  const skippedHeader = isLikelyHeaderRow(records[0]);
  const headerRow = skippedHeader ? records[0] : null;
  const dataRecords = skippedHeader ? records.slice(1) : records;

  const detectedFormat: '6col' | '3col' =
    forcedFormat && forcedFormat !== 'auto'
      ? forcedFormat
      : detectColumnLayout(dataRecords, headerRow);

  const rows: ScriptRow[] = [];

  dataRecords.forEach((cols) => {
    // Skip entirely blank separator lines
    if (cols.every((c) => c.trim() === '')) {
      return;
    }

    const autoId = String(rows.length + 1).padStart(3, '0');

    if (detectedFormat === '3col') {
      const rawSpeaker = cols[0] ?? '';
      const jaText = cols[1] ?? '';
      const direction = cols[2] ?? '';
      const characterId = resolveCharacterId(rawSpeaker, characters);

      rows.push({
        uid: createRowUid(),
        id: autoId,
        characterId,
        rawCharacterLabel: rawSpeaker.trim() || undefined,
        text: {
          ja: jaText,
          en: '',
          ko: '',
          fr: '',
        },
        direction,
      });
    } else {
      const rawSpeaker = cols[0] ?? '';
      const characterId = resolveCharacterId(rawSpeaker, characters);

      // Preserve exact verbatim strings (only preserve as-is, zero modification!)
      const jaText = cols[1] ?? '';
      const enText = cols[2] ?? '';
      const koText = cols[3] ?? '';
      const frText = cols[4] ?? '';
      const direction = cols[5] ?? '';

      rows.push({
        uid: createRowUid(),
        id: autoId,
        characterId,
        rawCharacterLabel: rawSpeaker.trim() || undefined,
        text: {
          ja: jaText,
          en: enText,
          ko: koText,
          fr: frText,
        },
        direction,
      });
    }
  });

  if (detectedFormat === '3col' && rows.length > 0) {
    warnings.push(
      '3列形式として読み込みました。EN / KO / FR 列は自動翻訳せず「未入力」として保持しています。'
    );
  }

  return {
    rows,
    detectedFormat,
    detectedDelimiter: delimiter,
    skippedHeader,
    warnings,
  };
}

/**
 * Escapes a single cell value according to RFC-4180 for CSV or TSV output.
 */
function escapeDelimitedCell(value: string, delimiter: DelimiterType): string {
  const needsQuotes =
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r') ||
    value.includes(delimiter);
  if (!needsQuotes) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export const STANDARD_6COL_HEADERS = [
  'キャラクター',
  '日本語（JP）',
  '英語（EN）',
  '韓国語（KO）',
  'フランス語（FR）',
  '演出・ト書き',
] as const;

/**
 * Serializes ScriptRow[] back to RFC-4180 compliant 6-column CSV or TSV
 * without altering any user dialogue text or in-cell newlines.
 */
export function serializeSpreadsheet(
  rows: ScriptRow[],
  characters: CharacterProfile[],
  delimiter: DelimiterType = '\t',
  includeHeader = true
): string {
  const charMap = new Map(characters.map((c) => [c.id, c]));
  const lines: string[] = [];

  if (includeHeader) {
    lines.push(
      STANDARD_6COL_HEADERS.map((h) => escapeDelimitedCell(h, delimiter)).join(delimiter)
    );
  }

  for (const row of rows) {
    const ch = charMap.get(row.characterId);
    const charLabel = ch ? ch.displayName : row.rawCharacterLabel ?? row.characterId;
    const fields = [
      charLabel,
      row.text.ja,
      row.text.en,
      row.text.ko,
      row.text.fr,
      row.direction,
    ];
    lines.push(fields.map((f) => escapeDelimitedCell(f, delimiter)).join(delimiter));
  }

  return lines.join('\n');
}

/**
 * Splits a multi-line script cell into non-empty subtitle lines while preserving
 * exact wording of each line.
 */
export function splitCellSubLines(text: string): string[] {
  if (!text || text.trim().length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parts = normalized.split('\n').filter((line) => line.trim().length > 0);
  return parts.length > 0 ? parts : [normalized];
}

/**
 * Counts lines in a cell (0 if empty).
 */
export function countCellLines(text: string): number {
  return splitCellSubLines(text).length;
}

/**
 * Checks whether all 4 languages have content for a given row.
 */
export function getMissingLanguagesForRow(row: ScriptRow): LanguageCode[] {
  return ALL_LANGUAGES.filter((lang) => !row.text[lang] || row.text[lang].trim() === '');
}
