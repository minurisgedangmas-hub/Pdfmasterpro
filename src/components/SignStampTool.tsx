import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Link2,
  PenTool,
  Stamp,
  Trash2,
  Unlink,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  InkBlendMode,
  InkProcessSettings,
  LoadedPdf,
  PdfOverlay,
  SavedSignature,
  SavedStamp,
  StampConfig,
  StampShape,
} from '../types/pdf';
import {
  downloadBytes,
  formatBytes,
  formatIndonesianDate,
  stripExtension,
  uid,
} from '../utils/format';
import {
  applyOverlaysToPdf,
  createPdfProxy,
  destroyPdfProxy,
  generateSamplePdf,
  indexPdfPagesText,
  type IndexedPageLine,
  loadPdfFile,
  loadPdfFromBytes,
  renderSinglePageIntoCanvas,
} from '../utils/pdfEngine';
import {
  DEFAULT_SIGNATURE_INK_SETTINGS,
  DEFAULT_STAMP_INK_SETTINGS,
  SIGNATURE_FONTS,
  SIGNATURE_INK_PRESETS,
  STAMP_COLORS,
  STAMP_INK_PRESETS,
  STAMP_PRESETS,
  type SignatureFontId,
  processImageDataUrl,
  processUploadedSignature,
  processUploadedStamp,
  renderStampToPng,
  renderTypedSignatureToPng,
} from '../utils/stampRenderer';
import { FileDropzone } from './FileDropzone';
import { SignaturePad, type SignaturePadHandle } from './SignaturePad';
import { SyncPagesDialog, type SyncApplyPayload } from './SyncPagesDialog';
import { ToolHeader } from './ToolHeader';

interface SignStampToolProps {
  activePdf: LoadedPdf | null;
  onSetActivePdf: (pdf: LoadedPdf) => void;
  onBackHome: () => void;
  onRegisterCommitHandler?: (fn: (() => Promise<LoadedPdf | null>) | null) => void;
}

const STORAGE_KEY = 'pdf_master_pro_saved_signatures_v1';
const STAMP_STORAGE_KEY = 'pdf_master_pro_saved_stamps_v1';

const INK_COLORS = [
  { name: 'Hitam', value: '#1A1715' },
  { name: 'Biru Pena', value: '#1D4ED8' },
  { name: 'Merah', value: '#B91C1C' },
];

function loadSavedSignatures(): SavedSignature[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function loadSavedStamps(): SavedStamp[] {
  try {
    const raw = window.localStorage.getItem(STAMP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export const SignStampTool: React.FC<SignStampToolProps> = ({
  activePdf,
  onSetActivePdf,
  onBackHome,
  onRegisterCommitHandler,
}) => {
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [viewSize, setViewSize] = useState({ width: 0, height: 0, baseWidth: 595, baseHeight: 842 });
  const [renderingPage, setRenderingPage] = useState(false);

  const [overlays, setOverlays] = useState<PdfOverlay[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'signature' | 'stamp' | 'layers'>('signature');

  // Signature state
  const [sigMode, setSigMode] = useState<'draw' | 'type' | 'upload'>('draw');
  const [inkColor, setInkColor] = useState('#1A1715');
  const [strokeWidth, setStrokeWidth] = useState(2.8);
  const [hasDrawnInk, setHasDrawnInk] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [typedFont, setTypedFont] = useState<SignatureFontId>('dancing');
  const [sigInkSettings, setSigInkSettings] = useState<InkProcessSettings>({
    ...DEFAULT_SIGNATURE_INK_SETTINGS,
  });
  const [saveToLibrary, setSaveToLibrary] = useState(true);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>(loadSavedSignatures);
  const sigPadRef = useRef<SignaturePadHandle>(null);
  const sigUploadRef = useRef<HTMLInputElement>(null);

  // Stamp state
  const [stampMode, setStampMode] = useState<'create' | 'upload'>('create');
  const [stampConfig, setStampConfig] = useState<StampConfig>({
    text: 'DISETUJUI',
    subtext: formatIndonesianDate(),
    shape: 'rect',
    color: '#15803D',
    opacity: 0.88,
    rotation: -12,
    inkTexture: true,
  });
  const [stampInkSettings, setStampInkSettings] = useState<InkProcessSettings>({
    ...DEFAULT_STAMP_INK_SETTINGS,
  });
  const [stampSaveToLibrary, setStampSaveToLibrary] = useState(true);
  const [savedStamps, setSavedStamps] = useState<SavedStamp[]>(loadSavedStamps);
  const stampUploadRef = useRef<HTMLInputElement>(null);
  const [processingInk, setProcessingInk] = useState(false);
  const refineTimerRef = useRef<number | null>(null);
  const refineSeqRef = useRef(0);

  // Multi-page sync & text indexing state
  const [textIndex, setTextIndex] = useState<IndexedPageLine[][] | null>(null);
  const [indexingText, setIndexingText] = useState(false);
  const [syncDialogTargetId, setSyncDialogTargetId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Save/export state
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [resultName, setResultName] = useState('');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const pdfProxyRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  // Drag / Resize tracking (includes sibling original positions for drift-free live sync)
  const interactionRef = useRef<{
    type: 'move' | 'resize';
    id: string;
    syncGroupId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    aspect: number; // in normalized units: (origW / origH)
    siblingOrigMap: Record<string, { x: number; y: number }>;
  } | null>(null);

  // Persist saved signatures & stamps
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(savedSignatures.slice(0, 8)));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedSignatures]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STAMP_STORAGE_KEY, JSON.stringify(savedStamps.slice(0, 8)));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedStamps]);

  // Open PDFDocumentProxy whenever activePdf changes
  useEffect(() => {
    let cancelled = false;
    setOverlays([]);
    setSelectedId(null);
    setPageIndex(0);
    setResultBytes(null);
    setError(null);
    setTextIndex(null);
    setSyncDialogTargetId(null);
    setSyncNotice(null);

    const prevProxy = pdfProxyRef.current;
    pdfProxyRef.current = null;
    if (prevProxy) {
      void destroyPdfProxy(prevProxy);
    }

    if (!activePdf) {
      setViewSize({ width: 0, height: 0, baseWidth: 595, baseHeight: 842 });
      return;
    }

    const init = async () => {
      try {
        const proxy = await createPdfProxy(activePdf.bytes);
        if (cancelled) {
          void destroyPdfProxy(proxy);
          return;
        }
        pdfProxyRef.current = proxy;
        // Trigger render for initial page
        const canvas = canvasRef.current;
        if (canvas) {
          setRenderingPage(true);
          const containerW = stageContainerRef.current?.clientWidth || 720;
          const firstPage = await proxy.getPage(1);
          const base = firstPage.getViewport({ scale: 1 });
          const fitScale = Math.min(1.25, Math.max(0.55, (containerW - 48) / base.width));
          const dims = await renderSinglePageIntoCanvas(proxy, 0, canvas, fitScale * zoom);
          if (!cancelled) {
            setViewSize(dims);
            setRenderingPage(false);
          }
        }

        // Background text indexing for smart multi-page keyword detection
        if (!cancelled && activePdf.pageCount > 1) {
          setIndexingText(true);
          try {
            const idx = await indexPdfPagesText(proxy);
            if (!cancelled) {
              setTextIndex(idx);
            }
          } catch {
            // Non-fatal: manual page selection remains available
          } finally {
            if (!cancelled) setIndexingText(false);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal menampilkan dokumen PDF.');
          setRenderingPage(false);
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePdf]);

  useEffect(() => {
    return () => {
      if (refineTimerRef.current !== null) {
        window.clearTimeout(refineTimerRef.current);
      }
      const proxy = pdfProxyRef.current;
      pdfProxyRef.current = null;
      if (proxy) {
        void destroyPdfProxy(proxy);
      }
    };
  }, []);

  // Keep newly placed stamps/signatures when switching back to Edit or another tool
  const overlaysRef = useRef<PdfOverlay[]>(overlays);
  overlaysRef.current = overlays;
  const resultBytesRef = useRef<Uint8Array | null>(resultBytes);
  resultBytesRef.current = resultBytes;

  useEffect(() => {
    if (!onRegisterCommitHandler) return;
    if (!activePdf || overlays.length === 0) {
      onRegisterCommitHandler(null);
      return;
    }
    const sourcePdf = activePdf;
    onRegisterCommitHandler(async () => {
      const curOverlays = overlaysRef.current;
      if (curOverlays.length === 0) return null;
      const outBytes = resultBytesRef.current
        ? resultBytesRef.current
        : await applyOverlaysToPdf(sourcePdf.bytes, curOverlays);
      return loadPdfFromBytes(outBytes, sourcePdf.name);
    });
  }, [activePdf, overlays.length, onRegisterCommitHandler]);

  useEffect(() => {
    return () => {
      onRegisterCommitHandler?.(null);
    };
  }, [onRegisterCommitHandler]);

  // Re-render page when pageIndex or zoom changes
  useEffect(() => {
    const proxy = pdfProxyRef.current;
    const canvas = canvasRef.current;
    if (!proxy || !canvas || !activePdf) return;
    let cancelled = false;

    const render = async () => {
      setRenderingPage(true);
      try {
        const containerW = stageContainerRef.current?.clientWidth || 720;
        const page = await proxy.getPage(pageIndex + 1);
        const base = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.25, Math.max(0.55, (containerW - 48) / base.width));
        const dims = await renderSinglePageIntoCanvas(proxy, pageIndex, canvas, fitScale * zoom);
        if (!cancelled) {
          setViewSize(dims);
        }
      } catch {
        // Ignore superseded render cancellation
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    };

    void render();
    return () => {
      cancelled = true;
    };
  }, [pageIndex, zoom, activePdf]);

  // Delete selected overlay on Backspace/Delete key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedId) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setOverlays((prev) => prev.filter((o) => o.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId]);

  const stampPreview = useMemo(() => renderStampToPng(stampConfig), [stampConfig]);

  const placeOverlay = useCallback(
    (
      kind: 'signature' | 'stamp',
      label: string,
      dataUrl: string,
      aspectRatio: number,
      targetPages: number[],
      rotation = 0,
      opacity = 1,
      extra?: {
        blendMode?: InkBlendMode;
        originalDataUrl?: string;
        inkSettings?: InkProcessSettings;
        stampConfig?: StampConfig;
      }
    ) => {
      const pageAspect = viewSize.baseWidth / (viewSize.baseHeight || 1);
      const normW = kind === 'stamp' ? (aspectRatio === 1 ? 0.2 : 0.28) : 0.26;
      const normH = (normW * pageAspect) / aspectRatio;
      const clampedW = Math.min(0.6, Math.max(0.08, normW));
      const clampedH = Math.min(0.45, Math.max(0.04, normH));

      // Slightly stagger placement so stacked items remain visible
      const offset = (overlays.filter((o) => o.pageIndex === pageIndex).length % 5) * 0.025;
      const x = Math.min(0.95 - clampedW, 0.34 + offset);
      const y = Math.min(0.95 - clampedH, 0.42 + offset);

      const groupId = targetPages.length > 1 ? uid('sync') : undefined;
      const created: PdfOverlay[] = targetPages.map((pg) => ({
        id: uid('ov'),
        kind,
        label,
        pageIndex: pg,
        dataUrl,
        x,
        y,
        width: clampedW,
        height: clampedH,
        rotation,
        opacity,
        syncGroupId: groupId,
        blendMode: extra?.blendMode ?? 'multiply',
        originalDataUrl: extra?.originalDataUrl,
        inkSettings: extra?.inkSettings ? { ...extra.inkSettings } : undefined,
        stampConfig: extra?.stampConfig ? { ...extra.stampConfig } : undefined,
      }));

      setResultBytes(null);
      setOverlays((prev) => [...prev, ...created]);
      const onCurrent = created.find((c) => c.pageIndex === pageIndex) ?? created[0];
      if (onCurrent) setSelectedId(onCurrent.id);
    },
    [overlays, pageIndex, viewSize.baseHeight, viewSize.baseWidth]
  );

  const handleAddDrawnSignature = () => {
    const graphic = sigPadRef.current?.exportPng();
    if (!graphic) {
      setError('Gambar tanda tangan Anda terlebih dahulu pada kotak yang tersedia.');
      return;
    }
    setError(null);
    if (saveToLibrary) {
      setSavedSignatures((prev) => [
        { id: uid('sig'), label: 'Tanda tangan gambar', dataUrl: graphic.dataUrl, aspectRatio: graphic.aspectRatio },
        ...prev.slice(0, 7),
      ]);
    }
    placeOverlay('signature', 'Tanda tangan', graphic.dataUrl, graphic.aspectRatio, [pageIndex]);
    sigPadRef.current?.clear();
  };

  const handleAddTypedSignature = () => {
    const graphic = renderTypedSignatureToPng(typedName, typedFont, inkColor);
    if (!graphic) {
      setError('Ketik nama untuk membuat tanda tangan.');
      return;
    }
    setError(null);
    if (saveToLibrary) {
      setSavedSignatures((prev) => [
        { id: uid('sig'), label: typedName.trim(), dataUrl: graphic.dataUrl, aspectRatio: graphic.aspectRatio },
        ...prev.slice(0, 7),
      ]);
    }
    placeOverlay('signature', `TTD: ${typedName.trim()}`, graphic.dataUrl, graphic.aspectRatio, [pageIndex]);
  };

  const handleUploadSignature = async (file: File) => {
    setError(null);
    setProcessingInk(true);
    try {
      const { graphic, originalDataUrl, settings } = await processUploadedSignature(
        file,
        sigInkSettings
      );
      const label = stripExtension(file.name) || 'Tanda tangan';
      if (saveToLibrary) {
        setSavedSignatures((prev) => [
          {
            id: uid('sig'),
            label,
            dataUrl: graphic.dataUrl,
            aspectRatio: graphic.aspectRatio,
            originalDataUrl: originalDataUrl.length < 320_000 ? originalDataUrl : undefined,
            inkSettings: settings,
          },
          ...prev.slice(0, 7),
        ]);
      }
      placeOverlay('signature', label, graphic.dataUrl, graphic.aspectRatio, [pageIndex], 0, 0.96, {
        blendMode: 'multiply',
        originalDataUrl,
        inkSettings: settings,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses gambar tanda tangan.');
    } finally {
      setProcessingInk(false);
    }
  };

  const handleUploadStamp = async (file: File) => {
    setError(null);
    setProcessingInk(true);
    try {
      const { graphic, originalDataUrl, settings } = await processUploadedStamp(
        file,
        stampInkSettings
      );
      const label = stripExtension(file.name) || 'Stempel unggahan';
      if (stampSaveToLibrary) {
        setSavedStamps((prev) => [
          {
            id: uid('stmp'),
            label,
            dataUrl: graphic.dataUrl,
            aspectRatio: graphic.aspectRatio,
            originalDataUrl: originalDataUrl.length < 320_000 ? originalDataUrl : undefined,
            inkSettings: settings,
          },
          ...prev.slice(0, 7),
        ]);
      }
      placeOverlay('stamp', label, graphic.dataUrl, graphic.aspectRatio, [pageIndex], 0, 0.9, {
        blendMode: 'multiply',
        originalDataUrl,
        inkSettings: settings,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses gambar stempel.');
    } finally {
      setProcessingInk(false);
    }
  };

  const handleAddStamp = (allPages: boolean) => {
    if (!activePdf) return;
    setError(null);
    const rendered = renderStampToPng(stampConfig);
    const targets = allPages
      ? Array.from({ length: activePdf.pageCount }, (_, i) => i)
      : [pageIndex];
    placeOverlay(
      'stamp',
      stampConfig.text.trim() || 'Stempel',
      rendered.dataUrl,
      rendered.aspectRatio,
      targets,
      stampConfig.rotation,
      stampConfig.opacity,
      {
        blendMode: 'multiply',
        stampConfig: { ...stampConfig },
      }
    );
  };

  const startInteraction = (
    e: React.PointerEvent,
    type: 'move' | 'resize',
    ov: PdfOverlay
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(ov.id);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    const siblingOrigMap: Record<string, { x: number; y: number }> = {};
    if (ov.syncGroupId) {
      for (const item of overlays) {
        if (item.syncGroupId === ov.syncGroupId && item.id !== ov.id) {
          siblingOrigMap[item.id] = { x: item.x, y: item.y };
        }
      }
    }

    interactionRef.current = {
      type,
      id: ov.id,
      syncGroupId: ov.syncGroupId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: ov.x,
      origY: ov.y,
      origW: ov.width,
      origH: ov.height,
      aspect: ov.width / (ov.height || 0.01),
      siblingOrigMap,
    };
  };

  const handleInteractionMove = (e: React.PointerEvent) => {
    const state = interactionRef.current;
    if (!state || viewSize.width <= 0 || viewSize.height <= 0) return;
    const dx = (e.clientX - state.startClientX) / viewSize.width;
    const dy = (e.clientY - state.startClientY) / viewSize.height;

    if (state.type === 'move') {
      const targetNx = Math.max(0, Math.min(1 - state.origW, state.origX + dx));
      const targetNy = Math.max(0, Math.min(1 - state.origH, state.origY + dy));
      const appliedDx = targetNx - state.origX;
      const appliedDy = targetNy - state.origY;

      setOverlays((prev) =>
        prev.map((ov) => {
          if (ov.id === state.id) {
            return { ...ov, x: targetNx, y: targetNy };
          }
          if (state.syncGroupId && ov.syncGroupId === state.syncGroupId) {
            const sibOrig = state.siblingOrigMap[ov.id];
            if (sibOrig) {
              return {
                ...ov,
                x: Math.max(0, Math.min(1 - ov.width, sibOrig.x + appliedDx)),
                y: Math.max(0, Math.min(1 - ov.height, sibOrig.y + appliedDy)),
              };
            }
          }
          return ov;
        })
      );
      return;
    }

    // Resize preserving normalized aspect ratio
    const nextW = Math.max(0.05, Math.min(1 - state.origX, state.origW + dx));
    const nextH = nextW / state.aspect;
    if (state.origY + nextH > 1) return;

    setOverlays((prev) =>
      prev.map((ov) => {
        if (ov.id === state.id) {
          return { ...ov, width: nextW, height: nextH };
        }
        if (state.syncGroupId && ov.syncGroupId === state.syncGroupId) {
          return {
            ...ov,
            x: Math.min(ov.x, 1 - nextW),
            y: Math.min(ov.y, 1 - nextH),
            width: nextW,
            height: nextH,
          };
        }
        return ov;
      })
    );
  };

  const endInteraction = () => {
    if (interactionRef.current) {
      setResultBytes(null);
      interactionRef.current = null;
    }
  };

  const updateSelectedOverlay = (patch: Partial<PdfOverlay>) => {
    if (!selectedId) return;
    setResultBytes(null);
    setOverlays((prev) => {
      const target = prev.find((o) => o.id === selectedId);
      const groupId = target?.syncGroupId;
      return prev.map((o) => {
        if (o.id === selectedId || (groupId && o.syncGroupId === groupId)) {
          return { ...o, ...patch };
        }
        return o;
      });
    });
  };

  const refineSelectedInk = (patch: Partial<InkProcessSettings>) => {
    const target = overlays.find((o) => o.id === selectedId);
    if (!target || !target.originalDataUrl) return;
    const baseSettings =
      target.inkSettings ??
      (target.kind === 'stamp' ? DEFAULT_STAMP_INK_SETTINGS : DEFAULT_SIGNATURE_INK_SETTINGS);
    const nextSettings: InkProcessSettings = { ...baseSettings, ...patch };
    const targetId = target.id;
    const groupId = target.syncGroupId;
    const sourceUrl = target.originalDataUrl;

    // Immediately reflect slider/toggle state in UI
    setResultBytes(null);
    setOverlays((prev) =>
      prev.map((o) =>
        o.id === targetId || (groupId && o.syncGroupId === groupId)
          ? { ...o, inkSettings: nextSettings }
          : o
      )
    );

    if (refineTimerRef.current !== null) {
      window.clearTimeout(refineTimerRef.current);
    }
    const seq = ++refineSeqRef.current;
    refineTimerRef.current = window.setTimeout(() => {
      setProcessingInk(true);
      void processImageDataUrl(sourceUrl, nextSettings)
        .then((graphic) => {
          if (seq !== refineSeqRef.current) return;
          setOverlays((prev) =>
            prev.map((o) =>
              o.id === targetId || (groupId && o.syncGroupId === groupId)
                ? { ...o, dataUrl: graphic.dataUrl, inkSettings: nextSettings }
                : o
            )
          );
        })
        .catch(() => {
          // Keep previous rendered image on transient error
        })
        .finally(() => {
          if (seq === refineSeqRef.current) setProcessingInk(false);
        });
    }, 85);
  };

  const toggleSelectedStampTexture = (inkTexture: boolean) => {
    const target = overlays.find((o) => o.id === selectedId);
    if (!target || !target.stampConfig) return;
    const nextConfig: StampConfig = { ...target.stampConfig, inkTexture };
    const rendered = renderStampToPng(nextConfig);
    updateSelectedOverlay({ dataUrl: rendered.dataUrl, stampConfig: nextConfig });
  };

  const duplicateOverlay = (ov: PdfOverlay) => {
    const copy: PdfOverlay = {
      ...ov,
      id: uid('ov'),
      syncGroupId: undefined,
      x: Math.min(0.95 - ov.width, ov.x + 0.03),
      y: Math.min(0.95 - ov.height, ov.y + 0.03),
    };
    setResultBytes(null);
    setOverlays((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  };

  const removeOverlay = (id: string) => {
    setResultBytes(null);
    setOverlays((prev) => prev.filter((o) => o.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const detachFromSync = (id: string) => {
    setResultBytes(null);
    setOverlays((prev) =>
      prev.map((o) => (o.id === id ? { ...o, syncGroupId: undefined } : o))
    );
  };

  const removeSyncGroup = (groupId: string) => {
    setResultBytes(null);
    setOverlays((prev) => prev.filter((o) => o.syncGroupId !== groupId));
    setSelectedId(null);
  };

  const handleApplySync = (payload: SyncApplyPayload) => {
    const anchorSource = overlays.find((o) => o.id === syncDialogTargetId) ?? selectedOverlay;
    if (!anchorSource) return;

    const sources =
      payload.scope === 'all-on-page'
        ? overlays.filter((o) => o.pageIndex === pageIndex)
        : [anchorSource];

    if (sources.length === 0) return;

    setResultBytes(null);
    setOverlays((prev) => {
      let next = [...prev];

      for (const src of sources) {
        const groupId = payload.liveSync ? src.syncGroupId || uid('sync') : undefined;

        if (groupId) {
          next = next.map((o) => (o.id === src.id ? { ...o, syncGroupId: groupId } : o));
        }

        for (const targetPg of payload.targetPageIndices) {
          let targetY = src.y;
          if (
            payload.pageAnchorYMap &&
            payload.sourceAnchorY !== undefined &&
            payload.pageAnchorYMap[targetPg] !== undefined
          ) {
            const deltaAnchor = payload.pageAnchorYMap[targetPg] - payload.sourceAnchorY;
            targetY = Math.max(0, Math.min(1 - src.height, src.y + deltaAnchor));
          }

          // If this sync group already has an item on targetPg, update it cleanly instead of duplicating
          const existingIdx = groupId
            ? next.findIndex((o) => o.syncGroupId === groupId && o.pageIndex === targetPg)
            : -1;

          if (existingIdx >= 0) {
            next[existingIdx] = {
              ...next[existingIdx],
              x: src.x,
              y: targetY,
              width: src.width,
              height: src.height,
              rotation: src.rotation,
              opacity: src.opacity,
              dataUrl: src.dataUrl,
              label: src.label,
            };
          } else {
            next.push({
              ...src,
              id: uid('ov'),
              pageIndex: targetPg,
              y: targetY,
              syncGroupId: groupId,
            });
          }
        }
      }

      return next;
    });

    setSyncDialogTargetId(null);
    const totalPagesApplied = payload.targetPageIndices.length + 1;
    setSyncNotice(
      payload.liveSync
        ? `${sources.length} elemen disinkronkan di ${totalPagesApplied} halaman. Perubahan posisi atau ukuran akan ikut tersinkron otomatis.`
        : `${sources.length} elemen berhasil diterapkan ke ${payload.targetPageIndices.length} halaman tambahan.`
    );
  };

  const handleSave = async () => {
    if (!activePdf) return;
    if (overlays.length === 0) {
      setError('Tambahkan minimal satu tanda tangan atau stempel sebelum menyimpan.');
      return;
    }
    setError(null);
    setSaving(true);
    setProgress(10);
    setProgressLabel('Menyiapkan dokumen');
    try {
      const out = await applyOverlaysToPdf(activePdf.bytes, overlays, (pct, label) => {
        setProgress(pct);
        if (label) setProgressLabel(label);
      });
      const filename = `${stripExtension(activePdf.name)}_bertanda_tangan.pdf`;
      setResultBytes(out);
      setResultName(filename);
      downloadBytes(out, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan ke PDF.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    try {
      const loaded = await loadPdfFile(file);
      onSetActivePdf(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka PDF.');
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

  const currentPageOverlays = overlays.filter((o) => o.pageIndex === pageIndex);
  const selectedOverlay = overlays.find((o) => o.id === selectedId) ?? null;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8">
      <ToolHeader
        title="Stempel & Tanda Tangan"
        description="Bubuhkan tanda tangan digital atau stempel resmi langsung di halaman PDF. Seret untuk memindahkan dan tarik sudut untuk mengubah ukuran."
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
                ref={replaceInputRef}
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
                onClick={() => replaceInputRef.current?.click()}
                className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                Ganti File
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || overlays.length === 0}
                className="px-4 py-2 text-[13px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
              >
                {saving ? 'Menyimpan...' : `Simpan PDF (${overlays.length})`}
              </button>
            </>
          ) : undefined
        }
      />

      {error && (
        <div role="alert" className="mt-6 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]">
          {error}
        </div>
      )}

      {!activePdf ? (
        <div className="mt-8">
          <FileDropzone
            accept="application/pdf,.pdf"
            title="Pilih berkas PDF untuk ditandatangani atau distempel"
            subtitle="Anda dapat menggambar, mengetik, atau mengunggah tanda tangan serta membuat stempel khusus."
            buttonLabel="Pilih Berkas PDF"
            onFilesSelected={(files) => void handleOpenFile(files)}
            onLoadSample={() => void handleLoadSample()}
          />
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 xl:grid-cols-[1fr_370px] gap-6 items-start">
          {/* Interactive PDF Stage */}
          <div className="bg-[#EAE5DA] border border-[#E5DFD3] rounded-xl overflow-hidden flex flex-col">
            {/* Stage Toolbar */}
            <div className="bg-white border-b border-[#E5DFD3] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  disabled={pageIndex === 0}
                  aria-label="Halaman sebelumnya"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#1A1715] hover:bg-[#EFECE5] disabled:opacity-35 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 text-[13px] font-mono tabular-nums text-[#1A1715]">
                  Halaman {pageIndex + 1} / {activePdf.pageCount}
                </span>
                <button
                  type="button"
                  onClick={() => setPageIndex((p) => Math.min(activePdf.pageCount - 1, p + 1))}
                  disabled={pageIndex >= activePdf.pageCount - 1}
                  aria-label="Halaman berikutnya"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#1A1715] hover:bg-[#EFECE5] disabled:opacity-35 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                {activePdf.name === 'Proposal_Kerja_Sama_Contoh.pdf' && pageIndex !== 2 && (
                  <button
                    type="button"
                    onClick={() => setPageIndex(2)}
                    className="ml-2 text-[12px] font-medium text-[#8C1D24] hover:underline whitespace-nowrap"
                  >
                    Ke lembar TTD (Hal. 3)
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
                  aria-label="Perkecil tampilan"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="w-12 text-center text-[12px] font-mono tabular-nums text-[#575048]">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                  aria-label="Perbesar tampilan"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Canvas Viewport */}
            <div
              ref={stageContainerRef}
              onClick={() => setSelectedId(null)}
              className="relative overflow-auto p-6 sm:p-8 flex justify-center min-h-[560px] max-h-[78vh]"
            >
              <div
                className="relative bg-white paper-sheet shrink-0 select-none"
                style={{
                  width: viewSize.width || 'auto',
                  height: viewSize.height || 'auto',
                }}
              >
                <canvas
                  ref={canvasRef}
                  style={{
                    width: viewSize.width || undefined,
                    height: viewSize.height || undefined,
                  }}
                  className="block"
                />

                {renderingPage && (
                  <div className="absolute inset-0 bg-white/60 flex items-center justify-center pointer-events-none">
                    <span className="text-[13px] font-medium text-[#575048]">Memuat halaman...</span>
                  </div>
                )}

                {/* Placed Overlays — ink layer blends with PDF canvas via mix-blend-multiply; selection chrome stays crisp in a sibling layer */}
                {viewSize.width > 0 &&
                  currentPageOverlays.map((ov) => {
                    const isSelected = ov.id === selectedId;
                    const isMultiply = (ov.blendMode ?? 'multiply') === 'multiply';
                    return (
                      <React.Fragment key={ov.id}>
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(ov.id);
                          }}
                          onPointerDown={(e) => startInteraction(e, 'move', ov)}
                          onPointerMove={handleInteractionMove}
                          onPointerUp={endInteraction}
                          onPointerCancel={endInteraction}
                          style={{
                            left: `${ov.x * 100}%`,
                            top: `${ov.y * 100}%`,
                            width: `${ov.width * 100}%`,
                            height: `${ov.height * 100}%`,
                            transform: `rotate(${ov.rotation}deg)`,
                            opacity: ov.opacity,
                            mixBlendMode: isMultiply ? 'multiply' : 'normal',
                          }}
                          className={`absolute touch-none cursor-move ${
                            !isSelected ? 'hover:ring-1 hover:ring-[#A39A8C]/70' : ''
                          }`}
                        >
                          <img
                            src={ov.dataUrl}
                            alt={ov.label}
                            draggable={false}
                            className="w-full h-full object-contain pointer-events-none"
                          />
                        </div>

                        {isSelected && (
                          <div
                            style={{
                              left: `${ov.x * 100}%`,
                              top: `${ov.y * 100}%`,
                              width: `${ov.width * 100}%`,
                              height: `${ov.height * 100}%`,
                              transform: `rotate(${ov.rotation}deg)`,
                            }}
                            className="absolute pointer-events-none ring-1 ring-[#8C1D24] ring-offset-1"
                          >
                            <div
                              onPointerDown={(e) => e.stopPropagation()}
                              className="pointer-events-auto absolute -top-9 right-0 flex items-center gap-1 bg-[#1A1715] text-white rounded-md p-1 shadow-sm"
                            >
                              {activePdf.pageCount > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSyncDialogTargetId(ov.id);
                                  }}
                                  title="Sinkronkan ke halaman lain"
                                  aria-label="Sinkronkan ke halaman lain"
                                  className={`h-6 px-1.5 inline-flex items-center gap-1 rounded text-[11px] font-medium whitespace-nowrap ${
                                    ov.syncGroupId
                                      ? 'bg-[#8C1D24] text-white'
                                      : 'hover:bg-white/15 text-white'
                                  }`}
                                >
                                  <Link2 className="w-3.5 h-3.5" />
                                  <span>Sinkron</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  duplicateOverlay(ov);
                                }}
                                title="Duplikat"
                                aria-label="Duplikat elemen"
                                className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-white/15"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeOverlay(ov.id);
                                }}
                                title="Hapus"
                                aria-label="Hapus elemen"
                                className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-[#8C1D24]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div
                              onPointerDown={(e) => startInteraction(e, 'resize', ov)}
                              onPointerMove={handleInteractionMove}
                              onPointerUp={endInteraction}
                              onPointerCancel={endInteraction}
                              title="Tarik untuk mengubah ukuran"
                              aria-label="Ubah ukuran elemen"
                              className="pointer-events-auto absolute -right-2 -bottom-2 w-4 h-4 rounded-sm bg-white border-2 border-[#8C1D24] cursor-nwse-resize touch-none"
                            />
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
              </div>
            </div>
          </div>

          {/* Right Inspector Panel */}
          <aside className="xl:sticky xl:top-[84px] bg-white border border-[#E5DFD3] rounded-xl overflow-hidden">
            {/* Segmented Mode Tabs */}
            <div className="p-2 border-b border-[#E5DFD3] bg-[#FBF9F5] grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => setInspectorTab('signature')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 text-[12px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  inspectorTab === 'signature'
                    ? 'bg-white text-[#1A1715] shadow-xs'
                    : 'text-[#575048] hover:text-[#1A1715]'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                Tanda Tangan
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('stamp')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 text-[12px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  inspectorTab === 'stamp'
                    ? 'bg-white text-[#1A1715] shadow-xs'
                    : 'text-[#575048] hover:text-[#1A1715]'
                }`}
              >
                <Stamp className="w-3.5 h-3.5" />
                Stempel
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('layers')}
                className={`py-2 text-[12px] font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  inspectorTab === 'layers'
                    ? 'bg-white text-[#1A1715] shadow-xs'
                    : 'text-[#575048] hover:text-[#1A1715]'
                }`}
              >
                Elemen ({overlays.length})
              </button>
            </div>

            <div className="p-5 space-y-5 max-h-[calc(100vh-200px)] overflow-y-auto">
              {/* SIGNATURE TAB */}
              {inspectorTab === 'signature' && (
                <div className="space-y-4">
                  <div className="flex border-b border-[#E5DFD3]">
                    {(
                      [
                        { id: 'draw', label: 'Gambar' },
                        { id: 'type', label: 'Ketik' },
                        { id: 'upload', label: 'Unggah' },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setSigMode(sub.id)}
                        className={`flex-1 py-2 text-[13px] font-medium border-b-2 transition-colors ${
                          sigMode === sub.id
                            ? 'border-[#8C1D24] text-[#1A1715]'
                            : 'border-transparent text-[#7A7267] hover:text-[#1A1715]'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  {sigMode === 'draw' && (
                    <div className="space-y-3.5">
                      <SignaturePad
                        ref={sigPadRef}
                        color={inkColor}
                        strokeWidth={strokeWidth}
                        onChange={setHasDrawnInk}
                      />

                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] text-[#7A7267]">Tinta</span>
                          {INK_COLORS.map((c) => (
                            <button
                              key={c.value}
                              type="button"
                              onClick={() => setInkColor(c.value)}
                              aria-label={`Warna tinta ${c.name}`}
                              title={c.name}
                              className={`w-6 h-6 rounded-full border-2 transition-transform ${
                                inkColor === c.value ? 'border-[#8C1D24] scale-110' : 'border-transparent'
                              }`}
                              style={{ backgroundColor: c.value }}
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-2 flex-1 max-w-[140px]">
                          <span className="text-[12px] text-[#7A7267]">Tebal</span>
                          <input
                            type="range"
                            min={1.4}
                            max={5}
                            step={0.2}
                            value={strokeWidth}
                            onChange={(e) => setStrokeWidth(Number(e.target.value))}
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleAddDrawnSignature}
                        disabled={!hasDrawnInk}
                        className="w-full py-2.5 px-4 text-[13px] font-semibold text-white bg-[#1A1715] hover:bg-[#1E293B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors"
                      >
                        Tambahkan ke Halaman
                      </button>
                    </div>
                  )}

                  {sigMode === 'type' && (
                    <div className="space-y-3.5">
                      <div>
                        <label htmlFor="typed-sig" className="block text-[12px] font-medium text-[#575048] mb-1">
                          Nama lengkap
                        </label>
                        <input
                          id="typed-sig"
                          type="text"
                          value={typedName}
                          onChange={(e) => setTypedName(e.target.value)}
                          placeholder="Contoh: Budi Santoso"
                          className="w-full px-3 py-2 text-[14px] text-[#1A1715] border border-[#D5CEC0] rounded-lg focus:border-[#8C1D24]"
                        />
                      </div>

                      <div className="space-y-2">
                        {SIGNATURE_FONTS.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setTypedFont(f.id)}
                            className={`w-full px-4 py-3 rounded-lg border text-left transition-colors ${
                              typedFont === f.id
                                ? 'border-[#8C1D24] bg-[#FBF1F2]/50'
                                : 'border-[#E5DFD3] hover:bg-[#F6F3EC]'
                            }`}
                          >
                            <span
                              className={`block text-[28px] leading-tight truncate ${f.className}`}
                              style={{ color: inkColor }}
                            >
                              {typedName.trim() || 'Budi Santoso'}
                            </span>
                            <span className="block text-[11px] text-[#7A7267] mt-0.5">{f.label}</span>
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[12px] text-[#7A7267]">Tinta</span>
                        {INK_COLORS.map((c) => (
                          <button
                            key={c.value}
                            type="button"
                            onClick={() => setInkColor(c.value)}
                            aria-label={`Warna tinta ${c.name}`}
                            className={`w-6 h-6 rounded-full border-2 ${
                              inkColor === c.value ? 'border-[#8C1D24]' : 'border-transparent'
                            }`}
                            style={{ backgroundColor: c.value }}
                          />
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={handleAddTypedSignature}
                        disabled={!typedName.trim()}
                        className="w-full py-2.5 px-4 text-[13px] font-semibold text-white bg-[#1A1715] hover:bg-[#1E293B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors"
                      >
                        Tambahkan ke Halaman
                      </button>
                    </div>
                  )}

                  {sigMode === 'upload' && (
                    <div className="space-y-3.5">
                      <input
                        ref={sigUploadRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadSignature(file);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => sigUploadRef.current?.click()}
                        disabled={processingInk}
                        className="w-full py-6 px-4 rounded-lg border border-dashed border-[#D5CEC0] hover:border-[#A39A8C] hover:bg-[#FBF9F5] disabled:opacity-60 text-center transition-colors"
                      >
                        <Upload className="w-5 h-5 mx-auto text-[#575048] mb-2" />
                        <p className="text-[13px] font-medium text-[#1A1715]">
                          {processingInk ? 'Membersihkan scan...' : 'Pilih foto / scan tanda tangan'}
                        </p>
                        <p className="text-[12px] text-[#7A7267] mt-0.5">
                          Bayangan kertas &amp; halo putih otomatis dihapus agar menyatu asli
                        </p>
                      </button>

                      <div>
                        <p className="text-[12px] font-medium text-[#575048] mb-1.5">Gaya tinta</p>
                        <div className="flex flex-wrap gap-1.5">
                          {SIGNATURE_INK_PRESETS.map((preset) => {
                            const active = sigInkSettings.tintColor === preset.value;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  setSigInkSettings((p) => ({ ...p, tintColor: preset.value }))
                                }
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md border transition-colors ${
                                  active
                                    ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                                    : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                                }`}
                              >
                                {preset.value && (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: preset.value }}
                                  />
                                )}
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <div className="flex justify-between text-[11.5px] text-[#575048] mb-1">
                            <span>Bersih latar</span>
                            <span className="font-mono tabular-nums">{sigInkSettings.cleanup}%</span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={90}
                            value={sigInkSettings.cleanup}
                            onChange={(e) =>
                              setSigInkSettings((p) => ({ ...p, cleanup: Number(e.target.value) }))
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-[11.5px] text-[#575048] mb-1">
                            <span>Pekat tinta</span>
                            <span className="font-mono tabular-nums">{sigInkSettings.intensity}%</span>
                          </div>
                          <input
                            type="range"
                            min={15}
                            max={95}
                            value={sigInkSettings.intensity}
                            onChange={(e) =>
                              setSigInkSettings((p) => ({ ...p, intensity: Number(e.target.value) }))
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-[11.5px] text-[#575048] mb-1">
                          <span>Tebal goresan</span>
                          <span className="font-mono tabular-nums">
                            {(sigInkSettings.thickness ?? 0) === 0
                              ? 'Asli'
                              : `+${sigInkSettings.thickness}%`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={sigInkSettings.thickness ?? 0}
                          onChange={(e) =>
                            setSigInkSettings((p) => ({ ...p, thickness: Number(e.target.value) }))
                          }
                          className="studio-slider w-full"
                        />
                      </div>

                      <div className="space-y-1.5 pt-0.5">
                        <label className="flex items-start gap-2 text-[12px] text-[#1A1715]">
                          <input
                            type="checkbox"
                            checked={sigInkSettings.removeWhiteBg}
                            onChange={(e) =>
                              setSigInkSettings((p) => ({ ...p, removeWhiteBg: e.target.checked }))
                            }
                            className="mt-0.5 accent-[#8C1D24]"
                          />
                          <span>Hapus latar kertas &amp; bayangan secara adaptif</span>
                        </label>
                        <label className="flex items-start gap-2 text-[12px] text-[#575048]">
                          <input
                            type="checkbox"
                            checked={sigInkSettings.despeckle}
                            onChange={(e) =>
                              setSigInkSettings((p) => ({ ...p, despeckle: e.target.checked }))
                            }
                            className="mt-0.5 accent-[#8C1D24]"
                          />
                          <span>Hapus bintik debu &amp; haluskan tepi goresan</span>
                        </label>
                      </div>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-[12px] text-[#7A7267] pt-1">
                    <input
                      type="checkbox"
                      checked={saveToLibrary}
                      onChange={(e) => setSaveToLibrary(e.target.checked)}
                      className="accent-[#8C1D24]"
                    />
                    Simpan ke koleksi perangkat ini
                  </label>

                  {/* Saved Signatures Tray */}
                  {savedSignatures.length > 0 && (
                    <div className="pt-4 border-t border-[#EFECE5] space-y-2.5">
                      <p className="text-[12px] font-semibold text-[#1A1715]">Tanda tangan tersimpan</p>
                      <div className="grid grid-cols-2 gap-2">
                        {savedSignatures.map((sig) => (
                          <div
                            key={sig.id}
                            className="group relative rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] bg-white p-2"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                placeOverlay(
                                  'signature',
                                  sig.label,
                                  sig.dataUrl,
                                  sig.aspectRatio,
                                  [pageIndex],
                                  0,
                                  0.96,
                                  {
                                    blendMode: 'multiply',
                                    originalDataUrl: sig.originalDataUrl,
                                    inkSettings: sig.inkSettings,
                                  }
                                )
                              }
                              className="w-full h-12 flex items-center justify-center"
                              title={`Gunakan ${sig.label}`}
                            >
                              <img
                                src={sig.dataUrl}
                                alt={sig.label}
                                className="max-w-full max-h-full object-contain"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setSavedSignatures((prev) => prev.filter((s) => s.id !== sig.id))
                              }
                              aria-label="Hapus dari koleksi"
                              className="absolute top-1 right-1 w-5 h-5 rounded bg-white/90 text-[#7A7267] hover:text-[#B91C1C] opacity-0 group-hover:opacity-100 inline-flex items-center justify-center transition-opacity"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STAMP TAB */}
              {inspectorTab === 'stamp' && (
                <div className="space-y-4">
                  <div className="flex border-b border-[#E5DFD3]">
                    {(
                      [
                        { id: 'create', label: 'Buat Stempel' },
                        { id: 'upload', label: 'Unggah Stempel' },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setStampMode(sub.id)}
                        className={`flex-1 py-2 text-[13px] font-medium border-b-2 transition-colors ${
                          stampMode === sub.id
                            ? 'border-[#8C1D24] text-[#1A1715]'
                            : 'border-transparent text-[#7A7267] hover:text-[#1A1715]'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  {stampMode === 'create' ? (
                    <>
                      {/* Live preview on warm paper surface so Multiply blend feels authentic */}
                      <div className="h-[124px] rounded-lg border border-[#E5DFD3] bg-[#FBF9F5] flex items-center justify-center p-4 overflow-hidden">
                        <img
                          src={stampPreview.dataUrl}
                          alt="Pratinjau stempel"
                          style={{
                            transform: `rotate(${stampConfig.rotation}deg)`,
                            opacity: stampConfig.opacity,
                            mixBlendMode: 'multiply',
                          }}
                          className="max-h-full max-w-full object-contain transition-transform duration-150"
                        />
                      </div>

                      {/* Presets */}
                      <div>
                        <p className="text-[12px] font-medium text-[#575048] mb-1.5">Pilih cepat</p>
                        <div className="grid grid-cols-3 gap-1.5">
                          {STAMP_PRESETS.map((preset) => (
                            <button
                              key={preset.text}
                              type="button"
                              onClick={() =>
                                setStampConfig((prev) => ({
                                  ...prev,
                                  text: preset.text,
                                  color: preset.color,
                                }))
                              }
                              className={`py-1.5 px-2 text-[11px] font-semibold rounded-md border transition-colors truncate ${
                                stampConfig.text.toUpperCase() === preset.text
                                  ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                                  : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        <div>
                          <label htmlFor="stamp-text" className="block text-[12px] font-medium text-[#575048] mb-1">
                            Teks utama
                          </label>
                          <input
                            id="stamp-text"
                            type="text"
                            maxLength={24}
                            value={stampConfig.text}
                            onChange={(e) => setStampConfig((p) => ({ ...p, text: e.target.value }))}
                            className="w-full px-3 py-1.5 text-[13px] border border-[#D5CEC0] rounded-lg"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label htmlFor="stamp-sub" className="text-[12px] font-medium text-[#575048]">
                              Teks bawah / tanggal (opsional)
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setStampConfig((p) => ({ ...p, subtext: formatIndonesianDate() }))
                              }
                              className="text-[11px] font-medium text-[#8C1D24] hover:underline"
                            >
                              Hari ini
                            </button>
                          </div>
                          <input
                            id="stamp-sub"
                            type="text"
                            maxLength={28}
                            value={stampConfig.subtext}
                            onChange={(e) => setStampConfig((p) => ({ ...p, subtext: e.target.value }))}
                            placeholder="Contoh: 26 Des 2026"
                            className="w-full px-3 py-1.5 text-[13px] border border-[#D5CEC0] rounded-lg"
                          />
                        </div>
                      </div>

                      {/* Shape & Color */}
                      <div className="space-y-3">
                        <div>
                          <p className="text-[12px] font-medium text-[#575048] mb-1.5">Bentuk</p>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: 'rect', label: 'Kotak' },
                                { id: 'rounded', label: 'Membulat' },
                                { id: 'circle', label: 'Lingkaran' },
                              ] as Array<{ id: StampShape; label: string }>
                            ).map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setStampConfig((p) => ({ ...p, shape: s.id }))}
                                className={`py-1.5 text-[12px] font-medium rounded-md border transition-colors ${
                                  stampConfig.shape === s.id
                                    ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                                    : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                                }`}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between">
                          <span className="text-[12px] font-medium text-[#575048]">Warna tinta</span>
                          <div className="flex items-center gap-1.5">
                            {STAMP_COLORS.map((c) => (
                              <button
                                key={c.value}
                                type="button"
                                onClick={() => setStampConfig((p) => ({ ...p, color: c.value }))}
                                aria-label={c.name}
                                title={c.name}
                                className={`w-6 h-6 rounded-full border-2 ${
                                  stampConfig.color === c.value ? 'border-[#1A1715] scale-110' : 'border-transparent'
                                }`}
                                style={{ backgroundColor: c.value }}
                              />
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="flex justify-between text-[12px] text-[#575048] mb-1">
                              <span>Kemiringan</span>
                              <span className="font-mono tabular-nums">{stampConfig.rotation}°</span>
                            </div>
                            <input
                              type="range"
                              min={-35}
                              max={35}
                              value={stampConfig.rotation}
                              onChange={(e) =>
                                setStampConfig((p) => ({ ...p, rotation: Number(e.target.value) }))
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                          <div>
                            <div className="flex justify-between text-[12px] text-[#575048] mb-1">
                              <span>Opasitas</span>
                              <span className="font-mono tabular-nums">{Math.round(stampConfig.opacity * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0.3}
                              max={1}
                              step={0.05}
                              value={stampConfig.opacity}
                              onChange={(e) =>
                                setStampConfig((p) => ({ ...p, opacity: Number(e.target.value) }))
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                        </div>
                        <label className="flex items-center gap-2 text-[12px] text-[#1A1715]">
                          <input
                            type="checkbox"
                            checked={stampConfig.inkTexture !== false}
                            onChange={(e) =>
                              setStampConfig((p) => ({ ...p, inkTexture: e.target.checked }))
                            }
                            className="accent-[#8C1D24]"
                          />
                          <span>Efek tekstur tinta stempel asli (tidak kaku)</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleAddStamp(false)}
                          className="w-full py-2.5 px-4 text-[13px] font-semibold text-white bg-[#1A1715] hover:bg-[#1E293B] rounded-lg transition-colors"
                        >
                          Tambahkan ke Halaman {pageIndex + 1}
                        </button>
                        {activePdf.pageCount > 1 && (
                          <button
                            type="button"
                            onClick={() => handleAddStamp(true)}
                            className="w-full py-2 px-4 text-[12px] font-medium text-[#575048] border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors"
                          >
                            Terapkan ke Semua {activePdf.pageCount} Halaman
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="space-y-3.5">
                      <input
                        ref={stampUploadRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadStamp(file);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => stampUploadRef.current?.click()}
                        disabled={processingInk}
                        className="w-full py-6 px-4 rounded-lg border border-dashed border-[#D5CEC0] hover:border-[#A39A8C] hover:bg-[#FBF9F5] disabled:opacity-60 text-center transition-colors"
                      >
                        <Upload className="w-5 h-5 mx-auto text-[#575048] mb-2" />
                        <p className="text-[13px] font-medium text-[#1A1715]">
                          {processingInk ? 'Membersihkan scan...' : 'Pilih foto / scan stempel'}
                        </p>
                        <p className="text-[12px] text-[#7A7267] mt-0.5">
                          Otomatis hilangkan bayangan &amp; menyatu dengan tulisan di bawahnya
                        </p>
                      </button>

                      <div>
                        <p className="text-[12px] font-medium text-[#575048] mb-1.5">Warna tinta stempel</p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {STAMP_INK_PRESETS.map((preset) => {
                            const active = stampInkSettings.tintColor === preset.value;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  setStampInkSettings((p) => ({ ...p, tintColor: preset.value }))
                                }
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md border transition-colors ${
                                  active
                                    ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                                    : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                                }`}
                              >
                                {preset.value && (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: preset.value }}
                                  />
                                )}
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <div className="flex justify-between text-[11.5px] text-[#575048] mb-1">
                            <span>Bersih latar</span>
                            <span className="font-mono tabular-nums">{stampInkSettings.cleanup}%</span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={90}
                            value={stampInkSettings.cleanup}
                            onChange={(e) =>
                              setStampInkSettings((p) => ({ ...p, cleanup: Number(e.target.value) }))
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-[11.5px] text-[#575048] mb-1">
                            <span>Pekat tinta</span>
                            <span className="font-mono tabular-nums">{stampInkSettings.intensity}%</span>
                          </div>
                          <input
                            type="range"
                            min={15}
                            max={95}
                            value={stampInkSettings.intensity}
                            onChange={(e) =>
                              setStampInkSettings((p) => ({ ...p, intensity: Number(e.target.value) }))
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-[11.5px] text-[#575048] mb-1">
                          <span>Tebal goresan</span>
                          <span className="font-mono tabular-nums">
                            {(stampInkSettings.thickness ?? 0) === 0
                              ? 'Asli'
                              : `+${stampInkSettings.thickness}%`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={stampInkSettings.thickness ?? 0}
                          onChange={(e) =>
                            setStampInkSettings((p) => ({ ...p, thickness: Number(e.target.value) }))
                          }
                          className="studio-slider w-full"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="flex items-start gap-2 text-[12px] text-[#1A1715]">
                          <input
                            type="checkbox"
                            checked={stampInkSettings.removeWhiteBg}
                            onChange={(e) =>
                              setStampInkSettings((p) => ({ ...p, removeWhiteBg: e.target.checked }))
                            }
                            className="mt-0.5 accent-[#8C1D24]"
                          />
                          <span>Hapus latar kertas &amp; bayangan secara adaptif</span>
                        </label>
                        <label className="flex items-start gap-2 text-[12px] text-[#575048]">
                          <input
                            type="checkbox"
                            checked={stampInkSettings.despeckle}
                            onChange={(e) =>
                              setStampInkSettings((p) => ({ ...p, despeckle: e.target.checked }))
                            }
                            className="mt-0.5 accent-[#8C1D24]"
                          />
                          <span>Hapus bintik debu &amp; haluskan tepi stempel</span>
                        </label>
                      </div>

                      <label className="flex items-center gap-2 text-[12px] text-[#7A7267]">
                        <input
                          type="checkbox"
                          checked={stampSaveToLibrary}
                          onChange={(e) => setStampSaveToLibrary(e.target.checked)}
                          className="accent-[#8C1D24]"
                        />
                        Simpan ke koleksi stempel perangkat ini
                      </label>

                      {savedStamps.length > 0 && (
                        <div className="pt-3 border-t border-[#EFECE5] space-y-2.5">
                          <p className="text-[12px] font-semibold text-[#1A1715]">Stempel tersimpan</p>
                          <div className="grid grid-cols-2 gap-2">
                            {savedStamps.map((stmp) => (
                              <div
                                key={stmp.id}
                                className="group relative rounded-lg border border-[#E5DFD3] hover:border-[#A39A8C] bg-[#FBF9F5] p-2"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    placeOverlay(
                                      'stamp',
                                      stmp.label,
                                      stmp.dataUrl,
                                      stmp.aspectRatio,
                                      [pageIndex],
                                      0,
                                      0.9,
                                      {
                                        blendMode: 'multiply',
                                        originalDataUrl: stmp.originalDataUrl,
                                        inkSettings: stmp.inkSettings,
                                      }
                                    )
                                  }
                                  className="w-full h-14 flex items-center justify-center"
                                  title={`Gunakan ${stmp.label}`}
                                >
                                  <img
                                    src={stmp.dataUrl}
                                    alt={stmp.label}
                                    className="max-w-full max-h-full object-contain mix-blend-multiply"
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSavedStamps((prev) => prev.filter((s) => s.id !== stmp.id))
                                  }
                                  aria-label="Hapus stempel dari koleksi"
                                  className="absolute top-1 right-1 w-5 h-5 rounded bg-white/90 text-[#7A7267] hover:text-[#B91C1C] opacity-0 group-hover:opacity-100 inline-flex items-center justify-center transition-opacity"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* LAYERS TAB */}
              {inspectorTab === 'layers' && (
                <div className="space-y-3">
                  {activePdf.pageCount > 1 && currentPageOverlays.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSyncDialogTargetId(currentPageOverlays[0].id)}
                      className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-[12.5px] font-semibold text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] border border-[#E5DFD3] rounded-lg transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5 text-[#8C1D24]" />
                      Sinkronkan {currentPageOverlays.length} Elemen Hal. {pageIndex + 1} ke Halaman Lain
                    </button>
                  )}

                  {overlays.length === 0 ? (
                    <p className="text-[13px] text-[#7A7267] py-8 text-center">
                      Belum ada tanda tangan atau stempel yang diletakkan di dokumen.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#EFECE5] border border-[#E5DFD3] rounded-lg overflow-hidden">
                      {overlays.map((ov) => (
                        <li
                          key={ov.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 text-[13px] ${
                            ov.id === selectedId ? 'bg-[#FBF1F2]' : 'bg-white hover:bg-[#FBF9F5]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPageIndex(ov.pageIndex);
                              setSelectedId(ov.id);
                            }}
                            className="flex-1 min-w-0 text-left"
                          >
                            <p className="font-medium text-[#1A1715] truncate flex items-center gap-1.5">
                              <span className="truncate">{ov.label}</span>
                              {ov.syncGroupId && (
                                <Link2 className="w-3 h-3 text-[#8C1D24] shrink-0" aria-label="Tersinkron" />
                              )}
                            </p>
                            <p className="text-[11px] text-[#7A7267] font-mono tabular-nums">
                              {ov.kind === 'stamp' ? 'Stempel' : 'Tanda tangan'} · Hal. {ov.pageIndex + 1}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeOverlay(ov.id)}
                            aria-label={`Hapus ${ov.label}`}
                            className="w-7 h-7 inline-flex items-center justify-center rounded text-[#7A7267] hover:text-[#B91C1C] hover:bg-[#FEF2F2]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Active selected element fine-tuning & multi-page sync */}
              {selectedOverlay && (
                <div className="pt-4 border-t border-[#E5DFD3] space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[12px] font-semibold text-[#1A1715] truncate pr-2">
                      Atur: {selectedOverlay.label}
                    </p>
                    <button
                      type="button"
                      onClick={() => removeOverlay(selectedOverlay.id)}
                      className="text-[12px] text-[#B91C1C] hover:underline shrink-0"
                    >
                      Hapus
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[11px] text-[#7A7267] mb-1">
                        <span>Putar</span>
                        <span className="font-mono tabular-nums">{selectedOverlay.rotation}°</span>
                      </div>
                      <input
                        type="range"
                        min={-45}
                        max={45}
                        value={selectedOverlay.rotation}
                        onChange={(e) => updateSelectedOverlay({ rotation: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-[#7A7267] mb-1">
                        <span>Opasitas</span>
                        <span className="font-mono tabular-nums">{Math.round(selectedOverlay.opacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={selectedOverlay.opacity}
                        onChange={(e) => updateSelectedOverlay({ opacity: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>

                  {/* Blend mode toggle: Multiply makes ink merge into lines & paper like a real pen/stamp */}
                  <div>
                    <p className="text-[11px] text-[#7A7267] mb-1.5">Penyatuan dengan kertas</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'multiply', label: 'Menyatu (Asli)' },
                          { id: 'normal', label: 'Normal' },
                        ] as Array<{ id: InkBlendMode; label: string }>
                      ).map((m) => {
                        const active = (selectedOverlay.blendMode ?? 'multiply') === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => updateSelectedOverlay({ blendMode: m.id })}
                            className={`py-1.5 px-2 text-[11.5px] font-medium rounded-md border transition-colors ${
                              active
                                ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                                : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                            }`}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Live texture toggle for generated stamps */}
                  {selectedOverlay.stampConfig && (
                    <label className="flex items-center gap-2 text-[12px] text-[#1A1715]">
                      <input
                        type="checkbox"
                        checked={selectedOverlay.stampConfig.inkTexture !== false}
                        onChange={(e) => toggleSelectedStampTexture(e.target.checked)}
                        className="accent-[#8C1D24]"
                      />
                      <span>Efek tekstur tinta stempel asli</span>
                    </label>
                  )}

                  {/* Live non-destructive scan refinement for uploaded signature/stamp */}
                  {selectedOverlay.originalDataUrl && (() => {
                    const activeInk =
                      selectedOverlay.inkSettings ??
                      (selectedOverlay.kind === 'stamp'
                        ? DEFAULT_STAMP_INK_SETTINGS
                        : DEFAULT_SIGNATURE_INK_SETTINGS);
                    const presets =
                      selectedOverlay.kind === 'stamp'
                        ? STAMP_INK_PRESETS
                        : SIGNATURE_INK_PRESETS;
                    return (
                      <div className="p-3 rounded-lg bg-[#FBF9F5] border border-[#E5DFD3] space-y-2.5">
                        <div className="flex items-center justify-between">
                          <p className="text-[11.5px] font-semibold text-[#1A1715]">
                            Sempurnakan hasil scan
                          </p>
                          {processingInk && (
                            <span className="text-[10.5px] text-[#8C1D24]">Memproses...</span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <div className="flex justify-between text-[11px] text-[#575048] mb-1">
                              <span>Bersih latar</span>
                              <span className="font-mono tabular-nums">{activeInk.cleanup}%</span>
                            </div>
                            <input
                              type="range"
                              min={10}
                              max={90}
                              value={activeInk.cleanup}
                              onChange={(e) =>
                                refineSelectedInk({ cleanup: Number(e.target.value) })
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                          <div>
                            <div className="flex justify-between text-[11px] text-[#575048] mb-1">
                              <span>Pekat tinta</span>
                              <span className="font-mono tabular-nums">{activeInk.intensity}%</span>
                            </div>
                            <input
                              type="range"
                              min={15}
                              max={95}
                              value={activeInk.intensity}
                              onChange={(e) =>
                                refineSelectedInk({ intensity: Number(e.target.value) })
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] text-[#575048] mb-1">
                            <span>Tebal goresan</span>
                            <span className="font-mono tabular-nums">
                              {(activeInk.thickness ?? 0) === 0
                                ? 'Asli'
                                : `+${activeInk.thickness}%`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={activeInk.thickness ?? 0}
                            onChange={(e) =>
                              refineSelectedInk({ thickness: Number(e.target.value) })
                            }
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {presets.map((preset) => {
                            const active = activeInk.tintColor === preset.value;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => refineSelectedInk({ tintColor: preset.value })}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors ${
                                  active
                                    ? 'border-[#8C1D24] bg-white text-[#1A1715]'
                                    : 'border-[#E5DFD3] text-[#575048] hover:bg-white'
                                }`}
                              >
                                {preset.value && (
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: preset.value }}
                                  />
                                )}
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          <label className="flex items-center gap-1.5 text-[11.5px] text-[#575048]">
                            <input
                              type="checkbox"
                              checked={activeInk.removeWhiteBg}
                              onChange={(e) =>
                                refineSelectedInk({ removeWhiteBg: e.target.checked })
                              }
                              className="accent-[#8C1D24]"
                            />
                            <span>Hapus latar</span>
                          </label>
                          <label className="flex items-center gap-1.5 text-[11.5px] text-[#575048]">
                            <input
                              type="checkbox"
                              checked={activeInk.despeckle}
                              onChange={(e) =>
                                refineSelectedInk({ despeckle: e.target.checked })
                              }
                              className="accent-[#8C1D24]"
                            />
                            <span>Hapus debu</span>
                          </label>
                          <label className="flex items-center gap-1.5 text-[11.5px] text-[#575048]">
                            <input
                              type="checkbox"
                              checked={activeInk.smoothEdges}
                              onChange={(e) =>
                                refineSelectedInk({ smoothEdges: e.target.checked })
                              }
                              className="accent-[#8C1D24]"
                            />
                            <span>Haluskan tepi</span>
                          </label>
                        </div>
                      </div>
                    );
                  })()}

                  {activePdf.pageCount > 1 && (
                    <div className="pt-2 space-y-2">
                      {selectedOverlay.syncGroupId ? (
                        <div className="p-3 rounded-lg bg-[#FBF9F5] border border-[#E5DFD3] space-y-2">
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="font-medium text-[#1A1715] inline-flex items-center gap-1.5">
                              <Link2 className="w-3.5 h-3.5 text-[#8C1D24]" />
                              Sinkron otomatis (
                              {
                                overlays.filter(
                                  (o) => o.syncGroupId === selectedOverlay.syncGroupId
                                ).length
                              }{' '}
                              hal.)
                            </span>
                            <button
                              type="button"
                              onClick={() => detachFromSync(selectedOverlay.id)}
                              className="inline-flex items-center gap-1 text-[11px] text-[#7A7267] hover:text-[#1A1715]"
                            >
                              <Unlink className="w-3 h-3" />
                              Lepas hal. ini
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSyncDialogTargetId(selectedOverlay.id)}
                              className="py-1.5 px-2 text-[11.5px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-md"
                            >
                              Tambah halaman
                            </button>
                            <button
                              type="button"
                              onClick={() => removeSyncGroup(selectedOverlay.syncGroupId!)}
                              className="py-1.5 px-2 text-[11.5px] font-medium text-[#B91C1C] bg-white border border-[#E5DFD3] hover:bg-[#FEF2F2] rounded-md"
                            >
                              Hapus semua grup
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSyncDialogTargetId(selectedOverlay.id)}
                          className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-[12.5px] font-semibold text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] border border-[#E5DFD3] rounded-lg transition-colors"
                        >
                          <Link2 className="w-3.5 h-3.5 text-[#8C1D24]" />
                          Sinkronkan ke Halaman Lain
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {syncNotice && (
                <div className="px-3.5 py-2.5 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-[12px] text-[#166534] flex items-start justify-between gap-2">
                  <span>{syncNotice}</span>
                  <button
                    type="button"
                    onClick={() => setSyncNotice(null)}
                    className="text-[11px] font-semibold underline shrink-0"
                  >
                    Tutup
                  </button>
                </div>
              )}

              {/* Export feedback */}
              {saving && (
                <div className="pt-3 border-t border-[#E5DFD3] space-y-1.5">
                  <div className="flex justify-between text-[12px] text-[#575048]">
                    <span className="truncate">{progressLabel}</span>
                    <span className="font-mono tabular-nums">{progress}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                    <div className="h-full bg-[#8C1D24]" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              )}

              {resultBytes && !saving && (
                <div className="pt-4 border-t border-[#E5DFD3] space-y-2.5">
                  <div className="flex items-start gap-2 text-[13px] text-[#15803D]">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-medium">Dokumen tersimpan</p>
                      <p className="text-[12px] text-[#575048] truncate">
                        {resultName} · {formatBytes(resultBytes.byteLength)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadBytes(resultBytes, resultName)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    Unduh Ulang
                  </button>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {activePdf && syncDialogTargetId && (
        <SyncPagesDialog
          open={Boolean(syncDialogTargetId)}
          onClose={() => setSyncDialogTargetId(null)}
          pageCount={activePdf.pageCount}
          currentPageIndex={pageIndex}
          sourceOverlay={
            overlays.find((o) => o.id === syncDialogTargetId) ?? currentPageOverlays[0]
          }
          currentPageOverlays={currentPageOverlays}
          pdfProxy={pdfProxyRef.current}
          textIndex={textIndex}
          indexingText={indexingText}
          onApply={handleApplySync}
        />
      )}
    </div>
  );
};
