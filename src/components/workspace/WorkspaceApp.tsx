"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { installClientFetchBridge } from "@/lib/client/fetch-bridge";
import { buildArticlePath } from "@/lib/articles/uri";
import { withBasePath } from "@/lib/base-path";
import { type BibliographyEntry } from "@/lib/articles/citations";
import type { ArticleSummary, SourceFormat } from "@/lib/types";
import {
  type RightTab,
  type NewFileType,
  type TreeDropPosition,
  type WorkspaceFile,
  type BlockMoveDropTarget,
} from "@/lib/workspace/types";
import {
  newId,
  resizeTextarea,
} from "@/lib/workspace/utils";
import {
  editorBlocksToSource,
  inferSourceFormat,
  sourceToEditorBlocks,
  bibEditorBlocksToSource,
} from "@/lib/workspace/editor-logic";
import {
  buildFilePathMap,
  defaultTitleFromFileName,
  ensureFileExtension,
  resolveWorkspacePathFromDocument,
} from "@/lib/workspace/file-logic";
import {
  isWorkspaceImageFile,
  rewriteImagePathReferencesInMarkdown,
} from "@/lib/workspace/image-logic";
import { initialContentForFileType } from "@/lib/workspace/templates";
import { Sidebar } from "./UI/Sidebar";
import { EditorPanel } from "./UI/EditorPanel";
import { RightPanel } from "./UI/RightPanel";
import { MobileNavBar } from "./UI/MobileNavBar";
import { PublishedDeleteModal } from "./UI/PublishedDeleteModal";
import { ReferenceSyncNoticeModal } from "./UI/ReferenceSyncNoticeModal";
import { OnboardingTour } from "./OnboardingTour";
import { useWorkspaceFiles } from "./hooks/useWorkspaceFiles";
import { useWorkspaceEditor } from "./hooks/useWorkspaceEditor";
import { useWorkspaceDiscussion } from "./hooks/useWorkspaceDiscussion";
import { useWorkspacePublishing } from "./hooks/useWorkspacePublishing";
import { useWorkspaceMedia } from "./hooks/useWorkspaceMedia";
import { useWorkspaceNavigation } from "./hooks/useWorkspaceNavigation";
import { useWorkspaceDocumentSync } from "./hooks/useWorkspaceDocumentSync";
import { useWorkspaceCitations } from "./hooks/useWorkspaceCitations";

const TUTORIAL_STORAGE_KEY = "scholarview:tutorial:v1";

interface WorkspaceAppProps {
  initialArticles: ArticleSummary[];
  sessionDid: string | null;
  accountHandle?: string | null;
}

interface SyncConflict {
  fileId: string;
  articleUri: string;
  did: string;
  rkey: string;
  title: string;
}

export function WorkspaceApp({ initialArticles, sessionDid, accountHandle }: WorkspaceAppProps) {
  const [articles, setArticles] = useState<ArticleSummary[]>(initialArticles);
  const [activeArticleUri, setActiveArticleUri] = useState<string | null>(null);
  const [sourceFormat, setSourceFormat] = useState<SourceFormat>("markdown");
  const [articleBibliography, setArticleBibliography] = useState<BibliographyEntry[]>([]);
  const [broadcastToBsky, setBroadcastToBsky] = useState(true);

  const [currentDid, setCurrentDid] = useState<string | null>(null);
  const [currentRkey, setCurrentRkey] = useState<string | null>(null);
  const [currentAuthorDid, setCurrentAuthorDid] = useState<string | null>(null);

  const [tab, setTab] = useState<RightTab>("discussion");
  const [mobileView, setMobileView] = useState<"files" | "editor" | "discussion">("editor");
  const [statusMessage, setStatusMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const [publishedDelete, setPublishedDelete] = useState<{
    file: WorkspaceFile;
    articleCount: number;
    error?: string | null;
  } | null>(null);
  const [referenceSyncNotice, setReferenceSyncNotice] = useState<string | null>(null);

  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [draggingEditorBlockId, setDraggingEditorBlockId] = useState<string | null>(null);
  const [blockMoveDropTarget, setBlockMoveDropTarget] = useState<BlockMoveDropTarget | null>(null);
  const bibHighlightScrollRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const legacySyncRequestedRef = useRef(false);
  const filesRef = useRef<WorkspaceFile[]>([]);
  const draggingEditorBlockIdRef = useRef<string | null>(null);

  const {
    files,
    setFiles,
    activeFileId,
    setActiveFileId,
    loadFiles,
    createWorkspaceItem: apiCreateItem,
    deleteFileItem: apiDeleteItem,
    moveWorkspaceItem: apiMoveItem,
    renameFileItem: apiRenameItem,
    downloadFileItem,
  } = useWorkspaceFiles();

  const activeFile = useMemo(
    () => files.find((file) => file.id === activeFileId) ?? null,
    [files, activeFileId],
  );
  useEffect(() => {
    filesRef.current = files;
  }, [files]);
  const filePathMap = useMemo(() => buildFilePathMap(files), [files]);
  const activeFilePath = useMemo(
    () =>
      activeFile?.kind === "file"
        ? (filePathMap.get(activeFile.id) ?? null)
        : null,
    [activeFile, filePathMap],
  );
  const workspaceFilesByPath = useMemo(() => {
    const map = new Map<string, WorkspaceFile>();
    for (const file of files) {
      if (file.kind !== "file") continue;
      const path = filePathMap.get(file.id);
      if (!path) continue;
      map.set(path, file);
    }
    return map;
  }, [filePathMap, files]);

  const {
    title,
    setTitle,
    authorsText,
    setAuthorsText,
    isAuthorsFocused,
    setIsAuthorsFocused,
    editorBlocks,
    setEditorBlocks,
    activeBlockId,
    setActiveBlockId,
    selectedBlockIds,
    setBlockMenuForId,
    textareaRefs,
    titleRef,
    authorsRef,
    updateBlock,
    updateSelectionRange,
    insertBlockAfter,
    removeBlock,
    moveBlockByDelta,
    focusBlockByIndex,
    activateBlockEditor,
    moveBlockByDrop,
  } = useWorkspaceEditor();

  const isLoggedIn = Boolean(sessionDid);
  const isImageWorkspaceFile = Boolean(
    activeFile && isWorkspaceImageFile(activeFile),
  );
  const isBibWorkspaceFile = Boolean(
    activeFile?.kind === "file" && activeFile.name.toLowerCase().endsWith(".bib"),
  );
  const isJsonWorkspaceFile = Boolean(
    activeFile?.kind === "file" && activeFile.name.toLowerCase().endsWith(".json"),
  );
  const isExistingArticle = Boolean(currentDid && currentRkey);
  const canEditArticle = !isExistingArticle || (isLoggedIn && currentAuthorDid === sessionDid);
  const canEditCurrentFile = Boolean(canEditArticle && activeFile?.kind === "file");
  const canEditTextCurrentFile = canEditCurrentFile && !isImageWorkspaceFile;
  const canPublishCurrentFile =
    canEditCurrentFile && !isBibWorkspaceFile && !isJsonWorkspaceFile && !isImageWorkspaceFile;
  const hasOpenDocument = Boolean((activeFile && activeFile.kind === "file") || activeArticleUri);


  const {
    activeImagePreviewSrc,
    imageDropTarget,
    setImageDropTarget,
    resolveWorkspaceImageSrc,
    handleImageDrop,
  } = useWorkspaceMedia({
    files,
    setFiles,
    activeFile,
    activeFilePath,
    workspaceFilesByPath,
    editorBlocks,
    setEditorBlocks,
    activeBlockId,
    setActiveBlockId,
    canEditTextCurrentFile,
    isBibWorkspaceFile,
    sessionDid,
    setBusy,
    setStatusMessage,
    loadFiles,
    filePathMap,
  });

  const articleByUri = useMemo(() => {
    const map = new Map<string, ArticleSummary>();
    for (const article of articles) map.set(article.uri, article);
    return map;
  }, [articles]);

  const syncLegacyArticles = useCallback(
    async (options?: { force?: boolean; silent?: boolean }) => {
      if (!sessionDid) return filesRef.current;
      const force = options?.force === true;
      if (!force && legacySyncRequestedRef.current) return filesRef.current;
      if (!force) {
        legacySyncRequestedRef.current = true;
      }

      try {
        const response = await fetch(`/api/workspace/sync-articles${force ? "?force=true" : ""}`, {
          method: "POST",
          cache: "no-store",
        });
        const data = (await response.json()) as {
          success?: boolean;
          created?: number;
          conflicts?: SyncConflict[];
          error?: string;
        };
        if (!response.ok || !data.success) {
          throw new Error(data.error ?? "Failed to sync legacy articles");
        }
        setSyncConflicts(Array.isArray(data.conflicts) ? data.conflicts : []);
        const created = data.created ?? 0;
        // Always reload after the PDS sync. The server may have reconciled
        // updates/deletions without incrementing `created`.
        const latestFiles = await loadFiles(sessionDid, setBusy, setStatusMessage);
        if (!options?.silent) {
          setStatusMessage(
            created > 0
              ? `Linked ${created} article(s) to the file tree`
              : force 
              ? "Refreshed content from AT Protocol"
              : "No unlinked articles found",
          );
        }
        return latestFiles;
      } catch (err: unknown) {
        setStatusMessage(err instanceof Error ? err.message : "Failed to sync legacy articles");
        return filesRef.current;
      }
    },
    [loadFiles, sessionDid, setBusy, setStatusMessage],
  );

  const pullFromPds = useCallback(
    async (conflict: SyncConflict, keepBackup: boolean) => {
      setBusy(true);
      try {
        const response = await fetch(
          `/api/workspace/files/${encodeURIComponent(conflict.fileId)}/pull`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ keepBackup }),
          },
        );
        const data = (await response.json()) as { success?: boolean; error?: string };
        if (!response.ok || !data.success) {
          throw new Error(data.error ?? "Failed to pull from AT Protocol");
        }
        await loadFiles(sessionDid, setBusy, setStatusMessage);
        setSyncConflicts((prev) => prev.filter((item) => item.fileId !== conflict.fileId));
        setStatusMessage(
          keepBackup
            ? `Pulled “${conflict.title}” from AT Protocol (kept a local copy)`
            : `Pulled “${conflict.title}” from AT Protocol`,
        );
      } catch (err: unknown) {
        setStatusMessage(err instanceof Error ? err.message : "Failed to pull from AT Protocol");
      } finally {
        setBusy(false);
      }
    },
    [loadFiles, sessionDid, setBusy, setStatusMessage],
  );

  const dismissConflict = useCallback((fileId: string) => {
    setSyncConflicts((prev) => prev.filter((item) => item.fileId !== fileId));
  }, []);

  const blockSourceText = useMemo(
    () => editorBlocksToSource(editorBlocks, sourceFormat),
    [editorBlocks, sourceFormat],
  );
  const bibSourceText = useMemo(() => bibEditorBlocksToSource(editorBlocks), [editorBlocks]);
  const sourceText = useMemo(() => {
    if (isImageWorkspaceFile) return activeFile?.content ?? "";
    return isBibWorkspaceFile || isJsonWorkspaceFile ? bibSourceText : blockSourceText;
  }, [activeFile, bibSourceText, blockSourceText, isBibWorkspaceFile, isImageWorkspaceFile, isJsonWorkspaceFile]);
  const isDirtyFile = useMemo(() => {
    if (!canEditCurrentFile || !activeFile || activeFile.kind !== "file") {
      return false;
    }
    const currentContent = activeFile.content ?? "";
    const currentFormat = activeFile.sourceFormat ?? inferSourceFormat(activeFile.name, null);
    return currentContent !== sourceText || currentFormat !== sourceFormat;
  }, [activeFile, canEditCurrentFile, sourceFormat, sourceText]);
  const isDirtyTitle = useMemo(() => {
    if (!canEditCurrentFile || !activeFile || activeFile.kind !== "file") {
      return false;
    }
    if (isExistingArticle) {
      return false;
    }
    return title.trim() !== defaultTitleFromFileName(activeFile.name);
  }, [activeFile, canEditCurrentFile, isExistingArticle, title]);

  const {
    discussionRoot,
    discussionPosts,
    replyDrafts,
    setReplyDrafts,
    selectedQuote,
    setSelectedQuote,
    quoteComment,
    setQuoteComment,
    loadDiscussion,
    submitInlineComment,
    runEngagement,
  } = useWorkspaceDiscussion({
    sessionDid,
    currentDid,
    currentRkey,
    setBusy,
    setStatusMessage,
    setTab,
  });

  const {
    citationMenu,
    setCitationMenu,
    citationMenuIndex,
    setCitationMenuIndex,
    projectBibEntries,
    resolvedBibliography,
    missingCitationKeys,
    citationNumberByKey,
    footnoteLabels,
    renderCitationLookup,
    updateCitationMenu,
    filteredCitationEntries,
    applyCitationSuggestion,
    formatBibtexBlockById,
  } = useWorkspaceCitations({
    files,
    activeFileId,
    articleBibliography,
    sourceText,
    isImageWorkspaceFile,
    setEditorBlocks,
    textareaRefs,
  });

  const {
    openFile,
  } = useWorkspaceNavigation({
    files,
    sessionDid,
    articleByUri,
    loadFiles,
    syncLegacyArticles,
    setActiveFileId,
    setActiveArticleUri,
    setSourceFormat,
    setEditorBlocks,
    setCurrentDid,
    setCurrentRkey,
    setCurrentAuthorDid,
    setTitle,
    setAuthorsText,
    setBroadcastToBsky,
    setArticleBibliography,
    setSelectedQuote,
    setQuoteComment,
    setShowMoreMenu,
    setActiveBlockId,
    setBlockMenuForId,
    setCitationMenu,
    setStatusMessage,
    setBusy,
  });

  const openArticleExternal = useCallback((article: ArticleSummary) => {
    window.location.href = withBasePath(buildArticlePath(article.did, article.rkey));
  }, []);

  useEffect(() => {
    installClientFetchBridge();
  }, []);

  useEffect(() => {
    setArticles(initialArticles);
  }, [initialArticles]);
  useEffect(() => {
    draggingEditorBlockIdRef.current = draggingEditorBlockId;
  }, [draggingEditorBlockId]);

  const {
    saveCurrentFile,
    persistTitleAsFileName,
  } = useWorkspaceDocumentSync({
    canEditCurrentFile,
    canEditTextCurrentFile,
    activeFile,
    sourceText,
    sourceFormat,
    title,
    isExistingArticle,
    isDirtyFile,
    isDirtyTitle,
    setSavingFile,
    setFiles,
    setTitle,
    setStatusMessage,
  });

  const readOnlyMessage = isExistingArticle && !isLoggedIn
    ? "この論文はサーバー上に存在するため、ログインしないと編集できません。"
    : isExistingArticle && currentAuthorDid !== sessionDid
      ? "この論文は閲覧専用です（編集は作成者のみ）。"
      : isExistingArticle && !canEditCurrentFile
        ? "この投稿はワークスペースのファイルに未リンクのため閲覧専用です。"
      : null;


  const refreshArticles = useCallback(async () => {
    try {
      const response = await fetch("/api/articles", { cache: "no-store" });
      const data = (await response.json()) as { success?: boolean; articles?: ArticleSummary[] };
      if (response.ok && data.success && data.articles) {
        setArticles(data.articles);
      }
    } catch {
      // noop
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await loadFiles(sessionDid, setBusy, setStatusMessage);
        if (!cancelled && sessionDid) {
          await syncLegacyArticles({ silent: true });
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setStatusMessage(err instanceof Error ? err.message : "Failed to load files");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadFiles, sessionDid, syncLegacyArticles]);

  useEffect(() => {
    void refreshArticles();
  }, [refreshArticles]);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const fileId = searchParams.get("fileId");
    if (fileId && files.length > 0) {
      const target = files.find((f) => f.id === fileId);
      if (target) {
        void openFile(target);
        // Clear the query param without refreshing
        const newUrl = window.location.pathname;
        window.history.replaceState({}, "", newUrl);
      }
    }
  }, [files, openFile]);

  useEffect(() => {
    for (const block of editorBlocks) {
      resizeTextarea(textareaRefs.current[block.id] ?? null);
    }
  }, [editorBlocks, textareaRefs]);

  useEffect(() => {
    if (tab !== "discussion") return;
    void loadDiscussion().catch((err: unknown) => {
      setStatusMessage(err instanceof Error ? err.message : "Failed to load discussion");
    });
  }, [loadDiscussion, tab]);

  const createWorkspaceItem = async (
    kind: "folder" | "file",
    fileType: NewFileType = "markdown",
  ) => {
    let name = window.prompt(kind === "folder" ? "Folder name" : "File name");
    if (!name) return;

    if (kind === "file") name = ensureFileExtension(name, fileType);

    const parentId = activeFile?.kind === "folder" ? activeFile.id : activeFile?.parentId ?? null;

    const created = await apiCreateItem(
      name,
      kind,
      parentId,
      sessionDid,
      setBusy,
      setStatusMessage,
      kind === "file"
        ? {
            format: fileType === "tex" ? "tex" : "markdown",
            content: initialContentForFileType(fileType),
          }
        : undefined,
    );

    if (created) {
      await openFile(created);
      if (fileType === "bib" || fileType === "json") {
        setReferenceSyncNotice(created.name);
      }
    }
  };

  const performWorkspaceDelete = async (
    file: WorkspaceFile,
    deleteAnnouncement = true,
  ) => {
    setPublishedDelete((current) => current ? { ...current, error: null } : current);
    const latestFiles = await apiDeleteItem(
      file.id,
      sessionDid,
      setBusy,
      setStatusMessage,
      {
        deleteAnnouncement,
        onError: (error) =>
          setPublishedDelete((current) => current ? { ...current, error } : current),
      },
    );

    if (latestFiles) {
      setPublishedDelete(null);
      if (activeFileId && !latestFiles.some((item) => item.id === activeFileId)) {
        setActiveFileId(null);
        if (!activeArticleUri) {
          setCurrentDid(null);
          setCurrentRkey(null);
          setEditorBlocks([{ id: newId(), kind: "paragraph", text: "" }]);
          setTitle("");
          setSelectedQuote("");
          setQuoteComment("");
        }
      }
      await refreshArticles();
    }
  };

  const deleteWorkspaceItem = async (file: WorkspaceFile) => {
    const byId = new Map(files.map((item) => [item.id, item]));
    const isWithinTarget = (candidate: WorkspaceFile) => {
      if (candidate.id === file.id) return true;
      let parentId = candidate.parentId;
      while (parentId) {
        if (parentId === file.id) return true;
        parentId = byId.get(parentId)?.parentId ?? null;
      }
      return false;
    };
    const articleCount = files.filter(
      (item) => Boolean(item.linkedArticleUri) && isWithinTarget(item),
    ).length;
    if (articleCount > 0) {
      setPublishedDelete({ file, articleCount });
      return;
    }
    const label = file.kind === "folder" ? "folder and all children" : "file";
    const confirmed = window.confirm(`Delete this ${label}?`);
    if (!confirmed) return;
    await performWorkspaceDelete(file);
  };

  const renameWorkspaceItem = async (file: WorkspaceFile) => {
    const requestedName = window.prompt(
      file.kind === "folder" ? "Rename folder" : "Rename file",
      file.name,
    );
    if (!requestedName) return;
    const trimmed = requestedName.trim();
    if (!trimmed) return;

    const isBibFile = file.kind === "file" && file.name.toLowerCase().endsWith(".bib");
    const nextName = isBibFile ? ensureFileExtension(trimmed, "bib") : trimmed;
    if (!nextName || nextName === file.name) return;

    const success = await apiRenameItem(
      file.id,
      nextName,
      sessionDid,
      setBusy,
      setStatusMessage
    );

    if (success) {
      setStatusMessage(`Renamed to ${nextName}`);
    }
  };

  const normalizeWorkspaceImageUrisForExport = useCallback(
    (input: string) =>
      input.replace(/!\[([^\]]*)\]\(workspace:\/\/([^)]+)\)(\{[^}]*\})?/g, (_all, alt, id, attrs) => {
        const file = files.find((item) => item.id === id);
        if (!file || file.kind !== "file") return _all;
        const path = filePathMap.get(file.id) ?? `/assets/${file.name}`;
        return `![${alt}](${path})${attrs ?? ""}`;
      }),
    [filePathMap, files],
  );

  const {
    handlePublish,
    broadcastPreviewText,
    confirmPublish,
    cancelPublish,
    handleUnpublish,
    handleExport,
    confirmExportToFolder,
    handleExportImage,
    exportPreview,
    confirmExport,
    cancelExport,
    toggleIncludeBibInExport,
  } = useWorkspacePublishing({
    sessionDid,
    activeFile,
    title,
    authorsText,
    resolvedBibliography,
    projectBibEntries,
    sourceText,
    sourceFormat,
    currentDid,
    currentRkey,
    missingCitationKeys,
    tab,
    setBusy,
    setStatusMessage,
    setBroadcastToBsky,
    setFiles,
    setCurrentDid,
    setCurrentRkey,
    setActiveArticleUri,
    setCurrentAuthorDid,
    saveCurrentFile,
    refreshArticles,
    loadDiscussion,
    normalizeWorkspaceImageUrisForExport,
    files,
  });

  const handleSourceFormatChange = useCallback(
    (nextFormat: SourceFormat) => {
      if (isBibWorkspaceFile || isJsonWorkspaceFile || isImageWorkspaceFile) return;
      if (nextFormat === sourceFormat) return;
      const currentSource = blockSourceText;
      const nextBlocks = sourceToEditorBlocks(currentSource, nextFormat);
      setSourceFormat(nextFormat);
      setEditorBlocks(nextBlocks);
      setCitationMenu(null);
      setBlockMenuForId(null);
      setActiveBlockId(null);
    },
    [blockSourceText, isBibWorkspaceFile, isImageWorkspaceFile, isJsonWorkspaceFile, sourceFormat, setEditorBlocks, setCitationMenu, setBlockMenuForId, setActiveBlockId],
  );

  const handleMoveWorkspaceItem = useCallback(
    async (draggedId: string, target: WorkspaceFile, position: TreeDropPosition) => {
      if (!sessionDid) return;

      const res = await apiMoveItem(
        draggedId,
        target.id,
        position,
        sessionDid,
        setBusy,
        setStatusMessage,
      );

      if (!res) return;

      const { latestFiles, updates } = res;

      let rewrittenCount = 0;
      if (updates.length > 0) {
        const nextFilePathMap = buildFilePathMap(latestFiles);
        for (const update of updates) {
          const dragged = latestFiles.find((f) => f.id === update.id);
          if (!dragged) continue;

          const oldDraggedPath = update.oldPath;
          const nextDraggedPath = update.newPath;

          for (const file of latestFiles) {
            if (
              file.kind === "file" &&
              !isWorkspaceImageFile(file) &&
              inferSourceFormat(file.name, file.sourceFormat) === "markdown"
            ) {
              const documentPath = nextFilePathMap.get(file.id) ?? null;
              const source =
                file.id === activeFileId && canEditTextCurrentFile
                  ? sourceText
                  : (file.content ?? "");
              const nextContent = rewriteImagePathReferencesInMarkdown(source, {
                movedFileId: dragged.id,
                oldPath: oldDraggedPath,
                newPath: nextDraggedPath,
                documentPath,
                resolveWorkspacePathFromDocument,
              });

              if (nextContent !== source) {
                rewrittenCount += 1;
                if (file.id === activeFileId) {
                  setEditorBlocks(sourceToEditorBlocks(nextContent, sourceFormat));
                } else {
                  await fetch(`/api/workspace/files/${encodeURIComponent(file.id)}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      content: nextContent,
                      sourceFormat: inferSourceFormat(file.name, file.sourceFormat),
                    }),
                  });
                }
              }
            }
          }
        }
      }

      setStatusMessage(
        rewrittenCount > 0
          ? `Updated file order and ${rewrittenCount} image reference file(s).`
          : "Updated file order.",
      );
    },
    [
      activeFileId,
      canEditTextCurrentFile,
      sessionDid,
      sourceFormat,
      sourceText,
      apiMoveItem,
      setBusy,
      setStatusMessage,
      setEditorBlocks,
    ],
  );

  const insertInlineMath = (blockId: string) => {
    const target = textareaRefs.current[blockId];
    if (!target) return;
    const start = target.selectionStart;
    const end = target.selectionEnd;

    setEditorBlocks((prev) =>
      prev.map((block) => {
        if (block.id !== blockId) return block;
        const before = block.text.slice(0, start);
        const selected = block.text.slice(start, end);
        const after = block.text.slice(end);
        if (selected.length > 0) {
          return { ...block, text: `${before}$${selected}$${after}` };
        }
        return { ...block, text: `${before}$$${after}` };
      }),
    );

    window.setTimeout(() => {
      const textarea = textareaRefs.current[blockId];
      if (!textarea) return;
      if (end > start) {
        textarea.focus();
        textarea.setSelectionRange(start + 1, end + 1);
        return;
      }
      textarea.focus();
      textarea.setSelectionRange(start + 1, start + 1);
    }, 0);
  };

  const shouldShowStatus = Boolean(statusMessage);

  return (
    <div className="h-[100dvh] overflow-hidden bg-[radial-gradient(circle_at_top_right,_#E9F4FF_0%,_#F8FAFC_45%)] p-4 md:p-6 pb-24 lg:pb-6 flex flex-col">
      <OnboardingTour storageKey={TUTORIAL_STORAGE_KEY} />
      {publishedDelete ? (
        <PublishedDeleteModal
          name={publishedDelete.file.name}
          articleCount={publishedDelete.articleCount}
          busy={busy}
          error={publishedDelete.error}
          onCancel={() => setPublishedDelete(null)}
          onConfirm={(deleteAnnouncement) =>
            void performWorkspaceDelete(publishedDelete.file, deleteAnnouncement)
          }
        />
      ) : null}
      {referenceSyncNotice ? (
        <ReferenceSyncNoticeModal
          fileName={referenceSyncNotice}
          onClose={() => setReferenceSyncNotice(null)}
        />
      ) : null}

      {shouldShowStatus ? (
        <p className="mb-3 shrink-0 rounded-md border bg-white px-3 py-2 text-sm text-slate-600">
          {statusMessage}
        </p>
      ) : null}

      {syncConflicts.length > 0 ? (
        <div className="mb-3 shrink-0 space-y-2">
          {syncConflicts.map((conflict) => (
            <div
              key={conflict.fileId}
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              <div className="mb-1">
                「{conflict.title}
                」に未公開のローカル編集があり、AT Protocol上に新しい版があります。ローカルの編集は保持しています。
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded border border-amber-400 bg-white px-2 py-1 text-xs font-medium hover:bg-amber-100"
                  onClick={() => void pullFromPds(conflict, true)}
                >
                  両方残して取得
                </button>
                <button
                  type="button"
                  className="rounded border border-amber-400 bg-white px-2 py-1 text-xs font-medium hover:bg-amber-100"
                  onClick={() => {
                    if (
                      window.confirm(
                        `「${conflict.title}」のローカル編集を破棄してPDS版で置き換えます。よろしいですか？`,
                      )
                    ) {
                      void pullFromPds(conflict, false);
                    }
                  }}
                >
                  PDS版で置き換え
                </button>
                <button
                  type="button"
                  className="rounded px-2 py-1 text-xs text-amber-800 hover:underline"
                  onClick={() => dismissConflict(conflict.fileId)}
                >
                  あとで
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid flex-1 min-h-0 grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)_360px] items-stretch overflow-hidden">
        <div
          className={`${
            mobileView === "files" ? "block" : "hidden"
          } lg:block h-full overflow-hidden`}
        >
          <Sidebar
            articles={articles}
            activeArticleUri={activeArticleUri}
            openArticle={async (a) => openArticleExternal(a)}
            onRefreshArticle={async (article) => {
              if (activeFile && activeFile.kind === "file" && activeFile.linkedArticleUri === article.uri && (isDirtyFile || isDirtyTitle)) {
                if (!confirm("ローカルの変更が消える可能性があります。本当にリフレッシュしますか？")) {
                  return;
                }
              }
              const latestFiles = await syncLegacyArticles({ force: true });
              if (activeFile && activeFile.kind === "file" && activeFile.linkedArticleUri === article.uri) {
                const refreshedFile = latestFiles.find((f) => f.id === activeFile.id);
                if (refreshedFile) {
                  await openFile(refreshedFile);
                }
              }
            }}
            onAction={async () => {
              if (activeFile && activeFile.kind === "file" && activeFile.linkedArticleUri && (isDirtyFile || isDirtyTitle)) {
                if (!confirm("現在開いているファイルのローカルな変更が消える可能性があります。本当にリフレッシュしますか？")) {
                  return;
                }
              }
              const latestFiles = await syncLegacyArticles({ force: true });
              const currentActive = latestFiles.find((f) => f.id === activeFileId);
              if (currentActive && currentActive.kind === "file") {
                await openFile(currentActive);
              }
            }}
            files={files}
            activeFileId={activeFileId}
            openFile={openFile}
            renameWorkspaceItem={renameWorkspaceItem}
            deleteWorkspaceItem={deleteWorkspaceItem}
            downloadWorkspaceItem={(file) =>
              downloadFileItem(file, setBusy, setStatusMessage)
            }
            handleMoveWorkspaceItem={handleMoveWorkspaceItem}
            createWorkspaceItem={createWorkspaceItem}
            isLoggedIn={isLoggedIn}
            accountHandle={accountHandle}
            loadFiles={loadFiles}
            sessionDid={sessionDid}
            setBusy={setBusy}
            setStatusMessage={setStatusMessage}
          />
        </div>

        <div className={`${mobileView === "editor" ? "block" : "hidden"} lg:block h-full overflow-hidden`}>
          <EditorPanel
            hasOpenDocument={hasOpenDocument}
            activeFile={activeFile}
            title={title}
            setTitle={setTitle}
            authorsText={authorsText}
            setAuthorsText={setAuthorsText}
            isAuthorsFocused={isAuthorsFocused}
            setIsAuthorsFocused={setIsAuthorsFocused}
            editorBlocks={editorBlocks}
            activeBlockId={activeBlockId}
            canEditCurrentFile={canEditCurrentFile}
            canEditTextCurrentFile={canEditTextCurrentFile}
            canPublishCurrentFile={canPublishCurrentFile}
            isImageWorkspaceFile={isImageWorkspaceFile}
            isBibWorkspaceFile={isBibWorkspaceFile}
            isJsonWorkspaceFile={isJsonWorkspaceFile}
            isDirtyFile={isDirtyFile}
            isDirtyTitle={isDirtyTitle}
            savingFile={savingFile}
            busy={busy}
            broadcastToBsky={broadcastToBsky}
            setBroadcastToBsky={setBroadcastToBsky}
            sourceFormat={sourceFormat}
            currentDid={currentDid}
            currentRkey={currentRkey}
            readOnlyMessage={readOnlyMessage}
            handlePublish={handlePublish}
            broadcastPreviewText={broadcastPreviewText}
            confirmPublish={confirmPublish}
            cancelPublish={cancelPublish}
            handleUnpublish={handleUnpublish}
            handleExport={handleExport}
            confirmExportToFolder={confirmExportToFolder}
            handleExportImage={handleExportImage}
            exportPreview={exportPreview}
            confirmExport={confirmExport}
            cancelExport={cancelExport}
            toggleIncludeBibInExport={toggleIncludeBibInExport}
            handleSourceFormatChange={handleSourceFormatChange}
            persistTitleAsFileName={persistTitleAsFileName}
            updateBlock={updateBlock}
            updateSelectionRange={updateSelectionRange}
            selectedBlockIds={selectedBlockIds}
            insertBlockAfter={insertBlockAfter}
            removeBlock={removeBlock}
            moveBlockByDelta={moveBlockByDelta}
            focusBlockByIndex={focusBlockByIndex}
            activateBlockEditor={activateBlockEditor}
            insertInlineMath={insertInlineMath}
            setStatusMessage={setStatusMessage}
            onAction={async () => {
              // 1. Force sync from AT Protocol
              const latestFiles = await syncLegacyArticles({ force: true });
              
              // 2. Find the latest version of the currently active file
              if (activeFile && activeFile.kind === "file") {
                const refreshedFile = latestFiles.find((f) => f.id === activeFile.id);
                if (refreshedFile) {
                  // 3. Clear active block and re-open file to force editor re-render
                  setActiveBlockId(null);
                  await openFile(refreshedFile);
                }
              }
            }}
            setTab={setTab}
            citationMenu={citationMenu}
            citationMenuIndex={citationMenuIndex}
            setCitationMenuIndex={setCitationMenuIndex}
            filteredCitationEntries={filteredCitationEntries}
            applyCitationSuggestion={applyCitationSuggestion}
            renderCitationLookup={renderCitationLookup}
            citationNumberByKey={citationNumberByKey}
            footnoteLabels={footnoteLabels}
            resolvedBibliography={resolvedBibliography}
            updateCitationMenu={updateCitationMenu}
            selectedQuote={selectedQuote}
            activeImagePreviewSrc={activeImagePreviewSrc}
            resolveWorkspaceImageSrc={resolveWorkspaceImageSrc}
            handleImageDrop={handleImageDrop}
            imageDropTarget={imageDropTarget}
            setImageDropTarget={setImageDropTarget}
            draggingEditorBlockId={draggingEditorBlockId}
            setDraggingEditorBlockId={setDraggingEditorBlockId}
            blockMoveDropTarget={blockMoveDropTarget}
            setBlockMoveDropTarget={setBlockMoveDropTarget}
            moveBlockByDrop={moveBlockByDrop}
            titleRef={titleRef}
            authorsRef={authorsRef}
            textareaRefs={textareaRefs}
            bibHighlightScrollRefs={bibHighlightScrollRefs}
            showMoreMenu={showMoreMenu}
            setShowMoreMenu={setShowMoreMenu}
            formatBibtexBlockById={formatBibtexBlockById}
          />
        </div>

        <div
          className={`${
            mobileView === "discussion" ? "block" : "hidden"
          } lg:block h-full overflow-hidden`}
        >
          <RightPanel
            selectedQuote={selectedQuote}
            quoteComment={quoteComment}
            setQuoteComment={setQuoteComment}
            submitInlineComment={submitInlineComment}
            discussionRoot={discussionRoot}
            discussionPosts={discussionPosts}
            replyDrafts={replyDrafts}
            setReplyDrafts={setReplyDrafts}
            runEngagement={runEngagement}
            sessionDid={sessionDid}
            busy={busy}
            setStatusMessage={setStatusMessage}
          />
        </div>
      </div>

      <MobileNavBar mobileView={mobileView} setMobileView={setMobileView} />
    </div>
  );
}
