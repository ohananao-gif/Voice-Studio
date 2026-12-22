import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw, X } from 'lucide-react';
import {
  ALL_LANGUAGES,
  AudioTakeRecord,
  CharacterProfile,
  DEFAULT_CHARACTERS,
  LANGUAGE_META,
  LanguageCode,
  PRIMARY_TTS_MODEL,
  QuotaAlertState,
  RowCellError,
  ScriptRow,
} from './types/studio';
import { TopBar } from './components/TopBar';
import { StudioSidebar } from './components/StudioSidebar';
import {
  LanguageViewMode,
  RowStatusFilter,
  ScriptSpreadsheet,
} from './components/ScriptSpreadsheet';
import { ImportModal } from './components/ImportModal';
import { CharacterModal } from './components/CharacterModal';
import { SrtModal } from './components/SrtModal';
import { ZipExportModal } from './components/ZipExportModal';
import { SAMPLE_SCRIPT_ROWS } from './utils/sampleData';
import {
  createRowUid,
  serializeSpreadsheet,
} from './utils/spreadsheet';
import {
  chunkTargetRowUids,
  countFillableBlanks,
  mergeBlankCompletionResults,
} from './utils/scriptCompletion';
import {
  computeAudioFingerprint,
  getAudioCellState,
  makeAudioKey,
  validateFullScript,
} from './utils/validation';
import { loadWorkspaceState, saveWorkspaceState } from './utils/storage';
import {
  requestBatchTts,
  requestFillBlanks,
  requestSingleTts,
  StudioApiError,
} from './utils/apiClient';
import { triggerBlobDownload } from './utils/zipExporter';

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [rows, setRows] = useState<ScriptRow[]>(SAMPLE_SCRIPT_ROWS);
  const [characters, setCharacters] = useState<CharacterProfile[]>(DEFAULT_CHARACTERS);
  const [selectedLangs, setSelectedLangs] = useState<LanguageCode[]>([
    'ja',
    'en',
    'ko',
    'fr',
  ]);
  const [interLineGapSec, setInterLineGapSec] = useState<number>(0.35);
  const [audioMap, setAudioMap] = useState<Record<string, AudioTakeRecord>>({});
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  // Filters & view state
  const [viewMode, setViewMode] = useState<LanguageViewMode>('all');
  const [characterFilter, setCharacterFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<RowStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Modals
  const [importOpen, setImportOpen] = useState(false);
  const [characterModalOpen, setCharacterModalOpen] = useState(false);
  const [srtOpen, setSrtOpen] = useState(false);
  const [zipOpen, setZipOpen] = useState(false);

  // Generation, AI Blank Completion, Playback & Alerts
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgressText, setGenerationProgressText] = useState<string | null>(
    null
  );
  const [isFillingBlanks, setIsFillingBlanks] = useState(false);
  const [fillProgressText, setFillProgressText] = useState<string | null>(null);
  const [undoRowsSnapshot, setUndoRowsSnapshot] = useState<ScriptRow[] | null>(null);
  const [generatingKeys, setGeneratingKeys] = useState<Set<string>>(new Set());
  const [errorMap, setErrorMap] = useState<Record<string, RowCellError>>({});
  const [quotaAlert, setQuotaAlert] = useState<QuotaAlertState | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<{
    type: 'info' | 'warning' | 'error';
    text: string;
    canUndoFill?: boolean;
  } | null>(null);

  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const fillAbortRef = useRef<AbortController | null>(null);

  // 1. Hydrate from IndexedDB on mount
  useEffect(() => {
    let active = true;
    loadWorkspaceState()
      .then((saved) => {
        if (!active) return;
        if (saved) {
          setRows(saved.rows);
          setCharacters(saved.characters);
          setSelectedLangs(saved.selectedLangs);
          setInterLineGapSec(saved.interLineGapSec);
          setAudioMap(saved.audioMap);
          setLastSavedAt(saved.updatedAt);
        }
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // 2. Debounced auto-save to IndexedDB whenever workspace state changes
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      saveWorkspaceState({
        version: 1,
        updatedAt: now,
        rows,
        characters,
        selectedLangs,
        interLineGapSec,
        audioMap,
      }).then(() => setLastSavedAt(now));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [hydrated, rows, characters, selectedLangs, interLineGapSec, audioMap]);

  // Stop audio on unmount
  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      abortControllerRef.current?.abort();
    };
  }, []);

  const charMap = useMemo(
    () => new Map(characters.map((c) => [c.id, c])),
    [characters]
  );

  const validationOverview = useMemo(() => validateFullScript(rows), [rows]);

  // Language selection toggle
  const handleToggleLang = useCallback((lang: LanguageCode) => {
    setSelectedLangs((prev) =>
      prev.includes(lang)
        ? prev.filter((l) => l !== lang)
        : ALL_LANGUAGES.filter((l) => l === lang || prev.includes(l))
    );
  }, []);

  // Row mutations (never alters other rows or other languages' audio)
  const handleUpdateRow = useCallback(
    (uid: string, updater: (row: ScriptRow) => ScriptRow) => {
      setRows((prev) => prev.map((r) => (r.uid === uid ? updater(r) : r)));
    },
    []
  );

  const handleAddRow = useCallback(() => {
    setRows((prev) => {
      const nextNum = prev.length + 1;
      const nextId = String(nextNum).padStart(3, '0');
      const newRow: ScriptRow = {
        uid: createRowUid(),
        id: nextId,
        characterId: characters[0]?.id ?? 'NAO',
        text: { ja: '', en: '', ko: '', fr: '' },
        direction: '',
      };
      return [...prev, newRow];
    });
  }, [characters]);

  const handleDuplicateRow = useCallback((uid: string) => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.uid === uid);
      if (idx === -1) return prev;
      const orig = prev[idx];
      const copy: ScriptRow = {
        ...orig,
        uid: createRowUid(),
        id: `${orig.id}_copy`,
        text: { ...orig.text },
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }, []);

  const handleDeleteRow = useCallback((uid: string) => {
    setRows((prev) => prev.filter((r) => r.uid !== uid));
  }, []);

  const handleMoveRow = useCallback((uid: string, direction: 'up' | 'down') => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.uid === uid);
      if (idx === -1) return prev;
      const target = direction === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }, []);

  // Full-script context + 15-row chunked AI blank completion (strictly blank cells only!)
  const runFillBlanks = useCallback(
    async (sourceRows: ScriptRow[], targetLangs: LanguageCode[]) => {
      const summary = countFillableBlanks(sourceRows, targetLangs, {
        fillLanguages: true,
        fillDirections: true,
      });

      if (summary.rowsNeedingWork === 0) {
        setNoticeBanner({
          type: 'info',
          text: 'チェック済み言語と演出・ト書きに補完対象の空白セルはありませんでした。',
        });
        return;
      }

      const chunks = chunkTargetRowUids(summary.targetRowUids, 15);
      const controller = new AbortController();
      fillAbortRef.current = controller;

      setIsFillingBlanks(true);
      setQuotaAlert(null);
      setUndoRowsSnapshot(sourceRows);

      let workingRows = sourceRows;
      let totalFilledLangCells = 0;
      let totalFilledDirections = 0;
      let totalFilledEmotions = 0;
      let totalUpdatedRows = 0;

      try {
        for (let i = 0; i < chunks.length; i++) {
          if (controller.signal.aborted) break;

          const targetRowUids = chunks[i];
          setFillProgressText(`${i + 1}/${chunks.length}`);

          const res = await requestFillBlanks(
            {
              targetLangs,
              fillLanguages: true,
              fillDirections: true,
              characters: characters.map((c) => ({
                id: c.id,
                displayName: c.displayName,
                personality: c.personality,
                intonationMode: c.intonationMode,
              })),
              fullScript: workingRows.map((r) => ({
                rowUid: r.uid,
                rowId: r.id,
                characterId: r.characterId,
                text: r.text,
                direction: r.direction,
              })),
              targetRowUids,
            },
            controller.signal
          );

          const merged = mergeBlankCompletionResults({
            rows: workingRows,
            targetLangs,
            suggestions: res.items,
            options: {
              fillLanguages: true,
              fillDirections: true,
            },
          });

          workingRows = merged.rows;
          totalFilledLangCells += merged.filledLangCells;
          totalFilledDirections += merged.filledDirections;
          totalFilledEmotions += merged.filledEmotions;
          totalUpdatedRows += merged.updatedRowCount;

          // Reflect each completed chunk directly into the spreadsheet immediately
          setRows(workingRows);
        }

        if (!controller.signal.aborted) {
          setNoticeBanner({
            type: 'info',
            text: `AI補完を反映しました（言語 ${totalFilledLangCells} セル・感情 ${totalFilledEmotions} 行・空白演出 ${totalFilledDirections} 行 / 既存テキストは保持）。`,
            canUndoFill: totalUpdatedRows > 0,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;

        if (err instanceof StudioApiError && err.quotaExceeded) {
          setQuotaAlert({
            active: true,
            category: 'text',
            message: err.message,
            retryAfterSec: err.retryAfterSec,
            detectedAt: Date.now(),
          });
        } else {
          setNoticeBanner({
            type: 'error',
            text:
              err instanceof Error
                ? err.message
                : '空白セルのAI補完中にエラーが発生しました。',
            canUndoFill: totalUpdatedRows > 0,
          });
        }
      } finally {
        setIsFillingBlanks(false);
        setFillProgressText(null);
        fillAbortRef.current = null;
      }
    },
    [characters]
  );

  const handleStartFillBlanks = useCallback(async () => {
    await runFillBlanks(rows, selectedLangs);
  }, [runFillBlanks, rows, selectedLangs]);

  const handleCancelFillBlanks = useCallback(() => {
    fillAbortRef.current?.abort();
    setNoticeBanner({
      type: 'warning',
      text: '空白セルのAI補完を中断しました。これまでに補完できた行と既存台本は保持されています。',
      canUndoFill: true,
    });
  }, []);

  const handleUndoFillBlanks = useCallback(() => {
    if (!undoRowsSnapshot) return;
    setRows(undoRowsSnapshot);
    setUndoRowsSnapshot(null);
    setNoticeBanner({
      type: 'info',
      text: '直前のAI補完を取り消し、補完前の台本へ戻しました。',
    });
  }, [undoRowsSnapshot]);

  // Import confirmed rows (with optional immediate post-import AI blank completion)
  const handleConfirmImport = useCallback(
    (
      importedRows: ScriptRow[],
      mode: 'replace' | 'append',
      autoFillBlanks: boolean
    ) => {
      let nextRows: ScriptRow[];
      if (mode === 'replace') {
        nextRows = importedRows;
        setRows(nextRows);
        setErrorMap({});
        setNoticeBanner({
          type: 'info',
          text: autoFillBlanks
            ? `${importedRows.length} 行を取り込みました。チェック済み言語の空白セルをAI補完しています...`
            : `${importedRows.length} 行の確定台本を取り込みました（原文のまま保持）。`,
        });
      } else {
        const base = rows.length;
        const renumbered = importedRows.map((row, idx) => ({
          ...row,
          id: String(base + idx + 1).padStart(3, '0'),
        }));
        nextRows = [...rows, ...renumbered];
        setRows(nextRows);
        setNoticeBanner({
          type: 'info',
          text: autoFillBlanks
            ? `${importedRows.length} 行を末尾に追加しました。チェック済み言語の空白セルをAI補完しています...`
            : `${importedRows.length} 行を末尾に追加しました。`,
        });
      }

      if (autoFillBlanks) {
        void runFillBlanks(nextRows, selectedLangs);
      }
    },
    [rows, runFillBlanks, selectedLangs]
  );

  // Export edited spreadsheet as CSV/TSV or copy TSV
  const handleExportSpreadsheet = useCallback(
    async (format: 'tsv' | 'csv' | 'copy_tsv') => {
      const delimiter = format === 'csv' ? ',' : '\t';
      const content = serializeSpreadsheet(rows, characters, delimiter, true);
      if (format === 'copy_tsv') {
        try {
          await navigator.clipboard.writeText(content);
          setNoticeBanner({
            type: 'info',
            text: '6列TSVをクリップボードにコピーしました。Googleスプレッドシートへそのまま貼り付けできます。',
          });
        } catch {
          setNoticeBanner({
            type: 'warning',
            text: 'クリップボードへのコピーに失敗しました。TSVファイル保存をご利用ください。',
          });
        }
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      const mime =
        format === 'csv'
          ? 'text/csv;charset=utf-8'
          : 'text/tab-separated-values;charset=utf-8';
      // Include UTF-8 BOM for clean Excel compatibility
      const blob = new Blob([`\uFEFF${content}`], { type: mime });
      triggerBlobDownload(blob, `MangaVoice_4Lang_Script_${stamp}.${format}`);
      setNoticeBanner({
        type: 'info',
        text: `編集済み台本を ${format.toUpperCase()} 形式で書き出しました。`,
      });
    },
    [rows, characters]
  );

  // Audio playback audition
  const handlePlayToggle = useCallback(
    (rowUid: string, lang: LanguageCode) => {
      const key = makeAudioKey(rowUid, lang);
      if (playingKey === key && audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
        setPlayingKey(null);
        return;
      }

      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }

      const record = audioMap[key];
      if (!record) return;

      const audio = new Audio(`data:audio/wav;base64,${record.wavBase64}`);
      audioElRef.current = audio;
      setPlayingKey(key);
      audio.onended = () => {
        setPlayingKey((cur) => (cur === key ? null : cur));
      };
      audio.onerror = () => {
        setPlayingKey((cur) => (cur === key ? null : cur));
      };
      audio.play().catch(() => {
        setPlayingKey(null);
      });
    },
    [audioMap, playingKey]
  );

  // Individual line regeneration (never touches other languages!)
  const handleRegenerateSingle = useCallback(
    async (row: ScriptRow, lang: LanguageCode) => {
      const text = row.text[lang] ?? '';
      if (!text.trim()) {
        setNoticeBanner({
          type: 'warning',
          text: `ID ${row.id} の ${LANGUAGE_META[lang].shortLabel} は未入力のため音声生成できません。`,
        });
        return;
      }

      const ch = charMap.get(row.characterId) ?? characters[0];
      if (!ch) return;

      const key = makeAudioKey(row.uid, lang);
      setQuotaAlert(null);
      setErrorMap((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setGeneratingKeys((prev) => new Set(prev).add(key));

      try {
        const res = await requestSingleTts({
          lang,
          character: {
            id: ch.id,
            displayName: ch.displayName,
            personality: ch.personality,
            voiceName: ch.voiceName,
            speed: ch.speed,
            intonationMode: ch.intonationMode,
          },
          item: {
            rowUid: row.uid,
            rowId: row.id,
            text,
            direction: row.direction,
          },
        });

        const fingerprint = computeAudioFingerprint({
          lang,
          text,
          character: ch,
          direction: row.direction,
          ttsModel: res.ttsModel,
        });

        setAudioMap((prev) => ({
          ...prev,
          [key]: {
            key,
            rowUid: row.uid,
            lang,
            wavBase64: res.result.wavBase64,
            durationSec: res.result.durationSec,
            fingerprint,
            ttsModel: res.ttsModel,
            generatedAt: Date.now(),
          },
        }));
      } catch (err) {
        if (err instanceof StudioApiError && err.quotaExceeded) {
          setQuotaAlert({
            active: true,
            category: 'tts',
            message: err.message,
            retryAfterSec: err.retryAfterSec,
            detectedAt: Date.now(),
          });
        }
        setErrorMap((prev) => ({
          ...prev,
          [key]: {
            message: err instanceof Error ? err.message : '音声生成に失敗しました。',
            code: err instanceof StudioApiError ? err.code : undefined,
            timestamp: Date.now(),
          },
        }));
      } finally {
        setGeneratingKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [charMap, characters]
  );

  // Shared batch generation helper per target language, grouped by (character, voice, speed, intonation).
  // Strictly skips already-valid ('ready') cached lines and skips empty ('empty') lines!
  // Returns a fresh audioMap snapshot so callers (such as ZIP export) immediately see all newly generated WAVs.
  const runBatchGeneration = useCallback(
    async (
      targetLangs: LanguageCode[],
      options?: { suppressEmptyNotice?: boolean }
    ): Promise<{
      audioMap: Record<string, AudioTakeRecord>;
      generatedClips: number;
      skippedReadyCount: number;
      failedGroups: number;
      quotaExceeded: boolean;
      aborted: boolean;
      lastErrorMessage?: string;
    }> => {
      const workingAudioMap: Record<string, AudioTakeRecord> = { ...audioMap };

      if (targetLangs.length === 0) {
        if (!options?.suppressEmptyNotice) {
          setNoticeBanner({
            type: 'warning',
            text: '生成対象の言語を左サイドバーで1つ以上選択してください。',
          });
        }
        return {
          audioMap: workingAudioMap,
          generatedClips: 0,
          skippedReadyCount: 0,
          failedGroups: 0,
          quotaExceeded: false,
          aborted: false,
        };
      }

      interface BatchGroup {
        lang: LanguageCode;
        character: CharacterProfile;
        rows: ScriptRow[];
      }

      const groups: BatchGroup[] = [];
      let skippedReadyCount = 0;
      let skippedEmptyCount = 0;

      for (const lang of targetLangs) {
        const groupMap = new Map<string, BatchGroup>();

        for (const row of rows) {
          const ch = charMap.get(row.characterId) ?? characters[0];
          if (!ch) continue;

          const state = getAudioCellState({
            row,
            lang,
            character: ch,
            audioMap: workingAudioMap,
            generatingKeys: new Set(),
            errorMap: {},
          });

          if (state === 'empty') {
            skippedEmptyCount++;
            continue;
          }
          if (state === 'ready') {
            skippedReadyCount++;
            continue;
          }

          const groupKey = `${lang}::${ch.id}::${ch.voiceName}::${ch.speed.toFixed(2)}::${ch.intonationMode}`;
          const existing = groupMap.get(groupKey);
          if (existing) {
            existing.rows.push(row);
          } else {
            groupMap.set(groupKey, { lang, character: ch, rows: [row] });
          }
        }

        groups.push(...groupMap.values());
      }

      if (groups.length === 0) {
        if (!options?.suppressEmptyNotice) {
          setNoticeBanner({
            type: 'info',
            text:
              skippedReadyCount > 0
                ? `選択言語の音声はすべて生成済み（最新キャッシュ ${skippedReadyCount} 件）です。未入力 ${skippedEmptyCount} 件はスキップされました。`
                : '生成可能な入力済みセリフがありません。未入力セルを確認してください。',
          });
        }
        return {
          audioMap: workingAudioMap,
          generatedClips: 0,
          skippedReadyCount,
          failedGroups: 0,
          quotaExceeded: false,
          aborted: false,
        };
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsGenerating(true);
      setQuotaAlert(null);
      setNoticeBanner(null);

      let completedGroups = 0;
      let generatedClips = 0;
      let failedGroups = 0;
      let quotaExceeded = false;
      let lastErrorMessage: string | undefined;

      try {
        for (const group of groups) {
          if (controller.signal.aborted) break;

          setGenerationProgressText(
            `${LANGUAGE_META[group.lang].shortLabel} ${group.character.displayName} (${completedGroups + 1}/${groups.length})`
          );

          const keysInGroup = group.rows.map((r) => makeAudioKey(r.uid, group.lang));
          setGeneratingKeys(new Set(keysInGroup));
          setErrorMap((prev) => {
            const next = { ...prev };
            for (const k of keysInGroup) delete next[k];
            return next;
          });

          try {
            const res = await requestBatchTts(
              {
                lang: group.lang,
                character: {
                  id: group.character.id,
                  displayName: group.character.displayName,
                  personality: group.character.personality,
                  voiceName: group.character.voiceName,
                  speed: group.character.speed,
                  intonationMode: group.character.intonationMode,
                },
                items: group.rows.map((r) => ({
                  rowUid: r.uid,
                  rowId: r.id,
                  text: r.text[group.lang],
                  direction: r.direction,
                })),
              },
              controller.signal
            );

            const rowLookup = new Map(group.rows.map((r) => [r.uid, r]));
            const newEntries: Record<string, AudioTakeRecord> = {};

            for (const item of res.results) {
              const sourceRow = rowLookup.get(item.rowUid);
              if (!sourceRow) continue;
              const key = makeAudioKey(item.rowUid, group.lang);
              const fp = computeAudioFingerprint({
                lang: group.lang,
                text: sourceRow.text[group.lang],
                character: group.character,
                direction: sourceRow.direction,
                ttsModel: res.ttsModel,
              });
              const record: AudioTakeRecord = {
                key,
                rowUid: item.rowUid,
                lang: group.lang,
                wavBase64: item.wavBase64,
                durationSec: item.durationSec,
                fingerprint: fp,
                ttsModel: res.ttsModel,
                generatedAt: Date.now(),
              };
              newEntries[key] = record;
              workingAudioMap[key] = record;
            }

            setAudioMap((prev) => ({
              ...prev,
              ...newEntries,
            }));

            generatedClips += res.results.length;
            completedGroups++;
          } catch (err) {
            if (controller.signal.aborted) break;

            failedGroups++;
            const errMessage =
              err instanceof Error ? err.message : 'バッチ音声生成に失敗しました。';
            const errCode = err instanceof StudioApiError ? err.code : undefined;
            lastErrorMessage = errMessage;

            setErrorMap((prev) => {
              const next = { ...prev };
              for (const k of keysInGroup) {
                next[k] = {
                  message: errMessage,
                  code: errCode,
                  timestamp: Date.now(),
                };
              }
              return next;
            });

            // Immediate abort on 429 RESOURCE_EXHAUSTED — zero wasteful retries!
            if (err instanceof StudioApiError && err.quotaExceeded) {
              quotaExceeded = true;
              setQuotaAlert({
                active: true,
                category: 'tts',
                message: err.message,
                retryAfterSec: err.retryAfterSec,
                detectedAt: Date.now(),
              });
              break;
            }
          }
        }

        if (!controller.signal.aborted && generatedClips > 0 && !options?.suppressEmptyNotice) {
          setNoticeBanner({
            type: 'info',
            text: `${generatedClips} 件の音声を生成しキャッシュに保存しました（既存有効キャッシュ ${skippedReadyCount} 件は再利用）。`,
          });
        }
      } finally {
        setGeneratingKeys(new Set());
        setIsGenerating(false);
        setGenerationProgressText(null);
        abortControllerRef.current = null;
      }

      return {
        audioMap: workingAudioMap,
        generatedClips,
        skippedReadyCount,
        failedGroups,
        quotaExceeded,
        aborted: controller.signal.aborted,
        lastErrorMessage,
      };
    },
    [rows, charMap, characters, audioMap]
  );

  const handleStartBatchGenerate = useCallback(async () => {
    await runBatchGeneration(selectedLangs);
  }, [runBatchGeneration, selectedLangs]);

  const handleCancelGenerate = useCallback(() => {
    abortControllerRef.current?.abort();
    setNoticeBanner({
      type: 'warning',
      text: '音声生成を中断しました。これまでに生成済みの音声と台本データは保持されています。',
    });
  }, []);

  const totalWarnings =
    validationOverview.contaminationCountByLang.en +
    validationOverview.contaminationCountByLang.fr +
    Object.values(validationOverview.missingCountByLang).reduce((a, b) => a + b, 0);

  return (
    <div className="flex min-h-screen lg:h-screen lg:overflow-hidden flex-col bg-slate-50 text-slate-900">
      <TopBar
        isGenerating={isGenerating}
        generationProgressText={generationProgressText}
        selectedLangCount={selectedLangs.length}
        totalRows={rows.length}
        onOpenImport={() => setImportOpen(true)}
        onExportSpreadsheet={handleExportSpreadsheet}
        onStartGenerateAudio={handleStartBatchGenerate}
        onCancelGenerateAudio={handleCancelGenerate}
        onOpenSrt={() => setSrtOpen(true)}
        onOpenZip={() => setZipOpen(true)}
      />

      {/* 429 API Quota Exhausted Alert Banner */}
      {quotaAlert?.active && (
        <div
          role="alert"
          className="flex items-start justify-between gap-4 border-b border-red-200 bg-red-50 px-5 py-3 text-xs text-red-900"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">
                {quotaAlert.category === 'text'
                  ? 'テキストAIクォータ上限（429 RESOURCE_EXHAUSTED）を検知したため補完を即時中断しました'
                  : 'TTS音声APIクォータ上限（429 RESOURCE_EXHAUSTED）を検知したため処理を即時中断しました'}
              </div>
              <p className="mt-0.5 text-red-800">
                {quotaAlert.message}
                {quotaAlert.retryAfterSec
                  ? `（再開目安: 約 ${quotaAlert.retryAfterSec} 秒後）`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setQuotaAlert(null)}
            aria-label="クォータ警告を閉じる"
            className="rounded p-1 text-red-700 hover:bg-red-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Operational Notice Banner */}
      {noticeBanner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 border-b px-5 py-2 text-xs ${
            noticeBanner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : noticeBanner.type === 'warning'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            {noticeBanner.type === 'info' ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            )}
            <span>{noticeBanner.text}</span>
            {noticeBanner.canUndoFill && undoRowsSnapshot && (
              <button
                type="button"
                onClick={handleUndoFillBlanks}
                className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-0.5 text-[11px] font-medium text-blue-800 hover:bg-blue-50 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                直前のAI補完を元に戻す
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setNoticeBanner(null)}
            aria-label="通知を閉じる"
            className="rounded p-1 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact Validation Summary Strip (Unboxed inline metadata, zero pills) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-2 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span>
            台本 <strong className="text-slate-900">{rows.length}</strong> 行
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span>
            TTSモデル <span className="font-mono text-slate-800">{PRIMARY_TTS_MODEL}</span>
          </span>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span>確定台本をそのまま発声（空白セルのみ任意AI補完可）</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          {validationOverview.contaminationCountByLang.en +
            validationOverview.contaminationCountByLang.fr >
            0 && (
            <span className="font-semibold text-red-700">
              日本語混入警告: EN {validationOverview.contaminationCountByLang.en} / FR{' '}
              {validationOverview.contaminationCountByLang.fr}
            </span>
          )}
          {validationOverview.hasAnyMissingAcross4Langs && (
            <span className="font-medium text-amber-800">
              未入力セルあり（JP:{validationOverview.missingCountByLang.ja} / EN:
              {validationOverview.missingCountByLang.en} / KO:
              {validationOverview.missingCountByLang.ko} / FR:
              {validationOverview.missingCountByLang.fr}）
            </span>
          )}
          {totalWarnings === 0 && rows.length > 0 && (
            <span className="text-green-700 font-medium">
              4言語すべて入力済み・混入なし
            </span>
          )}
        </div>
      </div>

      {/* Main Studio Workspace: Sidebar + Spreadsheet */}
      <main className="flex flex-1 flex-col lg:flex-row min-h-0">
        <StudioSidebar
          rows={rows}
          characters={characters}
          selectedLangs={selectedLangs}
          onToggleLang={handleToggleLang}
          audioMap={audioMap}
          generatingKeys={generatingKeys}
          errorMap={errorMap}
          isGenerating={isGenerating}
          isFillingBlanks={isFillingBlanks}
          fillProgressText={fillProgressText}
          onFillBlanks={handleStartFillBlanks}
          onCancelFillBlanks={handleCancelFillBlanks}
          interLineGapSec={interLineGapSec}
          onChangeInterLineGapSec={setInterLineGapSec}
          characterFilter={characterFilter}
          onSelectCharacterFilter={setCharacterFilter}
          onOpenCharacterModal={() => setCharacterModalOpen(true)}
          lastSavedAt={lastSavedAt}
        />

        <ScriptSpreadsheet
          rows={rows}
          characters={characters}
          selectedLangs={selectedLangs}
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          characterFilter={characterFilter}
          onChangeCharacterFilter={setCharacterFilter}
          statusFilter={statusFilter}
          onChangeStatusFilter={setStatusFilter}
          searchQuery={searchQuery}
          onChangeSearchQuery={setSearchQuery}
          audioMap={audioMap}
          generatingKeys={generatingKeys}
          errorMap={errorMap}
          playingKey={playingKey}
          onUpdateRow={handleUpdateRow}
          onAddRow={handleAddRow}
          onDuplicateRow={handleDuplicateRow}
          onDeleteRow={handleDeleteRow}
          onMoveRow={handleMoveRow}
          onPlayToggle={handlePlayToggle}
          onRegenerateSingle={handleRegenerateSingle}
          onOpenImport={() => setImportOpen(true)}
          onLoadSample={() => {
            setRows(SAMPLE_SCRIPT_ROWS);
            setNoticeBanner({
              type: 'info',
              text: 'サンプル4言語台本（7キャラクター）を読み込みました。',
            });
          }}
        />
      </main>

      {/* Modals */}
      <ImportModal
        isOpen={importOpen}
        characters={characters}
        selectedLangs={selectedLangs}
        existingRowCount={rows.length}
        onClose={() => setImportOpen(false)}
        onConfirmImport={handleConfirmImport}
      />

      <CharacterModal
        isOpen={characterModalOpen}
        characters={characters}
        onClose={() => setCharacterModalOpen(false)}
        onChangeCharacters={setCharacters}
      />

      <SrtModal
        isOpen={srtOpen}
        rows={rows}
        selectedLangs={selectedLangs}
        audioMap={audioMap}
        interLineGapSec={interLineGapSec}
        onClose={() => setSrtOpen(false)}
      />

      <ZipExportModal
        isOpen={zipOpen}
        rows={rows}
        characters={characters}
        selectedLangs={selectedLangs}
        onToggleLang={handleToggleLang}
        audioMap={audioMap}
        interLineGapSec={interLineGapSec}
        isGenerating={isGenerating}
        generationProgressText={generationProgressText}
        onGenerateMissingAudio={(langs) =>
          runBatchGeneration(langs, { suppressEmptyNotice: true })
        }
        onCancelGenerate={handleCancelGenerate}
        onExportCompleted={(msg) =>
          setNoticeBanner({
            type: 'info',
            text: msg,
          })
        }
        onClose={() => setZipOpen(false)}
      />
    </div>
  );
}
