import React from 'react';
import { Loader2, Settings2, Sparkles, Square, Users } from 'lucide-react';
import {
  ALL_LANGUAGES,
  AudioTakeRecord,
  CharacterProfile,
  INTONATION_MODES,
  LANGUAGE_META,
  LanguageCode,
  RowCellError,
  ScriptRow,
} from '../types/studio';
import { countFillableBlanks } from '../utils/scriptCompletion';
import { getAudioCellState } from '../utils/validation';

interface StudioSidebarProps {
  rows: ScriptRow[];
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  onToggleLang: (lang: LanguageCode) => void;
  audioMap: Record<string, AudioTakeRecord>;
  generatingKeys: Set<string>;
  errorMap: Record<string, RowCellError>;
  isGenerating: boolean;
  isFillingBlanks: boolean;
  fillProgressText: string | null;
  onFillBlanks: () => void;
  onCancelFillBlanks: () => void;
  interLineGapSec: number;
  onChangeInterLineGapSec: (val: number) => void;
  characterFilter: string;
  onSelectCharacterFilter: (charId: string) => void;
  onOpenCharacterModal: () => void;
  lastSavedAt: number | null;
}

export const StudioSidebar: React.FC<StudioSidebarProps> = ({
  rows,
  characters,
  selectedLangs,
  onToggleLang,
  audioMap,
  generatingKeys,
  errorMap,
  isGenerating,
  isFillingBlanks,
  fillProgressText,
  onFillBlanks,
  onCancelFillBlanks,
  interLineGapSec,
  onChangeInterLineGapSec,
  characterFilter,
  onSelectCharacterFilter,
  onOpenCharacterModal,
  lastSavedAt,
}) => {
  const charMap = new Map(characters.map((c) => [c.id, c]));
  const blankSummary = countFillableBlanks(rows, selectedLangs, {
    fillLanguages: true,
    fillDirections: true,
  });
  const totalFillableBlanks =
    blankSummary.missingLangCells +
    blankSummary.missingDirectionCells +
    blankSummary.missingEmotionRows;

  const langStats = ALL_LANGUAGES.map((lang) => {
    let filled = 0;
    let ready = 0;
    let stale = 0;
    let missing = 0;
    for (const row of rows) {
      const ch = charMap.get(row.characterId) ?? characters[0];
      if (!ch) continue;
      const state = getAudioCellState({
        row,
        lang,
        character: ch,
        audioMap,
        generatingKeys,
        errorMap,
      });
      if (state === 'empty') {
        missing++;
      } else {
        filled++;
        if (state === 'ready') ready++;
        if (state === 'stale') stale++;
      }
    }
    return { lang, filled, ready, stale, missing };
  });

  const lineCountByChar = new Map<string, number>();
  for (const row of rows) {
    lineCountByChar.set(row.characterId, (lineCountByChar.get(row.characterId) ?? 0) + 1);
  }

  return (
    <aside className="w-full lg:w-56 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col lg:min-h-0">
      {/* Language Generation & Export Scope */}
      <section className="px-3.5 py-3 border-b border-slate-200">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xs font-semibold text-slate-900">
            対象言語（生成・ZIP）
          </h2>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            {selectedLangs.length}/4
          </span>
        </div>

        <div className="space-y-1">
          {langStats.map(({ lang, filled, ready, stale, missing }) => {
            const meta = LANGUAGE_META[lang];
            const checked = selectedLangs.includes(lang);
            return (
              <label
                key={lang}
                className={`flex items-center justify-between gap-2 rounded border px-2 py-1.5 cursor-pointer transition-colors ${
                  checked
                    ? 'border-blue-200 bg-blue-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleLang(lang)}
                    aria-label={`${meta.labelJa} (${meta.shortLabel}) を対象に含める`}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                  />
                  <span className="font-mono text-[11px] font-semibold text-slate-800">
                    {meta.shortLabel}
                  </span>
                  <span className="text-[11px] text-slate-700 truncate">
                    {meta.labelJa}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 tabular-nums shrink-0">
                  {ready}/{filled}
                  {stale > 0 && <span className="text-amber-700"> !{stale}</span>}
                  {missing > 0 && <span className="text-amber-700"> 空{missing}</span>}
                </div>
              </label>
            );
          })}
        </div>

        {/* Blank-only AI Completion Button (linked to checked languages + blank directions) */}
        <div className="mt-2.5">
          {isFillingBlanks ? (
            <div className="flex items-center justify-between gap-1.5 rounded border border-blue-200 bg-blue-50 px-2 py-1.5 text-[11px] text-blue-900">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Loader2 className="h-3 w-3 animate-spin text-blue-600 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {fillProgressText ? `補完中 ${fillProgressText}` : 'AI補完中...'}
                </span>
              </span>
              <button
                type="button"
                onClick={onCancelFillBlanks}
                className="inline-flex items-center gap-0.5 rounded border border-red-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-red-700 hover:bg-red-50 shrink-0 cursor-pointer"
              >
                <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                中止
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={totalFillableBlanks === 0 || isGenerating}
              onClick={onFillBlanks}
              title="チェック言語の空白セリフと未設定の感情・空白演出を台本の流れからAI補完します（FRは常に英語ピボット経由・既存テキストは上書きしません）"
              className={`flex w-full items-center justify-between gap-1.5 rounded border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                totalFillableBlanks > 0 && !isGenerating
                  ? 'border-blue-600 bg-white text-blue-700 hover:bg-blue-50'
                  : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>空白セルをAI補完</span>
              </span>
              <span className="font-mono text-[10px] tabular-nums shrink-0">
                {totalFillableBlanks > 0 ? `${totalFillableBlanks}件` : '空白なし'}
              </span>
            </button>
          )}
        </div>

        <p className="mt-1.5 text-[10px] leading-snug text-slate-500">
          選択言語のみWAV/SRT出力・空白補完。対照TXTは全4言語収録。
        </p>
      </section>

      {/* Provisional SRT Inter-line Pause */}
      <section className="px-3.5 py-2.5 border-b border-slate-200">
        <div className="flex items-center justify-between mb-1">
          <label
            htmlFor="inter-line-gap-input"
            className="text-[11px] font-semibold text-slate-900"
          >
            セリフ間ポーズ（SRT仮）
          </label>
          <span className="font-mono text-[11px] text-slate-700 tabular-nums">
            {interLineGapSec.toFixed(2)}s
          </span>
        </div>
        <input
          id="inter-line-gap-input"
          type="range"
          min={0}
          max={1.5}
          step={0.05}
          value={interLineGapSec}
          onChange={(e) => onChangeInterLineGapSec(Number(e.target.value))}
          className="w-full accent-blue-600 cursor-pointer"
        />
      </section>

      {/* Character Roster */}
      <section className="px-3.5 py-3 flex-1 overflow-y-auto min-h-0">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <h2 className="text-xs font-semibold text-slate-900">
              キャラクター ({characters.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={onOpenCharacterModal}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 cursor-pointer whitespace-nowrap"
          >
            <Settings2 className="h-3 w-3" aria-hidden="true" />
            設定・追加
          </button>
        </div>

        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onSelectCharacterFilter('ALL')}
            className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
              characterFilter === 'ALL'
                ? 'bg-slate-900 text-white font-medium'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>全キャラクター</span>
            <span className="font-mono text-[11px] tabular-nums opacity-80">
              {rows.length}
            </span>
          </button>

          {characters.map((ch) => {
            const count = lineCountByChar.get(ch.id) ?? 0;
            const active = characterFilter === ch.id;

            return (
              <button
                key={ch.id}
                type="button"
                onClick={() =>
                  onSelectCharacterFilter(active ? 'ALL' : ch.id)
                }
                className={`w-full rounded px-2 py-1.5 text-left transition-colors cursor-pointer border ${
                  active
                    ? 'border-blue-600 bg-blue-50/70 text-slate-900'
                    : 'border-transparent hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold truncate">
                    {ch.displayName}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                    {count}行
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {ch.voiceName} · {ch.speed.toFixed(1)}x ·{' '}
                  {INTONATION_MODES[ch.intonationMode]?.label ?? '標準'}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quiet Auto-save Footer */}
      <div className="border-t border-slate-200 px-4 py-2.5 text-[11px] text-slate-500 flex items-center justify-between">
        <span>自動保存 (ブラウザDB)</span>
        <span className="font-mono tabular-nums">
          {lastSavedAt
            ? new Date(lastSavedAt).toLocaleTimeString('ja-JP', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })
            : '準備中'}
        </span>
      </div>
    </aside>
  );
};
