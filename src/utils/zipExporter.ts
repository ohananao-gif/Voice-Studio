import JSZip from 'jszip';
import {
  AudioTakeRecord,
  CharacterProfile,
  LANGUAGE_META,
  LanguageCode,
  ScriptRow,
} from '../types/studio';
import {
  base64ToBytes,
  buildWavFileName,
  generateFourLanguageScriptTxt,
  generateLanguageSrt,
  splitWavBySubLines,
} from './audioProcessing';
import { splitCellSubLines } from './spreadsheet';
import { getAudioCellState, makeAudioKey } from './validation';

export interface ZipManifestPreview {
  /** Expected WAV filenames after auto-generating any pending lines for checked languages */
  wavFilesByLang: Record<LanguageCode, string[]>;
  /** Count of WAV files already cached & ready before export */
  cachedWavCountByLang: Record<LanguageCode, number>;
  /** Count of non-empty rows needing TTS generation (ungenerated / stale / error) per selected lang */
  pendingGenerationRowsByLang: Record<LanguageCode, number>;
  srtFiles: string[];
  scriptTxtFile: string;
  totalWavCount: number;
  totalCachedWavCount: number;
  totalPendingGenerationRows: number;
}

/**
 * Computes the exact manifest of files that will be packaged in the ZIP archive
 * (including lines in checked languages that will be auto-generated prior to ZIP creation).
 */
export function buildZipManifestPreview(params: {
  rows: ScriptRow[];
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  audioMap: Record<string, AudioTakeRecord>;
}): ZipManifestPreview {
  const charMap = new Map(params.characters.map((c) => [c.id, c]));

  const wavFilesByLang: Record<LanguageCode, string[]> = {
    ja: [],
    en: [],
    ko: [],
    fr: [],
  };
  const cachedWavCountByLang: Record<LanguageCode, number> = {
    ja: 0,
    en: 0,
    ko: 0,
    fr: 0,
  };
  const pendingGenerationRowsByLang: Record<LanguageCode, number> = {
    ja: 0,
    en: 0,
    ko: 0,
    fr: 0,
  };
  const srtFiles: string[] = [];

  for (const lang of params.selectedLangs) {
    srtFiles.push(LANGUAGE_META[lang].srtFileName);
    let seq = 0;

    for (const row of params.rows) {
      const subLines = splitCellSubLines(row.text[lang] ?? '');
      if (subLines.length === 0) continue;

      const ch = charMap.get(row.characterId) ?? params.characters[0];
      const cellState = ch
        ? getAudioCellState({
            row,
            lang,
            character: ch,
            audioMap: params.audioMap,
            generatingKeys: new Set(),
            errorMap: {},
          })
        : 'ungenerated';

      if (cellState === 'ready') {
        cachedWavCountByLang[lang] += subLines.length;
      } else if (cellState !== 'empty') {
        pendingGenerationRowsByLang[lang]++;
      }

      for (const line of subLines) {
        seq++;
        wavFilesByLang[lang].push(buildWavFileName(seq, line, lang));
      }
    }
  }

  const totalWavCount = params.selectedLangs.reduce(
    (sum, lang) => sum + wavFilesByLang[lang].length,
    0
  );
  const totalCachedWavCount = params.selectedLangs.reduce(
    (sum, lang) => sum + cachedWavCountByLang[lang],
    0
  );
  const totalPendingGenerationRows = params.selectedLangs.reduce(
    (sum, lang) => sum + pendingGenerationRowsByLang[lang],
    0
  );

  return {
    wavFilesByLang,
    cachedWavCountByLang,
    pendingGenerationRowsByLang,
    srtFiles,
    scriptTxtFile: '台本一覧_全4ヶ国語対照表.txt',
    totalWavCount,
    totalCachedWavCount,
    totalPendingGenerationRows,
  };
}

/**
 * Generates a ZIP Blob containing STRICTLY:
 * 1) Selected languages' WAV files (proportionally split on in-cell newlines; NO per-WAV txt/srt)
 * 2) Selected languages' full-length SRT files (`全編字幕_JP.srt`, etc.)
 * 3) Always 1 master 4-language TXT (`台本一覧_全4ヶ国語対照表.txt`) containing JP/EN/FR/KO
 */
export async function buildStudioExportZip(params: {
  rows: ScriptRow[];
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  audioMap: Record<string, AudioTakeRecord>;
  interLineGapSec: number;
}): Promise<{ blob: Blob; fileCount: number }> {
  const zip = new JSZip();
  let fileCount = 0;

  // 1 & 2. Selected languages ONLY: WAV files + Full SRT file
  for (const lang of params.selectedLangs) {
    const langFolder =
      params.selectedLangs.length > 1
        ? zip.folder(LANGUAGE_META[lang].shortLabel) ?? zip
        : zip;

    let seq = 0;
    for (const row of params.rows) {
      const subLines = splitCellSubLines(row.text[lang] ?? '');
      if (subLines.length === 0) continue;

      const audio = params.audioMap[makeAudioKey(row.uid, lang)];
      if (!audio) {
        seq += subLines.length;
        continue;
      }

      const wavBytes = base64ToBytes(audio.wavBase64);
      const segments = splitWavBySubLines(wavBytes, subLines);
      for (const seg of segments) {
        seq++;
        const wavName = buildWavFileName(seq, seg.text, lang);
        langFolder.file(wavName, seg.wavBytes);
        fileCount++;
      }
    }

    // Full SRT for this selected language only
    const srt = generateLanguageSrt({
      rows: params.rows,
      lang,
      audioMap: params.audioMap,
      interLineGapSec: params.interLineGapSec,
    });
    if (srt.entries.length > 0) {
      zip.file(srt.fileName, srt.content);
      fileCount++;
    }
  }

  // 3. Master 4-language comparison script TXT (ALWAYS all 4 languages)
  const txtContent = generateFourLanguageScriptTxt({
    rows: params.rows,
    characters: params.characters,
    audioMap: params.audioMap,
    selectedExportLangs: params.selectedLangs,
  });
  zip.file('台本一覧_全4ヶ国語対照表.txt', txtContent);
  fileCount++;

  const blob = await zip.generateAsync({ type: 'blob' });
  return { blob, fileCount };
}

/**
 * Triggers a clean browser file download without using window.open.
 */
export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
