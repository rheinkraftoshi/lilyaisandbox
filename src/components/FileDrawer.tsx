import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ConfirmState, FileEntry } from '../types';

interface FileDrawerProps {
  open: boolean;
  sandboxName: string;
  onClose: () => void;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileDrawer({
  open,
  sandboxName,
  onClose,
  onNotify,
  onConfirm,
}: FileDrawerProps) {
  const [currentDir, setCurrentDir] = useState('');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [savedContent, setSavedContent] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [savingFile, setSavingFile] = useState(false);

  const [createMode, setCreateMode] = useState<'file' | 'folder' | null>(null);
  const [newEntryName, setNewEntryName] = useState('');

  const isDirty = activeFilePath !== null && editorContent !== savedContent;

  const loadDirectory = useCallback(
    async (dir: string) => {
      setLoadingFiles(true);
      try {
        const res = await api.listFiles(sandboxName, dir);
        setFiles(res.entries);
        setCurrentDir(dir);
      } catch (err) {
        onNotify(
          'error',
          'Failed to list files',
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        setLoadingFiles(false);
      }
    },
    [sandboxName, onNotify]
  );

  useEffect(() => {
    setActiveFilePath(null);
    setSavedContent('');
    setEditorContent('');
    setCreateMode(null);
    if (open) {
      void loadDirectory('');
    }
  }, [sandboxName, open, loadDirectory]);

  const handleSaveFile = useCallback(async () => {
    if (!activeFilePath) return;
    setSavingFile(true);
    try {
      await api.writeFile(sandboxName, activeFilePath, editorContent);
      setSavedContent(editorContent);
      onNotify('success', 'File saved', `/workspace/${activeFilePath}`);
      await loadDirectory(currentDir);
    } catch (err) {
      onNotify(
        'error',
        'Save failed',
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setSavingFile(false);
    }
  }, [activeFilePath, sandboxName, editorContent, onNotify, loadDirectory, currentDir]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && activeFilePath) {
        e.preventDefault();
        void handleSaveFile();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, activeFilePath, onClose, handleSaveFile]);

  if (!open) return null;

  const handleOpenEntry = async (entry: FileEntry) => {
    if (entry.type === 'directory') {
      await loadDirectory(entry.path);
      return;
    }
    try {
      const res = await api.readFile(sandboxName, entry.path);
      setActiveFilePath(res.file.path);
      setSavedContent(res.file.content);
      setEditorContent(res.file.content);
    } catch (err) {
      onNotify(
        'error',
        'Failed to open file',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newEntryName.trim();
    if (!cleaned || !createMode) return;
    const relPath = currentDir ? `${currentDir}/${cleaned}` : cleaned;
    try {
      if (createMode === 'folder') {
        await api.createDirectory(sandboxName, relPath);
        onNotify('success', 'Folder created', `/workspace/${relPath}`);
      } else {
        await api.writeFile(sandboxName, relPath, '');
        setActiveFilePath(relPath);
        setSavedContent('');
        setEditorContent('');
        onNotify('success', 'File created', `/workspace/${relPath}`);
      }
      setNewEntryName('');
      setCreateMode(null);
      await loadDirectory(currentDir);
    } catch (err) {
      onNotify(
        'error',
        'Create failed',
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const requestDeleteEntry = (entry: FileEntry) => {
    onConfirm({
      title: `Delete ${entry.type === 'directory' ? 'folder' : 'file'}?`,
      description: `This will permanently remove /workspace/${entry.path} from ${sandboxName}.`,
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        await api.deleteFile(sandboxName, entry.path);
        if (activeFilePath === entry.path) {
          setActiveFilePath(null);
          setSavedContent('');
          setEditorContent('');
        }
        onNotify('info', 'Deleted', `/workspace/${entry.path}`);
        await loadDirectory(currentDir);
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/60"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Workspace files"
    >
      <aside
        className="flex h-full w-full max-w-xl flex-col border-l border-[#1e293b] bg-[#0f172a] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#1e293b] px-5">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-[#f1f5f9]">
              Workspace Files
            </h2>
            <p className="truncate font-mono text-xs text-[#64748b]">{sandboxName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close file drawer"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#293548] bg-[#090d16] text-[#94a3b8] hover:text-[#f1f5f9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drill-down: Editor View OR Directory Browser */}
        {activeFilePath ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-3 border-b border-[#1e293b] bg-[#090d16] px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveFilePath(null)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#293548] bg-[#0f172a] px-2.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back
                </button>
                <span className="truncate font-mono text-xs text-[#f1f5f9]">
                  /workspace/{activeFilePath}
                </span>
                {isDirty && (
                  <span className="text-xs font-medium text-amber-400 whitespace-nowrap shrink-0">
                    Unsaved
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleSaveFile()}
                disabled={savingFile || !isDirty}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#8b5cf6] px-3 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                {savingFile ? 'Saving...' : 'Save'}
              </button>
            </div>
            <textarea
              value={editorContent}
              onChange={(e) => setEditorContent(e.target.value)}
              spellCheck={false}
              className="min-h-0 flex-1 resize-none bg-[#090d16] p-5 font-mono text-xs leading-6 text-[#e2e8f0] focus:outline-none"
            />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Directory Toolbar */}
            <div className="flex items-center justify-between gap-3 border-b border-[#1e293b] bg-[#090d16] px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-1 font-mono text-xs text-[#cbd5e1]">
                <button
                  type="button"
                  onClick={() => void loadDirectory('')}
                  className="hover:text-white hover:underline whitespace-nowrap shrink-0"
                >
                  /workspace
                </button>
                {currentDir && (
                  <>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
                    <span className="truncate">{currentDir}</span>
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreateMode((m) => (m === 'file' ? null : 'file'))}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#293548] bg-[#0f172a] px-2.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] whitespace-nowrap shrink-0"
                >
                  <FilePlus className="h-3.5 w-3.5" />
                  File
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode((m) => (m === 'folder' ? null : 'folder'))}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#293548] bg-[#0f172a] px-2.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Folder
                </button>
                <button
                  type="button"
                  onClick={() => void loadDirectory(currentDir)}
                  aria-label="Refresh directory"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#293548] bg-[#0f172a] text-[#94a3b8] hover:text-[#f1f5f9]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {createMode && (
              <form
                onSubmit={handleCreateEntry}
                className="flex items-center gap-2 border-b border-[#1e293b] bg-[#090d16] px-4 py-2.5"
              >
                <input
                  type="text"
                  autoFocus
                  value={newEntryName}
                  onChange={(e) => setNewEntryName(e.target.value)}
                  placeholder={createMode === 'folder' ? 'folder-name' : 'script.mjs'}
                  className="h-9 min-w-0 flex-1 rounded-md border border-[#293548] bg-[#0f172a] px-3 font-mono text-xs text-[#f1f5f9] placeholder-[#64748b] focus:border-[#8b5cf6] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex h-9 items-center rounded-md bg-[#8b5cf6] px-3.5 text-xs font-semibold text-white hover:bg-[#7c3aed] whitespace-nowrap shrink-0"
                >
                  Create
                </button>
              </form>
            )}

            {currentDir && (
              <button
                type="button"
                onClick={() => {
                  const parent = currentDir.includes('/')
                    ? currentDir.split('/').slice(0, -1).join('/')
                    : '';
                  void loadDirectory(parent);
                }}
                className="border-b border-[#1e293b] px-4 py-2.5 text-left font-mono text-xs text-[#94a3b8] hover:bg-[#131b2e] hover:text-[#f1f5f9]"
              >
                .. (up one level)
              </button>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto">
              {loadingFiles ? (
                <div className="space-y-2 p-4">
                  <div className="h-9 animate-pulse rounded bg-[#131b2e]" />
                  <div className="h-9 animate-pulse rounded bg-[#131b2e]" />
                  <div className="h-9 animate-pulse rounded bg-[#131b2e]" />
                </div>
              ) : files.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748b]">
                  This folder is empty. Create a file or run a command in the Runner.
                </div>
              ) : (
                <ul className="divide-y divide-[#1e293b]">
                  {files.map((entry) => (
                    <li
                      key={entry.path}
                      className="flex h-11 items-center justify-between gap-3 px-4 hover:bg-[#131b2e]"
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenEntry(entry)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {entry.type === 'directory' ? (
                          <Folder className="h-4 w-4 shrink-0 text-[#8b5cf6]" />
                        ) : (
                          <FileText className="h-4 w-4 shrink-0 text-[#94a3b8]" />
                        )}
                        <span className="truncate font-mono text-xs text-[#f1f5f9]">
                          {entry.name}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-3">
                        {entry.type === 'file' && (
                          <span className="font-mono text-xs text-[#64748b] tabular-nums">
                            {formatBytes(entry.sizeBytes)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => requestDeleteEntry(entry)}
                          aria-label={`Delete ${entry.name}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded text-[#64748b] hover:bg-[#1e293b] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
