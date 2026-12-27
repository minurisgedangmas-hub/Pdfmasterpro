export type ToolId = 'home' | 'merge' | 'split' | 'edit' | 'sign' | 'convert' | 'compress';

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

export interface StampConfig {
  text: string;
  subtext: string;
  shape: StampShape;
  color: string;
  opacity: number; // 0.2 - 1
  rotation: number; // -45 to 45 degrees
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
}

export interface SavedStamp {
  id: string;
  label: string;
  dataUrl: string;
  aspectRatio: number; // width / height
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
