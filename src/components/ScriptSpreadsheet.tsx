import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ALL_LANGUAGES,
  AudioCellState,
  AudioTakeRecord,
  CharacterProfile,
  LANGUAGE_META,
  LanguageCode,
  RowCellError,
  ScriptRow,
} from '../types/studio';
import { countCellLines } from '../utils/spreadsheet';
import {
  applyLeadingEmotion,
  EMOTION_PRESETS,
  EmotionId,
  extractLeadingEmotion,
} from '../utils/emotion';
import {
  getAudioCellState,
  makeAudioKey,
  validateScriptRow,
} from '../utils/validation';

export type LanguageViewMode = 'all' | LanguageCode;
export type RowStatusFilter = 'all' | 'issues' | 'needs_audio';

interface AutoGrowTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  value: string;
}

const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  value,
  className,
  ...rest
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(44, el.scrollHeight)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      value={value}
      rows={2}
      className={`${className ?? ''} overflow-hidden`}
      {...rest}
    />
  );
};

interface ScriptSpreadsheetProps {
  rows: ScriptRow[];
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  viewMode: LanguageViewMode;
  onChangeViewMode: (mode: LanguageViewMode) => void;
  characterFilter: string;
  onChangeCharacterFilter: (charId: string) => void;
  statusFilter: RowStatusFilter;
  onChangeStatusFilter: (filter: RowStatusFilter) => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  audioMap: Record<string, AudioTakeRecord>;
  generatingKeys: Set<string>;
  errorMap: Record<string, RowCellError>;
  playingKey: string | null;
  onUpdateRow: (uid: string, updater: (row: ScriptRow) => ScriptRow) => void;
  onAddRow: () => void;
  onDuplicateRow: (uid: string) => void;
  onDeleteRow: (uid: string) => void;
  onMoveRow: (uid: string, direction: 'up' | 'down') => void;
  onPlayToggle: (rowUid: string, lang: LanguageCode) => void;
  onRegenerateSingle: (row: ScriptRow, lang: LanguageCode) => void;
  onOpenImport: () => void;
  onLoadSample: () => void;
}

const STATE_LABEL: Record<AudioCellState, { text: string; className: string }> = {
  empty: { text: '未入力', className: 'text-slate-400' },
  ungenerated: { text: '未生成', className: 'text-slate-600' },
  generating: { text: '生成中', className: 'text-blue-700 font-medium' },
  ready: { text: '生成済み', className: 'text-green-700 font-medium' },
  stale: { text: '再生成必要', className: 'text-amber-700 font-semibold' },
  error: { text: 'エラー', className: 'text-red-700 font-semibold' },
};

export const ScriptSpreadsheet: React.FC<ScriptSpreadsheetProps> = ({
  rows,
  characters,
  selectedLangs,
  viewMode,
  onChangeViewMode,
  characterFilter,
  onChangeCharacterFilter,
  statusFilter,
  onChangeStatusFilter,
  searchQuery,
  onChangeSearchQuery,
  audioMap,
  generatingKeys,
  errorMap,
  playingKey,
  onUpdateRow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onMoveRow,
  onPlayToggle,
  onRegenerateSingle,
  onOpenImport,
  onLoadSample,
}) => {
  const charMap = useMemo(
    () => new Map(characters.map((c) => [c.id, c])),
    [characters]
  );

  const visibleLangs: LanguageCode[] =
    viewMode === 'all' ? [...ALL_LANGUAGES] : [viewMode];

  const audioControlLangs: LanguageCode[] =
    viewMode === 'all'
      ? selectedLangs.length > 0
        ? selectedLangs
        : ['ja', 'en', 'ko', 'fr']
      : [viewMode];

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (characterFilter !== 'ALL' && row.characterId !== characterFilter) {
        return false;
      }

      if (q) {
        const hay = [
          row.id,
          row.characterId,
          charMap.get(row.characterId)?.displayName ?? '',
          row.text.ja,
          row.text.en,
          row.text.ko,
          row.text.fr,
          row.direction,
        ]
          .join('\n')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (statusFilter === 'issues') {
        const v = validateScriptRow(row);
        if (!v.hasAnyIssue) return false;
      } else if (statusFilter === 'needs_audio') {
        const ch = charMap.get(row.characterId) ?? characters[0];
        if (!ch) return false;
        const langsToCheck = selectedLangs.length > 0 ? selectedLangs : [...ALL_LANGUAGES];
        const needs = langsToCheck.some((lang) => {
          const st = getAudioCellState({
            row,
            lang,
            character: ch,
            audioMap,
            generatingKeys,
            errorMap,
          });
          return st === 'ungenerated' || st === 'stale' || st === 'error';
        });
        if (!needs) return false;
      }

      return true;
    });
  }, [
    rows,
    characterFilter,
    searchQuery,
    statusFilter,
    charMap,
    characters,
    selectedLangs,
    audioMap,
    generatingKeys,
    errorMap,
  ]);

  const indexByUid = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((r, idx) => map.set(r.uid, idx));
    return map;
  }, [rows]);

  return (
    <div className="flex flex-1 flex-col min-w-0 min-h-0 bg-slate-50">
      {/* Spreadsheet Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white px-4 py-2">
        {/* Language View Mode Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="表示言語切替"
            className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5"
          >
            <button
              type="button"
              onClick={() => onChangeViewMode('all')}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              全4言語
            </button>
            {ALL_LANGUAGES.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => onChangeViewMode(lang)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === lang
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {LANGUAGE_META[lang].shortLabel}
              </button>
            ))}
          </div>

          <select
            aria-label="キャラクターで絞り込み"
            value={characterFilter}
            onChange={(e) => onChangeCharacterFilter(e.target.value)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="ALL">全キャラクター</option>
            {characters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.displayName}
              </option>
            ))}
          </select>

          <select
            aria-label="ステータスで絞り込み"
            value={statusFilter}
            onChange={(e) => onChangeStatusFilter(e.target.value as RowStatusFilter)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">すべての行</option>
            <option value="issues">未入力・警告ありのみ</option>
            <option value="needs_audio">未生成・要再生成のみ</option>
          </select>
        </div>

        {/* Search & Add Row */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder="ID・セリフ・演出を検索"
              aria-label="台本を検索"
              className="w-44 sm:w-52 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={onAddRow}
            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            行を追加
          </button>
        </div>
      </div>

      {/* Empty State vs Populated Grid */}
      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
          <div className="max-w-md space-y-3">
            <h3 className="text-base font-bold text-slate-900">
              台本データがありません
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              翻訳済みの4言語スプレッドシート（A:キャラ / B:JP / C:EN / D:KO / E:FR / F:演出）を貼り付けるか、CSV/TSVファイルから読み込んでください。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                スプレッドシートを取り込む
              </button>
              <button
                type="button"
                onClick={onAddRow}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                空の行を追加
              </button>
              <button
                type="button"
                onClick={onLoadSample}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                サンプル4言語台本を読み込む
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto min-h-0">
          <table
            className="w-full border-collapse text-left text-xs bg-white"
            data-testid="script-spreadsheet-table"
          >
            <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="w-12 border-r border-slate-200 px-1.5 py-2 font-semibold text-center whitespace-nowrap">
                  順
                </th>
                <th className="w-14 border-r border-slate-200 px-2 py-2 font-semibold whitespace-nowrap">
                  A. ID
                </th>
                <th className="w-28 border-r border-slate-200 px-2 py-2 font-semibold whitespace-nowrap">
                  B. キャラ
                </th>
                {visibleLangs.map((lang) => {
                  const colLetter =
                    lang === 'ja' ? 'C' : lang === 'en' ? 'D' : lang === 'ko' ? 'E' : 'F';
                  return (
                    <th
                      key={lang}
                      className={`border-r border-slate-200 px-2 py-2 font-semibold whitespace-nowrap ${
                        viewMode === 'all' ? 'min-w-[162px]' : 'min-w-[380px]'
                      }`}
                    >
                      {colLetter}. {LANGUAGE_META[lang].labelJa}（{LANGUAGE_META[lang].shortLabel}）
                    </th>
                  );
                })}
                <th className="min-w-[138px] border-r border-slate-200 px-2 py-2 font-semibold whitespace-nowrap">
                  G. 演出・ト書き
                </th>
                <th className="sticky right-0 z-30 w-44 min-w-[176px] bg-slate-100 px-2.5 py-2 font-semibold whitespace-nowrap shadow-[-1px_0_0_#e2e8f0]">
                  音声・試聴 / 再生成
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={5 + visibleLangs.length}
                    className="px-6 py-10 text-center text-xs text-slate-500"
                  >
                    絞り込み条件に一致する行がありません。検索ワードやフィルターを解除してください。
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const realIndex = indexByUid.get(row.uid) ?? 0;
                  const ch = charMap.get(row.characterId) ?? characters[0];
                  const validation = validateScriptRow(row);

                  return (
                    <tr
                      key={row.uid}
                      className="group align-top hover:bg-slate-50/70 transition-colors"
                      data-row-id={row.id}
                    >
                      {/* Order & Row Actions */}
                      <td className="border-r border-slate-200 px-1 py-2 text-center bg-slate-50/40">
                        <div className="font-mono text-[11px] text-slate-400 tabular-nums mb-1">
                          {realIndex + 1}
                        </div>
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            type="button"
                            disabled={realIndex === 0}
                            onClick={() => onMoveRow(row.uid, 'up')}
                            aria-label={`行 ${row.id} を上に移動`}
                            title="上に移動"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={realIndex === rows.length - 1}
                            onClick={() => onMoveRow(row.uid, 'down')}
                            aria-label={`行 ${row.id} を下に移動`}
                            title="下に移動"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="mt-1 flex items-center justify-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onDuplicateRow(row.uid)}
                            aria-label={`行 ${row.id} を複製`}
                            title="行を複製"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
                          >
                            <CopyPlus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row.uid)}
                            aria-label={`行 ${row.id} を削除`}
                            title="行を削除"
                            className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>

                      {/* Col A: ID */}
                      <td className="border-r border-slate-200 p-1">
                        <input
                          type="text"
                          value={row.id}
                          aria-label={`行 ${realIndex + 1} のセリフID`}
                          onChange={(e) =>
                            onUpdateRow(row.uid, (r) => ({ ...r, id: e.target.value }))
                          }
                          className="w-full rounded border border-transparent bg-transparent px-1 py-1 font-mono text-xs font-medium text-slate-800 tabular-nums hover:border-slate-200 focus:border-blue-600 focus:bg-white focus:outline-none"
                        />
                      </td>

                      {/* Col B: Character */}
                      <td className="border-r border-slate-200 p-1">
                        <select
                          value={row.characterId}
                          aria-label={`行 ${row.id} のキャラクター`}
                          onChange={(e) =>
                            onUpdateRow(row.uid, (r) => ({
                              ...r,
                              characterId: e.target.value,
                            }))
                          }
                          className="w-full rounded border border-slate-200 bg-white px-1 py-1 text-[11px] font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          {characters.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.displayName}
                            </option>
                          ))}
                        </select>
                        {ch && (
                          <div className="mt-1 px-0.5 text-[10px] text-slate-500 font-mono truncate">
                            {ch.voiceName} · {ch.speed.toFixed(1)}x
                          </div>
                        )}
                      </td>

                      {/* Col C–F: 4-Language Verbatim Text Cells */}
                      {visibleLangs.map((lang) => {
                        const val = row.text[lang] ?? '';
                        const issues = validation.byLang[lang];
                        const isEmpty = issues.some((i) => i.kind === 'empty');
                        const hasContam = issues.some(
                          (i) => i.kind === 'japanese_contamination'
                        );
                        const hasLineMismatch = issues.some(
                          (i) => i.kind === 'line_count_mismatch'
                        );
                        const lineCount = countCellLines(val);

                        return (
                          <td
                            key={lang}
                            className={`border-r border-slate-200 p-1 ${
                              hasContam
                                ? 'bg-red-50/60'
                                : isEmpty
                                ? 'bg-amber-50/50'
                                : ''
                            }`}
                          >
                            <AutoGrowTextarea
                              value={val}
                              aria-label={`行 ${row.id} の${LANGUAGE_META[lang].labelJa}セリフ`}
                              placeholder={`${LANGUAGE_META[lang].shortLabel} 未入力`}
                              onChange={(e) =>
                                onUpdateRow(row.uid, (r) => ({
                                  ...r,
                                  text: {
                                    ...r.text,
                                    [lang]: e.target.value,
                                  },
                                }))
                              }
                              className={`w-full resize-none rounded border px-1.5 py-1 text-xs leading-snug text-slate-900 placeholder:text-amber-700/60 focus:border-blue-600 focus:bg-white focus:outline-none ${
                                hasContam
                                  ? 'border-red-300 bg-white'
                                  : isEmpty
                                  ? 'border-amber-300 bg-white/80'
                                  : 'border-transparent bg-transparent hover:border-slate-200'
                              }`}
                            />
                            {/* Explicit Text Validation Messages (Never hue-only) */}
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[10px]">
                              {lineCount > 1 && (
                                <span className="font-mono text-slate-500 tabular-nums">
                                  {lineCount}行分割
                                </span>
                              )}
                              {isEmpty && (
                                <span className="inline-flex items-center gap-0.5 text-amber-800 font-medium">
                                  <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                                  未入力
                                </span>
                              )}
                              {hasContam && (
                                <span className="inline-flex items-center gap-0.5 text-red-700 font-semibold">
                                  <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                                  日本語混入（要手動確認）
                                </span>
                              )}
                              {hasLineMismatch && !isEmpty && (
                                <span className="text-amber-700">
                                  改行数不一致
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}

                      {/* Col G: Direction / 演出・ト書き + Emotion Prefix Dropdown */}
                      <td className="border-r border-slate-200 p-1">
                        {(() => {
                          const selectedEmotion = extractLeadingEmotion(row.direction);
                          return (
                            <div className="space-y-1">
                              <select
                                value={selectedEmotion}
                                aria-label={`行 ${row.id} の感情プリセット`}
                                onChange={(e) => {
                                  const nextEmotion = e.target.value as EmotionId | '';
                                  onUpdateRow(row.uid, (r) => ({
                                    ...r,
                                    direction: applyLeadingEmotion(r.direction, nextEmotion),
                                  }));
                                }}
                                className={`w-full rounded border px-1.5 py-0.5 text-[11px] font-medium focus:border-blue-600 focus:bg-white focus:outline-none cursor-pointer ${
                                  selectedEmotion
                                    ? 'border-blue-200 bg-blue-50/70 text-blue-900'
                                    : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:border-slate-300'
                                }`}
                              >
                                <option value="">感情: 指定なし</option>
                                {EMOTION_PRESETS.map((preset) => (
                                  <option key={preset.id} value={preset.id}>
                                    感情: {preset.label}
                                  </option>
                                ))}
                              </select>
                              <AutoGrowTextarea
                                value={row.direction}
                                aria-label={`行 ${row.id} の演出・ト書き`}
                                placeholder="発声・感情の演出指示（読み上げ対象外）"
                                onChange={(e) =>
                                  onUpdateRow(row.uid, (r) => ({
                                    ...r,
                                    direction: e.target.value,
                                  }))
                                }
                                className="w-full resize-none rounded border border-transparent bg-transparent px-1.5 py-1 text-[11px] leading-snug text-slate-700 placeholder:text-slate-400 hover:border-slate-200 focus:border-blue-600 focus:bg-white focus:outline-none"
                              />
                            </div>
                          );
                        })()}
                      </td>

                      {/* Sticky-Right Audio Status, Play Audition & Individual Regenerate */}
                      <td className="sticky right-0 z-10 bg-white group-hover:bg-slate-50 p-1.5 shadow-[-1px_0_0_#e2e8f0]">
                        <div className="space-y-1">
                          {audioControlLangs.map((lang) => {
                            const key = makeAudioKey(row.uid, lang);
                            const state = ch
                              ? getAudioCellState({
                                  row,
                                  lang,
                                  character: ch,
                                  audioMap,
                                  generatingKeys,
                                  errorMap,
                                })
                              : 'empty';
                            const audio = audioMap[key];
                            const cellError = errorMap[key];
                            const isPlaying = playingKey === key;
                            const stMeta = STATE_LABEL[state];
                            const canPlay = Boolean(audio);
                            const canRegen =
                              state !== 'empty' && state !== 'generating';

                            return (
                              <div
                                key={lang}
                                className="flex items-center justify-between gap-1 border-b border-slate-100 pb-1 last:border-b-0 last:pb-0"
                              >
                                <div className="min-w-0 flex items-center gap-1 text-[11px]">
                                  <span className="font-mono font-semibold text-slate-700 w-5 shrink-0">
                                    {LANGUAGE_META[lang].shortLabel}
                                  </span>
                                  <span className={`${stMeta.className} truncate`}>
                                    {stMeta.text}
                                  </span>
                                  {audio && state !== 'generating' && (
                                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                      {audio.durationSec.toFixed(1)}s
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={!canPlay}
                                    onClick={() => onPlayToggle(row.uid, lang)}
                                    aria-label={`行 ${row.id} ${LANGUAGE_META[lang].shortLabel} を${isPlaying ? '停止' : '試聴'}`}
                                    title={isPlaying ? '停止' : '試聴'}
                                    className={`inline-flex h-6 w-6 items-center justify-center rounded border transition-colors cursor-pointer disabled:opacity-30 ${
                                      isPlaying
                                        ? 'border-blue-600 bg-blue-600 text-white'
                                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    {isPlaying ? (
                                      <Square className="h-2.5 w-2.5 fill-current" />
                                    ) : (
                                      <Play className="h-2.5 w-2.5 fill-current" />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!canRegen}
                                    onClick={() => onRegenerateSingle(row, lang)}
                                    aria-label={`行 ${row.id} ${LANGUAGE_META[lang].shortLabel} を個別生成`}
                                    title={
                                      state === 'ready'
                                        ? 'このセリフのみ再生成'
                                        : 'このセリフのみ生成'
                                    }
                                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                                  >
                                    {state === 'generating' ? (
                                      <Loader2 className="h-3 w-3 animate-spin text-blue-600" />
                                    ) : (
                                      <RefreshCw className="h-3 w-3" />
                                    )}
                                  </button>
                                </div>

                                {cellError && (
                                  <span className="sr-only">{cellError.message}</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
