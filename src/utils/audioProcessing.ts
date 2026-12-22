import {
  ALL_LANGUAGES,
  AudioTakeRecord,
  CharacterProfile,
  LANGUAGE_META,
  LanguageCode,
  ScriptRow,
} from '../types/studio';
import { splitCellSubLines } from './spreadsheet';
import { makeAudioKey } from './validation';

export const DEFAULT_SAMPLE_RATE = 24000;
export const DEFAULT_CHANNELS = 1;
export const DEFAULT_BITS_PER_SAMPLE = 16;

export interface ParsedWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  samples: Int16Array;
  durationSec: number;
}

/**
 * Decodes base64 string into Uint8Array in both Browser and Node.js runtimes.
 */
export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Encodes Uint8Array into base64 string in both Browser and Node.js runtimes.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Parses a RIFF WAV buffer (or wraps raw 24kHz mono 16-bit LE PCM if no RIFF header exists).
 */
export function parseWavOrPcm(bytes: Uint8Array, fallbackSampleRate = DEFAULT_SAMPLE_RATE): ParsedWav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const isRiff =
    bytes.byteLength >= 44 &&
    view.getUint8(0) === 0x52 && // R
    view.getUint8(1) === 0x49 && // I
    view.getUint8(2) === 0x46 && // F
    view.getUint8(3) === 0x46 && // F
    view.getUint8(8) === 0x57 && // W
    view.getUint8(9) === 0x41 && // A
    view.getUint8(10) === 0x56 && // V
    view.getUint8(11) === 0x45; // E

  if (!isRiff) {
    // Raw 16-bit LE mono PCM
    const sampleCount = Math.floor(bytes.byteLength / 2);
    const samples = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = view.getInt16(i * 2, true);
    }
    return {
      sampleRate: fallbackSampleRate,
      channels: 1,
      bitsPerSample: 16,
      samples,
      durationSec: sampleCount / fallbackSampleRate,
    };
  }

  let sampleRate = fallbackSampleRate;
  let channels = 1;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataSize = bytes.byteLength - 44;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId =
      String.fromCharCode(
        view.getUint8(offset),
        view.getUint8(offset + 1),
        view.getUint8(offset + 2),
        view.getUint8(offset + 3)
      );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && offset + 8 + 16 <= bytes.byteLength) {
      channels = view.getUint16(offset + 10, true) || 1;
      sampleRate = view.getUint32(offset + 12, true) || fallbackSampleRate;
      bitsPerSample = view.getUint16(offset + 22, true) || 16;
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, bytes.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  const totalInt16 = Math.floor(dataSize / 2);
  let samples: Int16Array;

  if (channels === 1) {
    samples = new Int16Array(totalInt16);
    for (let i = 0; i < totalInt16; i++) {
      samples[i] = view.getInt16(dataOffset + i * 2, true);
    }
  } else {
    // Downmix multi-channel to mono cleanly
    const frameCount = Math.floor(totalInt16 / channels);
    samples = new Int16Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      let sum = 0;
      for (let ch = 0; ch < channels; ch++) {
        sum += view.getInt16(dataOffset + (f * channels + ch) * 2, true);
      }
      samples[f] = Math.round(sum / channels);
    }
    channels = 1;
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    samples,
    durationSec: samples.length / sampleRate,
  };
}

/**
 * Encodes mono 16-bit PCM samples into a valid RIFF WAV Uint8Array.
 */
export function encodeWav(samples: Int16Array, sampleRate = DEFAULT_SAMPLE_RATE): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF header
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');

  // fmt chunk
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }

  return new Uint8Array(buffer);
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Applies a 5ms micro fade-in and fade-out to eliminate click/pop artifacts at cut points.
 */
export function applyMicroFade(
  samples: Int16Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
  fadeMs = 5
): Int16Array {
  const out = new Int16Array(samples);
  const fadeSamples = Math.min(
    Math.floor((sampleRate * fadeMs) / 1000),
    Math.floor(out.length / 2)
  );
  if (fadeSamples <= 0) return out;

  for (let i = 0; i < fadeSamples; i++) {
    const gain = i / fadeSamples;
    out[i] = Math.round(out[i] * gain);
    out[out.length - 1 - i] = Math.round(out[out.length - 1 - i] * gain);
  }
  return out;
}

/**
 * Trims leading and trailing silence while retaining a small natural padding margin.
 */
export function trimSilenceEdges(
  samples: Int16Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
  thresholdRms = 0.012,
  padMs = 45
): Int16Array {
  const frameLen = Math.max(1, Math.floor((sampleRate * 20) / 1000));
  const frameCount = Math.floor(samples.length / frameLen);
  if (frameCount <= 2) return applyMicroFade(samples, sampleRate, 5);

  let firstActive = 0;
  let lastActive = frameCount - 1;

  for (let f = 0; f < frameCount; f++) {
    if (frameRms(samples, f * frameLen, frameLen) >= thresholdRms) {
      firstActive = f;
      break;
    }
  }
  for (let f = frameCount - 1; f >= firstActive; f--) {
    if (frameRms(samples, f * frameLen, frameLen) >= thresholdRms) {
      lastActive = f;
      break;
    }
  }

  const padSamples = Math.floor((sampleRate * padMs) / 1000);
  const start = Math.max(0, firstActive * frameLen - padSamples);
  const end = Math.min(samples.length, (lastActive + 1) * frameLen + padSamples);

  if (end <= start) return applyMicroFade(samples, sampleRate, 5);
  return applyMicroFade(samples.subarray(start, end), sampleRate, 5);
}

function frameRms(samples: Int16Array, offset: number, length: number): number {
  const end = Math.min(samples.length, offset + length);
  if (end <= offset) return 0;
  let sumSq = 0;
  for (let i = offset; i < end; i++) {
    const norm = samples[i] / 32768;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / (end - offset));
}

export interface SilenceRegion {
  startSample: number;
  endSample: number;
  midSample: number;
  durationMs: number;
  minRms: number;
}

/**
 * Detects silence spans using 20ms RMS analysis frames.
 */
export function detectSilenceRegions(
  samples: Int16Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
  options?: { frameMs?: number; minSilenceMs?: number; rmsThreshold?: number }
): SilenceRegion[] {
  const frameMs = options?.frameMs ?? 20;
  const minSilenceMs = options?.minSilenceMs ?? 240;
  const frameLen = Math.max(1, Math.floor((sampleRate * frameMs) / 1000));
  const totalFrames = Math.floor(samples.length / frameLen);
  if (totalFrames === 0) return [];

  const rmsValues = new Float32Array(totalFrames);
  let maxRms = 0;
  for (let f = 0; f < totalFrames; f++) {
    const r = frameRms(samples, f * frameLen, frameLen);
    rmsValues[f] = r;
    if (r > maxRms) maxRms = r;
  }

  // Adaptive threshold combining absolute floor and peak ratio
  const threshold = options?.rmsThreshold ?? Math.max(0.01, Math.min(0.032, maxRms * 0.08));
  const minSilenceFrames = Math.max(1, Math.round(minSilenceMs / frameMs));

  const regions: SilenceRegion[] = [];
  let inSilence = false;
  let startFrame = 0;
  let minRmsInSpan = 1;

  for (let f = 0; f < totalFrames; f++) {
    const isSilent = rmsValues[f] <= threshold;
    if (isSilent && !inSilence) {
      inSilence = true;
      startFrame = f;
      minRmsInSpan = rmsValues[f];
    } else if (isSilent && inSilence) {
      if (rmsValues[f] < minRmsInSpan) minRmsInSpan = rmsValues[f];
    } else if (!isSilent && inSilence) {
      const spanFrames = f - startFrame;
      if (spanFrames >= minSilenceFrames) {
        const startSample = startFrame * frameLen;
        const endSample = f * frameLen;
        regions.push({
          startSample,
          endSample,
          midSample: Math.floor((startSample + endSample) / 2),
          durationMs: spanFrames * frameMs,
          minRms: minRmsInSpan,
        });
      }
      inSilence = false;
    }
  }

  return regions;
}

/**
 * Estimates relative speaking weight for each utterance to guide DP optimal boundary search.
 */
function estimateTextWeight(text: string): number {
  const stripped = text.replace(/\s+/g, '');
  if (stripped.length === 0) return 1;
  // CJK characters generally take longer per char than Latin letters
  let weight = 0;
  for (const ch of stripped) {
    if (/[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(ch)) {
      weight += 1.65;
    } else if (/[、。,.!?！？…]/.test(ch)) {
      weight += 0.9;
    } else {
      weight += 0.72;
    }
  }
  return Math.max(1, weight);
}

/**
 * Splits a multi-utterance batch WAV into N individual utterance WAVs using:
 * 1) 20ms RMS silence detection
 * 2) Dynamic Programming (DP) optimal boundary matching against expected text-length proportions
 *    and pause durations (~1.2s expected pauses)
 * 3) Edge silence trimming + 5ms micro-fade at every cut boundary
 */
export function splitBatchAudioWithDP(
  wavBytes: Uint8Array,
  utteranceTexts: string[]
): { wavBytes: Uint8Array; durationSec: number }[] {
  const parsed = parseWavOrPcm(wavBytes);
  const count = utteranceTexts.length;

  if (count <= 0) return [];
  if (count === 1) {
    const trimmed = trimSilenceEdges(parsed.samples, parsed.sampleRate);
    return [
      {
        wavBytes: encodeWav(trimmed, parsed.sampleRate),
        durationSec: trimmed.length / parsed.sampleRate,
      },
    ];
  }

  const totalSamples = parsed.samples.length;
  const weights = utteranceTexts.map(estimateTextWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  // Expected cumulative fractions for the (count - 1) internal cut points
  const expectedCutFractions: number[] = [];
  let acc = 0;
  for (let i = 0; i < count - 1; i++) {
    acc += weights[i];
    expectedCutFractions.push(acc / totalWeight);
  }

  // Detect internal silence candidates (ignore leading/trailing 2% edges)
  const marginSamples = Math.floor(totalSamples * 0.02);
  let candidates = detectSilenceRegions(parsed.samples, parsed.sampleRate, {
    frameMs: 20,
    minSilenceMs: 260,
  }).filter((r) => r.midSample > marginSamples && r.midSample < totalSamples - marginSamples);

  // Relax silence duration if fewer candidates than required cuts
  if (candidates.length < count - 1) {
    candidates = detectSilenceRegions(parsed.samples, parsed.sampleRate, {
      frameMs: 20,
      minSilenceMs: 120,
    }).filter((r) => r.midSample > marginSamples && r.midSample < totalSamples - marginSamples);
  }

  const cutsNeeded = count - 1;
  let chosenCutSamples: number[] = [];

  if (candidates.length >= cutsNeeded) {
    // Dynamic Programming: choose strictly increasing subset of K = cutsNeeded candidates
    // minimizing squared positional error while rewarding longer silence gaps (closer to 1.2s)
    const M = candidates.length;
    const K = cutsNeeded;
    const INF = 1e18;
    const dp: number[][] = Array.from({ length: K }, () => Array(M).fill(INF));
    const parent: number[][] = Array.from({ length: K }, () => Array(M).fill(-1));

    const boundaryCost = (cutIdx: number, candIdx: number): number => {
      const cand = candidates[candIdx];
      const actualFrac = cand.midSample / totalSamples;
      const expectedFrac = expectedCutFractions[cutIdx];
      const posPenalty = Math.pow(actualFrac - expectedFrac, 2) * 14;
      // Prefer longer silences (up to 1400ms)
      const silenceBonus = -Math.min(cand.durationMs, 1400) / 1400 * 0.35;
      return posPenalty + silenceBonus;
    };

    for (let j = 0; j < M; j++) {
      dp[0][j] = boundaryCost(0, j);
    }

    for (let k = 1; k < K; k++) {
      for (let j = k; j < M; j++) {
        const nodeCost = boundaryCost(k, j);
        for (let prev = k - 1; prev < j; prev++) {
          // Ensure segment between prev and j is proportional to utterance k weight
          const segFrac = (candidates[j].midSample - candidates[prev].midSample) / totalSamples;
          const expectedSegFrac = weights[k] / totalWeight;
          const segPenalty = Math.pow(segFrac - expectedSegFrac, 2) * 6;
          const totalCost = dp[k - 1][prev] + nodeCost + segPenalty;
          if (totalCost < dp[k][j]) {
            dp[k][j] = totalCost;
            parent[k][j] = prev;
          }
        }
      }
    }

    let bestEnd = K - 1;
    let bestCost = INF;
    for (let j = K - 1; j < M; j++) {
      if (dp[K - 1][j] < bestCost) {
        bestCost = dp[K - 1][j];
        bestEnd = j;
      }
    }

    const pickedIndices = new Array<number>(K);
    let cur = bestEnd;
    for (let k = K - 1; k >= 0; k--) {
      pickedIndices[k] = cur;
      cur = parent[k][cur];
    }
    chosenCutSamples = pickedIndices.map((idx) => candidates[idx].midSample);
  } else {
    // Fallback: snap expected proportional points to nearest local minimum RMS frame
    const frameLen = Math.max(1, Math.floor((parsed.sampleRate * 20) / 1000));
    chosenCutSamples = expectedCutFractions.map((frac) => {
      const ideal = Math.floor(frac * totalSamples);
      const searchWindow = Math.floor(totalSamples * 0.05);
      const lo = Math.max(frameLen, ideal - searchWindow);
      const hi = Math.min(totalSamples - frameLen, ideal + searchWindow);
      let bestSample = ideal;
      let bestRms = Infinity;
      for (let pos = lo; pos < hi; pos += frameLen) {
        const r = frameRms(parsed.samples, pos, frameLen);
        if (r < bestRms) {
          bestRms = r;
          bestSample = pos + Math.floor(frameLen / 2);
        }
      }
      return bestSample;
    });
  }

  // Build individual WAV clips
  const boundaries = [0, ...chosenCutSamples, totalSamples];
  const segments: { wavBytes: Uint8Array; durationSec: number }[] = [];

  for (let i = 0; i < count; i++) {
    const start = Math.max(0, Math.min(totalSamples, boundaries[i]));
    const end = Math.max(start + 1, Math.min(totalSamples, boundaries[i + 1]));
    const rawSlice = parsed.samples.subarray(start, end);
    const cleaned = trimSilenceEdges(rawSlice, parsed.sampleRate, 0.012, 40);
    const wav = encodeWav(cleaned, parsed.sampleRate);
    segments.push({
      wavBytes: wav,
      durationSec: cleaned.length / parsed.sampleRate,
    });
  }

  return segments;
}

/**
 * Splits a single line's WAV proportionally by character count ratio when the cell
 * contains in-cell newlines (\n), applying a 5ms micro-fade at each split boundary.
 */
export function splitWavBySubLines(
  wavBytes: Uint8Array,
  subLines: string[]
): { wavBytes: Uint8Array; durationSec: number; text: string }[] {
  const parsed = parseWavOrPcm(wavBytes);
  if (subLines.length <= 1) {
    return [
      {
        wavBytes: encodeWav(applyMicroFade(parsed.samples, parsed.sampleRate, 5), parsed.sampleRate),
        durationSec: parsed.samples.length / parsed.sampleRate,
        text: subLines[0] ?? '',
      },
    ];
  }

  const weights = subLines.map((line) => Math.max(1, line.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalSamples = parsed.samples.length;

  const result: { wavBytes: Uint8Array; durationSec: number; text: string }[] = [];
  let cursor = 0;

  for (let i = 0; i < subLines.length; i++) {
    const isLast = i === subLines.length - 1;
    const len = isLast
      ? totalSamples - cursor
      : Math.max(1, Math.round((totalSamples * weights[i]) / totalWeight));
    const end = Math.min(totalSamples, cursor + len);
    const slice = applyMicroFade(parsed.samples.subarray(cursor, end), parsed.sampleRate, 5);
    result.push({
      wavBytes: encodeWav(slice, parsed.sampleRate),
      durationSec: slice.length / parsed.sampleRate,
      text: subLines[i],
    });
    cursor = end;
  }

  return result;
}

/**
 * Sanitizes the first 10 characters of a subtitle line for filesystem-safe WAV filenames.
 * Pattern: `001_セリフ先頭10文字_JP.wav`
 */
export function buildWavFileName(
  sequenceIndex1Based: number,
  subLineText: string,
  lang: LanguageCode
): string {
  const seq = String(sequenceIndex1Based).padStart(3, '0');
  const shortLang = LANGUAGE_META[lang].shortLabel;
  const sanitized = subLineText
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .slice(0, 10)
    .replace(/\s+/g, '_') || 'line';
  return `${seq}_${sanitized}_${shortLang}.wav`;
}

/**
 * Formats seconds into SRT timecode `HH:MM:SS,mmm`.
 */
export function formatSrtTimestamp(seconds: number): string {
  const safeMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(safeMs / 3600000);
  const minutes = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export interface SrtEntry {
  index: number;
  rowUid: string;
  rowId: string;
  startSec: number;
  endSec: number;
  text: string;
  usedActualAudio: boolean;
  wavFileName: string;
}

export interface GeneratedSrtResult {
  lang: LanguageCode;
  fileName: string;
  content: string;
  entries: SrtEntry[];
  totalDurationSec: number;
  missingAudioCount: number;
  emptyTextCount: number;
}

/**
 * Estimates fallback duration in seconds strictly for preview when a line's WAV has not been generated yet.
 */
function estimateFallbackDurationSec(text: string, lang: LanguageCode): number {
  const chars = Math.max(1, text.replace(/\s+/g, '').length);
  const charsPerSec = lang === 'ja' || lang === 'ko' ? 6.5 : 14;
  return Math.max(1.0, Number((chars / charsPerSec).toFixed(2)));
}

/**
 * Generates a monotonically increasing full-length SRT for a single language using:
 * - Exact spreadsheet row order
 * - Exact verbatim text (never altered)
 * - Individual SRT entries for each in-cell newline (\n)
 * - Actual WAV duration when generated (with proportional sub-line timing) + inter-line silence gap
 */
export function generateLanguageSrt(params: {
  rows: ScriptRow[];
  lang: LanguageCode;
  audioMap: Record<string, AudioTakeRecord>;
  interLineGapSec?: number;
}): GeneratedSrtResult {
  const interLineGapSec = Math.max(0, params.interLineGapSec ?? 0.35);
  const entries: SrtEntry[] = [];
  let cursorMs = 0;
  let missingAudioCount = 0;
  let emptyTextCount = 0;

  for (const row of params.rows) {
    const rawText = row.text[params.lang] ?? '';
    const subLines = splitCellSubLines(rawText);
    if (subLines.length === 0) {
      emptyTextCount++;
      continue;
    }

    const audio = params.audioMap[makeAudioKey(row.uid, params.lang)];
    const hasAudio = Boolean(audio && audio.durationSec > 0);
    if (!hasAudio) {
      missingAudioCount++;
    }

    const totalLineDurationMs = Math.max(
      200,
      Math.round(
        (hasAudio ? audio!.durationSec : estimateFallbackDurationSec(rawText, params.lang)) * 1000
      )
    );

    const weights = subLines.map((l) => Math.max(1, l.replace(/\s+/g, '').length));
    const totalWeight = weights.reduce((a, b) => a + b, 0);

    let allocatedMs = 0;
    for (let i = 0; i < subLines.length; i++) {
      const isLast = i === subLines.length - 1;
      const subMs = isLast
        ? Math.max(100, totalLineDurationMs - allocatedMs)
        : Math.max(100, Math.round((totalLineDurationMs * weights[i]) / totalWeight));
      allocatedMs += subMs;

      const startMs = cursorMs;
      const endMs = startMs + subMs;
      const seq = entries.length + 1;

      entries.push({
        index: seq,
        rowUid: row.uid,
        rowId: row.id,
        startSec: startMs / 1000,
        endSec: endMs / 1000,
        text: subLines[i],
        usedActualAudio: hasAudio,
        wavFileName: buildWavFileName(seq, subLines[i], params.lang),
      });

      cursorMs = endMs;
    }

    // Add inter-line pause after completing a spreadsheet row
    cursorMs += Math.round(interLineGapSec * 1000);
  }

  const content = entries
    .map(
      (e) =>
        `${e.index}\n${formatSrtTimestamp(e.startSec)} --> ${formatSrtTimestamp(e.endSec)}\n${e.text}`
    )
    .join('\n\n');

  return {
    lang: params.lang,
    fileName: LANGUAGE_META[params.lang].srtFileName,
    content: content ? `${content}\n` : '',
    entries,
    totalDurationSec: entries.length > 0 ? entries[entries.length - 1].endSec : 0,
    missingAudioCount,
    emptyTextCount,
  };
}

export interface RowWavCutSummary {
  fileName: string;
  durationSec: number;
  subLineText: string;
}

/**
 * Generates the mandatory single master comparison script file:
 * `台本一覧_全4ヶ国語対照表.txt`
 * ALWAYS includes all 4 languages (JP / EN / FR / KO) regardless of which languages
 * are selected for WAV/SRT export, plus generated WAV filenames & split breakdown.
 */
export function generateFourLanguageScriptTxt(params: {
  rows: ScriptRow[];
  characters: CharacterProfile[];
  audioMap: Record<string, AudioTakeRecord>;
  selectedExportLangs: LanguageCode[];
}): string {
  const charMap = new Map(params.characters.map((c) => [c.id, c]));

  // Pre-compute sequence numbers & WAV filenames per language matching the exact ZIP export numbering
  const wavSplitsByRowLang = new Map<string, RowWavCutSummary[]>();

  for (const lang of ALL_LANGUAGES) {
    let seq = 0;
    for (const row of params.rows) {
      const subLines = splitCellSubLines(row.text[lang] ?? '');
      const audio = params.audioMap[makeAudioKey(row.uid, lang)];
      if (subLines.length === 0) continue;

      const cuts: RowWavCutSummary[] = [];
      const weights = subLines.map((l) => Math.max(1, l.replace(/\s+/g, '').length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);

      for (let i = 0; i < subLines.length; i++) {
        seq++;
        if (audio) {
          const durationSec = (audio.durationSec * weights[i]) / totalWeight;
          cuts.push({
            fileName: buildWavFileName(seq, subLines[i], lang),
            durationSec,
            subLineText: subLines[i],
          });
        }
      }
      if (cuts.length > 0) {
        wavSplitsByRowLang.set(`${row.uid}::${lang}`, cuts);
      }
    }
  }

  const lines: string[] = [];
  lines.push('====================================================================');
  lines.push('MangaVoice Studio — 台本一覧（全4ヶ国語対照表）');
  lines.push(`総行数: ${params.rows.length} 行`);
  lines.push(
    `ZIP出力選択言語: ${params.selectedExportLangs.map((l) => LANGUAGE_META[l].shortLabel).join(', ') || 'なし'}`
  );
  lines.push('※本対照表には選択言語に関わらず全4ヶ国語（JP / EN / FR / KO）を記載しています。');
  lines.push('====================================================================');
  lines.push('');

  const displayOrder: LanguageCode[] = ['ja', 'en', 'fr', 'ko'];

  for (let idx = 0; idx < params.rows.length; idx++) {
    const row = params.rows[idx];
    const ch = charMap.get(row.characterId);
    const charName = ch ? `${ch.displayName} (${ch.id})` : row.characterId;

    lines.push(`--------------------------------------------------------------------`);
    lines.push(`#${String(idx + 1).padStart(3, '0')} | ID: ${row.id} | キャラクター: ${charName}`);
    if (row.direction.trim()) {
      lines.push(`演出指示: ${row.direction}`);
    } else {
      lines.push('演出指示: （指定なし）');
    }
    lines.push('');

    for (const lang of displayOrder) {
      const tag = LANGUAGE_META[lang].shortLabel;
      const text = row.text[lang] ?? '';
      if (text.trim().length === 0) {
        lines.push(`[${tag}] （未入力）`);
      } else {
        const formatted = text.replace(/\r\n/g, '\n').split('\n').join('\n     ');
        lines.push(`[${tag}] ${formatted}`);
      }
    }

    lines.push('');
    lines.push('生成済みWAVファイル・分割内訳:');
    let anyWav = false;
    for (const lang of displayOrder) {
      const cuts = wavSplitsByRowLang.get(`${row.uid}::${lang}`);
      if (!cuts || cuts.length === 0) continue;
      anyWav = true;
      const tag = LANGUAGE_META[lang].shortLabel;
      const isSelected = params.selectedExportLangs.includes(lang);
      const scopeLabel = isSelected ? 'ZIP収録対象' : 'キャッシュ済み（ZIP選択外）';
      lines.push(`  - [${tag}] ${cuts.length}分割 (${scopeLabel}):`);
      cuts.forEach((cut, cutIdx) => {
        lines.push(
          `      (${cutIdx + 1}/${cuts.length}) ${cut.fileName} [${cut.durationSec.toFixed(2)}s] 「${cut.subLineText}」`
        );
      });
    }
    if (!anyWav) {
      lines.push('  - （未生成）');
    }
    lines.push('');
  }

  return lines.join('\n');
}
