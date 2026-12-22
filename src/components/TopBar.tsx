import React, { useState, useRef, useEffect } from 'react';
import {
  Archive,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';

interface TopBarProps {
  isGenerating: boolean;
  generationProgressText: string | null;
  selectedLangCount: number;
  totalRows: number;
  onOpenImport: () => void;
  onExportSpreadsheet: (format: 'tsv' | 'csv' | 'copy_tsv') => void;
  onStartGenerateAudio: () => void;
  onCancelGenerateAudio: () => void;
  onOpenSrt: () => void;
  onOpenZip: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  isGenerating,
  generationProgressText,
  selectedLangCount,
  totalRows,
  onOpenImport,
  onExportSpreadsheet,
  onStartGenerateAudio,
  onCancelGenerateAudio,
  onOpenSrt,
  onOpenZip,
}) => {
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  return (
    <header className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-slate-200 bg-white px-5 py-3">
      {/* Zone 1: Clean single-line brand wordmark + studio scope */}
      <div className="flex items-center gap-3 min-w-0">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          MangaVoice Studio
        </span>
        <span className="text-slate-300 select-none hidden sm:inline" aria-hidden="true">
          /
        </span>
        <span className="text-xs font-medium text-slate-500 whitespace-nowrap truncate hidden sm:inline">
          4言語確定台本・音声制作
        </span>
      </div>

      {/* Zone 2: Requested 5 Primary Studio Operations (overflow-visible so dropdown never clips) */}
      <nav
        aria-label="スタジオ主要操作"
        className="flex flex-wrap items-center gap-2 overflow-visible"
      >
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          台本インポート
        </button>

        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            onClick={() => setExportMenuOpen((prev) => !prev)}
            aria-expanded={exportMenuOpen}
            aria-haspopup="menu"
            disabled={totalRows === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            編集内容エクスポート
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </button>

          {exportMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-full mt-1.5 w-64 rounded-md border border-slate-200 bg-white py-1 shadow-xl z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportSpreadsheet('tsv');
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                TSV形式で保存（スプレッドシート用）
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportSpreadsheet('csv');
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                CSV形式で保存（Excel用）
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportSpreadsheet('copy_tsv');
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                クリップボードにTSVコピー
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSrt}
          disabled={totalRows === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileText className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          SRT生成
        </button>

        <button
          type="button"
          onClick={onOpenZip}
          disabled={totalRows === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Archive className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          ZIP出力
        </button>

        {isGenerating ? (
          <button
            type="button"
            onClick={onCancelGenerateAudio}
            className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-red-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {generationProgressText ? `中止 (${generationProgressText})` : '生成中止'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartGenerateAudio}
            disabled={totalRows === 0 || selectedLangCount === 0}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            音声生成
          </button>
        )}
      </nav>
    </header>
  );
};
