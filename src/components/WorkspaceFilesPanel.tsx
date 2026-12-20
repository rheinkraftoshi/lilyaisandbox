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
} from 'lucide-react';
import { api } from '../api';
import type { ConfirmState, FileEntry } from '../types';

interface WorkspaceFilesPanelProps {
  sandboxName: string;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onConfirm: (state: ConfirmState) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkspaceFilesPanel({
  sandboxName,
  onNotify,
  onConfirm,
}: WorkspaceFilesPanelProps) {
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
    void loadDirectory('');
  }, [sandboxName, loadDirectory]);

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
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && activeFilePath) {
        e.preventDefault();
        void handleSaveFile();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeFilePath, handleSaveFile]);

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
    <div className="flex h-full min-h-0 flex-col">
      {activeFilePath ? (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveFilePath(null)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-transparent px-2.5 text-xs font-medium text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] whitespace-nowrap shrink-0 sm:h-8"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Files
              </button>
              <span className="truncate font-mono text-xs text-[#f4f4f5]">
                /{activeFilePath}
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
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#f4f4f5] px-3 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-white whitespace-nowrap shrink-0 disabled:opacity-40 sm:h-8"
            >
              <Save className="h-3.5 w-3.5" />
              {savingFile ? 'Saving...' : 'Save'}
            </button>
          </div>
          <textarea
            value={editorContent}
            onChange={(e) => setEditorContent(e.target.value)}
            spellCheck={false}
            aria-label={`Editing ${activeFilePath}`}
            className="mt-3 min-h-[280px] flex-1 resize-none rounded-lg border border-white/[0.08] bg-[#12141a] p-4 font-mono text-xs leading-6 text-[#f4f4f5] focus:border-white/[0.24] focus:outline-none"
          />
        </>
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
            <div className="flex min-w-0 items-center gap-1 font-mono text-xs text-[#a1a1aa]">
              <button
                type="button"
                onClick={() => void loadDirectory('')}
                className="transition-colors hover:text-[#f4f4f5] hover:underline whitespace-nowrap shrink-0"
              >
                /workspace
              </button>
              {currentDir && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#52525b]" />
                  <span className="truncate text-[#f4f4f5]">{currentDir}</span>
                </>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCreateMode((m) => (m === 'file' ? null : 'file'))}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:h-8 ${
                  createMode === 'file'
                    ? 'border-white/[0.2] bg-[#181b23] text-[#f4f4f5]'
                    : 'border-white/[0.08] bg-transparent text-[#a1a1aa] hover:bg-[#181b23] hover:text-[#f4f4f5]'
                }`}
              >
                <FilePlus className="h-3.5 w-3.5" />
                File
              </button>
              <button
                type="button"
                onClick={() => setCreateMode((m) => (m === 'folder' ? null : 'folder'))}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:h-8 ${
                  createMode === 'folder'
                    ? 'border-white/[0.2] bg-[#181b23] text-[#f4f4f5]'
                    : 'border-white/[0.08] bg-transparent text-[#a1a1aa] hover:bg-[#181b23] hover:text-[#f4f4f5]'
                }`}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Folder
              </button>
              <button
                type="button"
                onClick={() => void loadDirectory(currentDir)}
                aria-label="Refresh directory"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-transparent text-[#a1a1aa] transition-colors hover:bg-[#181b23] hover:text-[#f4f4f5] sm:h-8 sm:w-8"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {createMode && (
            <form
              onSubmit={handleCreateEntry}
              className="flex shrink-0 items-center gap-2 border-b border-white/[0.08] py-3"
            >
              <input
                type="text"
                autoFocus
                value={newEntryName}
                onChange={(e) => setNewEntryName(e.target.value)}
                placeholder={createMode === 'folder' ? 'folder-name' : 'script.mjs'}
                className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.12] bg-[#12141a] px-3 font-mono text-xs text-[#f4f4f5] placeholder-[#71717a] focus:border-[#f4f4f5] focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex h-9 items-center rounded-lg bg-[#f4f4f5] px-3.5 text-xs font-semibold text-[#0a0b0e] hover:bg-white whitespace-nowrap shrink-0"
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
              className="shrink-0 border-b border-white/[0.08] py-2.5 text-left font-mono text-xs text-[#71717a] transition-colors hover:text-[#f4f4f5]"
            >
              .. (up one level)
            </button>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loadingFiles ? (
              <div className="space-y-2 py-3">
                <div className="h-10 animate-pulse rounded-lg bg-[#12141a]" />
                <div className="h-10 animate-pulse rounded-lg bg-[#12141a]" />
                <div className="h-10 animate-pulse rounded-lg bg-[#12141a]" />
              </div>
            ) : files.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#71717a]">
                Empty folder. Create a file or run a command in the terminal.
              </div>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {files.map((entry) => (
                  <li
                    key={entry.path}
                    className="flex min-h-[46px] items-center justify-between gap-3 px-1 transition-colors hover:bg-white/[0.02]"
                  >
                    <button
                      type="button"
                      onClick={() => void handleOpenEntry(entry)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left"
                    >
                      {entry.type === 'directory' ? (
                        <Folder className="h-4 w-4 shrink-0 text-[#a1a1aa]" />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0 text-[#71717a]" />
                      )}
                      <span className="truncate font-mono text-xs text-[#f4f4f5]">
                        {entry.name}
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-2.5">
                      {entry.type === 'file' && (
                        <span className="font-mono text-xs text-[#71717a] tabular-nums">
                          {formatBytes(entry.sizeBytes)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => requestDeleteEntry(entry)}
                        aria-label={`Delete ${entry.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-[#181b23] hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
