import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Layers,
  Minimize2,
  MousePointer2,
  Move,
  PencilLine,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Stamp,
  Trash2,
  Type,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  DetectedImageBlock,
  DetectedTextBlock,
  EditFontFamily,
  EditTextAlign,
  LoadedPdf,
  PdfCoverEdit,
  PdfEditElement,
  PdfImageEdit,
  PdfTextEdit,
  RemovedPdfImage,
  ToolId,
} from '../types/pdf';
import { downloadBytes, formatBytes, stripExtension, uid } from '../utils/format';
import { processEditableImage, readEditableImage, sampleBackgroundHex } from '../utils/imageEdit';
import {
  applyEditsToPdf,
  createPdfProxy,
  destroyPdfProxy,
  detectPageImageBlocks,
  detectPageTextBlocks,
  extractPageImageDataUrl,
  generateSamplePdf,
  loadPdfFile,
  loadPdfFromBytes,
  removeOriginalImagesFromPdf,
  renderSinglePageIntoCanvas,
} from '../utils/pdfEngine';
import { FileDropzone } from './FileDropzone';
import { ToolHeader } from './ToolHeader';

interface EditPdfToolProps {
  activePdf: LoadedPdf | null;
  onSetActivePdf: (pdf: LoadedPdf) => void;
  onBackHome: () => void;
  onSendToTool: (pdf: LoadedPdf, tool: ToolId) => void;
  onRegisterCommitHandler?: (fn: (() => Promise<LoadedPdf | null>) | null) => void;
}

type EditorMode = 'select' | 'edit-text' | 'edit-image' | 'text' | 'image' | 'cover';
type InspectorTab = 'properties' | 'layers';

interface EditorSnapshot {
  elements: PdfEditElement[];
  removedImages: RemovedPdfImage[];
}

const TEXT_COLORS = [
  { name: 'Hitam', value: '#1A1715' },
  { name: 'Abu Tua', value: '#575048' },
  { name: 'Merah', value: '#8C1D24' },
  { name: 'Biru', value: '#1D4ED8' },
  { name: 'Hijau', value: '#15803D' },
  { name: 'Putih', value: '#FFFFFF' },
];

const COVER_COLORS = [
  { name: 'Putih', value: '#FFFFFF' },
  { name: 'Kertas Hangat', value: '#FAFAF7' },
  { name: 'Abu Muda', value: '#F1F5F9' },
  { name: 'Kuning Stabilo', value: '#FEF08A' },
  { name: 'Hitam', value: '#1A1715' },
];

const FONT_OPTIONS: Array<{ value: EditFontFamily; label: string; css: string }> = [
  { value: 'helvetica', label: 'Helvetica (Sans)', css: 'Helvetica, Arial, ui-sans-serif, sans-serif' },
  { value: 'times', label: 'Times New Roman', css: '"Times New Roman", Times, Georgia, serif' },
  { value: 'courier', label: 'Courier (Mono)', css: '"Courier New", Courier, ui-monospace, monospace' },
];

function fontCss(family: EditFontFamily): string {
  return FONT_OPTIONS.find((f) => f.value === family)?.css || FONT_OPTIONS[0].css;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function elementShortLabel(el: PdfEditElement): string {
  if (el.kind === 'text') {
    const clean = el.text.replace(/\s+/g, ' ').trim();
    if (!clean) return el.isReplacement ? 'Teks pengganti (kosong)' : 'Kotak teks kosong';
    return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
  }
  if (el.kind === 'image') {
    return el.label || 'Gambar';
  }
  return 'Kotak penutup';
}

interface ExportResult {
  bytes: Uint8Array;
  filename: string;
  size: number;
  editCount: number;
}

export const EditPdfTool: React.FC<EditPdfToolProps> = ({
  activePdf,
  onSetActivePdf,
  onBackHome,
  onSendToTool,
  onRegisterCommitHandler,
}) => {
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [viewSize, setViewSize] = useState({ width: 0, height: 0, baseWidth: 595, baseHeight: 842 });
  const [renderingPage, setRenderingPage] = useState(false);
  const [docReadyVersion, setDocReadyVersion] = useState(0);

  const [mode, setMode] = useState<EditorMode>('select');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('properties');
  const [showTextGuides, setShowTextGuides] = useState(true);

  const [elements, setElements] = useState<PdfEditElement[]>([]);
  const [removedImages, setRemovedImages] = useState<RemovedPdfImage[]>([]);
  const [matchedXObjIds, setMatchedXObjIds] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedOriginalImageId, setSelectedOriginalImageId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  const [historyPast, setHistoryPast] = useState<EditorSnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<EditorSnapshot[]>([]);

  const [detectedByPage, setDetectedByPage] = useState<Record<number, DetectedTextBlock[]>>({});
  const [detectingPage, setDetectingPage] = useState(false);
  const [replacedBlockIds, setReplacedBlockIds] = useState<Record<string, string>>({});

  const [detectedImagesByPage, setDetectedImagesByPage] = useState<
    Record<number, DetectedImageBlock[]>
  >({});
  const [detectingImages, setDetectingImages] = useState(false);
  const [busyOriginalImage, setBusyOriginalImage] = useState(false);
  const [previewVersion, setPreviewVersion] = useState(0);

  const [coverDraft, setCoverDraft] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const [processingImg, setProcessingImg] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const pdfProxyRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const previewProxyRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadedPdfIdRef = useRef<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageStageRef = useRef<HTMLDivElement | null>(null);
  const fileReplaceRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceOriginalImgInputRef = useRef<HTMLInputElement | null>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textEditSessionSavedRef = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const elementsRef = useRef<PdfEditElement[]>(elements);
  elementsRef.current = elements;
  const removedImagesRef = useRef<RemovedPdfImage[]>(removedImages);
  removedImagesRef.current = removedImages;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  // Push a snapshot before mutating elements/removedImages
  const pushHistory = useCallback((snapshot?: EditorSnapshot) => {
    const snap = snapshot ?? {
      elements: elementsRef.current,
      removedImages: removedImagesRef.current,
    };
    setHistoryPast((prev) => [...prev.slice(-39), snap]);
    setHistoryFuture([]);
  }, []);

  const commitElements = useCallback(
    (updater: (prev: PdfEditElement[]) => PdfEditElement[], recordHistory = true) => {
      setExportResult(null);
      if (recordHistory) {
        setHistoryPast((past) => [
          ...past.slice(-39),
          { elements: elementsRef.current, removedImages: removedImagesRef.current },
        ]);
        setHistoryFuture([]);
      }
      setElements((prev) => updater(prev));
    },
    []
  );

  const commitState = useCallback(
    (
      updater: (prev: EditorSnapshot) => EditorSnapshot,
      recordHistory = true
    ) => {
      setExportResult(null);
      if (recordHistory) {
        setHistoryPast((past) => [
          ...past.slice(-39),
          { elements: elementsRef.current, removedImages: removedImagesRef.current },
        ]);
        setHistoryFuture([]);
      }
      const next = updater({
        elements: elementsRef.current,
        removedImages: removedImagesRef.current,
      });
      setElements(next.elements);
      setRemovedImages(next.removedImages);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((fut) => [
        { elements: elementsRef.current, removedImages: removedImagesRef.current },
        ...fut.slice(0, 39),
      ]);
      setElements(previous.elements);
      setRemovedImages(previous.removedImages);
      setExportResult(null);
      setEditingTextId(null);
      setSelectedOriginalImageId(null);
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      setHistoryPast((past) => [
        ...past.slice(-39),
        { elements: elementsRef.current, removedImages: removedImagesRef.current },
      ]);
      setElements(next.elements);
      setRemovedImages(next.removedImages);
      setExportResult(null);
      setEditingTextId(null);
      setSelectedOriginalImageId(null);
      return fut.slice(1);
    });
  }, []);

  // Load/reset PDF proxy whenever activePdf changes
  useEffect(() => {
    let cancelled = false;

    const loadDoc = async () => {
      if (!activePdf) {
        if (pdfProxyRef.current) {
          await destroyPdfProxy(pdfProxyRef.current);
          pdfProxyRef.current = null;
        }
        if (previewProxyRef.current) {
          await destroyPdfProxy(previewProxyRef.current);
          previewProxyRef.current = null;
        }
        loadedPdfIdRef.current = null;
        return;
      }

      if (loadedPdfIdRef.current === activePdf.id && pdfProxyRef.current) {
        return;
      }

      setError(null);
      setRenderingPage(true);
      try {
        const old = pdfProxyRef.current;
        const oldPreview = previewProxyRef.current;
        pdfProxyRef.current = null;
        previewProxyRef.current = null;
        if (old) await destroyPdfProxy(old);
        if (oldPreview) await destroyPdfProxy(oldPreview);

        const proxy = await createPdfProxy(activePdf.bytes);
        if (cancelled) {
          await destroyPdfProxy(proxy);
          return;
        }

        pdfProxyRef.current = proxy;
        loadedPdfIdRef.current = activePdf.id;
        setPageIndex(0);
        setElements([]);
        setRemovedImages([]);
        setMatchedXObjIds(new Set());
        setHistoryPast([]);
        setHistoryFuture([]);
        setDetectedByPage({});
        setDetectedImagesByPage({});
        setReplacedBlockIds({});
        setSelectedId(null);
        setSelectedOriginalImageId(null);
        setEditingTextId(null);
        setExportResult(null);
        setMode('select');
        setDocReadyVersion((v) => v + 1);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal memuat dokumen PDF.');
        }
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    };

    void loadDoc();

    return () => {
      cancelled = true;
    };
  }, [activePdf]);

  // Destroy PDF proxies on unmount
  useEffect(() => {
    return () => {
      const old = pdfProxyRef.current;
      const oldPrev = previewProxyRef.current;
      pdfProxyRef.current = null;
      previewProxyRef.current = null;
      if (old) void destroyPdfProxy(old);
      if (oldPrev) void destroyPdfProxy(oldPrev);
    };
  }, []);

  // Register commit callback so leaving EditPdfTool (even without clicking Simpan)
  // carries deleted stamps/images and text edits straight into the next tool (e.g. Stempel & TTD)
  const exportResultRef = useRef<ExportResult | null>(exportResult);
  exportResultRef.current = exportResult;

  useEffect(() => {
    if (!onRegisterCommitHandler) return;
    if (!activePdf || (elements.length === 0 && removedImages.length === 0)) {
      onRegisterCommitHandler(null);
      return;
    }

    const sourcePdf = activePdf;
    onRegisterCommitHandler(async () => {
      const curElements = elementsRef.current;
      const curRemovals = removedImagesRef.current;
      if (curElements.length === 0 && curRemovals.length === 0) return null;

      const saved = exportResultRef.current;
      const outBytes = saved
        ? saved.bytes
        : await applyEditsToPdf(sourcePdf.bytes, curElements, undefined, curRemovals);

      return loadPdfFromBytes(outBytes, sourcePdf.name);
    });
  }, [activePdf, elements.length, removedImages.length, onRegisterCommitHandler]);

  useEffect(() => {
    return () => {
      onRegisterCommitHandler?.(null);
    };
  }, [onRegisterCommitHandler]);

  // Build stripped live-preview proxy whenever XObject image removals change
  const xObjRemovalKey = useMemo(
    () =>
      removedImages
        .filter((r) => r.strategy === 'xobject' && r.pdfRef)
        .map((r) => `${r.id}:${r.pageIndex}:${r.pdfRef}`)
        .join('|'),
    [removedImages]
  );

  useEffect(() => {
    let cancelled = false;

    const rebuildPreview = async () => {
      if (!activePdf) return;
      const xObjRemovals = removedImagesRef.current.filter(
        (r) => r.strategy === 'xobject' && r.pdfRef
      );

      if (xObjRemovals.length === 0) {
        const oldPrev = previewProxyRef.current;
        previewProxyRef.current = null;
        if (oldPrev) await destroyPdfProxy(oldPrev);
        if (!cancelled) {
          setMatchedXObjIds(new Set());
          setPreviewVersion((v) => v + 1);
        }
        return;
      }

      try {
        const { bytes: strippedBytes, matchedIds } = await removeOriginalImagesFromPdf(
          activePdf.bytes,
          xObjRemovals
        );
        if (cancelled) return;

        if (matchedIds.size === 0) {
          const oldPrev = previewProxyRef.current;
          previewProxyRef.current = null;
          if (oldPrev) await destroyPdfProxy(oldPrev);
          setMatchedXObjIds(new Set());
          setPreviewVersion((v) => v + 1);
          return;
        }

        const newProxy = await createPdfProxy(strippedBytes);
        if (cancelled) {
          await destroyPdfProxy(newProxy);
          return;
        }

        const oldPrev = previewProxyRef.current;
        previewProxyRef.current = newProxy;
        if (oldPrev) await destroyPdfProxy(oldPrev);
        setMatchedXObjIds(matchedIds);
        setPreviewVersion((v) => v + 1);
      } catch {
        if (!cancelled) {
          setMatchedXObjIds(new Set());
          setPreviewVersion((v) => v + 1);
        }
      }
    };

    void rebuildPreview();
    return () => {
      cancelled = true;
    };
  }, [activePdf, xObjRemovalKey]);

  // Render active page canvas whenever activePdf, pageIndex, zoom, or stripped preview changes
  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const proxy = previewProxyRef.current || pdfProxyRef.current;
      const canvas = canvasRef.current;
      if (!proxy || !canvas || !activePdf) return;
      setRenderingPage(true);
      try {
        const dims = await renderSinglePageIntoCanvas(proxy, pageIndex, canvas, zoom);
        if (!cancelled) {
          setViewSize(dims);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal merender halaman PDF.');
        }
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    };

    if (previewProxyRef.current || pdfProxyRef.current) {
      void render();
    }

    return () => {
      cancelled = true;
    };
  }, [activePdf, pageIndex, zoom, docReadyVersion, previewVersion]);

  // Detect text blocks on the current page when in 'edit-text' mode
  useEffect(() => {
    let cancelled = false;
    if (!activePdf || mode !== 'edit-text') return;
    if (detectedByPage[pageIndex]) return;

    const runDetect = async () => {
      const proxy = pdfProxyRef.current;
      if (!proxy) return;
      setDetectingPage(true);
      try {
        const blocks = await detectPageTextBlocks(proxy, pageIndex);
        if (!cancelled) {
          setDetectedByPage((prev) => ({ ...prev, [pageIndex]: blocks }));
        }
      } catch {
        if (!cancelled) {
          setDetectedByPage((prev) => ({ ...prev, [pageIndex]: [] }));
        }
      } finally {
        if (!cancelled) setDetectingPage(false);
      }
    };

    if (pdfProxyRef.current) {
      void runDetect();
    }

    return () => {
      cancelled = true;
    };
  }, [activePdf, mode, pageIndex, detectedByPage, docReadyVersion]);

  // Detect embedded images on the current page when in 'edit-image' mode
  useEffect(() => {
    let cancelled = false;
    if (!activePdf || mode !== 'edit-image') return;
    if (detectedImagesByPage[pageIndex]) return;

    const runDetectImgs = async () => {
      const proxy = pdfProxyRef.current;
      if (!proxy) return;
      setDetectingImages(true);
      try {
        const blocks = await detectPageImageBlocks(proxy, pageIndex);
        if (!cancelled) {
          setDetectedImagesByPage((prev) => ({ ...prev, [pageIndex]: blocks }));
        }
      } catch {
        if (!cancelled) {
          setDetectedImagesByPage((prev) => ({ ...prev, [pageIndex]: [] }));
        }
      } finally {
        if (!cancelled) setDetectingImages(false);
      }
    };

    if (pdfProxyRef.current) {
      void runDetectImgs();
    }

    return () => {
      cancelled = true;
    };
  }, [activePdf, mode, pageIndex, detectedImagesByPage, docReadyVersion]);

  // Auto-focus inline textarea when entering inline text editing
  useEffect(() => {
    if (editingTextId && inlineTextareaRef.current) {
      inlineTextareaRef.current.focus();
      const len = inlineTextareaRef.current.value.length;
      inlineTextareaRef.current.setSelectionRange(len, len);
    }
  }, [editingTextId]);

  const pageElements = useMemo(
    () => elements.filter((el) => el.pageIndex === pageIndex),
    [elements, pageIndex]
  );

  const pageRemovedImages = useMemo(
    () => removedImages.filter((r) => r.pageIndex === pageIndex),
    [removedImages, pageIndex]
  );

  const selectedElement = useMemo(
    () => elements.find((el) => el.id === selectedId) ?? null,
    [elements, selectedId]
  );

  const detectedBlocks = useMemo(() => {
    const raw = detectedByPage[pageIndex] || [];
    const activeIds = new Set(elements.map((e) => e.id));
    return raw.filter((b) => {
      const mappedElId = replacedBlockIds[b.id];
      return !(mappedElId && activeIds.has(mappedElId));
    });
  }, [detectedByPage, pageIndex, replacedBlockIds, elements]);

  const detectedImageBlocks = useMemo(() => {
    const raw = detectedImagesByPage[pageIndex] || [];
    const removedIds = new Set(pageRemovedImages.map((r) => r.blockId));
    return raw.filter((b) => !removedIds.has(b.id));
  }, [detectedImagesByPage, pageIndex, pageRemovedImages]);

  const selectedOriginalImage = useMemo(
    () => detectedImageBlocks.find((b) => b.id === selectedOriginalImageId) ?? null,
    [detectedImageBlocks, selectedOriginalImageId]
  );

  const totalChangeCount = elements.length + removedImages.length;

  const pageScale = viewSize.baseWidth > 0 ? viewSize.width / viewSize.baseWidth : zoom;

  // Insert an image file onto the current page
  const insertImageFile = useCallback(
    async (file: File, atNorm?: { x: number; y: number }) => {
      setError(null);
      try {
        const info = await readEditableImage(file, 1600);
        const aspect = info.aspectRatio || 1;
        const pageAspect =
          viewSize.baseHeight > 0 ? viewSize.baseWidth / viewSize.baseHeight : 0.707;
        let wNorm = 0.3;
        let hNorm = (wNorm * pageAspect) / aspect;
        if (hNorm > 0.42) {
          hNorm = 0.42;
          wNorm = (hNorm * aspect) / pageAspect;
        }
        wNorm = clamp(wNorm, 0.08, 0.85);
        hNorm = clamp(hNorm, 0.05, 0.85);

        const x = clamp((atNorm?.x ?? 0.5) - wNorm / 2, 0, 1 - wNorm);
        const y = clamp((atNorm?.y ?? 0.35) - hNorm / 2, 0, 1 - hNorm);

        const newEl: PdfImageEdit = {
          id: uid('eimg'),
          kind: 'image',
          pageIndex,
          label: info.label,
          dataUrl: info.dataUrl,
          originalDataUrl: info.dataUrl,
          aspectRatio: aspect,
          x,
          y,
          width: wNorm,
          height: hNorm,
          opacity: 1,
          rotation: 0,
          grayscale: false,
          removeWhiteBg: false,
          lockAspect: true,
        };

        commitElements((prev) => [...prev, newEl]);
        setSelectedId(newEl.id);
        setEditingTextId(null);
        setMode('select');
        setInspectorTab('properties');
        showToast(`Gambar "${info.label}" ditambahkan`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal menyisipkan gambar.');
      }
    },
    [commitElements, pageIndex, showToast, viewSize.baseHeight, viewSize.baseWidth]
  );

  // Replace an existing image element's source
  const replaceSelectedImage = useCallback(
    async (file: File) => {
      if (!selectedElement || selectedElement.kind !== 'image') return;
      setError(null);
      setProcessingImg(true);
      try {
        const info = await readEditableImage(file, 1600);
        const processed = await processEditableImage(info.dataUrl, {
          grayscale: selectedElement.grayscale,
          removeWhiteBg: selectedElement.removeWhiteBg,
        });
        const pageAspect =
          viewSize.baseHeight > 0 ? viewSize.baseWidth / viewSize.baseHeight : 0.707;
        const newH = selectedElement.lockAspect
          ? clamp((selectedElement.width * pageAspect) / info.aspectRatio, 0.04, 0.9)
          : selectedElement.height;

        commitElements((prev) =>
          prev.map((el) =>
            el.id === selectedElement.id && el.kind === 'image'
              ? {
                  ...el,
                  label: info.label,
                  originalDataUrl: info.dataUrl,
                  dataUrl: processed,
                  aspectRatio: info.aspectRatio,
                  height: newH,
                  y: clamp(el.y, 0, 1 - newH),
                }
              : el
          )
        );
        showToast('Gambar berhasil diganti');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal mengganti gambar.');
      } finally {
        setProcessingImg(false);
      }
    },
    [commitElements, selectedElement, showToast, viewSize.baseHeight, viewSize.baseWidth]
  );

  // Toggle grayscale or white-bg removal non-destructively on selected image
  const updateImageFilters = useCallback(
    async (id: string, next: { grayscale: boolean; removeWhiteBg: boolean }) => {
      const target = elementsRef.current.find((e) => e.id === id && e.kind === 'image');
      if (!target || target.kind !== 'image') return;
      setProcessingImg(true);
      setError(null);
      try {
        const processed = await processEditableImage(target.originalDataUrl, next);
        commitElements((prev) =>
          prev.map((el) =>
            el.id === id && el.kind === 'image'
              ? {
                  ...el,
                  grayscale: next.grayscale,
                  removeWhiteBg: next.removeWhiteBg,
                  dataUrl: processed,
                }
              : el
          )
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal menerapkan filter gambar.');
      } finally {
        setProcessingImg(false);
      }
    },
    [commitElements]
  );

  // Clipboard image paste (Ctrl+V / Cmd+V)
  useEffect(() => {
    if (!activePdf) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void insertImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activePdf, insertImageFile]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedOriginalImageId) {
      const blk = detectedImageBlocks.find((b) => b.id === selectedOriginalImageId);
      if (blk) {
        const coverColor = sampleBackgroundHex(canvasRef.current, blk);
        const canXObj = Boolean(blk.pdfRef && blk.occurrenceCount === 1 && !blk.isInline);
        const removal: RemovedPdfImage = {
          id: uid('rimg'),
          blockId: blk.id,
          pageIndex: blk.pageIndex,
          label: `Gambar asli (${blk.pixelWidth || '?'}×${blk.pixelHeight || '?'})`,
          pdfRef: blk.pdfRef,
          strategy: canXObj ? 'xobject' : 'cover',
          x: blk.x,
          y: blk.y,
          width: blk.width,
          height: blk.height,
          coverColor,
        };
        commitState((prev) => ({
          elements: prev.elements,
          removedImages: [...prev.removedImages, removal],
        }));
        setSelectedOriginalImageId(null);
        showToast('Gambar asli dihapus (Ctrl+Z untuk batal)');
      }
      return;
    }
    if (!selectedId) return;
    commitElements((prev) => prev.filter((el) => el.id !== selectedId));
    setSelectedId(null);
    setEditingTextId(null);
  }, [commitElements, commitState, detectedImageBlocks, selectedId, selectedOriginalImageId, showToast]);

  const deleteOriginalImage = useCallback(
    (blk: DetectedImageBlock) => {
      const coverColor = sampleBackgroundHex(canvasRef.current, blk);
      const canXObj = Boolean(blk.pdfRef && blk.occurrenceCount === 1 && !blk.isInline);
      const removal: RemovedPdfImage = {
        id: uid('rimg'),
        blockId: blk.id,
        pageIndex: blk.pageIndex,
        label: `Gambar asli (${blk.pixelWidth || '?'}×${blk.pixelHeight || '?'})`,
        pdfRef: blk.pdfRef,
        strategy: canXObj ? 'xobject' : 'cover',
        x: blk.x,
        y: blk.y,
        width: blk.width,
        height: blk.height,
        coverColor,
      };
      commitState((prev) => ({
        elements: prev.elements,
        removedImages: [...prev.removedImages, removal],
      }));
      setSelectedOriginalImageId(null);
      showToast('Gambar asli dihapus (Ctrl+Z untuk batal)');
    },
    [commitState, showToast]
  );

  const detachOriginalImage = useCallback(
    async (blk: DetectedImageBlock) => {
      const proxy = pdfProxyRef.current;
      if (!proxy) return;
      setBusyOriginalImage(true);
      setError(null);
      try {
        const dataUrl = await extractPageImageDataUrl(
          proxy,
          blk.pageIndex,
          blk,
          canvasRef.current,
          1600
        );
        const coverColor = sampleBackgroundHex(canvasRef.current, blk);
        const canXObj = Boolean(blk.pdfRef && blk.occurrenceCount === 1 && !blk.isInline);

        const pageAspect =
          viewSize.baseHeight > 0 ? viewSize.baseWidth / viewSize.baseHeight : 0.707;
        const aspect =
          blk.height > 0 ? (blk.width * pageAspect) / blk.height : blk.pixelWidth / Math.max(1, blk.pixelHeight);

        const newEl: PdfImageEdit = {
          id: uid('eimg'),
          kind: 'image',
          pageIndex: blk.pageIndex,
          label: `Gambar halaman ${blk.pageIndex + 1}`,
          dataUrl,
          originalDataUrl: dataUrl,
          aspectRatio: aspect || 1,
          x: blk.x,
          y: blk.y,
          width: blk.width,
          height: blk.height,
          opacity: 1,
          rotation: 0,
          grayscale: false,
          removeWhiteBg: false,
          lockAspect: true,
        };

        const removal: RemovedPdfImage = {
          id: uid('rimg'),
          blockId: blk.id,
          pageIndex: blk.pageIndex,
          label: `Gambar asli (${blk.pixelWidth || '?'}×${blk.pixelHeight || '?'})`,
          pdfRef: blk.pdfRef,
          strategy: canXObj ? 'xobject' : 'cover',
          x: blk.x,
          y: blk.y,
          width: blk.width,
          height: blk.height,
          coverColor,
          linkedElementId: newEl.id,
        };

        commitState((prev) => ({
          elements: [...prev.elements, newEl],
          removedImages: [...prev.removedImages, removal],
        }));

        setSelectedOriginalImageId(null);
        setSelectedId(newEl.id);
        setEditingTextId(null);
        setMode('select');
        setInspectorTab('properties');
        showToast('Gambar siap digeser, diubah ukuran, difilter, atau diputar');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal mengekstrak gambar asli.');
      } finally {
        setBusyOriginalImage(false);
      }
    },
    [commitState, showToast, viewSize.baseHeight, viewSize.baseWidth]
  );

  const replaceOriginalImageWithFile = useCallback(
    async (blk: DetectedImageBlock, file: File) => {
      setBusyOriginalImage(true);
      setError(null);
      try {
        const info = await readEditableImage(file, 1600);
        const coverColor = sampleBackgroundHex(canvasRef.current, blk);
        const canXObj = Boolean(blk.pdfRef && blk.occurrenceCount === 1 && !blk.isInline);

        const pageAspect =
          viewSize.baseHeight > 0 ? viewSize.baseWidth / viewSize.baseHeight : 0.707;
        // Fit new image cleanly inside the original image bounding box preserving aspect ratio
        let nw = blk.width;
        let nh = (nw * pageAspect) / (info.aspectRatio || 1);
        if (nh > blk.height) {
          nh = blk.height;
          nw = (nh * (info.aspectRatio || 1)) / pageAspect;
        }
        const nx = blk.x + (blk.width - nw) / 2;
        const ny = blk.y + (blk.height - nh) / 2;

        const newEl: PdfImageEdit = {
          id: uid('eimg'),
          kind: 'image',
          pageIndex: blk.pageIndex,
          label: info.label,
          dataUrl: info.dataUrl,
          originalDataUrl: info.dataUrl,
          aspectRatio: info.aspectRatio || 1,
          x: clamp(nx, 0, 1 - nw),
          y: clamp(ny, 0, 1 - nh),
          width: nw,
          height: nh,
          opacity: 1,
          rotation: 0,
          grayscale: false,
          removeWhiteBg: false,
          lockAspect: true,
        };

        const removal: RemovedPdfImage = {
          id: uid('rimg'),
          blockId: blk.id,
          pageIndex: blk.pageIndex,
          label: `Gambar asli diganti (${info.label})`,
          pdfRef: blk.pdfRef,
          strategy: canXObj ? 'xobject' : 'cover',
          x: blk.x,
          y: blk.y,
          width: blk.width,
          height: blk.height,
          coverColor,
          linkedElementId: newEl.id,
        };

        commitState((prev) => ({
          elements: [...prev.elements, newEl],
          removedImages: [...prev.removedImages, removal],
        }));

        setSelectedOriginalImageId(null);
        setSelectedId(newEl.id);
        setEditingTextId(null);
        setMode('select');
        setInspectorTab('properties');
        showToast(`Gambar asli diganti dengan "${info.label}"`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal mengganti gambar asli.');
      } finally {
        setBusyOriginalImage(false);
      }
    },
    [commitState, showToast, viewSize.baseHeight, viewSize.baseWidth]
  );

  const restoreRemovedImage = useCallback(
    (removalId: string) => {
      commitState((prev) => ({
        elements: prev.elements,
        removedImages: prev.removedImages.filter((r) => r.id !== removalId),
      }));
      showToast('Gambar asli dipulihkan');
    },
    [commitState, showToast]
  );

  const updateRemovedCoverColor = useCallback(
    (removalId: string, color: string) => {
      setExportResult(null);
      setRemovedImages((prev) =>
        prev.map((r) => (r.id === removalId ? { ...r, coverColor: color } : r))
      );
    },
    []
  );

  const handleDuplicate = useCallback(
    (id: string) => {
      const src = elementsRef.current.find((el) => el.id === id);
      if (!src) return;
      const copy: PdfEditElement =
        src.kind === 'text'
          ? {
              ...src,
              id: uid('etxt'),
              x: clamp(src.x + 0.025, 0, 1 - src.width),
              y: clamp(src.y + 0.025, 0, 1 - src.height),
              coverRect: undefined,
              isReplacement: false,
            }
          : src.kind === 'image'
          ? {
              ...src,
              id: uid('eimg'),
              x: clamp(src.x + 0.025, 0, 1 - src.width),
              y: clamp(src.y + 0.025, 0, 1 - src.height),
            }
          : {
              ...src,
              id: uid('ecov'),
              x: clamp(src.x + 0.025, 0, 1 - src.width),
              y: clamp(src.y + 0.025, 0, 1 - src.height),
            };
      commitElements((prev) => [...prev, copy]);
      setSelectedId(copy.id);
    },
    [commitElements]
  );

  const handleReorder = useCallback(
    (id: string, direction: 'up' | 'down') => {
      commitElements((prev) => {
        const idx = prev.findIndex((e) => e.id === id);
        if (idx === -1) return prev;
        const pageIdxs = prev
          .map((e, i) => (e.pageIndex === pageIndex ? i : -1))
          .filter((i) => i !== -1);
        const pos = pageIdxs.indexOf(idx);
        if (pos === -1) return prev;
        const swapPos = direction === 'up' ? pos + 1 : pos - 1;
        if (swapPos < 0 || swapPos >= pageIdxs.length) return prev;
        const swapIdx = pageIdxs[swapPos];
        const next = [...prev];
        [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
        return next;
      });
    },
    [commitElements, pageIndex]
  );

  // Keyboard shortcuts: Undo/Redo, Delete, Nudge arrows, Escape
  useEffect(() => {
    if (!activePdf) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y' && !inInput) {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.key === 'Escape') {
        if (editingTextId) {
          setEditingTextId(null);
        } else if (selectedOriginalImageId) {
          setSelectedOriginalImageId(null);
        } else if (selectedId) {
          setSelectedId(null);
        } else if (mode !== 'select') {
          setMode('select');
        }
        return;
      }

      if (inInput || (!selectedId && !selectedOriginalImageId)) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (!selectedId) return;

      const step = e.shiftKey ? 0.015 : 0.003;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        commitElements((prev) =>
          prev.map((el) => {
            if (el.id !== selectedId) return el;
            let nx = el.x;
            let ny = el.y;
            if (e.key === 'ArrowLeft') nx -= step;
            if (e.key === 'ArrowRight') nx += step;
            if (e.key === 'ArrowUp') ny -= step;
            if (e.key === 'ArrowDown') ny += step;
            return {
              ...el,
              x: clamp(nx, 0, Math.max(0, 1 - el.width)),
              y: clamp(ny, 0, Math.max(0, 1 - el.height)),
            };
          })
        );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePdf,
    commitElements,
    editingTextId,
    handleDeleteSelected,
    handleRedo,
    handleUndo,
    mode,
    selectedId,
    selectedOriginalImageId,
  ]);

  // Add a brand new text box at normalized coordinates
  const createTextAt = useCallback(
    (nx: number, ny: number) => {
      const w = 0.28;
      const h = 0.06;
      const newEl: PdfTextEdit = {
        id: uid('etxt'),
        kind: 'text',
        pageIndex,
        x: clamp(nx - 0.02, 0, 1 - w),
        y: clamp(ny - 0.015, 0, 1 - h),
        width: w,
        height: h,
        text: 'Teks baru',
        fontFamily: 'helvetica',
        fontSizePt: 12,
        bold: false,
        italic: false,
        align: 'left',
        color: '#1A1715',
        bgColor: null,
        opacity: 1,
        rotation: 0,
      };
      commitElements((prev) => [...prev, newEl]);
      setSelectedId(newEl.id);
      setEditingTextId(newEl.id);
      textEditSessionSavedRef.current = newEl.id;
      setMode('select');
      setInspectorTab('properties');
    },
    [commitElements, pageIndex]
  );

  // Convert an existing detected PDF text line into an editable replacement
  const replaceDetectedBlock = useCallback(
    (block: DetectedTextBlock) => {
      const sampledBg = sampleBackgroundHex(canvasRef.current, block);
      const minW = clamp(block.width + 0.03, 0.08, 0.96);
      const minH = clamp(block.height + 0.008, 0.026, 0.3);

      const newEl: PdfTextEdit = {
        id: uid('etxt'),
        kind: 'text',
        pageIndex: block.pageIndex,
        x: clamp(block.x, 0, 1 - minW),
        y: clamp(block.y, 0, 1 - minH),
        width: minW,
        height: minH,
        text: block.text,
        fontFamily: block.fontFamily,
        fontSizePt: Math.max(7, Math.min(64, Math.round(block.fontSizePt))),
        bold: block.isBold,
        italic: block.isItalic,
        align: 'left',
        color: '#1A1715',
        bgColor: sampledBg,
        opacity: 1,
        rotation: 0,
        isReplacement: true,
        coverRect: {
          x: block.x,
          y: block.y,
          width: block.width,
          height: block.height,
          color: sampledBg,
        },
      };

      commitElements((prev) => [...prev, newEl]);
      setReplacedBlockIds((prev) => ({ ...prev, [block.id]: newEl.id }));
      setSelectedId(newEl.id);
      setEditingTextId(newEl.id);
      textEditSessionSavedRef.current = newEl.id;
      setMode('select');
      setInspectorTab('properties');
    },
    [commitElements]
  );

  // Stage pointer down for adding text, placing/dragging cover rectangles, or deselecting
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (!pageStageRef.current) return;
    const rect = pageStageRef.current.getBoundingClientRect();
    const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);

    if (mode === 'text') {
      e.preventDefault();
      createTextAt(nx, ny);
      return;
    }

    if (mode === 'cover') {
      e.preventDefault();
      const startX = nx;
      const startY = ny;
      setCoverDraft({ x: startX, y: startY, width: 0, height: 0 });

      const onMove = (ev: PointerEvent) => {
        const cx = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
        const cy = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
        setCoverDraft({
          x: Math.min(startX, cx),
          y: Math.min(startY, cy),
          width: Math.abs(cx - startX),
          height: Math.abs(cy - startY),
        });
      };

      const onUp = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        dragCleanupRef.current = null;
        const cx = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
        const cy = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
        let x = Math.min(startX, cx);
        let y = Math.min(startY, cy);
        let w = Math.abs(cx - startX);
        let h = Math.abs(cy - startY);
        if (w < 0.025 && h < 0.02) {
          w = 0.22;
          h = 0.055;
          x = clamp(startX - w / 2, 0, 1 - w);
          y = clamp(startY - h / 2, 0, 1 - h);
        } else {
          w = Math.max(0.025, w);
          h = Math.max(0.018, h);
        }

        const sampled = sampleBackgroundHex(canvasRef.current, { x, y, width: w, height: h });
        const newCover: PdfCoverEdit = {
          id: uid('ecov'),
          kind: 'cover',
          pageIndex,
          x,
          y,
          width: w,
          height: h,
          fillColor: sampled,
          borderColor: null,
          opacity: 1,
        };
        setCoverDraft(null);
        commitElements((prev) => [...prev, newCover]);
        setSelectedId(newCover.id);
        setEditingTextId(null);
        setMode('select');
        setInspectorTab('properties');
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      dragCleanupRef.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      return;
    }

    if (mode === 'select' || mode === 'edit-text' || mode === 'edit-image') {
      setSelectedId(null);
      setSelectedOriginalImageId(null);
      setEditingTextId(null);
    }
  };

  // Drag element position
  const startDrag = (e: React.PointerEvent, el: PdfEditElement) => {
    if (editingTextId === el.id) return;
    e.stopPropagation();
    e.preventDefault();
    if (!pageStageRef.current) return;

    setSelectedId(el.id);
    setSelectedOriginalImageId(null);
    setEditingTextId(null);
    setInspectorTab('properties');

    const rect = pageStageRef.current.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = el.x;
    const origY = el.y;
    const snap: EditorSnapshot = {
      elements: elementsRef.current,
      removedImages: removedImagesRef.current,
    };
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startClientX) / rect.width;
      const dy = (ev.clientY - startClientY) / rect.height;
      if (!moved && (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002)) {
        moved = true;
        pushHistory(snap);
      }
      if (!moved) return;
      const nx = clamp(origX + dx, 0, Math.max(0, 1 - el.width));
      const ny = clamp(origY + dy, 0, Math.max(0, 1 - el.height));
      setExportResult(null);
      setElements((prev) =>
        prev.map((item) => (item.id === el.id ? { ...item, x: nx, y: ny } : item))
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dragCleanupRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    dragCleanupRef.current = onUp;
  };

  // Resize element from bottom-right corner or right edge
  const startResize = (
    e: React.PointerEvent,
    el: PdfEditElement,
    axis: 'both' | 'x' = 'both'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (!pageStageRef.current) return;

    const rect = pageStageRef.current.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origW = el.width;
    const origH = el.height;
    const pageAspect =
      viewSize.baseHeight > 0 ? viewSize.baseWidth / viewSize.baseHeight : 0.707;
    const snap: EditorSnapshot = {
      elements: elementsRef.current,
      removedImages: removedImagesRef.current,
    };
    let resized = false;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startClientX) / rect.width;
      const dy = (ev.clientY - startClientY) / rect.height;
      if (!resized && (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002)) {
        resized = true;
        pushHistory(snap);
      }
      if (!resized) return;

      setExportResult(null);
      setElements((prev) =>
        prev.map((item) => {
          if (item.id !== el.id) return item;
          if (axis === 'x') {
            const nw = clamp(origW + dx, 0.04, 1 - item.x);
            return { ...item, width: nw };
          }
          if (item.kind === 'image' && item.lockAspect) {
            let nw = clamp(origW + dx, 0.04, 1 - item.x);
            let nh = (nw * pageAspect) / item.aspectRatio;
            if (item.y + nh > 1) {
              nh = 1 - item.y;
              nw = (nh * item.aspectRatio) / pageAspect;
            }
            return { ...item, width: Math.max(0.04, nw), height: Math.max(0.025, nh) };
          }
          return {
            ...item,
            width: clamp(origW + dx, 0.04, 1 - item.x),
            height: clamp(origH + dy, 0.02, 1 - item.y),
          };
        })
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dragCleanupRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    dragCleanupRef.current = onUp;
  };

  const updateTextField = useCallback(
    <K extends keyof PdfTextEdit>(
      id: string,
      key: K,
      value: PdfTextEdit[K],
      recordHistory = true
    ) => {
      commitElements(
        (prev) =>
          prev.map((el) =>
            el.id === id && el.kind === 'text' ? { ...el, [key]: value } : el
          ),
        recordHistory
      );
    },
    [commitElements]
  );

  const updateCoverField = useCallback(
    <K extends keyof PdfCoverEdit>(id: string, key: K, value: PdfCoverEdit[K]) => {
      commitElements((prev) =>
        prev.map((el) =>
          el.id === id && el.kind === 'cover' ? { ...el, [key]: value } : el
        )
      );
    },
    [commitElements]
  );

  const updateImageField = useCallback(
    <K extends keyof PdfImageEdit>(id: string, key: K, value: PdfImageEdit[K]) => {
      commitElements((prev) =>
        prev.map((el) =>
          el.id === id && el.kind === 'image' ? { ...el, [key]: value } : el
        )
      );
    },
    [commitElements]
  );

  const handleOpenFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    setLoadingPdf(true);
    try {
      const loaded = await loadPdfFile(file);
      onSetActivePdf(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka berkas PDF.');
    } finally {
      setLoadingPdf(false);
    }
  };

  const handleLoadSample = async () => {
    setError(null);
    setLoadingPdf(true);
    try {
      const sample = await generateSamplePdf('invoice');
      onSetActivePdf(sample);
    } catch {
      setError('Gagal membuat dokumen contoh.');
    } finally {
      setLoadingPdf(false);
    }
  };

  const handleSave = async () => {
    if (!activePdf || (elements.length === 0 && removedImages.length === 0)) return;
    setSaving(true);
    setProgress(4);
    setProgressLabel('Mempersiapkan dokumen');
    setError(null);
    setEditingTextId(null);
    try {
      const out = await applyEditsToPdf(
        activePdf.bytes,
        elements,
        (pct, label) => {
          setProgress(pct);
          if (label) setProgressLabel(label);
        },
        removedImages
      );
      const filename = `${stripExtension(activePdf.name)}_diedit.pdf`;
      downloadBytes(out, filename, 'application/pdf');
      setExportResult({
        bytes: out,
        filename,
        size: out.byteLength,
        editCount: elements.length + removedImages.length,
      });
      showToast('PDF berhasil disimpan dan diunduh');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan ke PDF.');
    } finally {
      setSaving(false);
    }
  };

  const handleForwardResult = async (tool: ToolId) => {
    if (!exportResult) return;
    setLoadingPdf(true);
    try {
      const loaded = await loadPdfFromBytes(exportResult.bytes, exportResult.filename);
      onSendToTool(loaded, tool);
    } catch {
      setError('Gagal membuka hasil edit di alat tujuan.');
    } finally {
      setLoadingPdf(false);
    }
  };

  if (!activePdf) {
    return (
      <div className="max-w-[1000px] mx-auto px-4 sm:px-6 pt-10 pb-20">
        <ToolHeader
          title="Edit Teks & Gambar"
          description="Ubah teks yang ada, tambahkan teks baru, sisipkan gambar, atau tutupi bagian lama langsung di halaman PDF."
          onBackHome={onBackHome}
        />
        {error && (
          <div
            role="alert"
            className="mt-6 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]"
          >
            {error}
          </div>
        )}
        <div className="mt-8">
          <FileDropzone
            accept="application/pdf,.pdf"
            title="Pilih berkas PDF untuk diedit"
            subtitle="Seret dokumen PDF Anda ke area ini atau klik tombol di bawah untuk mulai mengedit teks dan gambar secara lokal."
            buttonLabel="Pilih File PDF"
            helperText="Mendukung PDF · Edit teks, tambah gambar, whiteout, tanpa watermark"
            onFilesSelected={(files) => void handleOpenFile(files)}
            onLoadSample={() => void handleLoadSample()}
            sampleLabel="Gunakan Dokumen Contoh"
            loading={loadingPdf}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 pt-8 pb-20">
      <ToolHeader
        title="Edit Teks & Gambar"
        description="Pilih mode untuk mengedit teks asli, menambahkan teks baru, menyisipkan gambar, atau menutupi bagian dokumen."
        onBackHome={onBackHome}
        meta={`${activePdf.name} · ${activePdf.pageCount} halaman · ${formatBytes(activePdf.size)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileReplaceRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.[0]) {
                  void handleOpenFile([e.target.files[0]]);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPast.length === 0}
              title="Urungkan (Ctrl+Z)"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5DFD3] bg-white text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              aria-label="Urungkan"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyFuture.length === 0}
              title="Ulangi (Ctrl+Y)"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5DFD3] bg-white text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              aria-label="Ulangi"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fileReplaceRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              Ganti PDF
            </button>
          </div>
        }
      />

      {/* Hidden inputs for image insertion & replacement */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void insertImageFile(f);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={replaceImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void replaceSelectedImage(f);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={replaceOriginalImgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && selectedOriginalImage) {
            void replaceOriginalImageWithFile(selectedOriginalImage, f);
            e.target.value = '';
          }
        }}
      />

      {error && (
        <div
          role="alert"
          className="mt-5 flex items-center justify-between gap-4 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-[12px] font-semibold underline shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Save Success Summary Banner */}
      {exportResult && (
        <div className="mt-5 bg-white border border-[#BBF7D0] rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
            <div>
              <p className="text-[14px] font-semibold text-[#1A1715]">
                Dokumen berhasil disimpan ({exportResult.editCount} perubahan)
              </p>
              <p className="text-[13px] text-[#575048] font-mono tabular-nums mt-0.5">
                {exportResult.filename} · {formatBytes(exportResult.size)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadBytes(exportResult.bytes, exportResult.filename, 'application/pdf')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] rounded-lg transition-colors"
            >
              <Download className="w-4 h-4" />
              Unduh Ulang
            </button>
            <button
              type="button"
              onClick={() => void handleForwardResult('sign')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
            >
              <Stamp className="w-4 h-4" />
              Stempel &amp; TTD
            </button>
            <button
              type="button"
              onClick={() => void handleForwardResult('compress')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
            >
              <Minimize2 className="w-4 h-4" />
              Kompres
            </button>
          </div>
        </div>
      )}

      {/* Main Editor Grid */}
      <div className="mt-6 flex flex-col xl:flex-row gap-6 items-start">
        {/* Left: Toolbar + Interactive PDF Stage + Page Navigation */}
        <div className="flex-1 min-w-0 w-full">
          {/* Mode Toolbar */}
          <div className="bg-white border border-[#E5DFD3] rounded-xl p-2 flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'select', label: 'Pilih / Geser', icon: MousePointer2 },
                  { id: 'edit-text', label: 'Edit Teks Asli', icon: PencilLine },
                  { id: 'edit-image', label: 'Edit Gambar Asli', icon: ImageIcon },
                  { id: 'text', label: 'Tambah Teks', icon: Type },
                  { id: 'cover', label: 'Tutupi / Hapus', icon: Eraser },
                ] as Array<{
                  id: EditorMode;
                  label: string;
                  icon: React.ComponentType<{ className?: string }>;
                }>
              ).map((tool) => {
                const Icon = tool.icon;
                const active = mode === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => {
                      setMode(tool.id);
                      if (tool.id !== 'select') setEditingTextId(null);
                      if (tool.id !== 'edit-image') setSelectedOriginalImageId(null);
                      else {
                        setSelectedId(null);
                        setInspectorTab('properties');
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1A1715] text-white'
                        : 'text-[#334155] hover:bg-[#F6F3EC]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{tool.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium text-[#334155] hover:bg-[#F6F3EC] transition-colors whitespace-nowrap"
              >
                <ImagePlus className="w-4 h-4" />
                <span>Tambah Gambar</span>
              </button>
            </div>

            {(mode === 'edit-text' || mode === 'edit-image') && (
              <button
                type="button"
                onClick={() => setShowTextGuides((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[#575048] hover:text-[#1A1715] rounded-lg hover:bg-[#F6F3EC] transition-colors"
              >
                {showTextGuides ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {showTextGuides ? 'Tampilkan bingkai' : 'Sembunyikan bingkai'}
              </button>
            )}
          </div>

          {/* Contextual Hint Bar */}
          <div className="mb-3 px-1 flex items-center justify-between gap-2 text-[12.5px] text-[#7A7267]">
            <span>
              {mode === 'select' &&
                'Klik elemen untuk menggeser atau mengubah ukuran. Klik dua kali teks untuk mengedit langsung. Tempel gambar dengan Ctrl+V.'}
              {mode === 'edit-text' &&
                (detectingPage
                  ? 'Mendeteksi baris teks pada halaman ini…'
                  : detectedBlocks.length > 0
                  ? `Ditemukan ${detectedBlocks.length} baris teks. Klik salah satu baris untuk mengeditnya.`
                  : 'Tidak ada teks digital terdeteksi pada halaman ini (kemungkinan gambar/scan). Gunakan mode Tutupi atau Tambah Teks.')}
              {mode === 'edit-image' &&
                (detectingImages
                  ? 'Mendeteksi gambar di dalam halaman ini…'
                  : detectedImageBlocks.length > 0
                  ? `Ditemukan ${detectedImageBlocks.length} gambar di halaman ini. Klik gambar untuk mengedit, mengganti, atau menghapusnya.`
                  : 'Tidak ada gambar tertanam yang terdeteksi pada halaman ini.')}
              {mode === 'text' && 'Klik di mana saja pada halaman PDF untuk menempatkan kotak teks baru.'}
              {mode === 'cover' &&
                'Seret untuk menggambar kotak penutup, atau klik sekali untuk menutup area teks/gambar lama.'}
            </span>
            {toast && (
              <span className="text-[12px] font-medium text-[#15803D] whitespace-nowrap shrink-0">
                {toast}
              </span>
            )}
          </div>

          {/* Canvas Scroll Viewport */}
          <div className="bg-[#EAE5DA] border border-[#DBD4C6] rounded-xl overflow-auto min-h-[520px] max-h-[78vh] flex justify-center p-4 sm:p-6">
            <div
              ref={pageStageRef}
              onPointerDown={handleStagePointerDown}
              style={{
                width: viewSize.width ? `${viewSize.width}px` : '100%',
                height: viewSize.height ? `${viewSize.height}px` : '760px',
                cursor:
                  mode === 'text'
                    ? 'text'
                    : mode === 'cover'
                    ? 'crosshair'
                    : 'default',
              }}
              className="relative bg-white shadow-sm shrink-0 select-none"
            >
              <canvas
                ref={canvasRef}
                className="block w-full h-full pointer-events-none"
              />

              {renderingPage && (
                <div className="absolute inset-0 bg-white/60 flex items-center justify-center pointer-events-none">
                  <span className="text-[13px] font-medium text-[#575048] bg-white px-3 py-1.5 rounded-lg border border-[#E5DFD3]">
                    Merender halaman…
                  </span>
                </div>
              )}

              {/* Cover mask fallback for removed inline/shared original images */}
              {pageRemovedImages.map(
                (r) =>
                  !matchedXObjIds.has(r.id) && (
                    <div
                      key={`${r.id}_imgmask`}
                      style={{
                        left: `${r.x * 100}%`,
                        top: `${r.y * 100}%`,
                        width: `${r.width * 100}%`,
                        height: `${r.height * 100}%`,
                        backgroundColor: r.coverColor,
                      }}
                      className="absolute pointer-events-none"
                    />
                  )
              )}

              {/* Detected PDF Embedded Images Overlay (Edit Existing Images mode) */}
              {mode === 'edit-image' &&
                detectedImageBlocks.map((imgBlk) => {
                  const isSel = selectedOriginalImageId === imgBlk.id;
                  return (
                    <div
                      key={imgBlk.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(null);
                        setSelectedOriginalImageId(imgBlk.id);
                        setInspectorTab('properties');
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (!busyOriginalImage) void detachOriginalImage(imgBlk);
                      }}
                      title={`Gambar asli ${imgBlk.pixelWidth || '?'}×${imgBlk.pixelHeight || '?'} px — klik untuk mengedit atau menghapus`}
                      style={{
                        left: `${imgBlk.x * 100}%`,
                        top: `${imgBlk.y * 100}%`,
                        width: `${imgBlk.width * 100}%`,
                        height: `${imgBlk.height * 100}%`,
                      }}
                      className={`absolute rounded-[3px] transition-colors cursor-pointer ${
                        isSel
                          ? 'ring-2 ring-[#8C1D24] bg-[#8C1D24]/[0.08] z-20'
                          : showTextGuides
                          ? 'border-2 border-dashed border-[#A6834B]/70 bg-[#A6834B]/[0.04] hover:border-[#8C1D24] hover:bg-[#8C1D24]/10'
                          : 'hover:ring-2 hover:ring-[#8C1D24]/70 hover:bg-[#8C1D24]/[0.08]'
                      }`}
                    >
                      {isSel && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-1.5 py-1 rounded-lg bg-[#1A1715] text-white shadow-lg whitespace-nowrap ${
                            imgBlk.y < 0.08 ? 'top-2' : '-top-11'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={busyOriginalImage}
                            onClick={() => void detachOriginalImage(imgBlk)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded hover:bg-white/15 disabled:opacity-50"
                          >
                            <Move className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busyOriginalImage}
                            onClick={() => replaceOriginalImgInputRef.current?.click()}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded hover:bg-white/15 disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Ganti
                          </button>
                          <button
                            type="button"
                            disabled={busyOriginalImage}
                            onClick={() => deleteOriginalImage(imgBlk)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium rounded text-[#FCA5A5] hover:bg-[#8C1D24] hover:text-white disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

              {/* Detected PDF Text Lines Overlay (Edit Existing Text mode) */}
              {mode === 'edit-text' &&
                detectedBlocks.map((block) => (
                  <button
                    key={block.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      replaceDetectedBlock(block);
                    }}
                    title={`Klik untuk mengedit: "${block.text}"`}
                    style={{
                      left: `${block.x * 100}%`,
                      top: `${block.y * 100}%`,
                      width: `${block.width * 100}%`,
                      height: `${block.height * 100}%`,
                    }}
                    className={`absolute rounded-[2px] transition-colors cursor-text ${
                      showTextGuides
                        ? 'border border-dashed border-[#2563EB]/45 bg-[#2563EB]/[0.04] hover:border-[#8C1D24] hover:bg-[#8C1D24]/10'
                        : 'hover:border hover:border-[#8C1D24] hover:bg-[#8C1D24]/10'
                    }`}
                  />
                ))}

              {/* Cover draft while drawing */}
              {coverDraft && (
                <div
                  style={{
                    left: `${coverDraft.x * 100}%`,
                    top: `${coverDraft.y * 100}%`,
                    width: `${coverDraft.width * 100}%`,
                    height: `${coverDraft.height * 100}%`,
                  }}
                  className="absolute border-2 border-dashed border-[#8C1D24] bg-white/75 pointer-events-none"
                />
              )}

              {/* Original text coverRect previews (so replaced text stays hidden even if user moves replacement) */}
              {pageElements.map(
                (el) =>
                  el.kind === 'text' &&
                  el.coverRect && (
                    <div
                      key={`${el.id}_mask`}
                      style={{
                        left: `${el.coverRect.x * 100}%`,
                        top: `${el.coverRect.y * 100}%`,
                        width: `${el.coverRect.width * 100}%`,
                        height: `${el.coverRect.height * 100}%`,
                        backgroundColor: el.coverRect.color,
                      }}
                      className="absolute pointer-events-none"
                    />
                  )
              )}

              {/* Editable Elements */}
              {pageElements.map((el) => {
                const isSelected = selectedId === el.id;
                const isEditingInline = editingTextId === el.id && el.kind === 'text';

                if (el.kind === 'cover') {
                  return (
                    <div
                      key={el.id}
                      onPointerDown={(e) => startDrag(e, el)}
                      style={{
                        left: `${el.x * 100}%`,
                        top: `${el.y * 100}%`,
                        width: `${el.width * 100}%`,
                        height: `${el.height * 100}%`,
                        backgroundColor: el.fillColor,
                        opacity: el.opacity,
                        borderColor: el.borderColor || 'transparent',
                        borderWidth: el.borderColor ? '1px' : '0px',
                        borderStyle: 'solid',
                      }}
                      className={`absolute cursor-move ${
                        isSelected
                          ? 'ring-2 ring-[#8C1D24]'
                          : 'hover:ring-1 hover:ring-[#A39A8C]'
                      }`}
                    >
                      {isSelected && (
                        <div
                          onPointerDown={(e) => startResize(e, el, 'both')}
                          title="Ubah ukuran"
                          className="absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-[#8C1D24] border-2 border-white cursor-nwse-resize"
                        />
                      )}
                    </div>
                  );
                }

                if (el.kind === 'image') {
                  return (
                    <div
                      key={el.id}
                      onPointerDown={(e) => startDrag(e, el)}
                      style={{
                        left: `${el.x * 100}%`,
                        top: `${el.y * 100}%`,
                        width: `${el.width * 100}%`,
                        height: `${el.height * 100}%`,
                        transform: `rotate(${el.rotation}deg)`,
                        transformOrigin: 'center center',
                        opacity: el.opacity,
                      }}
                      className={`absolute cursor-move ${
                        isSelected
                          ? 'ring-2 ring-[#8C1D24]'
                          : 'hover:ring-1 hover:ring-[#7A7267]/70'
                      }`}
                    >
                      <img
                        src={el.dataUrl}
                        alt={el.label}
                        draggable={false}
                        className="w-full h-full object-fill pointer-events-none"
                      />
                      {isSelected && (
                        <div
                          onPointerDown={(e) => startResize(e, el, 'both')}
                          title="Ubah ukuran"
                          className="absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-[#8C1D24] border-2 border-white cursor-nwse-resize"
                        />
                      )}
                    </div>
                  );
                }

                // Text element
                const fontSizePx = Math.max(7, el.fontSizePt * pageScale);
                const padX = el.isReplacement ? 1.5 * pageScale : 3 * pageScale;

                return (
                  <div
                    key={el.id}
                    onPointerDown={(e) => startDrag(e, el)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(el.id);
                      setEditingTextId(el.id);
                      textEditSessionSavedRef.current = null;
                    }}
                    style={{
                      left: `${el.x * 100}%`,
                      top: `${el.y * 100}%`,
                      width: `${el.width * 100}%`,
                      minHeight: `${el.height * 100}%`,
                      backgroundColor: el.bgColor || 'transparent',
                      opacity: el.opacity,
                    }}
                    className={`absolute cursor-move ${
                      isSelected
                        ? 'ring-2 ring-[#8C1D24]'
                        : 'hover:ring-1 hover:ring-[#2563EB]/70'
                    }`}
                  >
                    {isEditingInline ? (
                      <textarea
                        ref={inlineTextareaRef}
                        value={el.text}
                        onPointerDown={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const val = e.target.value;
                          const record = textEditSessionSavedRef.current !== el.id;
                          if (record) textEditSessionSavedRef.current = el.id;
                          updateTextField(el.id, 'text', val, record);
                        }}
                        onBlur={() => setEditingTextId(null)}
                        style={{
                          fontFamily: fontCss(el.fontFamily),
                          fontSize: `${fontSizePx}px`,
                          fontWeight: el.bold ? 700 : 400,
                          fontStyle: el.italic ? 'italic' : 'normal',
                          textAlign: el.align,
                          color: el.color,
                          lineHeight: 1.22,
                          paddingLeft: `${padX}px`,
                          paddingRight: `${padX}px`,
                        }}
                        className="w-full h-full min-h-full bg-transparent outline-none resize-none overflow-hidden block"
                      />
                    ) : (
                      <div
                        style={{
                          fontFamily: fontCss(el.fontFamily),
                          fontSize: `${fontSizePx}px`,
                          fontWeight: el.bold ? 700 : 400,
                          fontStyle: el.italic ? 'italic' : 'normal',
                          textAlign: el.align,
                          color: el.color,
                          lineHeight: 1.22,
                          paddingLeft: `${padX}px`,
                          paddingRight: `${padX}px`,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                        }}
                        className="w-full h-full pointer-events-none"
                      >
                        {el.text || ' '}
                      </div>
                    )}

                    {isSelected && (
                      <>
                        {/* Right-edge width handle */}
                        <div
                          onPointerDown={(e) => startResize(e, el, 'x')}
                          title="Ubah lebar kotak teks"
                          className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-2.5 h-6 rounded-sm bg-[#8C1D24] border border-white cursor-ew-resize"
                        />
                        {/* Bottom-right corner resize handle */}
                        <div
                          onPointerDown={(e) => startResize(e, el, 'both')}
                          title="Ubah ukuran kotak"
                          className="absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-[#8C1D24] border-2 border-white cursor-nwse-resize"
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom Page Navigation & Zoom Bar */}
          <div className="mt-3 bg-white border border-[#E5DFD3] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTextId(null);
                  setSelectedId(null);
                  setSelectedOriginalImageId(null);
                  setPageIndex((p) => Math.max(0, p - 1));
                }}
                disabled={pageIndex === 0}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E5DFD3] text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Halaman sebelumnya"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-[13px] font-medium text-[#1A1715] font-mono tabular-nums px-2">
                Hal. {pageIndex + 1} / {activePdf.pageCount}
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditingTextId(null);
                  setSelectedId(null);
                  setSelectedOriginalImageId(null);
                  setPageIndex((p) => Math.min(activePdf.pageCount - 1, p + 1));
                }}
                disabled={pageIndex >= activePdf.pageCount - 1}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E5DFD3] text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Halaman berikutnya"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setZoom((z) => clamp(Math.round((z - 0.15) * 100) / 100, 0.6, 2))}
                disabled={zoom <= 0.6}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E5DFD3] text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-40"
                aria-label="Perkecil"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="text-[13px] font-mono tabular-nums text-[#334155] hover:text-[#1A1715] min-w-[52px] text-center"
                title="Kembalikan zoom ke 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => clamp(Math.round((z + 0.15) * 100) / 100, 0.6, 2))}
                disabled={zoom >= 2}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E5DFD3] text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-40"
                aria-label="Perbesar"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Right Sticky Inspector Panel */}
        <aside className="w-full xl:w-[360px] shrink-0 xl:sticky xl:top-[76px] space-y-4">
          <div className="bg-white border border-[#E5DFD3] rounded-xl overflow-hidden">
            {/* Tabs */}
            <div className="grid grid-cols-2 border-b border-[#E5DFD3]">
              <button
                type="button"
                onClick={() => setInspectorTab('properties')}
                className={`py-3 text-[13px] font-semibold transition-colors ${
                  inspectorTab === 'properties'
                    ? 'text-[#1A1715] border-b-2 border-[#8C1D24] bg-white'
                    : 'text-[#7A7267] hover:text-[#1A1715] bg-[#F8FAFC]'
                }`}
              >
                Properti Elemen
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('layers')}
                className={`py-3 text-[13px] font-semibold transition-colors inline-flex items-center justify-center gap-1.5 ${
                  inspectorTab === 'layers'
                    ? 'text-[#1A1715] border-b-2 border-[#8C1D24] bg-white'
                    : 'text-[#7A7267] hover:text-[#1A1715] bg-[#F8FAFC]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Lapisan ({pageElements.length + pageRemovedImages.length})
              </button>
            </div>

            <div className="p-4">
              {/* SELECTED ORIGINAL EMBEDDED IMAGE INSPECTOR */}
              {inspectorTab === 'properties' && selectedOriginalImage && !selectedElement && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-[#7A7267]">
                      Gambar Asli PDF
                    </span>
                    <span className="text-[12px] font-mono tabular-nums text-[#575048]">
                      {selectedOriginalImage.pixelWidth || '?'}×{selectedOriginalImage.pixelHeight || '?'} px
                    </span>
                  </div>

                  <p className="text-[13px] leading-relaxed text-[#575048]">
                    {selectedOriginalImage.pdfRef &&
                    selectedOriginalImage.occurrenceCount === 1 &&
                    !selectedOriginalImage.isInline
                      ? 'Gambar ini dapat dilepas atau dihapus secara bersih langsung dari struktur PDF sehingga latar belakang di bawahnya tetap utuh.'
                      : 'Gambar ini digunakan berulang atau bertipe inline. Saat dihapus atau diganti, area aslinya akan ditutup dengan warna latar halaman yang dapat Anda sesuaikan.'}
                  </p>

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={busyOriginalImage}
                      onClick={() => void detachOriginalImage(selectedOriginalImage)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#1A1715] hover:bg-[#2E2925] text-white text-[13px] font-semibold transition-colors disabled:opacity-50"
                    >
                      <Move className="w-4 h-4" />
                      {busyOriginalImage ? 'Mengekstrak…' : 'Edit, Geser & Filter Gambar'}
                    </button>

                    <button
                      type="button"
                      disabled={busyOriginalImage}
                      onClick={() => replaceOriginalImgInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-[#D5CEC0] bg-white hover:bg-[#F6F3EC] text-[#1A1715] text-[13px] font-medium transition-colors disabled:opacity-50"
                    >
                      <RefreshCw className="w-4 h-4" />
                      Ganti dengan Gambar Lain
                    </button>

                    <button
                      type="button"
                      disabled={busyOriginalImage}
                      onClick={() => deleteOriginalImage(selectedOriginalImage)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-[13px] font-semibold transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                      Hapus Gambar Asli
                    </button>
                  </div>
                </div>
              )}

              {inspectorTab === 'properties' && !selectedElement && !selectedOriginalImage && (
                <div className="space-y-4 py-2">
                  <p className="text-[13.5px] leading-relaxed text-[#575048]">
                    Pilih salah satu elemen di halaman untuk mengatur tampilan, ukuran, atau warnanya.
                  </p>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setMode('edit-text')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] text-left text-[13px] font-medium text-[#1A1715] transition-colors"
                    >
                      <PencilLine className="w-4 h-4 text-[#8C1D24] shrink-0" />
                      <span>Edit teks yang sudah ada</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('edit-image')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] text-left text-[13px] font-medium text-[#1A1715] transition-colors"
                    >
                      <ImageIcon className="w-4 h-4 text-[#8C1D24] shrink-0" />
                      <span>Edit atau hapus gambar asli</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => createTextAt(0.28, 0.25)}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] text-left text-[13px] font-medium text-[#1A1715] transition-colors"
                    >
                      <Type className="w-4 h-4 text-[#8C1D24] shrink-0" />
                      <span>Tambah kotak teks baru</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] text-left text-[13px] font-medium text-[#1A1715] transition-colors"
                    >
                      <ImagePlus className="w-4 h-4 text-[#8C1D24] shrink-0" />
                      <span>Sisipkan gambar baru (PNG/JPG)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('cover')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] text-left text-[13px] font-medium text-[#1A1715] transition-colors"
                    >
                      <Eraser className="w-4 h-4 text-[#8C1D24] shrink-0" />
                      <span>Tutupi bagian lama (whiteout)</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TEXT PROPERTIES */}
              {inspectorTab === 'properties' && selectedElement?.kind === 'text' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-[#7A7267]">
                      {selectedElement.isReplacement ? 'Teks Pengganti' : 'Kotak Teks'}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDuplicate(selectedElement.id)}
                        title="Duplikat"
                        className="p-1.5 rounded-md text-[#575048] hover:bg-[#F6F3EC] hover:text-[#1A1715]"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelected}
                        title="Hapus"
                        className="p-1.5 rounded-md text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#575048] mb-1.5">
                      Isi teks
                    </label>
                    <textarea
                      rows={3}
                      value={selectedElement.text}
                      onFocus={() => {
                        textEditSessionSavedRef.current = null;
                      }}
                      onChange={(e) => {
                        const record = textEditSessionSavedRef.current !== selectedElement.id;
                        if (record) textEditSessionSavedRef.current = selectedElement.id;
                        updateTextField(selectedElement.id, 'text', e.target.value, record);
                      }}
                      className="w-full rounded-lg border border-[#D5CEC0] px-3 py-2 text-[13.5px] text-[#1A1715] focus:outline-none focus:ring-2 focus:ring-[#8C1D24]/30 focus:border-[#8C1D24]"
                      placeholder="Ketik teks di sini…"
                    />
                  </div>

                  <div className="grid grid-cols-[1fr_84px] gap-2.5">
                    <div>
                      <label className="block text-[12px] font-medium text-[#575048] mb-1">
                        Jenis huruf
                      </label>
                      <select
                        value={selectedElement.fontFamily}
                        onChange={(e) =>
                          updateTextField(
                            selectedElement.id,
                            'fontFamily',
                            e.target.value as EditFontFamily
                          )
                        }
                        className="w-full h-9 rounded-lg border border-[#D5CEC0] px-2.5 text-[13px] bg-white text-[#1A1715] focus:outline-none focus:border-[#8C1D24]"
                      >
                        {FONT_OPTIONS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[12px] font-medium text-[#575048] mb-1">
                        Ukuran (pt)
                      </label>
                      <input
                        type="number"
                        min={6}
                        max={72}
                        value={selectedElement.fontSizePt}
                        onChange={(e) =>
                          updateTextField(
                            selectedElement.id,
                            'fontSizePt',
                            clamp(Number(e.target.value) || 12, 6, 72)
                          )
                        }
                        className="w-full h-9 rounded-lg border border-[#D5CEC0] px-2.5 text-[13px] font-mono tabular-nums text-[#1A1715] focus:outline-none focus:border-[#8C1D24]"
                      />
                    </div>
                  </div>

                  {/* Style & Alignment row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg border border-[#E5DFD3] overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          updateTextField(selectedElement.id, 'bold', !selectedElement.bold)
                        }
                        title="Tebal"
                        className={`px-3 py-2 ${
                          selectedElement.bold
                            ? 'bg-[#1A1715] text-white'
                            : 'bg-white text-[#334155] hover:bg-[#F6F3EC]'
                        }`}
                      >
                        <Bold className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateTextField(selectedElement.id, 'italic', !selectedElement.italic)
                        }
                        title="Miring"
                        className={`px-3 py-2 border-l border-[#E5DFD3] ${
                          selectedElement.italic
                            ? 'bg-[#1A1715] text-white'
                            : 'bg-white text-[#334155] hover:bg-[#F6F3EC]'
                        }`}
                      >
                        <Italic className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="inline-flex rounded-lg border border-[#E5DFD3] overflow-hidden">
                      {(
                        [
                          { val: 'left', icon: AlignLeft, label: 'Rata kiri' },
                          { val: 'center', icon: AlignCenter, label: 'Rata tengah' },
                          { val: 'right', icon: AlignRight, label: 'Rata kanan' },
                        ] as Array<{
                          val: EditTextAlign;
                          icon: React.ComponentType<{ className?: string }>;
                          label: string;
                        }>
                      ).map((a, idx) => {
                        const Icon = a.icon;
                        return (
                          <button
                            key={a.val}
                            type="button"
                            onClick={() => updateTextField(selectedElement.id, 'align', a.val)}
                            title={a.label}
                            className={`px-2.5 py-2 ${idx > 0 ? 'border-l border-[#E5DFD3]' : ''} ${
                              selectedElement.align === a.val
                                ? 'bg-[#1A1715] text-white'
                                : 'bg-white text-[#334155] hover:bg-[#F6F3EC]'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Text Color */}
                  <div>
                    <label className="block text-[12px] font-medium text-[#575048] mb-1.5">
                      Warna teks
                    </label>
                    <div className="flex items-center gap-2">
                      {TEXT_COLORS.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          title={c.name}
                          onClick={() => updateTextField(selectedElement.id, 'color', c.value)}
                          style={{ backgroundColor: c.value }}
                          className={`w-7 h-7 rounded-full border transition-transform ${
                            selectedElement.color.toUpperCase() === c.value.toUpperCase()
                              ? 'ring-2 ring-offset-2 ring-[#8C1D24] border-[#A39A8C]'
                              : 'border-[#D5CEC0] hover:scale-105'
                          }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={selectedElement.color}
                        onChange={(e) =>
                          updateTextField(selectedElement.id, 'color', e.target.value)
                        }
                        title="Pilih warna kustom"
                        className="w-7 h-7 rounded cursor-pointer border border-[#D5CEC0] bg-white p-0.5 ml-auto"
                      />
                    </div>
                  </div>

                  {/* Background Fill */}
                  <div>
                    <label className="block text-[12px] font-medium text-[#575048] mb-1.5">
                      Latar belakang kotak
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateTextField(selectedElement.id, 'bgColor', null)}
                        className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium border ${
                          selectedElement.bgColor === null
                            ? 'bg-[#1A1715] text-white border-[#1A1715]'
                            : 'bg-white text-[#575048] border-[#E5DFD3] hover:bg-[#F6F3EC]'
                        }`}
                      >
                        Transparan
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTextField(selectedElement.id, 'bgColor', '#FFFFFF')}
                        className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium border ${
                          selectedElement.bgColor?.toUpperCase() === '#FFFFFF'
                            ? 'bg-[#1A1715] text-white border-[#1A1715]'
                            : 'bg-white text-[#575048] border-[#E5DFD3] hover:bg-[#F6F3EC]'
                        }`}
                      >
                        Putih
                      </button>
                      {selectedElement.coverRect && (
                        <button
                          type="button"
                          onClick={() =>
                            updateTextField(
                              selectedElement.id,
                              'bgColor',
                              selectedElement.coverRect!.color
                            )
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium border ${
                            selectedElement.bgColor?.toUpperCase() ===
                            selectedElement.coverRect.color.toUpperCase()
                              ? 'bg-[#1A1715] text-white border-[#1A1715]'
                              : 'bg-white text-[#575048] border-[#E5DFD3] hover:bg-[#F6F3EC]'
                          }`}
                        >
                          Warna kertas
                        </button>
                      )}
                      <input
                        type="color"
                        value={selectedElement.bgColor || '#FFFFFF'}
                        onChange={(e) =>
                          updateTextField(selectedElement.id, 'bgColor', e.target.value)
                        }
                        title="Warna latar kustom"
                        className="w-7 h-7 rounded cursor-pointer border border-[#D5CEC0] bg-white p-0.5 ml-auto"
                      />
                    </div>
                  </div>

                  {/* Opacity */}
                  <div>
                    <div className="flex items-center justify-between text-[12px] mb-1">
                      <span className="font-medium text-[#575048]">Transparansi</span>
                      <span className="font-mono tabular-nums text-[#1A1715]">
                        {Math.round(selectedElement.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={selectedElement.opacity}
                      onChange={(e) =>
                        updateTextField(selectedElement.id, 'opacity', Number(e.target.value), false)
                      }
                      className="w-full accent-[#8C1D24]"
                    />
                  </div>
                </div>
              )}

              {/* IMAGE PROPERTIES */}
              {inspectorTab === 'properties' && selectedElement?.kind === 'image' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-[#7A7267] truncate max-w-[200px]">
                      {selectedElement.label || 'Gambar'}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDuplicate(selectedElement.id)}
                        title="Duplikat"
                        className="p-1.5 rounded-md text-[#575048] hover:bg-[#F6F3EC] hover:text-[#1A1715]"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelected}
                        title="Hapus"
                        className="p-1.5 rounded-md text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => replaceImageInputRef.current?.click()}
                    disabled={processingImg}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-[#D5CEC0] text-[13px] font-medium text-[#1A1715] hover:bg-[#F6F3EC] disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4" />
                    Ganti Gambar
                  </button>

                  {/* Non-destructive filters */}
                  <div className="space-y-2 pt-1">
                    <label className="flex items-center justify-between gap-2 text-[13px] text-[#334155] cursor-pointer">
                      <span>Kunci rasio aspek</span>
                      <input
                        type="checkbox"
                        checked={selectedElement.lockAspect}
                        onChange={(e) =>
                          updateImageField(selectedElement.id, 'lockAspect', e.target.checked)
                        }
                        className="w-4 h-4 accent-[#8C1D24]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-[13px] text-[#334155] cursor-pointer">
                      <span>Hitam putih (Grayscale)</span>
                      <input
                        type="checkbox"
                        checked={selectedElement.grayscale}
                        disabled={processingImg}
                        onChange={(e) =>
                          void updateImageFilters(selectedElement.id, {
                            grayscale: e.target.checked,
                            removeWhiteBg: selectedElement.removeWhiteBg,
                          })
                        }
                        className="w-4 h-4 accent-[#8C1D24]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-[13px] text-[#334155] cursor-pointer">
                      <span>Hapus latar putih otomatis</span>
                      <input
                        type="checkbox"
                        checked={selectedElement.removeWhiteBg}
                        disabled={processingImg}
                        onChange={(e) =>
                          void updateImageFilters(selectedElement.id, {
                            grayscale: selectedElement.grayscale,
                            removeWhiteBg: e.target.checked,
                          })
                        }
                        className="w-4 h-4 accent-[#8C1D24]"
                      />
                    </label>
                  </div>

                  {/* Rotation */}
                  <div>
                    <div className="flex items-center justify-between text-[12px] mb-1">
                      <span className="font-medium text-[#575048]">Rotasi</span>
                      <span className="font-mono tabular-nums text-[#1A1715]">
                        {Math.round(selectedElement.rotation)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={selectedElement.rotation}
                      onChange={(e) =>
                        updateImageField(selectedElement.id, 'rotation', Number(e.target.value))
                      }
                      className="w-full accent-[#8C1D24]"
                    />
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateImageField(
                            selectedElement.id,
                            'rotation',
                            ((selectedElement.rotation - 90 + 180) % 360) - 180
                          )
                        }
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-[#E5DFD3] text-[12px] text-[#334155] hover:bg-[#F6F3EC]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        -90°
                      </button>
                      <button
                        type="button"
                        onClick={() => updateImageField(selectedElement.id, 'rotation', 0)}
                        className="py-1.5 rounded-lg border border-[#E5DFD3] text-[12px] text-[#334155] hover:bg-[#F6F3EC]"
                      >
                        0°
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateImageField(
                            selectedElement.id,
                            'rotation',
                            ((selectedElement.rotation + 90 + 180) % 360) - 180
                          )
                        }
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-[#E5DFD3] text-[12px] text-[#334155] hover:bg-[#F6F3EC]"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        +90°
                      </button>
                    </div>
                  </div>

                  {/* Opacity */}
                  <div>
                    <div className="flex items-center justify-between text-[12px] mb-1">
                      <span className="font-medium text-[#575048]">Transparansi</span>
                      <span className="font-mono tabular-nums text-[#1A1715]">
                        {Math.round(selectedElement.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={selectedElement.opacity}
                      onChange={(e) =>
                        updateImageField(selectedElement.id, 'opacity', Number(e.target.value))
                      }
                      className="w-full accent-[#8C1D24]"
                    />
                  </div>
                </div>
              )}

              {/* COVER / WHITEOUT PROPERTIES */}
              {inspectorTab === 'properties' && selectedElement?.kind === 'cover' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold uppercase tracking-wider text-[#7A7267]">
                      Kotak Penutup
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDuplicate(selectedElement.id)}
                        title="Duplikat"
                        className="p-1.5 rounded-md text-[#575048] hover:bg-[#F6F3EC] hover:text-[#1A1715]"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelected}
                        title="Hapus"
                        className="p-1.5 rounded-md text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[#575048] mb-1.5">
                      Warna isi
                    </label>
                    <div className="flex items-center gap-2">
                      {COVER_COLORS.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          title={c.name}
                          onClick={() =>
                            updateCoverField(selectedElement.id, 'fillColor', c.value)
                          }
                          style={{ backgroundColor: c.value }}
                          className={`w-7 h-7 rounded-full border ${
                            selectedElement.fillColor.toUpperCase() === c.value.toUpperCase()
                              ? 'ring-2 ring-offset-2 ring-[#8C1D24] border-[#A39A8C]'
                              : 'border-[#D5CEC0]'
                          }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={selectedElement.fillColor}
                        onChange={(e) =>
                          updateCoverField(selectedElement.id, 'fillColor', e.target.value)
                        }
                        className="w-7 h-7 rounded cursor-pointer border border-[#D5CEC0] bg-white p-0.5 ml-auto"
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-2 text-[13px] text-[#334155] cursor-pointer">
                    <span>Tampilkan garis tepi</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedElement.borderColor)}
                      onChange={(e) =>
                        updateCoverField(
                          selectedElement.id,
                          'borderColor',
                          e.target.checked ? '#1A1715' : null
                        )
                      }
                      className="w-4 h-4 accent-[#8C1D24]"
                    />
                  </label>

                  {selectedElement.borderColor && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#575048]">
                        Warna garis tepi
                      </span>
                      <input
                        type="color"
                        value={selectedElement.borderColor}
                        onChange={(e) =>
                          updateCoverField(selectedElement.id, 'borderColor', e.target.value)
                        }
                        className="w-8 h-7 rounded cursor-pointer border border-[#D5CEC0] bg-white p-0.5"
                      />
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between text-[12px] mb-1">
                      <span className="font-medium text-[#575048]">Transparansi</span>
                      <span className="font-mono tabular-nums text-[#1A1715]">
                        {Math.round(selectedElement.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={selectedElement.opacity}
                      onChange={(e) =>
                        updateCoverField(selectedElement.id, 'opacity', Number(e.target.value))
                      }
                      className="w-full accent-[#8C1D24]"
                    />
                  </div>
                </div>
              )}

              {/* LAYERS TAB */}
              {inspectorTab === 'layers' && (
                <div className="space-y-3">
                  {pageElements.length === 0 && pageRemovedImages.length === 0 ? (
                    <p className="text-[13px] text-[#7A7267] py-4 text-center">
                      Belum ada perubahan pada halaman {pageIndex + 1}.
                    </p>
                  ) : (
                    <>
                      {pageElements.length > 0 && (
                        <div className="space-y-2">
                          {[...pageElements].reverse().map((el, revIdx) => {
                            const isSel = selectedId === el.id;
                            const isTop = revIdx === 0;
                            const isBottom = revIdx === pageElements.length - 1;
                            return (
                              <div
                                key={el.id}
                                onClick={() => {
                                  setSelectedId(el.id);
                                  setSelectedOriginalImageId(null);
                                }}
                                className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                                  isSel
                                    ? 'border-[#8C1D24] bg-[#FBF1F2]/60'
                                    : 'border-[#E5DFD3] hover:bg-[#FBF9F5]'
                                }`}
                              >
                                <span className="text-[#575048] shrink-0">
                                  {el.kind === 'text' ? (
                                    <Type className="w-4 h-4" />
                                  ) : el.kind === 'image' ? (
                                    <ImagePlus className="w-4 h-4" />
                                  ) : (
                                    <Eraser className="w-4 h-4" />
                                  )}
                                </span>
                                <span className="flex-1 min-w-0 text-[13px] font-medium text-[#1A1715] truncate">
                                  {elementShortLabel(el)}
                                </span>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isTop}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleReorder(el.id, 'up');
                                    }}
                                    title="Majukan lapisan"
                                    className="p-1 text-[#7A7267] hover:text-[#1A1715] disabled:opacity-30"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBottom}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleReorder(el.id, 'down');
                                    }}
                                    title="Mundurkan lapisan"
                                    className="p-1 text-[#7A7267] hover:text-[#1A1715] disabled:opacity-30"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      commitElements((prev) => prev.filter((item) => item.id !== el.id));
                                      if (selectedId === el.id) setSelectedId(null);
                                    }}
                                    title="Hapus"
                                    className="p-1 text-[#B91C1C] hover:bg-[#FEF2F2] rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {pageRemovedImages.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-[#EFECE5]">
                          <p className="text-[11.5px] font-semibold tracking-wide text-[#7A7267]">
                            Gambar asli dihapus ({pageRemovedImages.length})
                          </p>
                          {pageRemovedImages.map((rem) => {
                            const isCoverFallback = !matchedXObjIds.has(rem.id);
                            return (
                              <div
                                key={rem.id}
                                className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-[#E5DFD3] bg-[#FBF9F5]"
                              >
                                <ImageIcon className="w-4 h-4 text-[#7A7267] shrink-0" />
                                <div className="flex-1 min-w-0">
                                  <p className="text-[12.5px] font-medium text-[#1A1715] truncate">
                                    {rem.label}
                                  </p>
                                  <p className="text-[11px] text-[#7A7267]">
                                    {isCoverFallback ? 'Ditutup warna latar' : 'Dihapus dari PDF'}
                                  </p>
                                </div>
                                {isCoverFallback && (
                                  <input
                                    type="color"
                                    value={rem.coverColor}
                                    onChange={(e) => updateRemovedCoverColor(rem.id, e.target.value)}
                                    title="Ubah warna penutup latar"
                                    className="w-6 h-6 rounded border border-[#D5CEC0] bg-white p-0.5 cursor-pointer shrink-0"
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={() => restoreRemovedImage(rem.id)}
                                  className="px-2 py-1 text-[11.5px] font-medium text-[#8C1D24] hover:bg-[#FBF1F2] rounded transition-colors shrink-0"
                                >
                                  Pulihkan
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                  {totalChangeCount > pageElements.length + pageRemovedImages.length && (
                    <p className="text-[12px] text-[#7A7267] pt-2 border-t border-[#EFECE5]">
                      Total perubahan di semua halaman:{' '}
                      <span className="font-mono font-semibold text-[#1A1715]">
                        {totalChangeCount}
                      </span>
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Save & Export Card */}
          <div className="bg-white border border-[#E5DFD3] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-[#575048]">Total perubahan</span>
              <span className="font-mono tabular-nums font-semibold text-[#1A1715]">
                {totalChangeCount} item
              </span>
            </div>

            {saving && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px] text-[#575048]">
                  <span>{progressLabel}</span>
                  <span className="font-mono tabular-nums">{progress}%</span>
                </div>
                <div className="h-1.5 bg-[#E5DFD3] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#8C1D24] transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || totalChangeCount === 0}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              <Download className="w-4 h-4" />
              {saving ? 'Menyimpan PDF…' : 'Simpan & Unduh PDF'}
            </button>

            {totalChangeCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  commitState(() => ({ elements: [], removedImages: [] }));
                  setSelectedId(null);
                  setSelectedOriginalImageId(null);
                  setEditingTextId(null);
                  setReplacedBlockIds({});
                }}
                className="w-full py-2 text-[12.5px] font-medium text-[#7A7267] hover:text-[#B91C1C] transition-colors"
              >
                Bersihkan semua perubahan
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
