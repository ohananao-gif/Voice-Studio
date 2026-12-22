import {
  INTONATION_MODES,
  IntonationMode,
  VOICE_OPTIONS,
  VoiceOption,
} from '../types/studio';

export type CharacterGender = 'female' | 'male' | 'other';

export const GENDER_OPTIONS: readonly { id: CharacterGender; label: string }[] = [
  { id: 'female', label: '女性' },
  { id: 'male', label: '男性' },
  { id: 'other', label: 'その他・中性的' },
] as const;

export interface CharacterCastingInput {
  name: string;
  gender: CharacterGender;
  age: string;
  personality: string;
  usedVoices: string[];
}

export interface CharacterCastingResult {
  voiceName: string;
  speed: number;
  intonationMode: IntonationMode;
  aliases: string[];
  reason: string;
}

const VALID_INTONATION_MODES = new Set<IntonationMode>(
  Object.keys(INTONATION_MODES) as IntonationMode[]
);

const VALID_VOICE_MAP = new Map<string, VoiceOption>(
  VOICE_OPTIONS.map((v) => [v.id, v])
);

/**
 * Formats gender and free-text age into a concise Japanese roleSummary string.
 */
export function formatCharacterRoleSummary(
  gender: CharacterGender,
  age: string
): string {
  const genderLabel =
    GENDER_OPTIONS.find((g) => g.id === gender)?.label ?? 'その他・中性的';
  const trimmedAge = age.trim();
  if (!trimmedAge) {
    return genderLabel;
  }
  const normalizedAge = /^\d+$/.test(trimmedAge) ? `${trimmedAge}歳` : trimmedAge;
  return `${normalizedAge}・${genderLabel}`;
}

/**
 * Builds a clean, unique character ID slug from a display name.
 */
export function buildCharacterSlug(name: string, existingIds: string[]): string {
  const trimmed = name.trim();
  const baseSlug =
    trimmed
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '') ||
    `CHAR_${Date.now().toString(36).toUpperCase()}`;
  const existingSet = new Set(existingIds);
  if (!existingSet.has(baseSlug)) return baseSlug;
  let suffix = existingIds.length + 1;
  while (existingSet.has(`${baseSlug}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseSlug}_${suffix}`;
}

/**
 * Returns candidate voices matching the requested gender, strictly prioritizing
 * voices NOT already used by existing characters to prevent voice collisions.
 */
export function getCandidateVoicesForCasting(
  gender: CharacterGender,
  usedVoices: string[]
): { candidates: VoiceOption[]; avoidedCollision: boolean } {
  const genderPool =
    gender === 'other'
      ? [...VOICE_OPTIONS]
      : VOICE_OPTIONS.filter((v) => v.gender === gender);

  const usedSet = new Set(usedVoices.map((v) => v.trim()).filter(Boolean));
  const unused = genderPool.filter((v) => !usedSet.has(v.id));

  if (unused.length > 0) {
    return { candidates: unused, avoidedCollision: true };
  }
  return { candidates: genderPool, avoidedCollision: false };
}

/**
 * Clamps TTS speed to the Studio range [0.7, 1.5] rounded to 1 decimal place.
 */
export function clampCastingSpeed(value: unknown, fallback = 1.0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(1.5, Math.max(0.7, num));
  return Math.round(clamped * 10) / 10;
}

/**
 * Deduplicates and normalizes character aliases, always including the character name
 * and unique ID.
 */
export function normalizeCharacterAliases(
  name: string,
  slug: string,
  extraAliases?: unknown
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const cleaned = val.trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  add(slug);
  add(name);
  if (Array.isArray(extraAliases)) {
    for (const item of extraAliases) {
      if (typeof item === 'string') {
        add(item);
      }
      if (result.length >= 6) break;
    }
  }
  return result;
}

/**
 * Deterministic local fallback voice casting used only when explicitly chosen
 * on API outage or to repair invalid model fields. Always prioritizes unused voices.
 */
export function selectFallbackCharacterCasting(
  input: CharacterCastingInput
): CharacterCastingResult {
  const { candidates } = getCandidateVoicesForCasting(
    input.gender,
    input.usedVoices
  );
  const text = `${input.age} ${input.personality}`.toLowerCase();

  let intonationMode: IntonationMode = 'daily';
  let speed = 1.0;

  if (/ハイテンション|元気|ツッコミ|明るく|陽気|活発|ノリ|お調子|テンション/.test(text)) {
    intonationMode = 'high_tension';
    speed = 1.1;
  } else if (/熱血|熱い|叫|バトル|劇的|豪快|威勢|リーダー|情熱/.test(text)) {
    intonationMode = 'anime_dramatic';
    speed = 1.0;
  } else if (/シリアス|冷静|クール|知的|解説|重厚|渋|ミステリアス|厳格|落ち着/.test(text)) {
    intonationMode = 'serious';
    speed = 0.9;
  } else if (/おっとり|優し|穏やか|癒やし|ゆっくり|丁寧/.test(text)) {
    intonationMode = 'daily';
    speed = 0.9;
  } else if (/早口|せっかち|テンポ/.test(text)) {
    intonationMode = 'high_tension';
    speed = 1.1;
  }

  // Score candidate voices against personality/age keywords
  const preferOrder: string[] = [];
  if (input.gender === 'female') {
    if (/若|10代|少女|妖精|キュート|おませ|元気|ツッコミ|明る/.test(text)) {
      preferOrder.push('Laomedeia', 'Autonoe', 'Leda', 'Pulcherrima', 'Zephyr', 'Aoede');
    } else if (/優し|穏やか|癒やし|おっとり|温か/.test(text)) {
      preferOrder.push('Achernar', 'Vindemiatrix', 'Sulafat', 'Despina', 'Callirrhoe');
    } else if (/大人|落ち着|クール|知的|30代|40代|50代|姉|上司/.test(text)) {
      preferOrder.push('Gacrux', 'Despina', 'Erinome', 'Kore', 'Sulafat');
    } else {
      preferOrder.push('Autonoe', 'Aoede', 'Callirrhoe', 'Erinome', 'Kore');
    }
  } else if (input.gender === 'male') {
    if (/渋|50代|60代|ベテラン|重厚|店長|豪快|威勢|厳格/.test(text)) {
      preferOrder.push('Algenib', 'Orus', 'Enceladus', 'Algieba', 'Fenrir');
    } else if (/知的|冷静|解説|クール|スマート|丁寧|博識/.test(text)) {
      preferOrder.push('Algieba', 'Iapetus', 'Rasalgethi', 'Sadaltager', 'Charon', 'Schedar');
    } else if (/元気|陽気|活発|若|10代|20代|少年|ツッコミ|カジュアル|親しみ/.test(text)) {
      preferOrder.push('Sadachbia', 'Achird', 'Zubenelgenubi', 'Umbriel', 'Puck', 'Fenrir');
    } else {
      preferOrder.push('Iapetus', 'Umbriel', 'Alnilam', 'Achird', 'Puck');
    }
  } else {
    preferOrder.push('Leda', 'Zephyr', 'Puck', 'Gacrux', 'Aoede', 'Umbriel');
  }

  const candidateIds = new Set(candidates.map((c) => c.id));
  const pickedId =
    preferOrder.find((id) => candidateIds.has(id)) ?? candidates[0]?.id ?? 'Kore';
  const pickedVoice = VALID_VOICE_MAP.get(pickedId);

  return {
    voiceName: pickedId,
    speed,
    intonationMode,
    aliases: normalizeCharacterAliases(input.name, input.name.trim()),
    reason: `未使用ボイスの中から特徴に合う ${pickedId}（${pickedVoice?.description ?? '多言語対応'}）を選定しました。`,
  };
}

/**
 * Validates and normalizes AI casting output against the 30-voice catalog,
 * enforcing gender fit, speed bounds, intonation mode validity, and clean aliases.
 */
export function normalizeCastingResult(
  raw: {
    voiceName?: unknown;
    speed?: unknown;
    intonationMode?: unknown;
    aliases?: unknown;
    reason?: unknown;
  },
  input: CharacterCastingInput,
  slug: string
): CharacterCastingResult {
  const fallback = selectFallbackCharacterCasting(input);
  const { candidates } = getCandidateVoicesForCasting(
    input.gender,
    input.usedVoices
  );
  const allowedIds = new Set(candidates.map((c) => c.id));

  let voiceName =
    typeof raw.voiceName === 'string' && VALID_VOICE_MAP.has(raw.voiceName.trim())
      ? raw.voiceName.trim()
      : fallback.voiceName;

  // Enforce unused & gender-appropriate candidate pool whenever available
  if (!allowedIds.has(voiceName)) {
    voiceName = fallback.voiceName;
  }

  const speed = clampCastingSpeed(raw.speed, fallback.speed);

  const intonationMode: IntonationMode =
    typeof raw.intonationMode === 'string' &&
    VALID_INTONATION_MODES.has(raw.intonationMode as IntonationMode)
      ? (raw.intonationMode as IntonationMode)
      : fallback.intonationMode;

  const aliases = normalizeCharacterAliases(input.name, slug, raw.aliases);
  const reason =
    typeof raw.reason === 'string' && raw.reason.trim().length > 0
      ? raw.reason.trim()
      : fallback.reason;

  return {
    voiceName,
    speed,
    intonationMode,
    aliases,
    reason,
  };
}
