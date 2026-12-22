import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, Info, X } from 'lucide-react';
import {
  ALL_LANGUAGES,
  AudioTakeRecord,
  LANGUAGE_META,
  LanguageCode,
  ScriptRow,
} from '../types/studio';
import { generateLanguageSrt } from '../utils/audioProcessing';
import { triggerBlobDownload } from '../utils/zipExporter';

interface SrtModalProps {
  isOpen: boolean;
  rows: ScriptRow[];
  selectedLangs: LanguageCode[];
  audioMap: Record<string, AudioTakeRecord>;
  interLineGapSec: number;
  onClose: () => void;
}

export const SrtModal: React.FC<SrtModalProps> = ({
  isOpen,
  rows,
  selectedLangs,
  audioMap,
  interLineGapSec,
  onClose,
}) => {
  const [activeLang, setActiveLang] = useState<LanguageCode>(
    selectedLangs[0] ?? 'ja'
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isOpen && selectedLangs.length > 0 && !selectedLangs.includes(activeLang)) {
      setActiveLang(selectedLangs[0]);
    }
  }, [isOpen, selectedLangs, activeLang]);

  const srtResult = useMemo(
    () =>
      generateLanguageSrt({
        rows,
        lang: activeLang,
        audioMap,
        interLineGapSec,
      }),
    [rows, activeLang, audioMap, interLineGapSec]
  );

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(srtResult.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleDownloadSingle = () => {
    const blob = new Blob([srtResult.content], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, srtResult.fileName);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="srt-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 id="srt-modal-title" className="text-base font-bold text-slate-900">
              全編SRT字幕プレビュー・書き出し
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              確定台本の文章を一切変更せず、セル内改行ごとに独立したSRTエントリを単調増加タイムコードで生成します。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="SRT生成画面を閉じる"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Provisional Timeline Notice */}
          <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
            <Info className="h-4 w-4 shrink-0 text-blue-600 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-semibold text-slate-900">
                仮タイムライン（音声長ベース）:
              </span>{' '}
              生成済みWAVの実測長とセリフ間ポーズ（{interLineGapSec.toFixed(2)}秒）から自動算出した仮配置です。動画編集ソフト上での最終尺とは区別してご利用ください。
            </div>
          </div>

          {/* Language Selector Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="SRTプレビュー言語"
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-1"
            >
              {ALL_LANGUAGES.map((lang) => {
                const meta = LANGUAGE_META[lang];
                const isSelected = activeLang === lang;
                const isExportTarget = selectedLangs.includes(lang);
                return (
                  <button
                    key={lang}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveLang(lang)}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {meta.shortLabel} {meta.labelJa}
                    {!isExportTarget && (
                      <span className="ml-1 text-[10px] text-slate-400">(ZIP外)</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-600 tabular-nums">
              <span>
                ファイル名:{' '}
                <strong className="font-mono text-slate-900">
                  {srtResult.fileName}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>{srtResult.entries.length} エントリ</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                総尺 {srtResult.totalDurationSec.toFixed(2)}s
              </span>
            </div>
          </div>

          {/* Warnings for ungenerated audio or empty lines */}
          {(srtResult.missingAudioCount > 0 || srtResult.emptyTextCount > 0) && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
              {srtResult.missingAudioCount > 0 && (
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    未生成の音声が {srtResult.missingAudioCount} 行あります（仮の文字数推定長で表示中。正確な仮タイムラインには先に「音声生成」を実行してください）。
                  </span>
                </div>
              )}
              {srtResult.emptyTextCount > 0 && (
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    未入力のセルが {srtResult.emptyTextCount} 行あり、SRTからは除外されています。
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Raw SRT Output Preview */}
          <pre className="max-h-[45vh] overflow-auto rounded-md border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 whitespace-pre-wrap">
            {srtResult.content || '（この言語には出力可能な字幕がありません）'}
          </pre>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!srtResult.content}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-green-600" aria-hidden="true" />
                コピーしました
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                SRTテキストをコピー
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              閉じる
            </button>
            <button
              type="button"
              onClick={handleDownloadSingle}
              disabled={!srtResult.content}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {srtResult.fileName} を保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
