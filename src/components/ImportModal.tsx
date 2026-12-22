import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileUp, Sparkles, X } from 'lucide-react';
import {
  CharacterProfile,
  LANGUAGE_META,
  LanguageCode,
  ScriptRow,
} from '../types/studio';
import { countFillableBlanks } from '../utils/scriptCompletion';
import { parseSpreadsheetInput } from '../utils/spreadsheet';

interface ImportModalProps {
  isOpen: boolean;
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  existingRowCount: number;
  onClose: () => void;
  onConfirmImport: (
    rows: ScriptRow[],
    mode: 'replace' | 'append',
    autoFillBlanks: boolean
  ) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  characters,
  selectedLangs,
  existingRowCount,
  onClose,
  onConfirmImport,
}) => {
  const [rawText, setRawText] = useState('');
  const [forcedFormat, setForcedFormat] = useState<'auto' | '6col' | '3col'>('auto');
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [autoFillBlanks, setAutoFillBlanks] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseSpreadsheetInput(rawText, characters, forcedFormat);
  }, [rawText, characters, forcedFormat]);

  const parsedBlankSummary = useMemo(() => {
    if (!parsed || parsed.rows.length === 0) return null;
    return countFillableBlanks(parsed.rows, selectedLangs, {
      fillLanguages: true,
      fillDirections: true,
    });
  }, [parsed, selectedLangs]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const charNameMap = new Map(characters.map((c) => [c.id, c.displayName]));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 id="import-modal-title" className="text-base font-bold text-slate-900">
              4言語スプレッドシート台本インポート
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Googleスプレッドシート / Excel のコピー＆ペースト（TSV）または CSV / TSV ファイルを取り込みます。原文は一切自動翻訳・改変しません。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="インポート画面を閉じる"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Format & File Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <label htmlFor="import-format-select" className="font-medium text-slate-700">
                  列フォーマット:
                </label>
                  <select
                  id="import-format-select"
                  value={forcedFormat}
                  onChange={(e) =>
                    setForcedFormat(e.target.value as 'auto' | '6col' | '3col')
                  }
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="auto">自動判定（6列 / 3列）</option>
                  <option value="6col">6列標準（キャラ / JP / EN / KO / FR / 演出）</option>
                  <option value="3col">3列従来形式（キャラ / JP / 演出 ※翻訳なし）</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <label htmlFor="import-mode-select" className="font-medium text-slate-700">
                  取り込み方法:
                </label>
                <select
                  id="import-mode-select"
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as 'replace' | 'append')}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="replace">現在の台本を置き換える（現在 {existingRowCount} 行）</option>
                  <option value="append">末尾に追加する</option>
                </select>
              </div>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <FileUp className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                CSV / TSV ファイルを選択
              </button>
            </div>
          </div>

          {/* Standard Column Guide */}
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800">標準6列構成: </span>
            A: キャラクター · B: 日本語（JP） · C: 英語（EN） · D: 韓国語（KO） · E: フランス語（FR） · F: 演出・ト書き
            <span className="ml-2 text-slate-500">（ヘッダー自動スキップ・セル内改行と引用符に対応）</span>
          </div>

          {/* Paste Textarea */}
          <div>
            <label
              htmlFor="spreadsheet-paste-textarea"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              スプレッドシートからの貼り付け（TSV / CSV）
            </label>
            <textarea
              id="spreadsheet-paste-textarea"
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={
                'キャラクター\t日本語（JP）\t英語（EN）\t韓国語（KO）\tフランス語（FR）\t演出・ト書き\nNAO\tよし行くぞ！\tLet’s go!\t가자!\tAllons-y !\t熱血で'
              }
              className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Parse Preview */}
          {parsed && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="font-semibold text-slate-900 tabular-nums">
                  検出行数: {parsed.rows.length} 行
                </span>
                <span aria-hidden="true">·</span>
                <span>形式: {parsed.detectedFormat === '6col' ? '6列標準' : '3列従来形式'}</span>
                <span aria-hidden="true">·</span>
                <span>区切り文字: {parsed.detectedDelimiter === '\t' ? 'タブ (TSV)' : 'カンマ (CSV)'}</span>
                <span aria-hidden="true">·</span>
                <span>ヘッダー行: {parsed.skippedHeader ? '自動スキップ済み' : 'なし'}</span>
              </div>

              {parsed.warnings.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                  {parsed.warnings.map((w, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {parsed.rows.length > 0 && (
                <div className="max-h-48 overflow-auto rounded-md border border-slate-200">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 text-slate-700">
                      <tr>
                        <th className="border-b border-slate-200 px-2 py-1.5 font-semibold">キャラ</th>
                        <th className="border-b border-slate-200 px-2 py-1.5 font-semibold">JP</th>
                        <th className="border-b border-slate-200 px-2 py-1.5 font-semibold">EN</th>
                        <th className="border-b border-slate-200 px-2 py-1.5 font-semibold">KO</th>
                        <th className="border-b border-slate-200 px-2 py-1.5 font-semibold">FR</th>
                        <th className="border-b border-slate-200 px-2 py-1.5 font-semibold">演出</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsed.rows.slice(0, 8).map((r) => (
                        <tr key={r.uid} className="align-top">
                          <td className="px-2 py-1.5 font-medium text-slate-900 whitespace-nowrap">
                            {charNameMap.get(r.characterId) ?? r.characterId}
                          </td>
                          <td className="px-2 py-1.5 whitespace-pre-wrap text-slate-800 max-w-[160px]">
                            {r.text.ja || <span className="text-amber-700">未入力</span>}
                          </td>
                          <td className="px-2 py-1.5 whitespace-pre-wrap text-slate-800 max-w-[160px]">
                            {r.text.en || <span className="text-amber-700">未入力</span>}
                          </td>
                          <td className="px-2 py-1.5 whitespace-pre-wrap text-slate-800 max-w-[160px]">
                            {r.text.ko || <span className="text-amber-700">未入力</span>}
                          </td>
                          <td className="px-2 py-1.5 whitespace-pre-wrap text-slate-800 max-w-[160px]">
                            {r.text.fr || <span className="text-amber-700">未入力</span>}
                          </td>
                          <td className="px-2 py-1.5 text-slate-500 max-w-[140px] truncate">
                            {r.direction}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {parsed.rows.length > 8 && (
                    <div className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                      ほか {parsed.rows.length - 8} 行...
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Post-Import AI Completion & Auto-Emotion Bar (always visible above footer) */}
        <div className="border-t border-slate-200 bg-blue-50/50 px-5 py-2.5">
          <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-800">
            <input
              type="checkbox"
              checked={autoFillBlanks}
              onChange={(e) => setAutoFillBlanks(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <div className="min-w-0">
              <div className="inline-flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                <Sparkles className="h-3.5 w-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                <span>
                  取り込み後、チェック済み言語（
                  {selectedLangs.length > 0
                    ? selectedLangs.map((l) => LANGUAGE_META[l].shortLabel).join(' / ')
                    : 'なし'}
                  ）の空白セルと感情・演出を自動でAI補完する
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                台本の流れ・キャラ性格から未設定の感情（【喜び】等）と空白セルのみ直接反映します（FRは常にENピボット経由・既存テキストは上書きしません）。
                {parsedBlankSummary && (
                  <span className="ml-1.5 font-semibold text-blue-700">
                    {parsedBlankSummary.missingLangCells +
                      parsedBlankSummary.missingDirectionCells +
                      parsedBlankSummary.missingEmotionRows >
                    0
                      ? `検出: 言語 ${parsedBlankSummary.missingLangCells}セル · 空白演出 ${parsedBlankSummary.missingDirectionCells}行 · 感情未設定 ${parsedBlankSummary.missingEmotionRows}行`
                      : '補完対象なし（すべて入力・感情設定済み）'}
                  </span>
                )}
              </div>
            </div>
          </label>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={!parsed || parsed.rows.length === 0}
            onClick={() => {
              if (!parsed || parsed.rows.length === 0) return;
              const hasTargets =
                (parsedBlankSummary?.rowsNeedingWork ?? 0) > 0;
              const shouldAutoFill = autoFillBlanks && hasTargets;
              onConfirmImport(parsed.rows, importMode, shouldAutoFill);
              setRawText('');
              onClose();
            }}
            className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
          >
            {parsed && parsed.rows.length > 0
              ? autoFillBlanks && (parsedBlankSummary?.rowsNeedingWork ?? 0) > 0
                ? `${parsed.rows.length} 行を取り込んでAI補完`
                : `${parsed.rows.length} 行を取り込む`
              : '取り込む'}
          </button>
        </div>
      </div>
    </div>
  );
};
