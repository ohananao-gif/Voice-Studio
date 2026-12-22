export type LanguageCode = 'ja' | 'en' | 'ko' | 'fr';

export const ALL_LANGUAGES: readonly LanguageCode[] = ['ja', 'en', 'ko', 'fr'] as const;

export const LANGUAGE_META: Record<
  LanguageCode,
  {
    code: LanguageCode;
    shortLabel: 'JP' | 'EN' | 'KO' | 'FR';
    labelJa: string;
    englishName: string;
    srtFileName: string;
  }
> = {
  ja: {
    code: 'ja',
    shortLabel: 'JP',
    labelJa: '日本語',
    englishName: 'Japanese',
    srtFileName: '全編字幕_JP.srt',
  },
  en: {
    code: 'en',
    shortLabel: 'EN',
    labelJa: '英語',
    englishName: 'English',
    srtFileName: '全編字幕_EN.srt',
  },
  ko: {
    code: 'ko',
    shortLabel: 'KO',
    labelJa: '韓国語',
    englishName: 'Korean',
    srtFileName: '全編字幕_KO.srt',
  },
  fr: {
    code: 'fr',
    shortLabel: 'FR',
    labelJa: 'フランス語',
    englishName: 'French',
    srtFileName: '全編字幕_FR.srt',
  },
};

export type IntonationMode = 'anime_dramatic' | 'high_tension' | 'daily' | 'serious';

export const INTONATION_MODES: Record<
  IntonationMode,
  { id: IntonationMode; label: string; styleCue: string }
> = {
  anime_dramatic: {
    id: 'anime_dramatic',
    label: 'アニメ劇的',
    styleCue: 'Expressive anime voice acting with dramatic inflection and clear emotional contrast',
  },
  high_tension: {
    id: 'high_tension',
    label: 'ハイテンション',
    styleCue: 'High-energy, lively, punchy comedic delivery with bright upbeat tempo',
  },
  daily: {
    id: 'daily',
    label: '日常',
    styleCue: 'Natural conversational delivery, relaxed everyday anime dialogue tone',
  },
  serious: {
    id: 'serious',
    label: 'シリアス',
    styleCue: 'Grounded, composed, earnest and dramatic serious tone with deliberate phrasing',
  },
};

export interface VoiceOption {
  /** Official Gemini TTS prebuilt voice name (passed directly to API prebuiltVoiceConfig.voiceName) */
  id: string;
  label: string;
  gender: 'male' | 'female';
  /** Safety fallback core voice if a model version ever rejects an extended voice */
  fallbackPrebuiltVoice: 'Fenrir' | 'Puck' | 'Charon' | 'Zephyr' | 'Kore';
  description: string;
}

export const VOICE_OPTIONS: readonly VoiceOption[] = [
  // ── 男性系（16種） ──
  {
    id: 'Fenrir',
    label: 'Fenrir（情熱・力強い / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Fenrir',
    description: '情熱的で芯のある力強い男性声（リーダー・熱血向き）',
  },
  {
    id: 'Puck',
    label: 'Puck（軽快・陽気 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Puck',
    description: '明るく親しみやすい軽快な男性声（コミカル向き）',
  },
  {
    id: 'Charon',
    label: 'Charon（落ち着き・解説 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: '冷静で情報伝達向きな低音男性声（知的・解説役）',
  },
  {
    id: 'Algenib',
    label: 'Algenib（渋み・かすれ感 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Puck',
    description: '渋みとかすれ感のある豪快な低め男性声（ベテラン・店長向き）',
  },
  {
    id: 'Orus',
    label: 'Orus（芯のある重厚 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: '説得力のあるしっかりした重厚低音男性声',
  },
  {
    id: 'Enceladus',
    label: 'Enceladus（息遣い・渋み / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Fenrir',
    description: '息遣いが印象的で渋みのある落ち着いた男性声',
  },
  {
    id: 'Iapetus',
    label: 'Iapetus（クリア・明瞭 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: 'クリアで聞き取りやすい明瞭な男性声',
  },
  {
    id: 'Umbriel',
    label: 'Umbriel（気さく・自然体 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Puck',
    description: '肩の力が抜けた気さくで自然体な男性声',
  },
  {
    id: 'Algieba',
    label: 'Algieba（滑らか・低音 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: '滑らかで耳当たりが良いスマートな低音男性声',
  },
  {
    id: 'Rasalgethi',
    label: 'Rasalgethi（知的・解説 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: '知性的で説明がわかりやすい中音男性声',
  },
  {
    id: 'Alnilam',
    label: 'Alnilam（堅実・しっかり / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Fenrir',
    description: '落ち着きと芯の強さがある堅実な男性声',
  },
  {
    id: 'Schedar',
    label: 'Schedar（均一・安定 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: '抑揚が整った安定感のある男性声',
  },
  {
    id: 'Achird',
    label: 'Achird（親しみやすい / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Puck',
    description: 'フレンドリーで会話向きな親しみやすい男性声',
  },
  {
    id: 'Zubenelgenubi',
    label: 'Zubenelgenubi（カジュアル / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Puck',
    description: 'カジュアルで普段会話に馴染む男性声',
  },
  {
    id: 'Sadachbia',
    label: 'Sadachbia（活発・生き生き / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Puck',
    description: 'エネルギーがあり活発で生き生きした男性声',
  },
  {
    id: 'Sadaltager',
    label: 'Sadaltager（博識・知的 / 男性）',
    gender: 'male',
    fallbackPrebuiltVoice: 'Charon',
    description: '知識豊富で落ち着いた解説・ナレーション向き男性声',
  },

  // ── 女性系（14種） ──
  {
    id: 'Kore',
    label: 'Kore（しっかり・明瞭 / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '明瞭で聞き取りやすいしっかりした女性声（ナレーション向き）',
  },
  {
    id: 'Leda',
    label: 'Leda（若々しい・キュート / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '若々しく軽やかでキュートな高め女性声（妖精・元気系向き）',
  },
  {
    id: 'Zephyr',
    label: 'Zephyr（明るい・高め / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Zephyr',
    description: '明るく透明感のある軽やかな高め女性声',
  },
  {
    id: 'Aoede',
    label: 'Aoede（軽やか・爽やか / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '軽やかで情緒豊かな爽やか女性声',
  },
  {
    id: 'Callirrhoe',
    label: 'Callirrhoe（おおらか・自然 / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: 'おおらかで親しみやすい自然な女性声',
  },
  {
    id: 'Autonoe',
    label: 'Autonoe（明るくハリがある / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '明るくハリがあり華やかな印象の女性声',
  },
  {
    id: 'Despina',
    label: 'Despina（滑らか・上品 / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '滑らかで落ち着いた上品な女性声',
  },
  {
    id: 'Erinome',
    label: 'Erinome（クリア・透明感 / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: 'クリアで澄んだ聞き取りやすい女性声',
  },
  {
    id: 'Laomedeia',
    label: 'Laomedeia（明るいアップビート / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Zephyr',
    description: '明るくテンポ感の良いアップビートな高め女性声',
  },
  {
    id: 'Achernar',
    label: 'Achernar（柔らかく優しい / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '柔らかく優しいトーンの癒やし系女性声',
  },
  {
    id: 'Gacrux',
    label: 'Gacrux（大人っぽい・落ち着き / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '大人っぽく落ち着いた少し低めの女性声',
  },
  {
    id: 'Pulcherrima',
    label: 'Pulcherrima（ハキハキ・前向き / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: 'ハキハキと前に出る明朗な女性声',
  },
  {
    id: 'Vindemiatrix',
    label: 'Vindemiatrix（穏やか・優しい / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '穏やかで丁寧な語り口の女性声',
  },
  {
    id: 'Sulafat',
    label: 'Sulafat（温かみのある声 / 女性）',
    gender: 'female',
    fallbackPrebuiltVoice: 'Kore',
    description: '包容力と温かみのある心地よい女性声',
  },
] as const;

export interface CharacterProfile {
  id: string;
  name: string;
  displayName: string;
  roleSummary: string;
  personality: string;
  voiceName: string;
  speed: number;
  intonationMode: IntonationMode;
  aliases: string[];
  accentColor: string;
  isPreset: boolean;
}

export const DEFAULT_CHARACTERS: CharacterProfile[] = [
  {
    id: 'NAO',
    name: 'NAO',
    displayName: 'NAO',
    roleSummary: '52歳男性 / 企画・行動派リーダー',
    personality: '熱血でお節介、少しおっちょこちょいな愛されキャラ',
    voiceName: 'Fenrir',
    speed: 1.0,
    intonationMode: 'anime_dramatic',
    aliases: ['NAO', 'なお', 'ナオ', '直'],
    accentColor: '#2563EB',
    isPreset: true,
  },
  {
    id: 'OYA',
    name: 'OYA',
    displayName: 'OYA',
    roleSummary: '38歳男性 / YouTube動画編集担当',
    personality: '体育会系でノリが軽く、うっかり屋のお茶目キャラ',
    voiceName: 'Puck',
    speed: 1.0,
    intonationMode: 'high_tension',
    aliases: ['OYA', 'おや', 'オヤ', '大屋'],
    accentColor: '#0284C7',
    isPreset: true,
  },
  {
    id: 'JUN',
    name: 'JUN',
    displayName: 'JUN',
    roleSummary: '45歳男性 / 会社経営者・解説役',
    personality: '冷静沈着・理屈っぽいインテリ解説役',
    voiceName: 'Charon',
    speed: 1.0,
    intonationMode: 'serious',
    aliases: ['JUN', 'じゅん', 'ジュン', '純'],
    accentColor: '#475569',
    isPreset: true,
  },
  {
    id: 'TAKA',
    name: 'TA-KA',
    displayName: 'TA-KA',
    roleSummary: '32歳男性 / グローバルクリエイター',
    personality: '韓国出身の日英韓トリリンガル。クールでスマート',
    voiceName: 'Zephyr',
    speed: 1.0,
    intonationMode: 'daily',
    aliases: ['TAKA', 'TA-KA', 'タカ', 'たか', 'TA_KA'],
    accentColor: '#0D9488',
    isPreset: true,
  },
  {
    id: 'SHELF',
    name: 'SHELF',
    displayName: 'SHELF',
    roleSummary: 'デジタル妖精 / Macの中から現れた妖精',
    personality: 'おませで生意気キュート、知識欲旺盛',
    voiceName: 'Leda',
    speed: 1.0,
    intonationMode: 'high_tension',
    aliases: ['SHELF', 'シェルフ', 'しぇるふ', '妖精'],
    accentColor: '#DB2777',
    isPreset: true,
  },
  {
    id: 'TATU',
    name: 'TATU',
    displayName: 'TATU',
    roleSummary: '52歳男性 / 居酒屋店長・NAOの同級生',
    personality: '豪快で威勢が良く人情味あふれるツーカーの仲',
    voiceName: 'Algenib',
    speed: 1.0,
    intonationMode: 'anime_dramatic',
    aliases: ['TATU', 'TATSU', 'たつ', 'タツ', '店長'],
    accentColor: '#D97706',
    isPreset: true,
  },
  {
    id: 'NARRATION',
    name: 'ナレーション',
    displayName: 'ナレーション',
    roleSummary: '女性ナレーター',
    personality: '明るく親しみやすいYouTube向け軽快ガイド',
    voiceName: 'Kore',
    speed: 1.2,
    intonationMode: 'daily',
    aliases: ['NARRATION', 'ナレーション', 'ナレ', 'NA', 'NARRATOR', '語り'],
    accentColor: '#4F46E5',
    isPreset: true,
  },
];

export interface ScriptRow {
  /** Stable internal React/IndexedDB key */
  uid: string;
  /** Column A: User-facing セリフID (e.g. "001", "L001") */
  id: string;
  /** Column B: Resolved characterId */
  characterId: string;
  /** Original imported speaker label (preserved if unknown) */
  rawCharacterLabel?: string;
  /** Column C–F: Exact verbatim script text per language (never altered by AI) */
  text: Record<LanguageCode, string>;
  /** Column G: Direction / 演出・ト書き (used strictly for TTS vocal style, never spoken) */
  direction: string;
}

export interface AudioTakeRecord {
  /** Composite key: `${rowUid}::${lang}` */
  key: string;
  rowUid: string;
  lang: LanguageCode;
  /** Base64 encoded complete 24kHz mono 16-bit WAV */
  wavBase64: string;
  /** Actual WAV duration in seconds */
  durationSec: number;
  /** Exact validity fingerprint at generation time */
  fingerprint: string;
  /** Model that actually produced this audio (primary or fallback) */
  ttsModel: string;
  /** Timestamp (ms) */
  generatedAt: number;
}

export type AudioCellState =
  | 'empty'
  | 'ungenerated'
  | 'generating'
  | 'ready'
  | 'stale'
  | 'error';

export interface RowCellError {
  message: string;
  code?: string;
  timestamp: number;
}

export interface QuotaAlertState {
  active: boolean;
  category: 'tts' | 'text' | 'general';
  message: string;
  retryAfterSec?: number;
  detectedAt: number;
}

export const PRIMARY_TTS_MODEL = 'gemini-3.8-flash-tts';
export const FALLBACK_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const PRIMARY_TEXT_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_TEXT_MODEL = 'gemini-3.1-flash-lite';
