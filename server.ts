import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  FALLBACK_TEXT_MODEL,
  FALLBACK_TTS_MODEL,
  INTONATION_MODES,
  IntonationMode,
  LANGUAGE_META,
  LanguageCode,
  PRIMARY_TEXT_MODEL,
  PRIMARY_TTS_MODEL,
  VOICE_OPTIONS,
} from './src/types/studio';
import {
  base64ToBytes,
  bytesToBase64,
  encodeWav,
  parseWavOrPcm,
  splitBatchAudioWithDP,
  trimSilenceEdges,
} from './src/utils/audioProcessing';
import { EMOTION_PRESETS, getEmotionStyleCue } from './src/utils/emotion';
import {
  combineFillBlanksPassResults,
  planFillBlanksPasses,
  resolveEnglishPivotMap,
} from './src/utils/scriptCompletion';
import {
  buildCharacterSlug,
  CharacterGender,
  formatCharacterRoleSummary,
  getCandidateVoicesForCasting,
  normalizeCastingResult,
} from './src/utils/characterCasting';
import { splitCellSubLines } from './src/utils/spreadsheet';
import { containsJapaneseCharacters } from './src/utils/validation';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client (never imported on client)
function getGenAIClient(options?: { apiVersion?: string }): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw Object.assign(
      new Error('GEMINI_API_KEY が設定されていません。Settings > Secrets を確認してください。'),
      { statusCode: 500, code: 'API_KEY_MISSING' }
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(options?.apiVersion ? { apiVersion: options.apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface TtsItemInput {
  rowUid: string;
  rowId: string;
  text: string;
  direction: string;
}

interface TtsCharacterInput {
  id: string;
  displayName: string;
  personality: string;
  voiceName: string;
  speed: number;
  intonationMode: IntonationMode;
}

/**
 * Resolves a character's voice selection to its official Gemini TTS prebuilt voice name
 * (passed directly to the API across all 30 prebuilt voices) plus a safe fallback core voice.
 */
function resolveVoiceSelection(voiceName: string): {
  primaryVoice: string;
  fallbackVoice: 'Fenrir' | 'Puck' | 'Charon' | 'Zephyr' | 'Kore';
} {
  const found = VOICE_OPTIONS.find((v) => v.id === voiceName);
  if (found) {
    return {
      primaryVoice: found.id,
      fallbackVoice: found.fallbackPrebuiltVoice,
    };
  }
  return { primaryVoice: 'Kore', fallbackVoice: 'Kore' };
}

/**
 * Builds the vocal style instruction sent STRICTLY inside speechMetadata.style
 * (never injected into the spoken dialogue text!).
 */
function buildStyleInstruction(params: {
  lang: LanguageCode;
  character: TtsCharacterInput;
  direction: string;
  isBatchMultiLine?: boolean;
}): string {
  const langName = LANGUAGE_META[params.lang].englishName;
  const intonation =
    INTONATION_MODES[params.character.intonationMode] ?? INTONATION_MODES.anime_dramatic;

  const speed = Number(params.character.speed || 1.0);
  const speedCue =
    speed >= 1.15
      ? `Brisk, energetic speaking pace (~${speed.toFixed(2)}x speed)`
      : speed <= 0.88
      ? `Measured, deliberate slower speaking pace (~${speed.toFixed(2)}x speed)`
      : `Natural balanced speaking pace (${speed.toFixed(2)}x speed)`;

  const parts: string[] = [
    `Speak strictly verbatim in ${langName} without translating, adding, or omitting any words.`,
    `Character persona: ${params.character.displayName} — ${params.character.personality}.`,
    `Delivery mode: ${intonation.styleCue}.`,
    speedCue + '.',
  ];

  if (params.direction && params.direction.trim().length > 0) {
    const emotionCue = getEmotionStyleCue(params.direction);
    if (emotionCue) {
      parts.push(`Primary emotion tone: ${emotionCue}.`);
    }
    parts.push(`Acting direction: ${params.direction.trim()}.`);
  }

  if (params.isBatchMultiLine) {
    parts.push(
      'Insert a clear ~1.2 second silent pause between each separate part/utterance. Do not read labels or stage directions aloud.'
    );
  }

  return parts.join(' ');
}

function isQuota429Error(err: unknown): { is429: boolean; retryAfterSec?: number; rawMessage: string } {
  const e = err as { status?: number; code?: number | string; message?: string };
  const msg = String(e?.message ?? err ?? '');
  const is429 =
    e?.status === 429 ||
    e?.code === 429 ||
    e?.code === 'RESOURCE_EXHAUSTED' ||
    /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);

  let retryAfterSec: number | undefined;
  const retryMatch = msg.match(/retry(?:\s+in|\s+after)?\s+(\d+(?:\.\d+)?)\s*s/i);
  if (retryMatch) {
    retryAfterSec = Math.ceil(Number(retryMatch[1]));
  } else if (is429) {
    retryAfterSec = 60;
  }

  return { is429, retryAfterSec, rawMessage: msg };
}

/**
 * Calls Gemini TTS (`gemini-3.8-flash-tts` with automatic fallback to `gemini-3.8-flash-lite-tts`
 * on non-429 errors). Immediately aborts on 429 RESOURCE_EXHAUSTED without wasteful retries.
 */
async function callGeminiTts(params: {
  lang: LanguageCode;
  character: TtsCharacterInput;
  items: TtsItemInput[];
}): Promise<{ wavBytes: Uint8Array; modelUsed: string; resolvedVoice: string }> {
  // Gemini 3.8 TTS fields (speechMetadata, speechConfig) require v1beta on @google/genai >= 3.x (which defaults to v1)
  const ai = getGenAIClient({ apiVersion: 'v1beta' });
  const { primaryVoice, fallbackVoice } = resolveVoiceSelection(params.character.voiceName);
  const isBatchMultiLine = params.items.length > 1;

  // Each line is sent as a separate part with exact verbatim text and separated speechMetadata.style
  const parts = params.items.map((item) => ({
    text: item.text,
    speechMetadata: {
      style: buildStyleInstruction({
        lang: params.lang,
        character: params.character,
        direction: item.direction,
        isBatchMultiLine,
      }),
    },
  }));

  const modelsToTry = [PRIMARY_TTS_MODEL, FALLBACK_TTS_MODEL];
  const voicesToTry =
    primaryVoice === fallbackVoice ? [primaryVoice] : [primaryVoice, fallbackVoice];
  let lastError: unknown = null;

  for (let vIdx = 0; vIdx < voicesToTry.length; vIdx++) {
    const voiceName = voicesToTry[vIdx];
    let voiceRejected = false;

    for (let i = 0; i < modelsToTry.length; i++) {
      const model = modelsToTry[i];
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts,
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
          },
        });

        const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
        const audioPart = candidateParts.find((p) => p.inlineData?.data);
        const base64Audio = audioPart?.inlineData?.data;

        if (!base64Audio) {
          throw new Error(`TTSモデル(${model})から音声データが返されませんでした。`);
        }

        const rawBytes = base64ToBytes(base64Audio);
        const parsed = parseWavOrPcm(rawBytes);
        const normalizedWav = encodeWav(parsed.samples, parsed.sampleRate);

        return {
          wavBytes: normalizedWav,
          modelUsed: model,
          resolvedVoice: voiceName,
        };
      } catch (err) {
        lastError = err;
        const quotaCheck = isQuota429Error(err);
        // Immediately abort on 429 quota exhaustion — do NOT retry or loop!
        if (quotaCheck.is429) {
          throw Object.assign(
            new Error(
              'Gemini TTS API のクォータ上限（429 RESOURCE_EXHAUSTED）に達しました。既存の台本と生成済みWAVは保持されています。しばらく時間を置いてから未生成分のみ再開してください。'
            ),
            {
              statusCode: 429,
              code: 'RESOURCE_EXHAUSTED',
              quotaExceeded: true,
              retryAfterSec: quotaCheck.retryAfterSec ?? 60,
              category: 'tts',
            }
          );
        }

        const errMsg = String((err as { message?: string })?.message ?? err ?? '');
        if (
          vIdx < voicesToTry.length - 1 &&
          /voice|INVALID_ARGUMENT/i.test(errMsg)
        ) {
          console.warn(
            `[TTS] Voice "${voiceName}" rejected by ${model}; falling back to "${voicesToTry[vIdx + 1]}"`,
            err
          );
          voiceRejected = true;
          break;
        }

        // On non-429 error, try fallback TTS model if available
        if (i < modelsToTry.length - 1) {
          console.warn(`[TTS] Primary model ${model} failed; falling back to ${modelsToTry[i + 1]}`, err);
          continue;
        }
      }
    }

    if (!voiceRejected) {
      break;
    }
  }

  throw lastError ?? new Error('音声生成に失敗しました。');
}

/**
 * Splits a character's batch internally only when needed to respect API input/output
 * length safety limits (no user-facing cap slider).
 */
function chunkItemsForApiSafety(items: TtsItemInput[]): TtsItemInput[][] {
  const MAX_ITEMS_PER_CALL = 12;
  const MAX_CHARS_PER_CALL = 1100;
  const chunks: TtsItemInput[][] = [];
  let current: TtsItemInput[] = [];
  let charSum = 0;

  for (const item of items) {
    const len = item.text.length;
    if (
      current.length > 0 &&
      (current.length >= MAX_ITEMS_PER_CALL || charSum + len > MAX_CHARS_PER_CALL)
    ) {
      chunks.push(current);
      current = [];
      charSum = 0;
    }
    current.push(item);
    charSum += len;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

const app = express();
app.use(express.json({ limit: '25mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'MangaVoice Studio 4-Language Edition',
    primaryTtsModel: PRIMARY_TTS_MODEL,
    fallbackTtsModel: FALLBACK_TTS_MODEL,
    autoTranslationEnabled: false,
  });
});

// Single-line TTS endpoint (verbatim, no translation)
app.post('/api/tts/generate-single', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { lang, character, item } = req.body as {
      lang?: LanguageCode;
      character?: TtsCharacterInput;
      item?: TtsItemInput;
    };

    if (!lang || !LANGUAGE_META[lang]) {
      res.status(400).json({ error: { message: '無効な言語コードです。', code: 'INVALID_LANG' } });
      return;
    }
    if (!character || !item || !item.text || item.text.trim().length === 0) {
      res.status(400).json({
        error: {
          message: 'セリフ本文が空のため音声生成を実行できません。',
          code: 'EMPTY_TEXT',
        },
      });
      return;
    }

    const { wavBytes, modelUsed, resolvedVoice } = await callGeminiTts({
      lang,
      character,
      items: [item],
    });

    const parsed = parseWavOrPcm(wavBytes);
    const trimmed = trimSilenceEdges(parsed.samples, parsed.sampleRate, 0.012, 40);
    const finalWav = encodeWav(trimmed, parsed.sampleRate);

    res.json({
      ok: true,
      lang,
      ttsModel: modelUsed,
      resolvedVoice,
      result: {
        rowUid: item.rowUid,
        rowId: item.rowId,
        wavBase64: bytesToBase64(finalWav),
        durationSec: trimmed.length / parsed.sampleRate,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Character-grouped batch TTS endpoint (1 language at a time, DP silence-cut into individual WAVs)
app.post('/api/tts/generate-batch', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { lang, character, items } = req.body as {
      lang?: LanguageCode;
      character?: TtsCharacterInput;
      items?: TtsItemInput[];
    };

    if (!lang || !LANGUAGE_META[lang]) {
      res.status(400).json({ error: { message: '無効な言語コードです。', code: 'INVALID_LANG' } });
      return;
    }
    if (!character || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({
        error: {
          message: '生成対象のセリフが指定されていません。',
          code: 'EMPTY_BATCH',
        },
      });
      return;
    }

    const validItems = items.filter((it) => it && typeof it.text === 'string' && it.text.trim().length > 0);
    if (validItems.length === 0) {
      res.status(400).json({
        error: {
          message: '空欄のセリフのみのため音声生成をスキップしました。',
          code: 'EMPTY_TEXT',
        },
      });
      return;
    }

    const safeChunks = chunkItemsForApiSafety(validItems);
    const allResults: {
      rowUid: string;
      rowId: string;
      wavBase64: string;
      durationSec: number;
    }[] = [];

    let modelUsed = PRIMARY_TTS_MODEL;
    let resolvedVoice = character.voiceName;

    for (const chunk of safeChunks) {
      const ttsOut = await callGeminiTts({
        lang,
        character,
        items: chunk,
      });
      modelUsed = ttsOut.modelUsed;
      resolvedVoice = ttsOut.resolvedVoice;

      const splitClips = splitBatchAudioWithDP(
        ttsOut.wavBytes,
        chunk.map((c) => c.text)
      );

      chunk.forEach((item, idx) => {
        const clip = splitClips[idx];
        allResults.push({
          rowUid: item.rowUid,
          rowId: item.rowId,
          wavBase64: bytesToBase64(clip.wavBytes),
          durationSec: clip.durationSec,
        });
      });
    }

    res.json({
      ok: true,
      lang,
      ttsModel: modelUsed,
      resolvedVoice,
      results: allResults,
    });
  } catch (err) {
    next(err);
  }
});

interface FillBlanksCharacterInput {
  id: string;
  displayName: string;
  personality: string;
  intonationMode: IntonationMode;
}

interface FillBlanksRowInput {
  rowUid: string;
  rowId: string;
  characterId: string;
  text: Record<LanguageCode, string>;
  direction: string;
}

interface FillBlanksResultItem {
  rowUid: string;
  emotion?: string;
  direction?: string;
  ja?: string;
  en?: string;
  ko?: string;
  fr?: string;
}

const ALLOWED_EMOTION_LIST = EMOTION_PRESETS.map((e) => e.id).join(' / ');

async function invokeGeminiJsonWithFallback<T>(
  ai: GoogleGenAI,
  params: {
    systemInstruction: string;
    userPrompt: string;
    responseSchema: Record<string, unknown>;
    thinkingLevel?: ThinkingLevel;
  }
): Promise<{ data: T; textModel: string }> {
  const modelsToTry = [PRIMARY_TEXT_MODEL, FALLBACK_TEXT_MODEL];
  let lastError: unknown = null;

  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: params.userPrompt,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
          ...(params.thinkingLevel
            ? { thinkingConfig: { thinkingLevel: params.thinkingLevel } }
            : {}),
        },
      });

      const rawJson = (response.text ?? '').trim();
      if (!rawJson) {
        throw new Error(`テキストモデル(${model})から空の応答が返されました。`);
      }

      const data = JSON.parse(rawJson) as T;
      return { data, textModel: model };
    } catch (err) {
      lastError = err;
      const quotaCheck = isQuota429Error(err);
      if (quotaCheck.is429) {
        throw Object.assign(
          new Error(
            'Gemini テキストAPI のクォータ上限（429 RESOURCE_EXHAUSTED）に達しました。少し時間をおいて再試行してください。'
          ),
          {
            statusCode: 429,
            code: 'RESOURCE_EXHAUSTED',
            quotaExceeded: true,
            retryAfterSec: quotaCheck.retryAfterSec ?? 60,
            category: 'text',
          }
        );
      }
      if (i < modelsToTry.length - 1) {
        console.warn(`[FillBlanks] Primary model ${model} failed; falling back to ${modelsToTry[i + 1]}`, err);
        continue;
      }
    }
  }

  throw lastError ?? new Error('空白セルのAI補完に失敗しました。');
}

async function repairJapaneseContamination(
  ai: GoogleGenAI,
  model: string,
  items: FillBlanksResultItem[],
  lang: 'en' | 'fr'
): Promise<void> {
  const contaminated: { rowUid: string; lang: 'en' | 'fr'; text: string }[] = [];
  for (const item of items) {
    const val = item[lang];
    if (val && containsJapaneseCharacters(val)) {
      contaminated.push({ rowUid: item.rowUid, lang, text: val });
    }
  }
  if (contaminated.length === 0) return;

  try {
    const repairPrompt = [
      `以下の${lang === 'en' ? '英語(en)' : 'フランス語(fr)'}テキストに日本語文字が混入しています。`,
      '意味と改行数を保ったまま、日本語文字を1文字も残さず自然な対象言語のみへ修正してください。',
      JSON.stringify(contaminated),
    ].join('\n');
    const repairRes = await ai.models.generateContent({
      model,
      contents: repairPrompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            fixes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  rowUid: { type: Type.STRING },
                  lang: { type: Type.STRING },
                  text: { type: Type.STRING },
                },
                required: ['rowUid', 'lang', 'text'],
              },
            },
          },
          required: ['fixes'],
        },
      },
    });
    const repairParsed = JSON.parse((repairRes.text ?? '{}').trim()) as {
      fixes?: { rowUid: string; lang: 'en' | 'fr'; text: string }[];
    };
    for (const fix of repairParsed.fixes ?? []) {
      const target = items.find((it) => it.rowUid === fix.rowUid);
      if (target && fix.lang === lang && fix.text && !containsJapaneseCharacters(fix.text)) {
        target[lang] = fix.text;
      }
    }
  } catch (repairErr) {
    console.warn(`[FillBlanks] Contamination repair pass (${lang}) skipped:`, repairErr);
  }
}

async function callGeminiFillBlanks(params: {
  targetLangs: LanguageCode[];
  fillLanguages: boolean;
  fillDirections: boolean;
  characters: FillBlanksCharacterInput[];
  fullScript: FillBlanksRowInput[];
  targetRowUids: string[];
}): Promise<{ items: FillBlanksResultItem[]; textModel: string }> {
  const ai = getGenAIClient();
  const charMap = new Map(params.characters.map((c) => [c.id, c]));

  const plan = planFillBlanksPasses({
    targetLangs: params.targetLangs,
    fillLanguages: params.fillLanguages,
    fillDirections: params.fillDirections,
    fullScript: params.fullScript,
    targetRowUids: params.targetRowUids,
  });

  const characterSheet = params.characters
    .map((c) => {
      const modeLabel = INTONATION_MODES[c.intonationMode]?.label ?? '標準';
      return `- ${c.displayName} (${c.id}): ${c.personality} / 抑揚モード: ${modeLabel}`;
    })
    .join('\n');

  let textModelUsed: string = PRIMARY_TEXT_MODEL;
  let pass1Items: FillBlanksResultItem[] = [];
  let pass2FrItems: FillBlanksResultItem[] = [];

  // ── Pass 1: Directions + JP / EN / KO (plus internal EN pivot whenever FR is needed on EN-blank rows) ──
  if (plan.needsPass1) {
    const pass1TargetSet = new Set(plan.pass1TargetRowUids);
    const scriptFlowLines = params.fullScript
      .map((row, idx) => {
        const ch = charMap.get(row.characterId);
        const speaker = ch ? ch.displayName : row.characterId;
        const isTarget = pass1TargetSet.has(row.rowUid);
        const tag = isTarget ? '[TARGET]' : '[CONTEXT]';
        const sourceText =
          row.text.ja || row.text.en || row.text.ko || row.text.fr || '';
        const expectedLines = Math.max(1, splitCellSubLines(sourceText).length);

        const parts = [
          `${idx + 1}. ${tag} rowUid=${row.rowUid} | 話者=${speaker} | 目標改行数=${expectedLines}`,
        ];
        if (row.text.ja?.trim()) parts.push(`  JP: ${JSON.stringify(row.text.ja)}`);
        if (row.text.en?.trim()) parts.push(`  EN: ${JSON.stringify(row.text.en)}`);
        if (row.text.ko?.trim()) parts.push(`  KO: ${JSON.stringify(row.text.ko)}`);
        if (row.text.fr?.trim()) parts.push(`  FR: ${JSON.stringify(row.text.fr)}`);
        if (row.direction?.trim()) parts.push(`  既存演出: ${JSON.stringify(row.direction)}`);

        if (isTarget) {
          const need = plan.pass1RowNeeds[row.rowUid];
          const langSpec = need.langs
            .map((l) => (l === 'en' && need.isInternalEnPivot ? 'en(FR翻訳用ピボット)' : l))
            .join(',');
          const dirSpec = need.needsDirection
            ? '必須（emotionを11種から1つ必須選択＋direction記述）'
            : need.needsEmotionOnly
            ? '感情のみ必須（既存演出テキストは変更せずemotionを11種から1つ必須選択）'
            : '既存維持';
          parts.push(`  補完必須: 言語=[${langSpec || 'なし'}] / 演出=${dirSpec}`);
        }
        return parts.join('\n');
      })
      .join('\n');

    const pass1SystemInstruction = [
      'あなたはYouTube漫画アニメ専門の多言語脚本・音響演出ディレクターです。',
      '与えられた全編台本の流れ、キャラクター設定、既存の感情・演出・ト書き、周辺行の既訳をすべて読み取ったうえで、指定された [TARGET] 行の空白セルと未設定の感情タグのみを自然な表現で補完してください。',
      '',
      '【厳守ルール】',
      '1. 出力対象は [TARGET] とマークされた行のみ。既存テキストが入っている言語セルは補完不要（空文字で返すか省略してよい）。',
      '2. キャラクター性格だけでなく、既存の感情タグ・演出・ト書き・前後の掛け合い（ボケ/ツッコミ/関係性）を強く反映して自然な口調にすること。',
      `3. 感情・演出ルール（最重要）: 感情プリセットは次の11種: ${ALLOWED_EMOTION_LIST}。`,
      '   - 演出が「必須（emotionを11種から1つ必須選択＋direction記述）」の行: 会話の流れとキャラ性から最もふさわしい emotion を上記11種から必ず1つ選び（「指定なし」禁止）、direction には「【】タグを含めない」簡潔な日本語の演技・発声指示（15〜35文字程度）を書き、その感情と演出を踏まえて他言語を翻訳すること。',
      '   - 演出が「感情のみ必須」の行: 既存の演出・ト書きテキストと会話の流れから最もふさわしい emotion を上記11種から必ず1つ選ぶこと（「指定なし」禁止）。direction フィールドは省略または空文字でよい。',
      '   - 演出が「既存維持」の行: emotion は「指定なし」（または省略）、direction は省略または空文字でよい。',
      '4. 翻訳品質ルール:',
      '   - EN: 漫画アニメのテンポと感情が活きる自然な英語。後続のフランス語翻訳のピボット原文にもなるため、話者のニュアンス・勢い・掛け合いの意味を過不足なく自然な英語で表現すること。日本語文字（漢字・ひらがな・カタカナ）の混入は絶対禁止。',
      '   - KO: キャラクター同士の上下関係・親密度に応じた自然な敬語(존댓말)/タメ口(반말)と語順を徹底すること。',
      '   - JP: 日本語が空欄で他言語から逆補完する場合も、キャラ口調と感情に合う自然な日本語にすること。',
      '5. 改行数の一致: 各行の「目標改行数」が1なら改行(\\n)を入れず1行で出力し、N行なら必ず同じN行（\\nで区切り）に揃えること。',
    ].join('\n');

    const pass1UserPrompt = [
      '## キャラクター設定',
      characterSheet,
      '',
      '## 全編台本（[CONTEXT]は流れ把握用の参照、[TARGET]のみJSON出力）',
      scriptFlowLines,
      '',
      '上記の [TARGET] 行すべてについて、指定スキーマのJSON形式で補完結果を返してください。',
    ].join('\n');

    const pass1Schema = {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              rowUid: { type: Type.STRING },
              emotion: {
                type: Type.STRING,
                enum: ['指定なし', ...EMOTION_PRESETS.map((e) => e.id)],
                description: `演出または感情が必須の行では必ず11種から1つ選択: ${ALLOWED_EMOTION_LIST}。既存維持の行のみ「指定なし」。`,
              },
              direction: {
                type: Type.STRING,
                description: '演出が「必須」の行では必ず15〜35文字程度の日本語の演技・発声指示を記述（【】タグなし・空文字禁止）。感情のみ必須または既存維持の行は空文字。',
              },
              ja: { type: Type.STRING },
              en: { type: Type.STRING },
              ko: { type: Type.STRING },
            },
            required: ['rowUid', 'emotion', 'direction'],
          },
        },
      },
      required: ['items'],
    };

    const pass1Res = await invokeGeminiJsonWithFallback<{ items?: FillBlanksResultItem[] }>(ai, {
      systemInstruction: pass1SystemInstruction,
      userPrompt: pass1UserPrompt,
      responseSchema: pass1Schema,
    });
    textModelUsed = pass1Res.textModel;
    pass1Items = Array.isArray(pass1Res.data.items) ? pass1Res.data.items : [];

    // Ensure English pivot is 100% free of Japanese characters BEFORE Pass 2 uses it
    await repairJapaneseContamination(ai, textModelUsed, pass1Items, 'en');
  }

  // ── Pass 2: Strict EN -> FR Pivot Translation ──
  if (plan.needsPass2FrPivot) {
    const pivotMap = resolveEnglishPivotMap({
      fullScript: params.fullScript,
      pass1Items,
    });
    const pass2TargetSet = new Set(plan.pass2FrTargetRowUids);

    const frFlowLines = params.fullScript
      .map((row, idx) => {
        const ch = charMap.get(row.characterId);
        const speaker = ch ? ch.displayName : row.characterId;
        const isTarget = pass2TargetSet.has(row.rowUid);
        const tag = isTarget ? '[TARGET]' : '[CONTEXT]';
        const resolved = pivotMap[row.rowUid] ?? { en: '', direction: '' };
        const fallbackSource = row.text.ja || row.text.ko || row.text.fr || '';
        const pivotEn = resolved.en || fallbackSource;
        const expectedLines = Math.max(1, splitCellSubLines(pivotEn).length);

        const parts = [
          `${idx + 1}. ${tag} rowUid=${row.rowUid} | 話者=${speaker} | 目標改行数=${expectedLines}`,
        ];

        if (isTarget) {
          // Structurally enforce English pivot: ONLY the finalized English line is shown as the translation source
          parts.push(`  EN_PIVOT: ${JSON.stringify(pivotEn)}`);
          if (resolved.direction) {
            parts.push(`  演出・感情: ${JSON.stringify(resolved.direction)}`);
          }
          parts.push('  補完必須: 言語=[fr]（必ずEN_PIVOTから翻訳）');
        } else {
          if (resolved.en) parts.push(`  EN: ${JSON.stringify(resolved.en)}`);
          if (row.text.fr?.trim()) parts.push(`  FR: ${JSON.stringify(row.text.fr)}`);
          // Show JP only on context rows that have no EN yet so full-episode story arc remains visible
          if (!resolved.en && row.text.ja?.trim()) {
            parts.push(`  JP_CONTEXT: ${JSON.stringify(row.text.ja)}`);
          }
          if (resolved.direction) {
            parts.push(`  演出・感情: ${JSON.stringify(resolved.direction)}`);
          }
        }
        return parts.join('\n');
      })
      .join('\n');

    const pass2SystemInstruction = [
      'あなたはYouTube漫画アニメ専門のフランス語ローカライズ脚本家です。',
      '全編のストーリーの流れ、キャラクター設定、感情・演出、既訳フランス語（tu/vousや呼び方の一貫性）を踏まえたうえで、[TARGET] 行のフランス語(FR)を作成してください。',
      '',
      '【英語ピボット厳守ルール】',
      '1. 各 [TARGET] 行のフランス語(FR)は、必ずその行の EN_PIVOT（英語セリフ）を直接の翻訳元として翻訳すること。',
      '2. 英語のニュアンス・勢い・言い回し・ボケ/ツッコミのテンポを活かし、フランス語圏の視聴者が漫画アニメとして自然に笑える・感情移入できる口語フランス語にすること。',
      '3. キャラクターの性別・性格・関係性に応じて tu / vous や形容詞の性数一致を全編で統一し、各行の「演出・感情」に声のトーンや語気が合う表現を選ぶこと。',
      '4. 日本語文字（漢字・ひらがな・カタカナ）の混入は絶対禁止。すべて自然なフランス語のみで出力すること。',
      '5. 改行数の一致: 各行の「目標改行数」が1なら改行(\\n)を入れず1行で出力し、N行なら必ず同じN行（\\nで区切り）に揃えること。',
      '6. 出力対象は [TARGET] とマークされた行のみ。',
    ].join('\n');

    const pass2UserPrompt = [
      '## キャラクター設定',
      characterSheet,
      '',
      '## 全編台本（[CONTEXT]は流れ・関係性把握用、[TARGET]のみEN_PIVOTからFRをJSON出力）',
      frFlowLines,
      '',
      '上記の [TARGET] 行すべてについて、EN_PIVOTを基準にしたフランス語(fr)を指定スキーマのJSON形式で返してください。',
    ].join('\n');

    const pass2Schema = {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              rowUid: { type: Type.STRING },
              fr: { type: Type.STRING },
            },
            required: ['rowUid', 'fr'],
          },
        },
      },
      required: ['items'],
    };

    const pass2Res = await invokeGeminiJsonWithFallback<{ items?: FillBlanksResultItem[] }>(ai, {
      systemInstruction: pass2SystemInstruction,
      userPrompt: pass2UserPrompt,
      responseSchema: pass2Schema,
    });
    textModelUsed = pass2Res.textModel;
    pass2FrItems = Array.isArray(pass2Res.data.items) ? pass2Res.data.items : [];

    await repairJapaneseContamination(ai, textModelUsed, pass2FrItems, 'fr');
  }

  const combinedItems = combineFillBlanksPassResults({
    targetRowUids: params.targetRowUids,
    targetLangs: params.targetLangs,
    fillLanguages: params.fillLanguages,
    fillDirections: params.fillDirections,
    pass1Items,
    pass2FrItems,
  });

  return { items: combinedItems, textModel: textModelUsed };
}

// Blank-only context-aware script completion endpoint (never overwrites non-empty cells)
app.post('/api/script/fill-blanks', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      targetLangs,
      fillLanguages = true,
      fillDirections = true,
      characters,
      fullScript,
      targetRowUids,
    } = req.body as {
      targetLangs?: LanguageCode[];
      fillLanguages?: boolean;
      fillDirections?: boolean;
      characters?: FillBlanksCharacterInput[];
      fullScript?: FillBlanksRowInput[];
      targetRowUids?: string[];
    };

    const validLangs = (targetLangs ?? []).filter((l): l is LanguageCode => Boolean(LANGUAGE_META[l]));
    if (!Array.isArray(fullScript) || fullScript.length === 0) {
      res.status(400).json({
        error: {
          message: '補完対象の台本が空です。',
          code: 'EMPTY_SCRIPT',
          category: 'text',
        },
      });
      return;
    }
    if (!Array.isArray(targetRowUids) || targetRowUids.length === 0) {
      res.status(400).json({
        error: {
          message: '補完が必要な空白行が指定されていません。',
          code: 'NO_TARGET_ROWS',
          category: 'text',
        },
      });
      return;
    }
    if (!fillDirections && (!fillLanguages || validLangs.length === 0)) {
      res.status(400).json({
        error: {
          message: '補完対象の言語または演出補完が選択されていません。',
          code: 'NO_TARGETS',
          category: 'text',
        },
      });
      return;
    }

    const { items, textModel } = await callGeminiFillBlanks({
      targetLangs: validLangs,
      fillLanguages: Boolean(fillLanguages),
      fillDirections: Boolean(fillDirections),
      characters: Array.isArray(characters) ? characters : [],
      fullScript,
      targetRowUids,
    });

    res.json({
      ok: true,
      textModel,
      items,
    });
  } catch (err) {
    next(err);
  }
});

// Custom character AI voice casting endpoint (text API only — ZERO TTS quota consumed!)
app.post('/api/character/cast-voice', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body as {
      name?: string;
      gender?: CharacterGender;
      age?: string;
      personality?: string;
      existingCharacters?: {
        id?: string;
        displayName?: string;
        voiceName?: string;
        roleSummary?: string;
      }[];
    };

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.status(400).json({
        error: {
          message: 'キャラクター名を入力してください。',
          code: 'INVALID_CHARACTER_NAME',
          category: 'text',
        },
      });
      return;
    }

    const gender: CharacterGender =
      body?.gender === 'male' || body?.gender === 'female' || body?.gender === 'other'
        ? body.gender
        : 'other';
    const age = typeof body?.age === 'string' ? body.age.trim() : '';
    const personality = typeof body?.personality === 'string' ? body.personality.trim() : '';
    const existingList = Array.isArray(body?.existingCharacters) ? body.existingCharacters : [];
    const usedVoices = existingList
      .map((c) => (typeof c?.voiceName === 'string' ? c.voiceName.trim() : ''))
      .filter(Boolean);
    const existingIds = existingList
      .map((c) => (typeof c?.id === 'string' ? c.id.trim() : ''))
      .filter(Boolean);

    const slug = buildCharacterSlug(name, existingIds);
    const roleSummary = formatCharacterRoleSummary(gender, age);
    const { candidates, avoidedCollision } = getCandidateVoicesForCasting(gender, usedVoices);
    const candidateIds = candidates.map((v) => v.id);

    const candidateCatalogText = candidates
      .map((v) => `- ${v.id} (${v.gender === 'male' ? '男性' : '女性'}): ${v.description}`)
      .join('\n');

    const existingCastText =
      existingList.length > 0
        ? existingList
            .map(
              (c) =>
                `- ${c.displayName || c.id || '不明'} (${c.roleSummary || ''}): 使用ボイス=${c.voiceName || '不明'}`
            )
            .join('\n')
        : '（まだ登録キャラなし）';

    const systemInstruction = [
      'あなたはYouTube向け4言語（日・英・韓・仏）漫画アニメの音響監督・キャスティングディレクターです。',
      '新しく追加するキャラクターのプロフィール（名前・性別・年齢・性格・話し方の特徴）を読み取り、指定された候補ボイス一覧から最も相性の良いボイス・話速・抑揚モード・台本インポート用エイリアス（表記ゆれ）を選定してJSONで返してください。',
      '【厳守ルール】',
      '1. voiceName は必ず候補ボイス一覧（enum）の中から1つだけ選ぶこと。すでに既存キャラと声がかぶらない未使用候補が渡されているため、その中から最もキャラ像に合う声を選ぶこと。',
      '2. speed は 0.8〜1.3 の範囲（0.1刻み、標準は1.0）でキャラクターのテンポに合わせて選ぶこと（早口・元気系は1.1、落ち着き・重厚・おっとり系は0.9など）。',
      '3. intonationMode は anime_dramatic（アニメ劇的・熱血・誇張）/ high_tension（ハイテンション・ツッコミ・元気）/ daily（日常・自然体・優しい）/ serious（シリアス・知的・渋い・重厚）の4つから選ぶこと。',
      '4. aliases は台本スプレッドシートで話者として書かれそうな表記ゆれを2〜5個（例: "MIKA" → ["MIKA", "ミカ", "みか"]）挙げること。',
      '5. reason は選定理由を日本語1文（50文字以内）で簡潔に書くこと。',
    ].join('\n');

    const userPrompt = [
      '【新規追加キャラクター】',
      `- キャラクター名: ${name}`,
      `- 性別・年齢: ${roleSummary}`,
      `- 性格・話し方の特徴: ${personality || '指定なし（名前・性別・年齢から自然に推定）'}`,
      '',
      '【既存キャラクターと使用中ボイス（声かぶり回避の参考）】',
      existingCastText,
      '',
      `【選定可能な候補ボイス一覧（${avoidedCollision ? '既存キャラ未使用のみ抽出' : '同性別全候補'}）】`,
      candidateCatalogText,
    ].join('\n');

    const ai = getGenAIClient();
    const { data, textModel } = await invokeGeminiJsonWithFallback<{
      voiceName?: string;
      speed?: number;
      intonationMode?: string;
      aliases?: string[];
      reason?: string;
    }>(ai, {
      systemInstruction,
      userPrompt,
      thinkingLevel: ThinkingLevel.LOW,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          voiceName: {
            type: Type.STRING,
            enum: candidateIds,
            description: '候補ボイス一覧から選んだ最適ボイスID',
          },
          speed: {
            type: Type.NUMBER,
            description: '推奨話速 (0.7〜1.5、0.1刻み推奨)',
          },
          intonationMode: {
            type: Type.STRING,
            enum: ['anime_dramatic', 'high_tension', 'daily', 'serious'],
            description: '推奨抑揚モード',
          },
          aliases: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '台本インポート用の表記ゆれエイリアス配列',
          },
          reason: {
            type: Type.STRING,
            description: '日本語1文の簡潔な選定理由',
          },
        },
        required: ['voiceName', 'speed', 'intonationMode', 'aliases', 'reason'],
      },
    });

    const casting = normalizeCastingResult(
      data,
      { name, gender, age, personality, usedVoices },
      slug
    );

    res.json({
      ok: true,
      textModel,
      avoidedCollision,
      roleSummary,
      slug,
      casting,
    });
  } catch (err) {
    next(err);
  }
});

// Explicit JSON 404 for unknown /api/* routes (never fall through to HTML!)
app.all('/api/*', (req: Request, res: Response) => {
  res.status(404).json({
    error: {
      message: `APIエンドポイントが見つかりません: ${req.method} ${req.originalUrl}`,
      code: 'API_NOT_FOUND',
    },
  });
});

// Unified JSON error handler for all /api/* routes (handles 413, 429, 500, syntax errors)
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (!req.path.startsWith('/api')) {
    next(err);
    return;
  }
  const e = err as {
    status?: number;
    statusCode?: number;
    type?: string;
    code?: string;
    message?: string;
    quotaExceeded?: boolean;
    retryAfterSec?: number;
    category?: 'tts' | 'text' | 'general';
  };

  if (e?.type === 'entity.too.large' || e?.status === 413) {
    res.status(413).json({
      error: {
        message: '送信データサイズが上限を超えました。',
        code: 'PAYLOAD_TOO_LARGE',
      },
    });
    return;
  }

  const status = e?.statusCode ?? e?.status ?? 500;
  res.status(status).json({
    error: {
      message: e?.message || 'サーバー内部でエラーが発生しました。',
      code: e?.code || (status === 429 ? 'RESOURCE_EXHAUSTED' : 'INTERNAL_ERROR'),
      quotaExceeded: Boolean(e?.quotaExceeded || status === 429),
      retryAfterSec: e?.retryAfterSec,
      category: e?.category ?? 'general',
    },
  });
});

// Bind port 3000 FIRST for fast startup, then initialize Vite middleware asynchronously
let viteMiddleware: ((req: Request, res: Response, next: NextFunction) => void) | null = null;
let frontendReady = false;

if (isProduction) {
  const distDir = path.resolve(__dirname, 'dist');
  app.use(express.static(distDir));
  app.get('*', (_req: Request, res: Response) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
  frontendReady = true;
} else {
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    if (viteMiddleware) {
      viteMiddleware(req, res, next);
      return;
    }
    res
      .status(503)
      .setHeader('Retry-After', '1')
      .send('<!doctype html><html lang="ja"><body><p>Studio initializing...</p><script>setTimeout(()=>location.reload(),600)</script></body></html>');
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[MangaVoice Studio] Server listening on http://0.0.0.0:${PORT}`);

  if (!isProduction && !frontendReady) {
    import('vite')
      .then(async ({ createServer }) => {
        const vite = await createServer({
          server: {
            middlewareMode: true,
            ws: false,
            hmr: false,
            watch: null,
          },
          appType: 'spa',
        });
        viteMiddleware = vite.middlewares;
        frontendReady = true;
        console.log('[MangaVoice Studio] Vite middleware ready');
      })
      .catch((err) => {
        console.error('[MangaVoice Studio] Failed to start Vite middleware:', err);
      });
  }
});
