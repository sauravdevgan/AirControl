import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft, BookOpen, Bookmark, BookmarkCheck, ChevronLeft, ChevronRight,
  Camera, CircleHelp, Columns2, FileText, Hand, List, Loader2, Maximize2, Minimize2, Minus,
  PanelLeftClose, Plus, Search, Sun, Upload, X,
} from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFDocumentLoadingTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { BookView, ScrollView, type ReaderViewHandle } from './ReaderViews';
import ReaderLibrary from './ReaderLibrary';
import { getDocumentFile, listDocuments, removeDocument, saveDocument, updateDocumentPosition, type LibraryDocument } from './library';
import './reader.css';

GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfReaderProps {
  onExit: () => void;
  action: { name: string; value?: number | number[] } | null;
  actionId: number;
  gestureEnabled: boolean;
  gesturePaused?: boolean;
  gestureFeedback?: string;
  palmPause?: boolean;
  onPalmPauseChange?: (enabled: boolean) => void;
  onToggleGestures: () => void;
  cameraSlot?: ReactNode;
  stopControlSlot?: ReactNode;
}

type ReadingMode = 'single' | 'double' | 'scroll';
type Theme = 'white' | 'cream' | 'sepia' | 'dark';
type Panel = 'contents' | 'bookmarks' | 'search' | null;
type OutlineItem = { title: string; page: number | null; depth: number };
type SearchResult = { page: number; excerpt: string; count: number };
type LoadedDocument = { pdf: PDFDocumentProxy; task: PDFDocumentLoadingTask; name: string; key: string; ratio: number };
type SavedReading = { page: number; bookmarks: number[] };

function readSaved(key: string): SavedReading {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    return { page: Number.isInteger(data.page) ? data.page : 1, bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks.filter((p: unknown) => Number.isInteger(p)) : [] };
  } catch { return { page: 1, bookmarks: [] }; }
}

function writeSaved(key: string, data: unknown) {
  try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* Reading remains available when storage is restricted. */ }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const preferencesKey = 'aircontrol:reading:preferences';
function readPreferences(): { theme: Theme; brightness: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) || '{}');
    return { theme: ['white', 'cream', 'sepia', 'dark'].includes(saved.theme) ? saved.theme : 'cream', brightness: Number.isFinite(saved.brightness) ? clamp(saved.brightness, 45, 115) : 100 };
  } catch { return { theme: 'cream', brightness: 100 }; }
}

const sortDocuments = (documents: LibraryDocument[]) => [...documents].sort((a, b) => b.lastOpened - a.lastOpened);

export default function PdfReader({ onExit, action, actionId, gestureEnabled, gesturePaused = false, gestureFeedback = '', palmPause = false, onPalmPauseChange, onToggleGestures, cameraSlot, stopControlSlot }: PdfReaderProps) {
  const [loaded, setLoaded] = useState<LoadedDocument | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [libraryNotice, setLibraryNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [mode, setMode] = useState<ReadingMode>('double');
  const [theme, setTheme] = useState<Theme>(() => readPreferences().theme);
  const [brightness, setBrightness] = useState(() => readPreferences().brightness);
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState<Panel>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchProgress, setSearchProgress] = useState(0);
  const [searching, setSearching] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [passwordPrompt, setPasswordPrompt] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordIncorrect, setPasswordIncorrect] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const viewRef = useRef<ReaderViewHandle>(null);
  const loadingTask = useRef<PDFDocumentLoadingTask | null>(null);
  const passwordCallback = useRef<((password: string) => void) | null>(null);
  const loadSequence = useRef(0);
  const dragDepth = useRef(0);
  const total = loaded?.pdf.numPages || 0;
  const isBookmarked = bookmarks.includes(page);
  const reading = Boolean(loaded && !libraryOpen);

  useEffect(() => {
    let cancelled = false;
    const sequence = loadSequence.current;
    void listDocuments().then(items => {
      if (!cancelled && sequence === loadSequence.current) setDocuments(sortDocuments(items.map(item => ({ ...item, page: clamp(readSaved(item.key).page, 1, item.total) }))));
    }).catch(() => { if (!cancelled) setLibraryNotice('Local library storage is unavailable. You can still open and read a PDF.'); })
      .finally(() => { if (!cancelled) setLibraryLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => { writeSaved(preferencesKey, { theme, brightness }); }, [theme, brightness]);

  const openFile = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Choose a PDF file to open in your reading room.'); return;
    }
    const sequence = ++loadSequence.current;
    const previousTask = loadingTask.current;
    loadingTask.current = null;
    if (previousTask) await previousTask.destroy().catch(() => undefined);
    if (sequence !== loadSequence.current) return;
    setLoading(true); setLibraryOpen(false); setPanel(null); setSettingsOpen(false); setError(''); setPasswordPrompt(false); setPassword('');
    setLoaded(null); setOutline([]); setResults([]); setQuery('');
    try {
      const data = await file.arrayBuffer();
      if (sequence !== loadSequence.current) return;
      const task = getDocument({
        data,
        cMapUrl: `${import.meta.env.BASE_URL}pdfjs/cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${import.meta.env.BASE_URL}pdfjs/standard_fonts/`,
        wasmUrl: `${import.meta.env.BASE_URL}pdfjs/wasm/`,
        useSystemFonts: true,
      });
      loadingTask.current = task;
      task.onPassword = (updatePassword: (password: string) => void, reason: number) => {
        if (sequence !== loadSequence.current) return;
        passwordCallback.current = updatePassword;
        setPasswordIncorrect(reason === 2); setPassword(''); setPasswordPrompt(true);
      };
      const pdf = await task.promise;
      if (sequence !== loadSequence.current) { await task.destroy(); return; }
      setPasswordPrompt(false); passwordCallback.current = null;
      const firstPage = await pdf.getPage(1);
      if (sequence !== loadSequence.current) { await task.destroy(); return; }
      const viewport = firstPage.getViewport({ scale: 1 });
      const key = `aircontrol:reading:${pdf.fingerprints[0]}`;
      const saved = readSaved(key);
      const savedPage = clamp(saved.page, 1, pdf.numPages);
      const document: LibraryDocument = { key, name: file.name, total: pdf.numPages, page: savedPage, size: file.size, lastOpened: Date.now() };
      try {
        await saveDocument(document, file);
        if (sequence !== loadSequence.current) return;
        setDocuments(current => sortDocuments([document, ...current.filter(item => item.key !== key)]));
        setLibraryNotice('');
      } catch {
        if (sequence !== loadSequence.current) return;
        setLibraryNotice('This PDF is open, but its local copy could not be saved. Select the file again to reopen it later.');
      }
      loadingTask.current = null;
      setPage(savedPage);
      setBookmarks(saved.bookmarks.filter(p => p >= 1 && p <= pdf.numPages));
      setZoom(1);
      setLoaded({ pdf, task, name: file.name, key, ratio: viewport.width / viewport.height });
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      const failedTask = loadingTask.current;
      loadingTask.current = null;
      if (failedTask) void failedTask.destroy().catch(() => undefined);
      setPasswordPrompt(false);
      const message = cause instanceof Error ? cause.message : 'The document could not be opened.';
      setError(`Unable to open this PDF. ${message}`);
      setLibraryOpen(true);
    } finally { if (sequence === loadSequence.current) setLoading(false); }
  }, []);

  const openRecent = async (document: LibraryDocument) => {
    if (loaded?.key === document.key) {
      const lastOpened = Date.now();
      setDocuments(current => sortDocuments(current.map(item => item.key === document.key ? { ...item, lastOpened } : item)));
      void updateDocumentPosition(document.key, page, lastOpened).catch(() => undefined);
      setLibraryOpen(false);
      return;
    }
    const sequence = ++loadSequence.current;
    try {
      const file = await getDocumentFile(document.key);
      if (sequence !== loadSequence.current) return;
      if (!file) { setError('This local copy is no longer available. Upload the original PDF to continue from your saved page.'); return; }
      await openFile(file);
    } catch { if (sequence === loadSequence.current) setError('This document could not be read from local storage. Upload the original PDF to reopen it.'); }
  };

  const removeRecent = async (document: LibraryDocument) => {
    try {
      await removeDocument(document.key);
      setDocuments(current => current.filter(item => item.key !== document.key));
      if (loaded?.key === document.key) setLoaded(null);
    } catch { setError('The local copy could not be removed. Please try again.'); }
  };

  useEffect(() => {
    return () => { loadSequence.current++; void loadingTask.current?.destroy(); };
  }, []);

  useEffect(() => {
    const task = loaded?.task;
    return () => { if (task) void task.destroy(); };
  }, [loaded]);

  useEffect(() => {
    if (loaded) {
      writeSaved(loaded.key, { page, bookmarks });
      setDocuments(current => current.map(item => item.key === loaded.key ? { ...item, page } : item));
      void updateDocumentPosition(loaded.key, page).catch(() => undefined);
    }
    setPageInput(String(page));
  }, [loaded, page, bookmarks]);

  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    const pdf = loaded.pdf;
    setOutlineLoading(true);
    (async () => {
      const items = await pdf.getOutline();
      const rows: OutlineItem[] = [];
      async function walk(nodes: NonNullable<typeof items>, depth: number) {
        for (const node of nodes) {
          if (cancelled) return;
          let target: number | null = null;
          try {
            const dest = typeof node.dest === 'string' ? await pdf.getDestination(node.dest) : node.dest;
            if (dest?.[0] !== undefined) target = (typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0])) + 1;
          } catch { /* Some PDFs contain unresolved outline destinations. */ }
          rows.push({ title: node.title, page: target, depth });
          if (node.items?.length) await walk(node.items, depth + 1);
        }
      }
      if (items) await walk(items, 0);
      if (!cancelled) setOutline(rows);
    })().catch(() => { if (!cancelled) setOutline([]); }).finally(() => { if (!cancelled) setOutlineLoading(false); });
    return () => { cancelled = true; };
  }, [loaded]);

  useEffect(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!loaded || needle.length < 2) { setResults([]); setSearching(false); setSearchProgress(0); return; }
    let cancelled = false;
    setSearching(true); setResults([]); setSearchProgress(0);
    const timer = window.setTimeout(async () => {
      const found: SearchResult[] = [];
      try {
        for (let number = 1; number <= loaded.pdf.numPages; number++) {
          if (cancelled) return;
          const pdfPage = await loaded.pdf.getPage(number);
          const content = await pdfPage.getTextContent();
          const text = content.items.map(item => 'str' in item ? item.str : '').join(' ');
          const haystack = text.toLocaleLowerCase();
          const first = haystack.indexOf(needle);
          if (first >= 0) {
            let count = 0;
            for (let index = first; index >= 0; index = haystack.indexOf(needle, index + needle.length)) count++;
            found.push({ page: number, count, excerpt: `${first > 48 ? '…' : ''}${text.slice(Math.max(0, first - 48), first + needle.length + 90)}…` });
          }
          if (!cancelled) { setSearchProgress(number); setResults([...found]); }
        }
      } catch { if (!cancelled) setError('Text search could not finish for this document. Image-only scans do not contain searchable text.'); }
      finally { if (!cancelled) setSearching(false); }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [loaded, query]);

  const goTo = useCallback((requested: number) => {
    if (!loaded || !Number.isFinite(requested)) return;
    const target = clamp(Math.trunc(requested), 1, loaded.pdf.numPages);
    if (viewRef.current) viewRef.current.goTo(target);
    if (mode === 'scroll' || !viewRef.current) setPage(target);
  }, [loaded, mode]);

  const navigate = useCallback((direction: 1 | -1) => {
    if (!loaded) return;
    if (mode === 'scroll') goTo(page + direction);
    else if (direction > 0) viewRef.current?.next();
    else viewRef.current?.previous();
  }, [loaded, mode, page, goTo]);

  const toggleBookmark = useCallback(() => {
    if (!loaded) return;
    setBookmarks(current => current.includes(page) ? current.filter(p => p !== page) : [...current, page].sort((a, b) => a - b));
  }, [loaded, page]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch { setError('Full-screen reading is unavailable in this window. You can still expand your browser.'); }
  }, []);

  useEffect(() => {
    const changed = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') { setSettingsOpen(false); setPanel(null); setGuideOpen(false); return; }
      if (!reading) return;
      if (['ArrowRight', 'PageDown'].includes(event.key)) { event.preventDefault(); navigate(1); }
      else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); navigate(-1); }
      else if (event.key === 'Home') { event.preventDefault(); goTo(1); }
      else if (event.key === 'End') { event.preventDefault(); goTo(total); }
      else if (event.key === '+' || event.key === '=') setZoom(z => clamp(z + 0.1, 0.5, 2.5));
      else if (event.key === '-') setZoom(z => clamp(z - 0.1, 0.5, 2.5));
      else if (event.key.toLowerCase() === 'b') toggleBookmark();
      else if (event.key.toLowerCase() === 'f') { event.preventDefault(); void toggleFullscreen(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, goTo, total, toggleBookmark, toggleFullscreen, reading]);

  // Each actionId identifies one server-approved event. Rerenders must not replay it.
  const lastAction = useRef(actionId);
  useEffect(() => {
    if (lastAction.current === actionId) return;
    lastAction.current = actionId;
    if (!gestureEnabled || !action || !reading) return;
    if (action.name === 'next_page') navigate(1);
    else if (action.name === 'previous_page') navigate(-1);
    else if (action.name === 'zoom_in' || action.name === 'zoom_out') {
      // Expansion supplies small proportional increments; existing discrete
      // pinch/two-hand actions keep the eight-percentage-point default.
      const amount = action.value === undefined ? 0.08 : typeof action.value === 'number' && Number.isFinite(action.value) ? clamp(action.value, 0, .25) : 0;
      setZoom(z => clamp(z + (action.name === 'zoom_in' ? amount : -amount), 0.5, 2.5));
    }
    else if (action.name === 'scroll_horizontal') {
      if (typeof action.value === 'number' && Number.isFinite(action.value)) {
        viewRef.current?.scrollHorizontal(clamp(action.value, -480, 480));
      }
    } else if (action.name === 'scroll') {
      const amount = typeof action.value === 'number' ? action.value : 1;
      viewRef.current?.scroll(-amount * 70);
    } else if (action.name === 'confirm' || action.name === 'left_click') {
      const focused = document.activeElement;
      // Focus often remains on Enable gestures or Back after a mouse click.
      // A pinch must never activate session, camera, or navigation-away controls.
      if (focused instanceof HTMLButtonElement && !focused.disabled &&
          focused.hasAttribute('data-reading-confirm') && rootRef.current?.contains(focused)) focused.click();
    }
  }, [actionId, action, gestureEnabled, reading, navigate]);

  const changeMode = (nextMode: ReadingMode) => { setMode(nextMode); setZoom(1); };
  const openPanel = (nextPanel: Panel) => setPanel(panel === nextPanel ? null : nextPanel);
  const setRenderError = useCallback((message: string) => setError(message), []);

  return (
    <section className={`pdf-reader reader-theme-${theme} ${reading ? 'is-reading' : 'is-library'}`} ref={rootRef}
      onDragEnter={event => { event.preventDefault(); dragDepth.current++; if (event.dataTransfer.types.includes('Files')) setDragOver(true); }}
      onDragOver={event => event.preventDefault()}
      onDragLeave={event => { event.preventDefault(); dragDepth.current--; if (dragDepth.current <= 0) setDragOver(false); }}
      onDrop={event => { event.preventDefault(); dragDepth.current = 0; setDragOver(false); const file = event.dataTransfer.files[0]; if (file) void openFile(file); }}>
      <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="reader-file-input" aria-label="Open PDF file" onChange={event => { const file = event.target.files?.[0]; if (file) void openFile(file); event.target.value = ''; }} />
      <header className="reader-header">
        <button className="reader-icon-button reader-back" aria-label={reading ? 'Back to library' : 'Back to dashboard'} title={reading ? 'Back to library' : 'Back to dashboard'} onClick={reading ? () => { setLibraryOpen(true); setSettingsOpen(false); setPanel(null); setGuideOpen(false); } : onExit}><ArrowLeft size={18} /></button>
        <div className="reader-brand-mark"><BookOpen size={22} /></div>
        <div className="reader-document-title"><strong title={reading ? loaded!.name : undefined}>{reading ? loaded!.name.replace(/\.pdf$/i, '') : 'Reading room'}</strong><span>{reading ? `${total.toLocaleString()} pages · local document` : 'AirControl'}</span></div>
        <div className="reader-header-actions">
          {stopControlSlot}
          <button className={`reader-gesture-button ${gestureEnabled ? 'is-active' : ''}`} onClick={onToggleGestures} aria-label={gesturePaused ? 'Paused - Resume gestures' : gestureEnabled ? 'Gestures on' : 'Enable gestures'} aria-pressed={gestureEnabled}><Hand size={17} /><span>{gesturePaused ? 'Resume gestures' : gestureEnabled ? 'Gestures on' : 'Enable gestures'}</span></button>
          {cameraSlot && <button className={`reader-icon-button ${showCamera ? 'is-active' : ''}`} title="Show tracking preview" aria-label="Show tracking preview" aria-pressed={showCamera} onClick={() => setShowCamera(v => !v)}><Camera size={18} /></button>}
          <button className={`reader-icon-button ${guideOpen ? 'is-active' : ''}`} title="Reading gestures" aria-label="Reading gestures" aria-expanded={guideOpen} onClick={() => { setGuideOpen(value => !value); setSettingsOpen(false); }}><CircleHelp size={18} /></button>
          <button className="reader-icon-button" title="Full screen (F)" aria-label={fullscreen ? 'Exit full screen' : 'Enter full screen'} onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}</button>
          {reading && <button className="reader-button reader-open-button" aria-label="Open PDF" title="Open another PDF" onClick={() => inputRef.current?.click()}><Upload size={16} /><span>Open PDF</span></button>}
        </div>
      </header>

      {guideOpen && <section className="reader-gesture-guide" aria-label="Reading gesture guide">
        <div className="reader-panel-heading"><strong>Hands-free reading</strong><button className="reader-icon-button" aria-label="Close gesture guide" onClick={() => setGuideOpen(false)}><X size={17} /></button></div>
        <p>Mouse: hold the left button and drag left anywhere in the reading area for next, or right for previous. At 100% zoom or below, scrolling the wheel also turns pages. Page gesture: raise index, middle and ring fingers, then swipe left for next or right for previous. Horizontal scroll: raise only index and middle fingers and move left or right to move the scrollbar in that direction. Zoom in first if the page already fits the window. Keep your whole hand visible and relax between gestures. Book view turns two pages at a time.</p>
        <p>Zoom in: gather all five fingertips near the palm centre, hold for a moment, then gradually open them like a flower. More expansion adds more zoom; closing never zooms out. Zoom out: touch thumb and index together for a moment, then release. A held pinch only zooms out once. Zoom stays between 50% and 250%. Scroll view: point with your index and move vertically. Pause: hold a fist for 1.5 seconds. Resume using the button above. Use thumbs-up to confirm a focused page, zoom, or bookmark button.</p>
        {onPalmPauseChange && <label><input type="checkbox" checked={palmPause} onChange={event => onPalmPauseChange(event.target.checked)}/> Pause on an open palm held for 1.5 seconds (optional)</label>}
      </section>}
      {error && <div className="reader-error" role="alert"><span>{error}</span><button className="reader-icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={17} /></button></div>}
      {libraryNotice && <div className="reader-library-notice" role="status">{libraryNotice}<button className="reader-icon-button" aria-label="Dismiss library notice" onClick={() => setLibraryNotice('')}><X size={16} /></button></div>}

      {reading && <div className="reader-toolbar">
        <div className="reader-tool-group">
          <button className={`reader-icon-button ${panel === 'contents' ? 'is-active' : ''}`} title="Table of contents" aria-label="Table of contents" aria-pressed={panel === 'contents'} onClick={() => openPanel('contents')}><List size={19} /></button>
          <button className={`reader-icon-button ${panel === 'search' ? 'is-active' : ''}`} title="Search document" aria-label="Search document" aria-pressed={panel === 'search'} onClick={() => openPanel('search')}><Search size={18} /></button>
          <button className={`reader-icon-button ${panel === 'bookmarks' ? 'is-active' : ''}`} title="Saved bookmarks" aria-label="Saved bookmarks" aria-pressed={panel === 'bookmarks'} onClick={() => openPanel('bookmarks')}><Bookmark size={18} /></button>
        </div>
        <div className="reader-mode-switch" aria-label="Reading mode">
          <button aria-label="Single page" className={mode === 'single' ? 'is-active' : ''} aria-pressed={mode === 'single'} onClick={() => changeMode('single')}><FileText size={16} /><span>Single page</span></button>
          <button aria-label="Book view" title="Double-page book" className={mode === 'double' ? 'is-active' : ''} aria-pressed={mode === 'double'} onClick={() => changeMode('double')}><Columns2 size={16} /><span>Double page</span></button>
          <button aria-label="Scroll" title="Standard PDF" className={mode === 'scroll' ? 'is-active' : ''} aria-pressed={mode === 'scroll'} onClick={() => changeMode('scroll')}><List size={16} /><span>Standard PDF</span></button>
        </div>
        <div className="reader-tool-group reader-display-tools">
          <button className="reader-icon-button" data-reading-confirm aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom(z => clamp(z - 0.1, 0.5, 2.5))}><Minus size={17} /></button>
          <button className="reader-zoom-reset" title="Reset zoom" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button className="reader-icon-button" data-reading-confirm aria-label="Zoom in" disabled={zoom >= 2.5} onClick={() => setZoom(z => clamp(z + 0.1, 0.5, 2.5))}><Plus size={17} /></button>
          <span className="reader-tool-divider" />
          <button className={`reader-icon-button ${settingsOpen ? 'is-active' : ''}`} title="Reading appearance" aria-label="Reading appearance" aria-expanded={settingsOpen} onClick={() => { setSettingsOpen(v => !v); setGuideOpen(false); }}><Sun size={19} /></button>
          <button className={`reader-icon-button ${isBookmarked ? 'is-active' : ''}`} title="Bookmark page (B)" data-reading-confirm aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark this page'} aria-pressed={isBookmarked} onClick={toggleBookmark}>{isBookmarked ? <BookmarkCheck size={19} /> : <Bookmark size={19} />}</button>
        </div>
      </div>}

      <AnimatePresence>
        {settingsOpen && reading && <motion.div className="reader-appearance" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
          <div className="reader-panel-heading"><strong>Make yourself comfortable</strong><button className="reader-icon-button" aria-label="Close appearance" onClick={() => setSettingsOpen(false)}><X size={17} /></button></div>
          <label className="reader-range-label" htmlFor="reading-brightness"><span><Sun size={16} /> Page brightness</span><span>{brightness}%</span></label>
          <input id="reading-brightness" type="range" min="45" max="115" value={brightness} onChange={event => setBrightness(Number(event.target.value))} />
          <p className="reader-label">Paper color</p>
          <div className="reader-paper-options">{(['white', 'cream', 'sepia', 'dark'] as Theme[]).map(value => <button key={value} className={`paper-swatch paper-${value} ${theme === value ? 'selected' : ''}`} aria-label={`${value} paper`} aria-pressed={theme === value} onClick={() => setTheme(value)}><span>Aa</span><small>{value}</small></button>)}</div>
        </motion.div>}
      </AnimatePresence>

      <div className="reader-workspace">
        {reading && panel && <aside className="reader-side-panel">
          <div className="reader-panel-heading"><strong>{panel === 'contents' ? 'In this book' : panel === 'bookmarks' ? 'Your bookmarks' : 'Find in document'}</strong><button className="reader-icon-button" aria-label="Close reader panel" onClick={() => setPanel(null)}><PanelLeftClose size={18} /></button></div>
          {panel === 'contents' && <div className="reader-panel-list">{outlineLoading ? <p className="reader-muted"><Loader2 size={16} className="reader-spin" /> Reading contents…</p> : outline.length ? outline.map((item, index) => <button className={`reader-outline-row ${page === item.page ? 'is-active' : ''}`} style={{ paddingLeft: `${12 + Math.min(item.depth, 5) * 12}px` }} disabled={item.page === null} key={`${item.title}-${index}`} onClick={() => item.page !== null && goTo(item.page)}><span>{item.title}</span><small>{item.page ?? '—'}</small></button>) : <div className="reader-panel-empty"><List size={28} /><p>This PDF does not include a table of contents.</p><span>Use page navigation or search to find your place.</span></div>}</div>}
          {panel === 'bookmarks' && <div className="reader-panel-list">{bookmarks.length ? bookmarks.map(number => <div className="reader-bookmark-row" key={number}><button className={number === page ? 'is-active' : ''} onClick={() => goTo(number)}><Bookmark size={16} /><span>Page {number}</span></button><button className="reader-icon-button" title="Remove bookmark" aria-label={`Remove bookmark for page ${number}`} onClick={() => setBookmarks(current => current.filter(p => p !== number))}><X size={15} /></button></div>) : <div className="reader-panel-empty"><Bookmark size={28} /><p>Keep the pages that stay with you.</p><span>Press B or the bookmark icon to save this page.</span></div>}</div>}
          {panel === 'search' && <><label className="reader-search-box"><Search size={17} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search this PDF…" aria-label="Search this PDF" /></label><div className="reader-search-status" aria-live="polite">{searching ? `Searching page ${searchProgress} of ${total}…` : query.trim().length >= 2 ? `${results.reduce((sum, r) => sum + r.count, 0)} matches on ${results.length} pages` : 'Enter at least 2 characters to search.'}</div><div className="reader-panel-list">{results.map(result => <button className="reader-search-result" key={result.page} onClick={() => goTo(result.page)}><strong>Page {result.page}<small>{result.count} {result.count === 1 ? 'match' : 'matches'}</small></strong><p>{result.excerpt}</p></button>)}{!searching && results.length === 0 && query.trim().length >= 2 && <p className="reader-muted">No matching text. Scanned pages need a searchable text layer.</p>}</div></>}
        </aside>}

        <main className="reader-main">
          {loading && !passwordPrompt && <div className="reader-loading" role="status"><Loader2 size={34} className="reader-spin" /><h2>Opening your book</h2><p>Your PDF stays on this device.</p></div>}
          {!reading && !loading && <ReaderLibrary documents={documents} loading={libraryLoading} onUpload={() => inputRef.current?.click()} onOpen={document => void openRecent(document)} onRemove={document => void removeRecent(document)} />}
          {loaded && reading && <div className="reader-view-container" style={{ '--reading-brightness': `${brightness / 100}` } as React.CSSProperties}>
            {mode === 'scroll' ? <ScrollView ref={viewRef} pdf={loaded.pdf} page={page} zoom={zoom} ratio={loaded.ratio} onPageChange={setPage} onError={setRenderError} /> : <BookView ref={viewRef} pdf={loaded.pdf} page={page} zoom={zoom} ratio={loaded.ratio} double={mode === 'double'} onPageChange={setPage} onError={setRenderError} />}
          </div>}
          {showCamera && cameraSlot && <div className="reader-camera"><div className="reader-camera-label"><Hand size={14} /><span>Reading gestures</span><button className="reader-icon-button" aria-label="Hide camera preview" onClick={() => setShowCamera(false)}><X size={15} /></button></div>{cameraSlot}</div>}
        </main>
      </div>

      {reading && <footer className="reader-footer">
        <div className="reader-progress"><div><span>{Math.round(page / total * 100)}% through</span><span>{mode === 'double' && page < total ? `Pages ${page}–${page + 1}` : `Page ${page}`} of {total}</span></div><progress value={page} max={total} aria-label="Reading progress" /></div>
        <form className="reader-page-navigation" onSubmit={event => { event.preventDefault(); goTo(Number(pageInput)); }}><button type="button" className="reader-icon-button" data-reading-confirm aria-label="Previous page" disabled={page <= 1} onClick={() => navigate(-1)}><ChevronLeft size={20} /></button><label><input type="number" min={1} max={total} value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => goTo(Number(pageInput))} aria-label="Current page" /><span>/ {total}</span></label><button type="button" className="reader-icon-button" data-reading-confirm aria-label="Next page" disabled={mode === 'double' ? page + 1 >= total : page >= total} onClick={() => navigate(1)}><ChevronRight size={20} /></button></form>
        <div className="reader-keyboard-hint" title={gestureEnabled ? gestureFeedback : undefined}>{gestureEnabled ? <><span className="reader-status-dot" /><span className="reader-gesture-feedback">{gestureFeedback || 'Waiting for tracking'}</span></> : <><span>←</span><span>→</span> to turn · B to bookmark</>}</div>
      </footer>}

      {dragOver && <div className="reader-drop-overlay"><Upload size={42} /><h2>Drop into your reading room</h2><p>Release your PDF to open it.</p></div>}
      {passwordPrompt && <div className="reader-modal-backdrop"><form className="reader-password-dialog" onSubmit={event => { event.preventDefault(); passwordCallback.current?.(password); }}><BookOpen size={28} /><h2>This book is protected</h2><p>{passwordIncorrect ? 'That password did not work. Please try again.' : 'Enter the document password to open this PDF.'}</p><input autoFocus type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="PDF password" aria-label="PDF password" /><div><button type="button" className="reader-button" onClick={() => { loadSequence.current++; void loadingTask.current?.destroy(); loadingTask.current = null; setPasswordPrompt(false); setLoading(false); }}>Cancel</button><button className="reader-primary-button" type="submit">Open document</button></div></form></div>}
    </section>
  );
}
