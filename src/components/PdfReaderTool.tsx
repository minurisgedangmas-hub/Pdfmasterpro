import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FilePenLine,
  FileText,
  List,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeft,
  Printer,
  RotateCw,
  ScrollText,
  Search,
  Stamp,
  Sun,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LoadedPdf, ToolId } from '../types/pdf';
import { downloadBytes, formatBytes } from '../utils/format';
import {
  createPdfProxy,
  destroyPdfProxy,
  extractPageTextLayer,
  extractPdfOutline,
  generateSamplePdf,
  loadPdfFile,
  renderSinglePageIntoCanvas,
  type ReaderOutlineItem,
  type ReaderTextSpan,
} from '../utils/pdfEngine';
import { FileDropzone } from './FileDropzone';
import { ToolHeader } from './ToolHeader';

interface PdfReaderToolProps {
  activePdf: LoadedPdf | null;
  onSetActivePdf: (pdf: LoadedPdf) => void;
  onBackHome: () => void;
  onNavigate: (tool: ToolId) => void;
}

type ReaderTheme = 'light' | 'sepia' | 'dark';
type ReaderViewMode = 'scroll' | 'single';
type SidebarTab = 'thumbnails' | 'outline' | 'bookmarks';

interface SavedDocState {
  lastPage: number;
  bookmarks: number[]; // 0-based page indices
}

interface SearchMatch {
  pageIndex: number;
  spanIndex: number;
}

const READER_STORE_KEY = 'pdf_master_pro_reader_state_v1';

function makeDocKey(pdf: LoadedPdf): string {
  return `${pdf.name}::${pdf.size}`;
}

function readAllDocStates(): Record<string, SavedDocState> {
  try {
    const raw = window.localStorage.getItem(READER_STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SavedDocState>) : {};
  } catch {
    return {};
  }
}

function writeDocState(key: string, state: SavedDocState): void {
  try {
    const all = readAllDocStates();
    all[key] = state;
    // Keep only the most recent 25 document entries
    const entries = Object.entries(all);
    const trimmed = entries.length > 25 ? Object.fromEntries(entries.slice(-25)) : all;
    window.localStorage.setItem(READER_STORE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota issues
  }
}

const THEME_CONFIG: Record<
  ReaderTheme,
  { label: string; stageBg: string; canvasFilter: string; sheetBg: string; badgeText: string }
> = {
  light: {
    label: 'Terang',
    stageBg: 'bg-[#EAE5DA]',
    canvasFilter: 'none',
    sheetBg: 'bg-white',
    badgeText: 'text-[#575048]',
  },
  sepia: {
    label: 'Sepia',
    stageBg: 'bg-[#DDD3C0]',
    canvasFilter: 'sepia(0.32) brightness(0.96) contrast(0.97)',
    sheetBg: 'bg-[#F4EBDC]',
    badgeText: 'text-[#5C4A33]',
  },
  dark: {
    label: 'Gelap',
    stageBg: 'bg-[#1B1917]',
    canvasFilter: 'invert(0.88) hue-rotate(180deg)',
    sheetBg: 'bg-[#262320]',
    badgeText: 'text-[#D6CFC3]',
  },
};

interface ReaderPageCardProps {
  proxy: pdfjsLib.PDFDocumentProxy;
  pageIndex: number;
  baseWidth: number;
  baseHeight: number;
  scale: number;
  rotation: number;
  theme: ReaderTheme;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  lazy: boolean;
  searchQuery: string;
  activeMatchSpanIndex: number | null;
  onVisiblePage?: (pageIndex: number) => void;
  registerPageRef?: (pageIndex: number, el: HTMLDivElement | null) => void;
  onTextLoaded?: (pageIndex: number, spans: ReaderTextSpan[]) => void;
}

const ReaderPageCard: React.FC<ReaderPageCardProps> = ({
  proxy,
  pageIndex,
  baseWidth,
  baseHeight,
  scale,
  rotation,
  theme,
  scrollRootRef,
  lazy,
  searchQuery,
  activeMatchSpanIndex,
  onVisiblePage,
  registerPageRef,
  onTextLoaded,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(!lazy);
  const [rendered, setRendered] = useState(false);
  const [spans, setSpans] = useState<ReaderTextSpan[]>([]);
  const renderSeqRef = useRef(0);

  const pageW = Math.max(120, Math.round(baseWidth * scale));
  const pageH = Math.max(160, Math.round(baseHeight * scale));

  // Observe visibility in scroll container for lazy high-DPI rendering
  useEffect(() => {
    if (!lazy) {
      setInView(true);
      return;
    }
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (entry.intersectionRatio >= 0.35 && onVisiblePage) {
              onVisiblePage(pageIndex);
            }
          }
        }
      },
      {
        root: scrollRootRef.current,
        rootMargin: '500px 0px',
        threshold: [0, 0.35, 0.7],
      }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [lazy, pageIndex, onVisiblePage, scrollRootRef]);

  // Render canvas & text layer when visible or when zoom/rotation changes
  useEffect(() => {
    if (!inView || !canvasRef.current) return;
    let cancelled = false;
    const seq = ++renderSeqRef.current;

    const run = async () => {
      try {
        await renderSinglePageIntoCanvas(proxy, pageIndex, canvasRef.current!, scale, rotation);
        if (!cancelled && seq === renderSeqRef.current) {
          setRendered(true);
        }
      } catch {
        // Ignore superseded render task errors
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [inView, proxy, pageIndex, scale, rotation]);

  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    const loadText = async () => {
      try {
        const extracted = await extractPageTextLayer(proxy, pageIndex, rotation);
        if (!cancelled) {
          setSpans(extracted);
          onTextLoaded?.(pageIndex, extracted);
        }
      } catch {
        // Non-fatal: canvas still readable
      }
    };
    void loadText();
    return () => {
      cancelled = true;
    };
  }, [inView, proxy, pageIndex, rotation, onTextLoaded]);

  const queryLower = searchQuery.trim().toLowerCase();
  const themeCfg = THEME_CONFIG[theme];

  return (
    <div
      ref={(el) => {
        wrapperRef.current = el;
        registerPageRef?.(pageIndex, el);
      }}
      data-page-index={pageIndex}
      className={`relative paper-sheet shrink-0 select-none ${themeCfg.sheetBg} rounded-[2px] overflow-hidden`}
      style={{ width: pageW, height: pageH }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: pageW,
          height: pageH,
          filter: themeCfg.canvasFilter,
        }}
        className="block"
      />

      {!rendered && (
        <div
          className={`absolute inset-0 flex items-center justify-center text-[12px] font-mono ${themeCfg.badgeText}`}
        >
          Hal. {pageIndex + 1}…
        </div>
      )}

      {/* Selectable real text layer + search match highlights */}
      {rendered && spans.length > 0 && (
        <div className="absolute inset-0 overflow-hidden leading-none">
          {spans.map((span, idx) => {
            const isMatch =
              queryLower.length > 0 && span.str.toLowerCase().includes(queryLower);
            const isActiveMatch = isMatch && activeMatchSpanIndex === idx;
            const fontPx = Math.max(6, span.fontSizeNorm * pageH);
            return (
              <span
                key={idx}
                data-match={isActiveMatch ? 'active' : isMatch ? 'hit' : undefined}
                style={{
                  left: `${span.left * 100}%`,
                  top: `${span.top * 100}%`,
                  minWidth: `${Math.max(0.5, span.width * 100)}%`,
                  height: `${Math.max(0.8, span.height * 100)}%`,
                  fontSize: `${fontPx}px`,
                  transform:
                    Math.abs(span.angleDeg) > 1 ? `rotate(${span.angleDeg}deg)` : undefined,
                  transformOrigin: 'left top',
                }}
                className={`absolute whitespace-pre select-text cursor-text text-transparent selection:bg-[#8C1D24]/25 selection:text-transparent ${
                  isActiveMatch
                    ? 'bg-[#8C1D24]/35 ring-1 ring-[#8C1D24] rounded-[2px]'
                    : isMatch
                      ? 'bg-[#FACC15]/45 rounded-[2px]'
                      : ''
                }`}
              >
                {span.str}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface ReaderThumbnailProps {
  proxy: pdfjsLib.PDFDocumentProxy;
  pageIndex: number;
  active: boolean;
  bookmarked: boolean;
  rotation: number;
  rootRef: React.RefObject<HTMLDivElement | null>;
  onSelect: () => void;
}

const ReaderThumbnail: React.FC<ReaderThumbnailProps> = ({
  proxy,
  pageIndex,
  active,
  bookmarked,
  rotation,
  rootRef,
  onSelect,
}) => {
  const ref = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { root: rootRef.current, rootMargin: '180px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [rootRef]);

  useEffect(() => {
    if (!visible || !canvasRef.current) return;
    let cancelled = false;
    const run = async () => {
      try {
        const page = await proxy.getPage(pageIndex + 1);
        const vp = page.getViewport({ scale: 1, rotation: (page.rotate + rotation + 360) % 360 });
        const thumbScale = Math.min(0.32, 130 / Math.max(vp.width, 1));
        if (!cancelled && canvasRef.current) {
          await renderSinglePageIntoCanvas(proxy, pageIndex, canvasRef.current, thumbScale, rotation);
        }
      } catch {
        // Ignore superseded render
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [visible, proxy, pageIndex, rotation]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onSelect}
      className={`group w-full flex flex-col items-center gap-1.5 p-2 rounded-lg border transition-colors ${
        active
          ? 'border-[#8C1D24] bg-[#FBF1F2]'
          : 'border-transparent hover:border-[#E5DFD3] hover:bg-[#F6F3EC]'
      }`}
    >
      <div className="relative bg-white border border-[#E5DFD3] rounded-[2px] shadow-xs overflow-hidden min-h-[110px] w-full flex items-center justify-center">
        <canvas ref={canvasRef} className="max-w-full h-auto block" />
        {bookmarked && (
          <span
            title="Halaman ditandai"
            className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#8C1D24] text-white inline-flex items-center justify-center"
          >
            <Bookmark className="w-2.5 h-2.5 fill-current" />
          </span>
        )}
      </div>
      <span
        className={`text-[11.5px] font-mono tabular-nums ${
          active ? 'font-semibold text-[#8C1D24]' : 'text-[#575048]'
        }`}
      >
        {pageIndex + 1}
      </span>
    </button>
  );
};

export const PdfReaderTool: React.FC<PdfReaderToolProps> = ({
  activePdf,
  onSetActivePdf,
  onBackHome,
  onNavigate,
}) => {
  const [proxy, setProxy] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageSizes, setPageSizes] = useState<Array<{ width: number; height: number }>>([]);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reading preferences & state
  const [viewMode, setViewMode] = useState<ReaderViewMode>('scroll');
  const [theme, setTheme] = useState<ReaderTheme>('light');
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState<'width' | 'manual'>('width');
  const [rotation, setRotation] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('thumbnails');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Bookmarks & outline
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [outline, setOutline] = useState<ReaderOutlineItem[]>([]);

  // Search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [searching, setSearching] = useState(false);

  // Refs
  const readerShellRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const textCacheRef = useRef<Record<number, ReaderTextSpan[]>>({});
  const activeDocKeyRef = useRef<string | null>(null);
  const [containerWidth, setContainerWidth] = useState(820);

  // Measure reading viewport width so "Pas Lebar" stays sharp on resize & sidebar toggle
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const measure = () => {
      setContainerWidth(Math.max(280, el.clientWidth - 48));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sidebarOpen, activePdf, viewMode]);

  // Load PDF document & restore last page + bookmarks
  useEffect(() => {
    let cancelled = false;
    let openedProxy: pdfjsLib.PDFDocumentProxy | null = null;

    setProxy((prev) => {
      if (prev) void destroyPdfProxy(prev);
      return null;
    });
    setPageSizes([]);
    setOutline([]);
    setSearchMatches([]);
    setActiveMatchIdx(0);
    setError(null);
    textCacheRef.current = {};
    pageRefs.current = {};

    if (!activePdf) {
      activeDocKeyRef.current = null;
      return;
    }

    const docKey = makeDocKey(activePdf);
    activeDocKeyRef.current = docKey;
    const saved = readAllDocStates()[docKey];
    const startPage =
      saved && saved.lastPage >= 0 && saved.lastPage < activePdf.pageCount
        ? saved.lastPage
        : 0;
    setCurrentPage(startPage);
    setPageInput(String(startPage + 1));
    setBookmarks(
      Array.isArray(saved?.bookmarks)
        ? saved.bookmarks.filter((n) => n >= 0 && n < activePdf.pageCount)
        : []
    );

    const load = async () => {
      setLoadingDoc(true);
      try {
        const doc = await createPdfProxy(activePdf.bytes);
        openedProxy = doc;
        if (cancelled) {
          await destroyPdfProxy(doc);
          return;
        }

        const sizes: Array<{ width: number; height: number }> = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const p = await doc.getPage(i);
          const vp = p.getViewport({ scale: 1 });
          sizes.push({ width: vp.width || 595, height: vp.height || 842 });
        }

        if (cancelled) {
          await destroyPdfProxy(doc);
          return;
        }

        setPageSizes(sizes);
        setProxy(doc);

        // Load PDF embedded outline asynchronously
        const loadedOutline = await extractPdfOutline(doc);
        if (!cancelled) {
          setOutline(loadedOutline);
        }

        // Scroll to remembered page in continuous mode
        if (startPage > 0) {
          window.setTimeout(() => {
            pageRefs.current[startPage]?.scrollIntoView({ behavior: 'auto', block: 'start' });
          }, 120);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal membuka dokumen PDF.');
        }
      } finally {
        if (!cancelled) setLoadingDoc(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (openedProxy) {
        void destroyPdfProxy(openedProxy);
      }
    };
  }, [activePdf]);

  // Persist reading position & bookmarks whenever they change
  useEffect(() => {
    const key = activeDocKeyRef.current;
    if (!key || !activePdf) return;
    writeDocState(key, { lastPage: currentPage, bookmarks });
  }, [currentPage, bookmarks, activePdf]);

  // Keep pageInput synced with currentPage
  useEffect(() => {
    setPageInput(String(currentPage + 1));
  }, [currentPage]);

  // Compute effective scale based on Fit Width or manual zoom
  const rotatedSizes = useMemo(() => {
    const swap = rotation === 90 || rotation === 270;
    return pageSizes.map((s) =>
      swap ? { width: s.height, height: s.width } : s
    );
  }, [pageSizes, rotation]);

  const effectiveScale = useMemo(() => {
    const refSize = rotatedSizes[currentPage] || rotatedSizes[0] || { width: 595, height: 842 };
    const fitWidthScale = Math.min(1.8, Math.max(0.45, containerWidth / Math.max(1, refSize.width)));
    if (fitMode === 'width') {
      return Number((fitWidthScale * zoom).toFixed(3));
    }
    return zoom;
  }, [rotatedSizes, currentPage, containerWidth, fitMode, zoom]);

  const goToPage = useCallback(
    (target: number) => {
      if (!activePdf) return;
      const clamped = Math.max(0, Math.min(activePdf.pageCount - 1, target));
      setCurrentPage(clamped);
      if (viewMode === 'scroll') {
        const el = pageRefs.current[clamped];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } else {
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [activePdf, viewMode]
  );

  const toggleBookmark = useCallback((pageIdx: number) => {
    setBookmarks((prev) => {
      if (prev.includes(pageIdx)) {
        return prev.filter((p) => p !== pageIdx);
      }
      return [...prev, pageIdx].sort((a, b) => a - b);
    });
  }, []);

  // Full-text search across all pages (lazy-populates textCacheRef)
  useEffect(() => {
    if (!proxy || !searchQuery.trim()) {
      setSearchMatches([]);
      setActiveMatchIdx(0);
      setSearching(false);
      return;
    }

    let cancelled = false;
    const q = searchQuery.trim().toLowerCase();
    const timer = window.setTimeout(() => {
      const run = async () => {
        setSearching(true);
        const matches: SearchMatch[] = [];
        for (let p = 0; p < proxy.numPages; p++) {
          if (cancelled) return;
          let spans = textCacheRef.current[p];
          if (!spans) {
            try {
              spans = await extractPageTextLayer(proxy, p, rotation);
              textCacheRef.current[p] = spans;
            } catch {
              spans = [];
            }
          }
          for (let s = 0; s < spans.length; s++) {
            if (spans[s].str.toLowerCase().includes(q)) {
              matches.push({ pageIndex: p, spanIndex: s });
            }
          }
        }
        if (!cancelled) {
          setSearchMatches(matches);
          setActiveMatchIdx(0);
          setSearching(false);
          if (matches.length > 0) {
            goToPage(matches[0].pageIndex);
          }
        }
      };
      void run();
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [proxy, searchQuery, rotation, goToPage]);

  // Clear text cache when rotation changes so span coordinates stay accurate
  useEffect(() => {
    textCacheRef.current = {};
  }, [rotation]);

  const jumpSearchMatch = useCallback(
    (dir: 1 | -1) => {
      if (searchMatches.length === 0) return;
      const next = (activeMatchIdx + dir + searchMatches.length) % searchMatches.length;
      setActiveMatchIdx(next);
      const match = searchMatches[next];
      goToPage(match.pageIndex);
      window.setTimeout(() => {
        const pageEl = pageRefs.current[match.pageIndex];
        const hitEl = pageEl?.querySelector('[data-match="active"]');
        if (hitEl instanceof HTMLElement) {
          hitEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 120);
    },
    [activeMatchIdx, goToPage, searchMatches]
  );

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (readerShellRef.current) {
        await readerShellRef.current.requestFullscreen();
      }
    } catch {
      // Ignore browser fullscreen restriction errors
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activePdf) return;
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 40);
        return;
      }

      if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
        setSearchQuery('');
        return;
      }

      if (inInput) return;

      if (viewMode === 'single') {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          goToPage(currentPage + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          goToPage(currentPage - 1);
        }
      }

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePdf, currentPage, goToPage, searchOpen, viewMode]);

  const handlePrint = () => {
    if (!activePdf) return;
    const blob = new Blob([activePdf.bytes.slice()], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.src = url;
    document.body.appendChild(iframe);
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Fallback to download if browser blocks embedded printing
        downloadBytes(activePdf.bytes, activePdf.name);
      } finally {
        window.setTimeout(() => {
          URL.revokeObjectURL(url);
          iframe.remove();
        }, 60_000);
      }
    };
  };

  const handleOpenFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    try {
      const loaded = await loadPdfFile(file);
      onSetActivePdf(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka berkas PDF.');
    }
  };

  const handleLoadSample = async () => {
    setError(null);
    try {
      const sample = await generateSamplePdf('invoice');
      onSetActivePdf(sample);
    } catch {
      setError('Gagal membuat dokumen contoh.');
    }
  };

  const activeMatch = searchMatches[activeMatchIdx] ?? null;
  const isCurrentBookmarked = bookmarks.includes(currentPage);
  const themeCfg = THEME_CONFIG[theme];

  const handleTextLoaded = useCallback((pIdx: number, spans: ReaderTextSpan[]) => {
    textCacheRef.current[pIdx] = spans;
  }, []);

  const registerPageRef = useCallback((pIdx: number, el: HTMLDivElement | null) => {
    pageRefs.current[pIdx] = el;
  }, []);

  const renderOutlineNodes = (items: ReaderOutlineItem[], depth = 0) => (
    <ul className={depth > 0 ? 'pl-3.5 border-l border-[#E5DFD3] ml-2 space-y-0.5' : 'space-y-0.5'}>
      {items.map((node) => {
        const active = node.pageIndex === currentPage;
        return (
          <li key={node.id}>
            <button
              type="button"
              disabled={node.pageIndex === null}
              onClick={() => {
                if (node.pageIndex !== null) goToPage(node.pageIndex);
              }}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-[12.5px] transition-colors ${
                active
                  ? 'bg-[#FBF1F2] text-[#8C1D24] font-semibold'
                  : 'text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-50'
              }`}
            >
              <span className="truncate">{node.title}</span>
              {node.pageIndex !== null && (
                <span className="text-[11px] font-mono tabular-nums text-[#7A7267] shrink-0">
                  {node.pageIndex + 1}
                </span>
              )}
            </button>
            {node.children.length > 0 && renderOutlineNodes(node.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <ToolHeader
        title="Baca PDF"
        description="Ruang baca PDF yang nyaman dengan gulir halus, teks dapat disalin, pencarian isi dokumen, daftar isi, markah halaman, serta mode baca sepia dan gelap."
        onBackHome={onBackHome}
        meta={
          activePdf
            ? `${activePdf.name} · ${activePdf.pageCount} halaman · ${formatBytes(activePdf.size)}`
            : undefined
        }
        actions={
          activePdf ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  if (picked.length > 0) void handleOpenFile(picked);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => onNavigate('edit')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                <FilePenLine className="w-3.5 h-3.5 text-[#8C1D24]" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => onNavigate('sign')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                <Stamp className="w-3.5 h-3.5 text-[#8C1D24]" />
                TTD &amp; Stempel
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                Ganti File
              </button>
              <button
                type="button"
                onClick={() => downloadBytes(activePdf.bytes, activePdf.name)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh
              </button>
            </>
          ) : undefined
        }
      />

      {error && (
        <div
          role="alert"
          className="mt-5 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {!activePdf ? (
        <div className="mt-8">
          <FileDropzone
            accept="application/pdf,.pdf"
            title="Pilih berkas PDF untuk dibaca"
            subtitle="Nikmati tampilan tajam, pencarian kata cepat, seleksi teks, markah halaman, serta mode baca Sepia dan Gelap langsung di peramban."
            buttonLabel="Buka Berkas PDF"
            onFilesSelected={(files) => void handleOpenFile(files)}
            onLoadSample={() => void handleLoadSample()}
          />
        </div>
      ) : (
        <div
          ref={readerShellRef}
          className={`mt-5 border border-[#E5DFD3] rounded-xl overflow-hidden flex flex-col bg-white ${
            isFullscreen ? 'fixed inset-0 z-50 mt-0 rounded-none border-0 h-screen' : 'h-[78vh] min-h-[580px]'
          }`}
        >
          {/* Reader Control Toolbar */}
          <div className="bg-[#FBF9F5] border-b border-[#E5DFD3] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            {/* Left group: Sidebar + Page Nav + View Mode */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title={sidebarOpen ? 'Sembunyikan panel halaman' : 'Tampilkan panel halaman'}
                aria-label={sidebarOpen ? 'Sembunyikan panel halaman' : 'Tampilkan panel halaman'}
                className={`w-8 h-8 inline-flex items-center justify-center rounded-md transition-colors ${
                  sidebarOpen
                    ? 'bg-[#EAE5DA] text-[#1A1715]'
                    : 'text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715]'
                }`}
              >
                <PanelLeft className="w-4 h-4" />
              </button>

              <span className="h-5 w-px bg-[#E5DFD3] mx-0.5" aria-hidden="true" />

              <button
                type="button"
                onClick={() => goToPage(currentPage - 1)}
                disabled={currentPage === 0}
                aria-label="Halaman sebelumnya"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#1A1715] hover:bg-[#EFECE5] disabled:opacity-35 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(pageInput, 10);
                  if (!Number.isNaN(parsed)) {
                    goToPage(parsed - 1);
                  }
                }}
                className="inline-flex items-center gap-1.5"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Nomor halaman"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
                  onBlur={() => setPageInput(String(currentPage + 1))}
                  className="w-11 h-7 text-center text-[12.5px] font-mono tabular-nums text-[#1A1715] bg-white border border-[#D5CEC0] rounded-md"
                />
                <span className="text-[12.5px] font-mono tabular-nums text-[#575048]">
                  / {activePdf.pageCount}
                </span>
              </form>

              <button
                type="button"
                onClick={() => goToPage(currentPage + 1)}
                disabled={currentPage >= activePdf.pageCount - 1}
                aria-label="Halaman berikutnya"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#1A1715] hover:bg-[#EFECE5] disabled:opacity-35 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <span className="h-5 w-px bg-[#E5DFD3] mx-0.5 hidden sm:block" aria-hidden="true" />

              <div className="hidden sm:inline-flex items-center p-0.5 bg-[#EAE5DA] rounded-md">
                <button
                  type="button"
                  onClick={() => setViewMode('scroll')}
                  title="Gulir semua halaman"
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded transition-colors ${
                    viewMode === 'scroll'
                      ? 'bg-white text-[#1A1715] shadow-xs'
                      : 'text-[#575048] hover:text-[#1A1715]'
                  }`}
                >
                  <ScrollText className="w-3.5 h-3.5" />
                  <span>Gulir</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('single')}
                  title="Satu halaman per layar"
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded transition-colors ${
                    viewMode === 'single'
                      ? 'bg-white text-[#1A1715] shadow-xs'
                      : 'text-[#575048] hover:text-[#1A1715]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Satu Hal.</span>
                </button>
              </div>
            </div>

            {/* Right group: Zoom + Rotate + Theme + Search + Bookmark + Print + Fullscreen */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                aria-label="Perkecil tampilan"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
              >
                <ZoomOut className="w-4 h-4" />
              </button>

              <select
                aria-label="Tingkat pembesaran"
                value={fitMode === 'width' && zoom === 1 ? 'fit' : String(Math.round(zoom * 100))}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'fit') {
                    setFitMode('width');
                    setZoom(1);
                  } else {
                    setFitMode('manual');
                    setZoom(Number(val) / 100);
                  }
                }}
                className="h-7 px-1.5 text-[12px] font-mono tabular-nums text-[#1A1715] bg-white border border-[#D5CEC0] rounded-md"
              >
                <option value="fit">Pas Lebar</option>
                <option value="75">75%</option>
                <option value="100">100%</option>
                <option value="125">125%</option>
                <option value="150">150%</option>
                <option value="175">175%</option>
                <option value="200">200%</option>
                {![75, 100, 125, 150, 175, 200].includes(Math.round(zoom * 100)) && (
                  <option value={String(Math.round(zoom * 100))}>
                    {Math.round(zoom * 100)}%
                  </option>
                )}
              </select>

              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                aria-label="Perbesar tampilan"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
              >
                <ZoomIn className="w-4 h-4" />
              </button>

              <span className="h-5 w-px bg-[#E5DFD3] mx-0.5 hidden md:block" aria-hidden="true" />

              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="Putar tampilan 90°"
                aria-label="Putar tampilan 90 derajat"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              {/* Reading theme switcher */}
              <div className="inline-flex items-center p-0.5 bg-[#EAE5DA] rounded-md" role="group" aria-label="Tema baca">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  title="Mode terang"
                  aria-label="Mode baca terang"
                  className={`w-7 h-7 inline-flex items-center justify-center rounded transition-colors ${
                    theme === 'light' ? 'bg-white text-[#1A1715] shadow-xs' : 'text-[#575048] hover:text-[#1A1715]'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('sepia')}
                  title="Mode sepia (nyaman di mata)"
                  aria-label="Mode baca sepia"
                  className={`px-1.5 h-7 inline-flex items-center justify-center text-[11px] font-semibold rounded transition-colors ${
                    theme === 'sepia' ? 'bg-[#F4EBDC] text-[#5C4A33] shadow-xs' : 'text-[#575048] hover:text-[#1A1715]'
                  }`}
                >
                  S
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  title="Mode gelap (malam)"
                  aria-label="Mode baca gelap"
                  className={`w-7 h-7 inline-flex items-center justify-center rounded transition-colors ${
                    theme === 'dark' ? 'bg-[#1A1715] text-[#FBF9F5] shadow-xs' : 'text-[#575048] hover:text-[#1A1715]'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSearchOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      window.setTimeout(() => searchInputRef.current?.focus(), 40);
                    } else {
                      setSearchQuery('');
                    }
                    return next;
                  });
                }}
                title="Cari teks di dokumen (Ctrl+F)"
                aria-label="Cari teks"
                className={`w-8 h-8 inline-flex items-center justify-center rounded-md transition-colors ${
                  searchOpen
                    ? 'bg-[#FBF1F2] text-[#8C1D24]'
                    : 'text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715]'
                }`}
              >
                <Search className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => toggleBookmark(currentPage)}
                title={isCurrentBookmarked ? 'Hapus markah halaman ini' : 'Tandai halaman ini'}
                aria-label={isCurrentBookmarked ? 'Hapus markah halaman' : 'Tandai halaman'}
                className={`w-8 h-8 inline-flex items-center justify-center rounded-md transition-colors ${
                  isCurrentBookmarked
                    ? 'bg-[#FBF1F2] text-[#8C1D24]'
                    : 'text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715]'
                }`}
              >
                {isCurrentBookmarked ? (
                  <BookmarkCheck className="w-4 h-4" />
                ) : (
                  <Bookmark className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={handlePrint}
                title="Cetak dokumen"
                aria-label="Cetak dokumen"
                className="hidden sm:inline-flex w-8 h-8 items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
              >
                <Printer className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
                aria-label={isFullscreen ? 'Keluar layar penuh' : 'Tampilan layar penuh'}
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {/* Inline Search Bar */}
          {searchOpen && (
            <div className="bg-white border-b border-[#E5DFD3] px-3 py-2 flex flex-wrap items-center gap-2 shrink-0">
              <Search className="w-4 h-4 text-[#7A7267] shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpSearchMatch(e.shiftKey ? -1 : 1);
                  }
                }}
                placeholder="Cari kata atau kalimat di dalam dokumen…"
                className="flex-1 min-w-[180px] text-[13px] text-[#1A1715] bg-transparent outline-none placeholder:text-[#A39A8C]"
              />
              {searchQuery.trim() && (
                <span className="text-[12px] font-mono tabular-nums text-[#575048] shrink-0">
                  {searching
                    ? 'Mencari…'
                    : searchMatches.length === 0
                      ? '0 hasil'
                      : `${activeMatchIdx + 1} / ${searchMatches.length}`}
                </span>
              )}
              <button
                type="button"
                onClick={() => jumpSearchMatch(-1)}
                disabled={searchMatches.length === 0}
                aria-label="Hasil sebelumnya"
                className="w-7 h-7 inline-flex items-center justify-center rounded hover:bg-[#F6F3EC] disabled:opacity-35"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => jumpSearchMatch(1)}
                disabled={searchMatches.length === 0}
                aria-label="Hasil berikutnya"
                className="w-7 h-7 inline-flex items-center justify-center rounded hover:bg-[#F6F3EC] disabled:opacity-35"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery('');
                }}
                aria-label="Tutup pencarian"
                className="w-7 h-7 inline-flex items-center justify-center rounded hover:bg-[#F6F3EC] text-[#575048]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Main Reading Body */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Collapsible Navigation Sidebar */}
            {sidebarOpen && (
              <aside className="w-[228px] sm:w-[244px] border-r border-[#E5DFD3] bg-[#FBF9F5] flex flex-col shrink-0">
                <div className="p-1.5 border-b border-[#E5DFD3] grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'thumbnails', label: 'Halaman', icon: FileText },
                      { id: 'outline', label: 'Isi', icon: List },
                      { id: 'bookmarks', label: `Markah`, icon: Bookmark },
                    ] as Array<{
                      id: SidebarTab;
                      label: string;
                      icon: React.ComponentType<{ className?: string }>;
                    }>
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = sidebarTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSidebarTab(tab.id)}
                        className={`inline-flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 text-[10.5px] font-semibold rounded-md transition-colors ${
                          active
                            ? 'bg-white text-[#8C1D24] shadow-xs'
                            : 'text-[#575048] hover:text-[#1A1715]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>
                          {tab.id === 'bookmarks' && bookmarks.length > 0
                            ? `Markah (${bookmarks.length})`
                            : tab.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto p-2.5 space-y-2">
                  {sidebarTab === 'thumbnails' && proxy && (
                    <div className="grid grid-cols-1 gap-2">
                      {pageSizes.map((_, idx) => (
                        <ReaderThumbnail
                          key={idx}
                          proxy={proxy}
                          pageIndex={idx}
                          active={idx === currentPage}
                          bookmarked={bookmarks.includes(idx)}
                          rotation={rotation}
                          rootRef={sidebarScrollRef}
                          onSelect={() => goToPage(idx)}
                        />
                      ))}
                    </div>
                  )}

                  {sidebarTab === 'outline' && (
                    outline.length > 0 ? (
                      renderOutlineNodes(outline)
                    ) : (
                      <p className="text-[12.5px] text-[#7A7267] py-8 px-2 text-center leading-relaxed">
                        Dokumen ini belum memiliki daftar isi bawaan. Gunakan tab{' '}
                        <strong className="text-[#575048]">Halaman</strong> atau{' '}
                        <strong className="text-[#575048]">Markah</strong> untuk bernavigasi.
                      </p>
                    )
                  )}

                  {sidebarTab === 'bookmarks' && (
                    bookmarks.length > 0 ? (
                      <ul className="space-y-1">
                        {bookmarks.map((pIdx) => (
                          <li
                            key={pIdx}
                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-[13px] ${
                              pIdx === currentPage
                                ? 'border-[#8C1D24]/40 bg-[#FBF1F2]'
                                : 'border-[#E5DFD3] bg-white hover:bg-[#F6F3EC]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => goToPage(pIdx)}
                              className="flex-1 min-w-0 flex items-center gap-2 text-left"
                            >
                              <Bookmark className="w-3.5 h-3.5 text-[#8C1D24] fill-current shrink-0" />
                              <span className="font-medium text-[#1A1715]">
                                Halaman {pIdx + 1}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleBookmark(pIdx)}
                              aria-label={`Hapus markah halaman ${pIdx + 1}`}
                              className="w-6 h-6 inline-flex items-center justify-center rounded text-[#7A7267] hover:text-[#B91C1C]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[12.5px] text-[#7A7267] py-8 px-2 text-center leading-relaxed">
                        Belum ada markah. Tekan ikon{' '}
                        <Bookmark className="w-3.5 h-3.5 inline -mt-0.5 text-[#8C1D24]" /> di
                        bilah atas untuk menandai halaman penting.
                      </p>
                    )
                  )}
                </div>
              </aside>
            )}

            {/* Reading Canvas Stage */}
            <div
              ref={scrollContainerRef}
              className={`flex-1 overflow-auto p-5 sm:p-8 transition-colors ${themeCfg.stageBg}`}
            >
              {loadingDoc || !proxy ? (
                <div className={`h-full flex items-center justify-center text-[14px] ${themeCfg.badgeText}`}>
                  Memuat dokumen PDF…
                </div>
              ) : viewMode === 'scroll' ? (
                <div className="flex flex-col items-center gap-6">
                  {rotatedSizes.map((sz, idx) => (
                    <ReaderPageCard
                      key={`${idx}_${rotation}`}
                      proxy={proxy}
                      pageIndex={idx}
                      baseWidth={sz.width}
                      baseHeight={sz.height}
                      scale={effectiveScale}
                      rotation={rotation}
                      theme={theme}
                      scrollRootRef={scrollContainerRef}
                      lazy
                      searchQuery={searchQuery}
                      activeMatchSpanIndex={
                        activeMatch && activeMatch.pageIndex === idx
                          ? activeMatch.spanIndex
                          : null
                      }
                      onVisiblePage={setCurrentPage}
                      registerPageRef={registerPageRef}
                      onTextLoaded={handleTextLoaded}
                    />
                  ))}
                </div>
              ) : (
                <div className="min-h-full flex flex-col items-center justify-start gap-4">
                  <ReaderPageCard
                    key={`single_${currentPage}_${rotation}`}
                    proxy={proxy}
                    pageIndex={currentPage}
                    baseWidth={rotatedSizes[currentPage]?.width || 595}
                    baseHeight={rotatedSizes[currentPage]?.height || 842}
                    scale={effectiveScale}
                    rotation={rotation}
                    theme={theme}
                    scrollRootRef={scrollContainerRef}
                    lazy={false}
                    searchQuery={searchQuery}
                    activeMatchSpanIndex={
                      activeMatch && activeMatch.pageIndex === currentPage
                        ? activeMatch.spanIndex
                        : null
                    }
                    registerPageRef={registerPageRef}
                    onTextLoaded={handleTextLoaded}
                  />

                  <div className="flex items-center gap-2 pt-1 pb-4">
                    <button
                      type="button"
                      onClick={() => goToPage(currentPage - 1)}
                      disabled={currentPage === 0}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[12.5px] font-medium bg-white/95 border border-[#E5DFD3] text-[#1A1715] rounded-lg hover:bg-white disabled:opacity-40 transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Sebelumnya
                    </button>
                    <span className={`px-2 text-[12.5px] font-mono tabular-nums ${themeCfg.badgeText}`}>
                      {currentPage + 1} / {activePdf.pageCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => goToPage(currentPage + 1)}
                      disabled={currentPage >= activePdf.pageCount - 1}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[12.5px] font-medium bg-white/95 border border-[#E5DFD3] text-[#1A1715] rounded-lg hover:bg-white disabled:opacity-40 transition-colors"
                    >
                      Berikutnya
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
