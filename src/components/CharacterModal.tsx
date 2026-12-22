import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  CharacterProfile,
  DEFAULT_CHARACTERS,
  INTONATION_MODES,
  IntonationMode,
  VOICE_OPTIONS,
} from '../types/studio';
import { requestCharacterVoiceCast, requestSingleTts } from '../utils/apiClient';
import {
  buildCharacterSlug,
  CharacterGender,
  formatCharacterRoleSummary,
  GENDER_OPTIONS,
  normalizeCharacterAliases,
  selectFallbackCharacterCasting,
} from '../utils/characterCasting';
import { loadVoiceSampleCache, saveVoiceSampleCache } from '../utils/storage';
import {
  buildCharacterIntroDirection,
  buildCharacterIntroText,
  buildCharacterSampleCacheKey,
  findVoiceSampleCacheEntry,
  touchVoiceSampleCacheEntry,
  upsertVoiceSampleCache,
  VoiceSampleCacheRecord,
} from '../utils/voiceSampleCache';

interface CharacterModalProps {
  isOpen: boolean;
  characters: CharacterProfile[];
  onClose: () => void;
  onChangeCharacters: (next: CharacterProfile[]) => void;
}

const MALE_VOICES = VOICE_OPTIONS.filter((v) => v.gender === 'male');
const FEMALE_VOICES = VOICE_OPTIONS.filter((v) => v.gender === 'female');

export const CharacterModal: React.FC<CharacterModalProps> = ({
  isOpen,
  characters,
  onClose,
  onChangeCharacters,
}) => {
  const [newName, setNewName] = useState('');
  const [newGender, setNewGender] = useState<CharacterGender>('female');
  const [newAge, setNewAge] = useState('');
  const [newPersonality, setNewPersonality] = useState('');
  const [isCasting, setIsCasting] = useState(false);
  const [castingError, setCastingError] = useState<string | null>(null);
  const [lastCastingNotice, setLastCastingNotice] = useState<{
    name: string;
    voiceName: string;
    speed: number;
    intonationLabel: string;
    reason: string;
    isLocalFallback?: boolean;
  } | null>(null);

  // Persistent voice sample history cache (IndexedDB) + playback state
  const [sampleCache, setSampleCache] = useState<Record<string, VoiceSampleCacheRecord>>({});
  const [generatingSampleKey, setGeneratingSampleKey] = useState<string | null>(null);
  const [playingSampleKey, setPlayingSampleKey] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);

  const stopSamplePlayback = useCallback(() => {
    if (sampleAudioRef.current) {
      sampleAudioRef.current.pause();
      sampleAudioRef.current.onended = null;
      sampleAudioRef.current.onerror = null;
      sampleAudioRef.current = null;
    }
    setPlayingSampleKey(null);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopSamplePlayback();
      return;
    }
    let active = true;
    loadVoiceSampleCache().then((loaded) => {
      if (active) {
        setSampleCache(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, stopSamplePlayback]);

  useEffect(() => {
    return () => {
      if (sampleAudioRef.current) {
        sampleAudioRef.current.pause();
        sampleAudioRef.current = null;
      }
    };
  }, []);

  const playSampleWav = useCallback(
    (cacheKey: string, wavBase64: string) => {
      stopSamplePlayback();
      const audio = new Audio(`data:audio/wav;base64,${wavBase64}`);
      sampleAudioRef.current = audio;
      setPlayingSampleKey(cacheKey);
      audio.onended = () => {
        if (sampleAudioRef.current === audio) {
          sampleAudioRef.current = null;
        }
        setPlayingSampleKey((curr) => (curr === cacheKey ? null : curr));
      };
      audio.onerror = () => {
        if (sampleAudioRef.current === audio) {
          sampleAudioRef.current = null;
        }
        setPlayingSampleKey((curr) => (curr === cacheKey ? null : curr));
        setSampleError('音声サンプルの再生に失敗しました。');
      };
      audio.play().catch(() => {
        if (sampleAudioRef.current === audio) {
          sampleAudioRef.current = null;
        }
        setPlayingSampleKey((curr) => (curr === cacheKey ? null : curr));
      });
    },
    [stopSamplePlayback]
  );

  const handleSampleButtonClick = async (ch: CharacterProfile) => {
    const cacheKey = buildCharacterSampleCacheKey(ch);
    setSampleError(null);

    if (playingSampleKey === cacheKey) {
      stopSamplePlayback();
      return;
    }

    const cached = findVoiceSampleCacheEntry(sampleCache, ch);
    if (cached) {
      const touched = touchVoiceSampleCacheEntry(sampleCache, cached.key);
      setSampleCache(touched);
      void saveVoiceSampleCache(touched);
      playSampleWav(cached.key, cached.wavBase64);
      return;
    }

    if (generatingSampleKey) return;

    stopSamplePlayback();
    setGeneratingSampleKey(cacheKey);

    const introText = buildCharacterIntroText(ch);
    const snapshot = {
      id: ch.id,
      displayName: ch.displayName,
      personality: ch.personality,
      voiceName: ch.voiceName,
      speed: ch.speed,
      intonationMode: ch.intonationMode,
    };

    try {
      const res = await requestSingleTts({
        lang: 'ja',
        character: snapshot,
        item: {
          rowUid: `sample_${ch.id}`,
          rowId: 'SAMPLE',
          text: introText,
          direction: buildCharacterIntroDirection(),
        },
      });

      const now = Date.now();
      const newRecord: VoiceSampleCacheRecord = {
        key: cacheKey,
        characterId: snapshot.id,
        voiceName: snapshot.voiceName,
        speed: snapshot.speed,
        intonationMode: snapshot.intonationMode,
        introText,
        wavBase64: res.result.wavBase64,
        durationSec: res.result.durationSec,
        ttsModel: res.ttsModel,
        createdAt: now,
        lastAccessedAt: now,
      };

      setSampleCache((prev) => {
        const updated = upsertVoiceSampleCache(prev, newRecord);
        void saveVoiceSampleCache(updated);
        return updated;
      });

      playSampleWav(cacheKey, newRecord.wavBase64);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : '音声サンプルの生成に失敗しました。';
      setSampleError(`${ch.displayName} の音声サンプル生成エラー: ${message}`);
    } finally {
      setGeneratingSampleKey((curr) => (curr === cacheKey ? null : curr));
    }
  };

  if (!isOpen) return null;

  const handleUpdate = (id: string, patch: Partial<CharacterProfile>) => {
    onChangeCharacters(
      characters.map((ch) => (ch.id === id ? { ...ch, ...patch } : ch))
    );
  };

  const handleDelete = (id: string) => {
    onChangeCharacters(characters.filter((ch) => ch.id !== id));
  };

  const appendCharacterProfile = (params: {
    trimmedName: string;
    slug: string;
    roleSummary: string;
    personality: string;
    voiceName: string;
    speed: number;
    intonationMode: IntonationMode;
    aliases: string[];
    reason: string;
    isLocalFallback?: boolean;
  }) => {
    const created: CharacterProfile = {
      id: params.slug,
      name: params.trimmedName,
      displayName: params.trimmedName,
      roleSummary: params.roleSummary,
      personality: params.personality || '自然で親しみやすいキャラクター',
      voiceName: params.voiceName,
      speed: params.speed,
      intonationMode: params.intonationMode,
      aliases: params.aliases,
      accentColor: '#334155',
      isPreset: false,
    };

    onChangeCharacters([...characters, created]);
    setLastCastingNotice({
      name: params.trimmedName,
      voiceName: params.voiceName,
      speed: params.speed,
      intonationLabel: INTONATION_MODES[params.intonationMode]?.label ?? '日常',
      reason: params.reason,
      isLocalFallback: params.isLocalFallback,
    });
    setNewName('');
    setNewAge('');
    setNewPersonality('');
    setCastingError(null);
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCasting) return;
    const trimmed = newName.trim();
    if (!trimmed) return;

    setIsCasting(true);
    setCastingError(null);

    try {
      const res = await requestCharacterVoiceCast({
        name: trimmed,
        gender: newGender,
        age: newAge.trim(),
        personality: newPersonality.trim(),
        existingCharacters: characters.map((c) => ({
          id: c.id,
          displayName: c.displayName,
          voiceName: c.voiceName,
          roleSummary: c.roleSummary,
        })),
      });

      appendCharacterProfile({
        trimmedName: trimmed,
        slug: res.slug,
        roleSummary: res.roleSummary,
        personality: newPersonality.trim(),
        voiceName: res.casting.voiceName,
        speed: res.casting.speed,
        intonationMode: res.casting.intonationMode,
        aliases: res.casting.aliases,
        reason: res.casting.reason,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'AIによるボイス自動選定に失敗しました。';
      setCastingError(message);
    } finally {
      setIsCasting(false);
    }
  };

  const handleAddWithLocalFallback = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const slug = buildCharacterSlug(
      trimmed,
      characters.map((c) => c.id)
    );
    const roleSummary = formatCharacterRoleSummary(newGender, newAge);
    const local = selectFallbackCharacterCasting({
      name: trimmed,
      gender: newGender,
      age: newAge.trim(),
      personality: newPersonality.trim(),
      usedVoices: characters.map((c) => c.voiceName),
    });

    appendCharacterProfile({
      trimmedName: trimmed,
      slug,
      roleSummary,
      personality: newPersonality.trim(),
      voiceName: local.voiceName,
      speed: local.speed,
      intonationMode: local.intonationMode,
      aliases: normalizeCharacterAliases(trimmed, slug, local.aliases),
      reason: local.reason,
      isLocalFallback: true,
    });
  };

  const handleResetPresets = () => {
    const customChars = characters.filter((c) => !c.isPreset);
    onChangeCharacters([...DEFAULT_CHARACTERS, ...customChars]);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="character-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 id="character-modal-title" className="text-base font-bold text-slate-900">
              キャラクター・ボイス設定（7名プリセット＋カスタム追加）
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              ボイス・話速・抑揚モードを変更すると、該当キャラクターの既存音声のみ「再生成必要」としてマークされます。試聴サンプルは「ボイス・話速・抑揚」ごとに永続キャッシュされます。
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetPresets}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              標準7名を初期化
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="キャラクター設定を閉じる"
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {sampleError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{sampleError}</span>
              </div>
              <button
                type="button"
                onClick={() => setSampleError(null)}
                aria-label="試聴エラーを閉じる"
                className="text-red-700 hover:text-red-900 cursor-pointer p-0.5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Character Table */}
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-semibold">キャラクター</th>
                  <th className="px-3 py-2 font-semibold">特徴・演技指針</th>
                  <th className="px-3 py-2 font-semibold">ボイス（全30種・多言語対応）</th>
                  <th className="px-3 py-2 font-semibold">話速</th>
                  <th className="px-3 py-2 font-semibold">抑揚モード</th>
                  <th className="px-3 py-2 font-semibold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {characters.map((ch) => {
                  const voiceMeta = VOICE_OPTIONS.find((v) => v.id === ch.voiceName);
                  const sampleKey = buildCharacterSampleCacheKey(ch);
                  const cachedSample = sampleCache[sampleKey];
                  const isSampleGenerating = generatingSampleKey === sampleKey;
                  const isSamplePlaying = playingSampleKey === sampleKey;
                  const isAnyGenerating = generatingSampleKey !== null;
                  return (
                    <tr key={ch.id} className="align-top hover:bg-slate-50/50">
                      <td className="px-3 py-2.5 min-w-[140px]">
                        <div className="font-semibold text-slate-900">{ch.displayName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{ch.id}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{ch.roleSummary}</div>
                      </td>
                      <td className="px-3 py-2.5 min-w-[220px]">
                        <input
                          type="text"
                          value={ch.personality}
                          aria-label={`${ch.displayName} の特徴`}
                          onChange={(e) =>
                            handleUpdate(ch.id, { personality: e.target.value })
                          }
                          className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                        />
                        <div className="mt-1 text-[11px] text-slate-400">
                          エイリアス: {ch.aliases.join(', ')}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 min-w-[190px]">
                        <select
                          value={ch.voiceName}
                          aria-label={`${ch.displayName} のボイス`}
                          onChange={(e) =>
                            handleUpdate(ch.id, { voiceName: e.target.value })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                        >
                          <optgroup label={`男性系（${MALE_VOICES.length}種）`}>
                            {MALE_VOICES.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label={`女性系（${FEMALE_VOICES.length}種）`}>
                            {FEMALE_VOICES.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        {voiceMeta && (
                          <div className="mt-1 text-[10px] text-slate-500">
                            {voiceMeta.description}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={0.7}
                            max={1.5}
                            step={0.1}
                            value={ch.speed}
                            aria-label={`${ch.displayName} の話速`}
                            onChange={(e) => {
                              const parsed = Number(e.target.value);
                              if (!Number.isNaN(parsed)) {
                                handleUpdate(ch.id, {
                                  speed: Math.min(1.5, Math.max(0.7, parsed)),
                                });
                              }
                            }}
                            className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-xs tabular-nums text-slate-900"
                          />
                          <span className="text-[11px] text-slate-500">x</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 min-w-[130px]">
                        <select
                          value={ch.intonationMode}
                          aria-label={`${ch.displayName} の抑揚モード`}
                          onChange={(e) =>
                            handleUpdate(ch.id, {
                              intonationMode: e.target.value as IntonationMode,
                            })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                        >
                          {Object.values(INTONATION_MODES).map((mode) => (
                            <option key={mode.id} value={mode.id}>
                              {mode.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isAnyGenerating && !isSampleGenerating}
                            onClick={() => handleSampleButtonClick(ch)}
                            title={
                              isSamplePlaying
                                ? '音声サンプルを停止'
                                : cachedSample
                                ? 'キャッシュ済み（クォータ消費なしで即再生）'
                                : '初回のみ自己紹介サンプルを生成（以降は永続キャッシュ再生）'
                            }
                            aria-label={
                              isSamplePlaying
                                ? `${ch.displayName} の音声サンプルを停止`
                                : isSampleGenerating
                                ? `${ch.displayName} の音声サンプルを生成中`
                                : cachedSample
                                ? `${ch.displayName} の音声サンプルを再生（キャッシュ済み）`
                                : `${ch.displayName} の音声サンプルを生成して試聴`
                            }
                            data-sample-state={
                              isSampleGenerating
                                ? 'generating'
                                : isSamplePlaying
                                ? 'playing'
                                : cachedSample
                                ? 'cached'
                                : 'uncached'
                            }
                            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                              isSamplePlaying
                                ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                                : cachedSample
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {isSampleGenerating ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                生成中
                              </>
                            ) : isSamplePlaying ? (
                              <>
                                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                                停止
                              </>
                            ) : cachedSample ? (
                              <>
                                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                                再生
                              </>
                            ) : (
                              <>
                                <Play className="h-3 w-3" aria-hidden="true" />
                                試聴
                              </>
                            )}
                          </button>

                          {!ch.isPreset && (
                            <button
                              type="button"
                              onClick={() => handleDelete(ch.id)}
                              aria-label={`カスタムキャラクター ${ch.displayName} を削除`}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              削除
                            </button>
                          )}
                        </div>
                        {cachedSample && (
                          <div className="mt-1 text-[10px] text-emerald-700">
                            キャッシュ済
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Add Custom Character Form (AI Auto-Casting) */}
          <form
            onSubmit={handleAddCustom}
            className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900">
                カスタムキャラクターを追加（AI自動ボイス選定）
              </h3>
              <p className="text-[11px] text-slate-500">
                既存キャラと声がかぶらない未使用ボイス・話速・抑揚・エイリアスをAIが自動設定（TTSクォータ消費なし）
              </p>
            </div>

            {lastCastingNotice && (
              <div
                role="status"
                className="flex items-start justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
              >
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <span className="font-semibold">「{lastCastingNotice.name}」を追加しました：</span>
                    <span className="font-mono font-semibold">{lastCastingNotice.voiceName}</span>
                    <span>
                      {' '}· {lastCastingNotice.speed.toFixed(1)}x · {lastCastingNotice.intonationLabel}
                    </span>
                    {lastCastingNotice.isLocalFallback && (
                      <span className="ml-1.5 text-[11px] text-emerald-700">（ローカル自動判定）</span>
                    )}
                    <div className="mt-0.5 text-[11px] text-emerald-800">
                      {lastCastingNotice.reason}（上の一覧からいつでも手動変更できます）
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLastCastingNotice(null)}
                  aria-label="追加通知を閉じる"
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer p-0.5"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-2">
                <label
                  htmlFor="new-char-name"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  キャラクター名 *
                </label>
                <input
                  id="new-char-name"
                  type="text"
                  required
                  disabled={isCasting}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例: MIKA"
                  className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="new-char-gender"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  性別
                </label>
                <select
                  id="new-char-gender"
                  disabled={isCasting}
                  value={newGender}
                  onChange={(e) => setNewGender(e.target.value as CharacterGender)}
                  className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100"
                >
                  {GENDER_OPTIONS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="new-char-age"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  年齢
                </label>
                <input
                  id="new-char-age"
                  type="text"
                  disabled={isCasting}
                  value={newAge}
                  onChange={(e) => setNewAge(e.target.value)}
                  placeholder="例: 25歳 / 10代"
                  className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="new-char-personality"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  性格・話し方の特徴
                </label>
                <input
                  id="new-char-personality"
                  type="text"
                  disabled={isCasting}
                  value={newPersonality}
                  onChange={(e) => setNewPersonality(e.target.value)}
                  placeholder="例: 明るくツッコミ上手、テンポが良い"
                  className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={isCasting || !newName.trim()}
                  className="h-8 w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {isCasting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      AI選定中...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      追加
                    </>
                  )}
                </button>
              </div>
            </div>

            {castingError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{castingError}</span>
                </div>
                <button
                  type="button"
                  onClick={handleAddWithLocalFallback}
                  className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer whitespace-nowrap"
                >
                  ローカル自動判定でそのまま追加
                </button>
              </div>
            )}
          </form>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            設定を閉じる
          </button>
        </div>
      </div>
    </div>
  );
};
