import { IntonationMode, LanguageCode } from '../types/studio';

export interface ApiErrorInfo {
  status: number;
  message: string;
  code?: string;
  quotaExceeded?: boolean;
  retryAfterSec?: number;
  category?: 'tts' | 'text' | 'general';
}

export class StudioApiError extends Error {
  status: number;
  code?: string;
  quotaExceeded: boolean;
  retryAfterSec?: number;
  category: 'tts' | 'text' | 'general';

  constructor(info: ApiErrorInfo) {
    super(info.message);
    this.name = 'StudioApiError';
    this.status = info.status;
    this.code = info.code;
    this.quotaExceeded = Boolean(info.quotaExceeded);
    this.retryAfterSec = info.retryAfterSec;
    this.category = info.category ?? 'general';
  }
}

/**
 * Safely parses HTTP responses, guarding against accidental HTML error pages
 * (prevents `Unexpected token '<'` JSON crashes).
 */
export async function parseSafeJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') ?? '';
  const rawText = await res.text();

  let parsed: Record<string, unknown> | null = null;
  const trimmed = rawText.trim();

  if (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!parsed) {
    const looksLikeHtml = trimmed.startsWith('<') || contentType.includes('text/html');
    const message = looksLikeHtml
      ? `サーバーから予期しないHTML応答が返されました (HTTP ${res.status})。サーバー再起動中またはルート未設定の可能性があります。`
      : `サーバー応答のJSON解析に失敗しました (HTTP ${res.status})。`;
    throw new StudioApiError({
      status: res.status,
      message,
      code: looksLikeHtml ? 'UNEXPECTED_HTML_RESPONSE' : 'INVALID_JSON_RESPONSE',
      category: 'general',
    });
  }

  if (!res.ok) {
    const errObj = (parsed.error as Record<string, unknown> | undefined) ?? parsed;
    const message =
      typeof errObj.message === 'string'
        ? errObj.message
        : `APIリクエストが失敗しました (HTTP ${res.status})`;
    const code = typeof errObj.code === 'string' ? errObj.code : undefined;
    const quotaExceeded =
      res.status === 429 ||
      Boolean(errObj.quotaExceeded) ||
      code === 'RESOURCE_EXHAUSTED';
    const retryAfterSec =
      typeof errObj.retryAfterSec === 'number' ? errObj.retryAfterSec : undefined;
    const category =
      errObj.category === 'tts'
        ? 'tts'
        : errObj.category === 'text'
        ? 'text'
        : 'general';

    throw new StudioApiError({
      status: res.status,
      message,
      code,
      quotaExceeded,
      retryAfterSec,
      category,
    });
  }

  return parsed as T;
}

export interface BatchTtsRequestItem {
  rowUid: string;
  rowId: string;
  text: string;
  direction: string;
}

export interface BatchTtsRequestPayload {
  lang: LanguageCode;
  character: {
    id: string;
    displayName: string;
    personality: string;
    voiceName: string;
    speed: number;
    intonationMode: IntonationMode;
  };
  items: BatchTtsRequestItem[];
}

export interface BatchTtsResponseItem {
  rowUid: string;
  rowId: string;
  wavBase64: string;
  durationSec: number;
}

export interface BatchTtsResponse {
  ok: true;
  lang: LanguageCode;
  ttsModel: string;
  resolvedVoice: string;
  results: BatchTtsResponseItem[];
}

export async function requestBatchTts(
  payload: BatchTtsRequestPayload,
  signal?: AbortSignal
): Promise<BatchTtsResponse> {
  const res = await fetch('/api/tts/generate-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return parseSafeJsonResponse<BatchTtsResponse>(res);
}

export async function requestSingleTts(
  payload: Omit<BatchTtsRequestPayload, 'items'> & { item: BatchTtsRequestItem },
  signal?: AbortSignal
): Promise<{
  ok: true;
  lang: LanguageCode;
  ttsModel: string;
  resolvedVoice: string;
  result: BatchTtsResponseItem;
}> {
  const res = await fetch('/api/tts/generate-single', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return parseSafeJsonResponse(res);
}

export interface FillBlanksRequestPayload {
  targetLangs: LanguageCode[];
  fillLanguages: boolean;
  fillDirections: boolean;
  characters: {
    id: string;
    displayName: string;
    personality: string;
    intonationMode: IntonationMode;
  }[];
  fullScript: {
    rowUid: string;
    rowId: string;
    characterId: string;
    text: Record<LanguageCode, string>;
    direction: string;
  }[];
  targetRowUids: string[];
}

export interface FillBlanksResponse {
  ok: true;
  textModel: string;
  items: {
    rowUid: string;
    emotion?: string;
    direction?: string;
    ja?: string;
    en?: string;
    ko?: string;
    fr?: string;
  }[];
}

export async function requestFillBlanks(
  payload: FillBlanksRequestPayload,
  signal?: AbortSignal
): Promise<FillBlanksResponse> {
  const res = await fetch('/api/script/fill-blanks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return parseSafeJsonResponse<FillBlanksResponse>(res);
}

export interface CastCharacterRequestPayload {
  name: string;
  gender: 'female' | 'male' | 'other';
  age: string;
  personality: string;
  existingCharacters: {
    id: string;
    displayName: string;
    voiceName: string;
    roleSummary: string;
  }[];
}

export interface CastCharacterResponse {
  ok: true;
  textModel: string;
  avoidedCollision: boolean;
  roleSummary: string;
  slug: string;
  casting: {
    voiceName: string;
    speed: number;
    intonationMode: IntonationMode;
    aliases: string[];
    reason: string;
  };
}

export async function requestCharacterVoiceCast(
  payload: CastCharacterRequestPayload,
  signal?: AbortSignal
): Promise<CastCharacterResponse> {
  const res = await fetch('/api/character/cast-voice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  return parseSafeJsonResponse<CastCharacterResponse>(res);
}

