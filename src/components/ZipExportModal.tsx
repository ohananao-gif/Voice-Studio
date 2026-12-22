import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileText,
  Loader2,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  ALL_LANGUAGES,
  AudioTakeRecord,
  CharacterProfile,
  LANGUAGE_META,
  LanguageCode,
  ScriptRow,
} from '../types/studio';
import { validateFullScript } from '../utils/validation';
import {
  buildStudioExportZip,
  buildZipManifestPreview,
  triggerBlobDownload,
} from '../utils/zipExporter';

export interface BatchGenerationOutcome {
  audioMap: Record<string, AudioTakeRecord>;
  generatedClips: number;
  skippedReadyCount: number;
  failedGroups: number;
  quotaExceeded: boolean;
  aborted: boolean;
  lastErrorMessage?: string;
}

interface ZipExportModalProps {
  isOpen: boolean;
  rows: ScriptRow[];
  characters: CharacterProfile[];
  selectedLangs: LanguageCode[];
  onToggleLang: (lang: LanguageCode) => void;
  audioMap: Record<string, AudioTakeRecord>;
  interLineGapSec: number;
  isGenerating: boolean;
  generationProgressText: string | null;
  onGenerateMissingAudio: (langs: LanguageCode[]) => Promise<BatchGenerationOutcome>;
  onCancelGenerate: () => void;
  onExportCompleted: (message: string) => void;
  onClose: () => void;
}

export const ZipExportModal: React.FC<ZipExportModalProps> = ({
  isOpen,
  rows,
  characters,
  selectedLangs,
  onToggleLang,
  audioMap,
  interLineGapSec,
  isGenerating,
  generationProgressText,
  onGenerateMissingAudio,
  onCancelGenerate,
  onExportCompleted,
  onClose,
}) => {
  const [isBuilding, setIsBuilding] = useState(false);
  const [acknowledgedMissing, setAcknowledgedMissing] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setExportError(null);
      setAcknowledgedMissing(false);
    }
  }, [isOpen]);

  const validation = useMemo(() => validateFullScript(rows), [rows]);
  const manifest = useMemo(
    () =>
      buildZipManifestPreview({
        rows,
        characters,
        selectedLangs,
        audioMap,
      }),
    [rows, characters, selectedLangs, audioMap]
  );

  if (!isOpen) return null;

  const needsMissingAck = validation.hasAnyMissingAcross4Langs && !acknowledgedMissing;
  const isBusy = isGenerating || isBuilding;
  const hasPendingAudio = manifest.totalPendingGenerationRows > 0;

  const packageAndDownload = async (
    effectiveAudioMap: Record<string, AudioTakeRecord>,
    generatedClips = 0
  ) => {
    setIsBuilding(true);
    try {
      const { blob, fileCount } = await buildStudioExportZip({
        rows,
        characters,
        selectedLangs,
        audioMap: effectiveAudioMap,
        interLineGapSec,
      });
      const langSuffix =
        selectedLangs.map((l) => LANGUAGE_META[l].shortLabel).join('_') || 'SCRIPT';
      const stamp = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(blob, `MangaVoice_${langSuffix}_${stamp}.zip`);
      const summary =
        generatedClips > 0
          ? `未生成・要再生成の ${generatedClips} 件を音声生成し、計 ${fileCount} ファイルをZIP出力しました。`
          : `計 ${fileCount} ファイルをZIP出力しました。`;
      onExportCompleted(summary);
      onClose();
    } finally {
      setIsBuilding(false);
    }
  };

  /**
   * Default ZIP export flow:
   * If any checked language has ungenerated/stale lines, automatically generate them FIRST
   * (without touching unchecked languages or already-valid caches), then package and download ZIP.
   */
  const handleGenerateAndDownloadZip = async () => {
    setExportError(null);
    try {
      let latestAudioMap = audioMap;
      let generatedClips = 0;

      if (hasPendingAudio && selectedLangs.length > 0) {
        const outcome = await onGenerateMissingAudio(selectedLangs);
        latestAudioMap = outcome.audioMap;
        generatedClips = outcome.generatedClips;

        if (outcome.aborted) {
          setExportError(
            '音声生成を中断しました。これまでに生成済みのWAVはキャッシュに保存されています。'
          );
          return;
        }
        if (outcome.quotaExceeded || outcome.failedGroups > 0) {
          setExportError(
            outcome.lastErrorMessage ||
              '一部の音声生成に失敗したためZIP出力を保留しました。生成済みの音声と台本データは保持されています。'
          );
          return;
        }
      }

      await packageAndDownload(latestAudioMap, generatedClips);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'ZIPファイルの生成に失敗しました。'
      );
    }
  };

  /**
   * Optional fallback when API generation fails/hits quota and the user still wants
   * to download whatever WAVs are already cached + SRT + 4-language TXT.
   */
  const handleDownloadCachedOnly = async () => {
    setExportError(null);
    try {
      await packageAndDownload(audioMap, 0);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'ZIPファイルの生成に失敗しました。'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zip-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 id="zip-modal-title" className="text-base font-bold text-slate-900">
              ZIP一括書き出し（出力内容の確認）
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              チェックの入った言語に未生成・要再生成のセリフがある場合は、自動で音声生成を行ってからWAV・SRT・全4ヶ国語対照TXTをまとめて出力します。
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="ZIP出力画面を閉じる"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Language Selection Checkboxes */}
          <div>
            <div className="text-xs font-semibold text-slate-900 mb-2">
              WAV・SRTを生成・収録する言語（チェックした言語のみ対象）
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ALL_LANGUAGES.map((lang) => {
                const meta = LANGUAGE_META[lang];
                const checked = selectedLangs.includes(lang);
                const wavCount = manifest.wavFilesByLang[lang].length;
                const pendingRows = manifest.pendingGenerationRowsByLang[lang];
                return (
                  <label
                    key={lang}
                    className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs cursor-pointer ${
                      checked
                        ? 'border-blue-600 bg-blue-50/50 text-slate-900 font-medium'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isBusy}
                      onChange={() => onToggleLang(lang)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="tabular-nums">
                        {meta.shortLabel} ({checked ? `${wavCount} WAV` : '対象外'})
                      </div>
                      {checked && pendingRows > 0 && (
                        <div className="text-[10px] font-normal text-blue-700 tabular-nums">
                          自動生成: {pendingRows}行
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Live Generation Progress Banner inside modal */}
          {isGenerating && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-950">
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" aria-hidden="true" />
                <span>
                  未生成音声を自動生成中
                  {generationProgressText ? `: ${generationProgressText}` : '...'}
                </span>
              </div>
              <button
                type="button"
                onClick={onCancelGenerate}
                className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 cursor-pointer"
              >
                <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                生成を中止
              </button>
            </div>
          )}

          {/* Mandatory 4-Language Missing Warning */}
          {validation.hasAnyMissingAcross4Langs && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3.5 space-y-2 text-xs text-amber-950">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold">
                    4言語の中に未入力のセルがあります（台本一覧TXT出力前の確認）
                  </div>
                  <div className="mt-1 text-amber-900 tabular-nums">
                    未入力件数: JP {validation.missingCountByLang.ja}件 · EN{' '}
                    {validation.missingCountByLang.en}件 · KO{' '}
                    {validation.missingCountByLang.ko}件 · FR{' '}
                    {validation.missingCountByLang.fr}件
                  </div>
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acknowledgedMissing}
                  disabled={isBusy}
                  onChange={(e) => setAcknowledgedMissing(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-amber-400 text-amber-700"
                />
                <span className="font-medium">
                  未入力箇所があることを確認し、このままZIP出力を実行する
                </span>
              </label>
            </div>
          )}

          {/* Manifest Breakdown */}
          <div className="rounded-md border border-slate-200 divide-y divide-slate-200 text-xs">
            {/* 1. WAV Files */}
            <div className="p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  1. 選択言語のWAVファイル（改行ごと連番分割・個別txt/srtなし）
                </span>
                <span className="font-mono text-slate-700 tabular-nums shrink-0">
                  計 {manifest.totalWavCount} ファイル
                </span>
              </div>
              {selectedLangs.length === 0 ? (
                <p className="mt-1 text-slate-500">言語が選択されていません。</p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {selectedLangs.map((lang) => {
                    const files = manifest.wavFilesByLang[lang];
                    const cachedCount = manifest.cachedWavCountByLang[lang];
                    const pendingRows = manifest.pendingGenerationRowsByLang[lang];
                    return (
                      <div key={lang} className="text-[11px] text-slate-600">
                        <span className="font-mono font-semibold text-slate-800">
                          [{LANGUAGE_META[lang].shortLabel}]
                        </span>{' '}
                        <span className="tabular-nums">出力予定 {files.length} WAV</span>
                        {pendingRows > 0 ? (
                          <span className="ml-1.5 text-blue-700 font-medium tabular-nums">
                            （生成済 {cachedCount} WAV / 未生成・要再生成 {pendingRows} 行を出力前に自動生成）
                          </span>
                        ) : (
                          <span className="ml-1.5 text-green-700 tabular-nums">
                            （すべて生成済みキャッシュを再利用）
                          </span>
                        )}
                        {files.length > 0 && (
                          <div className="mt-0.5 font-mono text-[10px] text-slate-500 truncate">
                            例: {files.slice(0, 3).join(', ')}
                            {files.length > 3 ? ` ...他${files.length - 3}件` : ''}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 2. SRT Files */}
            <div className="p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  2. 選択言語の全編SRT字幕ファイル
                </span>
                <span className="font-mono text-slate-700 tabular-nums">
                  {manifest.srtFiles.length} ファイル
                </span>
              </div>
              <div className="mt-1.5 font-mono text-[11px] text-slate-600">
                {manifest.srtFiles.length > 0
                  ? manifest.srtFiles.join(' / ')
                  : 'なし'}
              </div>
            </div>

            {/* 3. Mandatory 4-Language TXT */}
            <div className="p-3.5 bg-slate-50/70">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <FileText className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  3. 4ヶ国語対照台本一覧TXT（常に全4言語収録）
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-green-700">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  必須収録
                </span>
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-700">
                {manifest.scriptTxtFile}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                選択言語に関わらず JP / EN / FR / KO 全セリフ・演出指示・WAV分割内訳を記載します。
              </p>
            </div>
          </div>

          {exportError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" aria-hidden="true" />
                <span>{exportError}</span>
              </div>
              {manifest.totalCachedWavCount > 0 && (
                <div className="pl-6">
                  <button
                    type="button"
                    disabled={isBusy || needsMissingAck}
                    onClick={handleDownloadCachedOnly}
                    className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-50 cursor-pointer"
                  >
                    生成済みのみ（{manifest.totalCachedWavCount} WAV）でZIP出力する
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={isBusy || needsMissingAck || rows.length === 0}
            onClick={handleGenerateAndDownloadZip}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                音声生成中...
              </>
            ) : isBuilding ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ZIP作成中...
              </>
            ) : hasPendingAudio ? (
              <>
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                未生成音声を生成してZIP出力（{manifest.totalPendingGenerationRows}行生成）
              </>
            ) : (
              <>
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                ZIPファイルをダウンロード
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
