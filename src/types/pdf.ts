export type ToolId = 'home' | 'reader' | 'merge' | 'split' | 'edit' | 'sign' | 'convert' | 'compress';

export type EditFontFamily = 'helvetica' | 'times' | 'courier';
export type EditTextAlign = 'left' | 'center' | 'right';

export interface DetectedTextBlock {
  id: string;
  pageIndex: number;
  text: string;
  /** Normalized top-left coordinates (0..1) relative to rendered page viewport */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Estimated font size in PDF points */
  fontSizePt: number;
  isBold: boolean;
  isItalic: boolean;
  fontFamily: EditFontFamily;
  /** Sampled background fill color hex when user converts this block to an edit */
  sampledBg?: string;
}

export interface PdfTextEdit {
  id: string;
  kind: 'text';
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontFamily: EditFontFamily;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  align: EditTextAlign;
  color: string;
  /** Optional solid background color (e.g. '#FFFFFF' when replacing existing PDF text) */
  bgColor: string | null;
  opacity: number; // 0..1
  rotation: number; // degrees clockwise
  /** True when masking an existing detected text line */
  isReplacement?: boolean;
  /** Original rect to cover neatly if user resizes/moves replacement text */
  coverRect?: { x: number; y: number; width: number; height: number; color: string };
}

export interface PdfImageEdit {
  id: string;
  kind: 'image';
  pageIndex: number;
  label: string;
  /** Base processed data URL used in preview & PDF export */
  dataUrl: string;
  /** Original unmodified data URL so user can toggle grayscale/removeBg non-destructively */
  originalDataUrl: string;
  aspectRatio: number; // natural width / height
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number; // 0..1
  rotation: number; // degrees clockwise
  grayscale: boolean;
  removeWhiteBg: boolean;
  lockAspect: boolean;
}

export interface PdfCoverEdit {
  id: string;
  kind: 'cover';
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  fillColor: string;
  borderColor: string | null;
  opacity: number; // 0..1
}

export type PdfEditElement = PdfTextEdit | PdfImageEdit | PdfCoverEdit;

export interface DetectedImageBlock {
  id: string;
  pageIndex: number;
  /** PDF.js internal object name (e.g. 'img_p0_1') */
  objName: string;
  /** PDF.js resolved object ref string (e.g. '5R') when available */
  pdfRef?: string;
  /** How many times this exact image ref is painted on the same page */
  occurrenceCount: number;
  /** True when the image is an inline image operator rather than a named XObject */
  isInline: boolean;
  /** Normalized top-left coordinates (0..1) relative to rendered page viewport */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Natural pixel dimensions reported by PDF.js */
  pixelWidth: number;
  pixelHeight: number;
  /** Normalized area (width * height) for z-layer hit ordering */
  area: number;
  /** Pre-extracted PNG data URL for inline images */
  inlineDataUrl?: string;
}

export interface RemovedPdfImage {
  id: string;
  blockId: string;
  pageIndex: number;
  label: string;
  /** PDF object ref string (e.g. '5R') when true XObject removal is possible */
  pdfRef?: string;
  /** 'xobject' cleanly strips the image resource from the page; 'cover' masks with background fill */
  strategy: 'xobject' | 'cover';
  x: number;
  y: number;
  width: number;
  height: number;
  /** Sampled/chosen fill color used for cover strategy and instant mask fallback */
  coverColor: string;
  /** Linked floating PdfImageEdit id when user detached/edited the original image */
  linkedElementId?: string;
}

export interface LoadedPdf {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  thumbnailUrl?: string;
}

export interface PageThumbnail {
  pageIndex: number; // 0-based original page index
  dataUrl: string;
  width: number;
  height: number;
}

export interface SplitPageItem {
  id: string;
  originalIndex: number; // 0-based
  selected: boolean;
  rotation: number; // 0, 90, 180, 270
  thumbnailUrl: string;
}

export type StampShape = 'rect' | 'rounded' | 'circle';
export type InkBlendMode = 'multiply' | 'normal';

export interface InkProcessSettings {
  removeWhiteBg: boolean;
  /** 0..100 — adaptive flat-field background & shadow cleanup strength */
  cleanup: number;
  /** 0..100 — ink richness/darkness preserving natural pen/stamp gradation */
  intensity: number;
  /** Optional recolor hex (null keeps true original ink colors) */
  tintColor: string | null;
  /** Remove isolated 1-2px scanner dust specks */
  despeckle: boolean;
  /** Smooth jagged pixel edges on scanned strokes */
  smoothEdges: boolean;
  /** Preserve natural pressure/density gradations instead of hard binary mask */
  naturalInk: boolean;
  /** 0..100 — smoothly thickens thin pen/stamp strokes using a soft circular brush */
  thickness?: number;
}

export interface StampConfig {
  text: string;
  subtext: string;
  shape: StampShape;
  color: string;
  opacity: number; // 0.2 - 1
  rotation: number; // -45 to 45 degrees
  /** Add subtle rubber-stamp ink grain for realistic physical feel */
  inkTexture?: boolean;
}

export interface PdfOverlay {
  id: string;
  kind: 'signature' | 'stamp';
  label: string;
  pageIndex: number; // 0-based
  dataUrl: string; // PNG data URL
  // Normalized coordinates relative to rendered page dimensions (0..1)
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number; // degrees
  opacity: number; // 0..1
  syncGroupId?: string;
  /** PDF/CSS blend mode so ink merges naturally into paper and lines underneath */
  blendMode?: InkBlendMode;
  /** Original raw uploaded image data URL for live non-destructive refinement */
  originalDataUrl?: string;
  /** Active ink processing settings for uploaded scanned signatures/stamps */
  inkSettings?: InkProcessSettings;
  /** Source config for generated stamps so ink texture can be toggled live */
  stampConfig?: StampConfig;
}

export interface PageTextMatch {
  pageIndex: number; // 0-based
  snippet: string;
  /** Normalized Y coordinate (0 = top of page, 1 = bottom of page) of the first match */
  anchorYNorm: number;
  matchCount: number;
}

export interface SavedSignature {
  id: string;
  label: string;
  dataUrl: string;
  aspectRatio: number; // width / height
  originalDataUrl?: string;
  inkSettings?: InkProcessSettings;
}

export interface SavedStamp {
  id: string;
  label: string;
  dataUrl: string;
  aspectRatio: number; // width / height
  originalDataUrl?: string;
  inkSettings?: InkProcessSettings;
}

export type ConvertMode =
  | 'pdf-to-image'
  | 'image-to-pdf'
  | 'pdf-to-docx'
  | 'pdf-to-txt'
  | 'pdf-to-html';

export type ImagePageSize = 'fit' | 'a4' | 'letter';
export type ImageOrientation = 'portrait' | 'landscape';

export interface QueuedImage {
  id: string;
  name: string;
  size: number;
  file: File;
  previewUrl: string;
  width: number;
  height: number;
}

export type CompressionPreset = 'light' | 'balanced' | 'maximum' | 'custom';
export type CompressionEngine = 'raster' | 'lossless';

export interface CompressionOptions {
  engine: CompressionEngine;
  preset: CompressionPreset;
  quality: number; // 0.2 - 0.95
  dpi: number; // 72 - 200
  grayscale: boolean;
  stripMetadata: boolean;
  useTargetSize: boolean;
  targetKb: number;
}

export interface CompressionResult {
  bytes: Uint8Array;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  usedQuality: number;
  usedDpi: number;
  usedLosslessFallback: boolean;
  note?: string;
}
