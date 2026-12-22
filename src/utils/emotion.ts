export interface EmotionPreset {
  id: EmotionId;
  label: string;
  styleCue: string;
}

export type EmotionId =
  | '喜び'
  | '興奮'
  | '驚き'
  | '焦り'
  | '怒り'
  | '悲しみ'
  | '呆れ'
  | '照れ'
  | '得意げ'
  | '冷静'
  | '小声';

export const EMOTION_PRESETS: readonly EmotionPreset[] = [
  {
    id: '喜び',
    label: '喜び',
    styleCue: 'Joyful, bright, smiling warm vocal tone',
  },
  {
    id: '興奮',
    label: '興奮',
    styleCue: 'Excited, passionate, high-energy enthusiastic momentum',
  },
  {
    id: '驚き',
    label: '驚き',
    styleCue: 'Surprised, startled reaction with crisp sudden pitch lift',
  },
  {
    id: '焦り',
    label: '焦り',
    styleCue: 'Flustered, panicked, hurried slightly breathless cadence',
  },
  {
    id: '怒り',
    label: '怒り',
    styleCue: 'Angry, sharp intense vocal force with firm irritated emphasis',
  },
  {
    id: '悲しみ',
    label: '悲しみ',
    styleCue: 'Sad, downcast, softer slower melancholic tone',
  },
  {
    id: '呆れ',
    label: '呆れ',
    styleCue: 'Exasperated, deadpan, dry weary sighing delivery',
  },
  {
    id: '照れ',
    label: '照れ',
    styleCue: 'Shy, bashful, slightly hesitant warm flustered softness',
  },
  {
    id: '得意げ',
    label: '得意げ',
    styleCue: 'Smug, proud, playful confident boasting tone',
  },
  {
    id: '冷静',
    label: '冷静',
    styleCue: 'Calm, composed, clear logical steady delivery',
  },
  {
    id: '小声',
    label: '小声',
    styleCue: 'Soft whispered hushed voice, close intimate secretive tone',
  },
] as const;

const EMOTION_ID_SET = new Set<string>(EMOTION_PRESETS.map((e) => e.id));
const EMOTION_MAP = new Map<string, EmotionPreset>(
  EMOTION_PRESETS.map((e) => [e.id, e])
);

const LEADING_TAG_REGEX = /^\s*【([^】]+)】[ \t]*/;

/**
 * Extracts a known leading emotion tag (e.g. `【喜び】...`) from a direction string.
 * Returns `''` when no preset emotion tag is present at the start.
 */
export function extractLeadingEmotion(direction: string): EmotionId | '' {
  if (!direction) return '';
  const match = direction.match(LEADING_TAG_REGEX);
  if (!match) return '';
  const candidate = match[1].trim();
  return EMOTION_ID_SET.has(candidate) ? (candidate as EmotionId) : '';
}

/**
 * Prepends, replaces, or clears the leading emotion tag (`【感情】`) on a direction string
 * while preserving the rest of the user's free-text direction verbatim.
 */
export function applyLeadingEmotion(
  direction: string,
  emotion: EmotionId | ''
): string {
  const existing = extractLeadingEmotion(direction);
  const body = existing
    ? direction.replace(LEADING_TAG_REGEX, '')
    : direction.trimStart();

  if (!emotion) {
    return body;
  }

  return body ? `【${emotion}】${body}` : `【${emotion}】`;
}

/**
 * Returns the English TTS acting style cue if the direction starts with a preset emotion tag.
 */
export function getEmotionStyleCue(direction: string): string | undefined {
  const id = extractLeadingEmotion(direction);
  if (!id) return undefined;
  return EMOTION_MAP.get(id)?.styleCue;
}

const EMOTION_SYNONYM_RULES: ReadonlyArray<{ emotion: EmotionId; pattern: RegExp }> = [
  { emotion: '小声', pattern: /小声|ささや|囁|ボソ|ぼそ|ひそひそ|ヒソヒソ|内緒|耳打ち|つぶや|呟|whisper|hush/i },
  { emotion: '興奮', pattern: /興奮|ハイテンション|テンション高|ワクワク|わくわく|熱血|拳を|勢いよく|叫|盛り上が|熱く|excited|passionate|enthusiastic/i },
  { emotion: '驚き', pattern: /驚|びっくり|ビックリ|目を丸|目を見開|ショック|衝撃|呆然|ギョッ|surpris|startl|shock/i },
  { emotion: '焦り', pattern: /焦|慌て|あわて|パニック|うろたえ|あたふた|早口で言い訳|たじろ|必死|fluster|panic|hurri/i },
  { emotion: '怒り', pattern: /怒|キレ|キレ気味|イライラ|いらいら|叱|怒鳴|ツッコ|ツッコミ|睨|にら|憤|ブチギレ|angry|furious|irritat/i },
  { emotion: '悲しみ', pattern: /悲|泣|涙|落ち込|寂し|さみし|切な|しょんぼり|しんみり|辛そう|つらそう|sad|melanchol|downcast/i },
  { emotion: '呆れ', pattern: /呆|あきれ|ため息|溜め息|やれやれ|ジト目|じと目|冷めた|うんざり|乾いた|exasperat|deadpan|sigh/i },
  { emotion: '照れ', pattern: /照|恥ずかし|はずかし|赤面|モジモジ|もじもじ|デレ|はにか|shy|bashful|embarrass/i },
  { emotion: '得意げ', pattern: /得意|ドヤ|どや|自慢|胸を張|勝ち誇|ニヤリ|にやり|誇らし|smug|proud|boast/i },
  { emotion: '喜び', pattern: /喜|嬉し|うれし|笑顔|楽し|たのし|明る|にっこり|ニコニコ|微笑|弾む|joy|happy|cheerful|smiling/i },
  { emotion: '冷静', pattern: /冷静|淡々|落ち着|おちつ|クール|真面目|まじめ|真剣|解説|ナレ|丁寧|静かに|理性的|calm|composed|serious|steady/i },
];

/**
 * Normalizes an AI-generated or user-entered emotion string (including wrapped tags like
 * "【喜び】", "[興奮]", "感情: 怒り", or synonyms) into one of the exact 11 EmotionId presets.
 */
export function normalizeEmotionId(raw: string): EmotionId | '' {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .replace(/^感情\s*[:：]\s*/i, '')
    .replace(/^[【\[（(「『]\s*/, '')
    .replace(/\s*[】\]）)」』]$/, '')
    .trim();

  if (!cleaned || cleaned === '指定なし' || cleaned.toLowerCase() === 'none') {
    return '';
  }

  if (EMOTION_ID_SET.has(cleaned)) {
    return cleaned as EmotionId;
  }

  // Exact preset substring match (e.g. "喜び（明るい）" -> "喜び")
  for (const preset of EMOTION_PRESETS) {
    if (cleaned.includes(preset.id)) {
      return preset.id;
    }
  }

  // Synonym / keyword match
  for (const rule of EMOTION_SYNONYM_RULES) {
    if (rule.pattern.test(cleaned)) {
      return rule.emotion;
    }
  }

  return '';
}

const ALT_LEADING_BRACKET_REGEX = /^\s*[【\[（(「]([^】\]）)」]{1,12})[】\]）)」]\s*/;

/**
 * Infers one of the 11 EmotionId presets from a direction string when no exact leading
 * `【感情】` tag is present (handles alternative brackets or descriptive Japanese cues).
 */
export function inferEmotionFromDirectionText(direction: string): EmotionId | '' {
  if (!direction || !direction.trim()) return '';

  const exact = extractLeadingEmotion(direction);
  if (exact) return exact;

  const altBracket = direction.match(ALT_LEADING_BRACKET_REGEX);
  if (altBracket) {
    const normalized = normalizeEmotionId(altBracket[1]);
    if (normalized) return normalized;
  }

  for (const rule of EMOTION_SYNONYM_RULES) {
    if (rule.pattern.test(direction)) {
      return rule.emotion;
    }
  }

  return '';
}

