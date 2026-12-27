import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { BlendMode, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream, StandardFonts, degrees, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import { Document, HeadingLevel, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import type {
  CompressionOptions,
  CompressionResult,
  DetectedImageBlock,
  DetectedTextBlock,
  EditFontFamily,
  ImageOrientation,
  ImagePageSize,
  LoadedPdf,
  PageTextMatch,
  PageThumbnail,
  PdfEditElement,
  PdfOverlay,
  QueuedImage,
  RemovedPdfImage,
  SplitPageItem,
} from '../types/pdf';
import { cloneBytes, stripExtension, uid } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ProgressCallback = (percent: number, label?: string) => void;

const loadingTasks = new WeakMap<pdfjsLib.PDFDocumentProxy, pdfjsLib.PDFDocumentLoadingTask>();

async function openPdfJsDocument(bytes: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy> {
  const loadingTask = pdfjsLib.getDocument({
    data: cloneBytes(bytes),
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  loadingTasks.set(doc, loadingTask);
  return doc;
}

export async function destroyPdfProxy(doc: pdfjsLib.PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  const task = loadingTasks.get(doc);
  loadingTasks.delete(doc);
  if (task && !task.destroyed) {
    await task.destroy();
  } else {
    await doc.cleanup();
  }
}

export async function renderPdfPageToCanvas(
  bytes: Uint8Array,
  pageIndex: number,
  scale = 1.25
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const pdf = await openPdfJsDocument(bytes);
  try {
    const page = await pdf.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const renderTask = page.render({ canvas, viewport });
    await renderTask.promise;
    return { canvas, width: canvas.width, height: canvas.height };
  } finally {
    await destroyPdfProxy(pdf);
  }
}

export async function renderSinglePageIntoCanvas(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  scale: number,
  extraRotation = 0
): Promise<{ width: number; height: number; baseWidth: number; baseHeight: number }> {
  const page = await pdf.getPage(pageIndex + 1);
  const rotation = (page.rotate + extraRotation + 360) % 360;
  const baseViewport = page.getViewport({ scale: 1, rotation });
  const viewport = page.getViewport({ scale, rotation });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
  canvas.height = Math.max(1, Math.floor(viewport.height * dpr));

  const renderViewport = page.getViewport({ scale: scale * dpr, rotation });
  const renderTask = page.render({ canvas, viewport: renderViewport });
  await renderTask.promise;

  return {
    width: viewport.width,
    height: viewport.height,
    baseWidth: baseViewport.width,
    baseHeight: baseViewport.height,
  };
}

export interface ReaderOutlineItem {
  id: string;
  title: string;
  pageIndex: number | null;
  children: ReaderOutlineItem[];
}

export interface ReaderTextSpan {
  str: string;
  /** Normalized top-left coordinates (0..1) relative to rendered viewport */
  left: number;
  top: number;
  width: number;
  height: number;
  fontSizeNorm: number; // fraction of viewport height
  angleDeg: number;
}

/**
 * Resolves a PDF document's embedded bookmark/outline tree into 0-based page indices.
 */
export async function extractPdfOutline(
  pdf: pdfjsLib.PDFDocumentProxy
): Promise<ReaderOutlineItem[]> {
  try {
    const raw = await pdf.getOutline();
    if (!raw || raw.length === 0) return [];

    const resolvePage = async (dest: unknown): Promise<number | null> => {
      try {
        let resolved: unknown = dest;
        if (typeof dest === 'string') {
          resolved = await pdf.getDestination(dest);
        }
        if (Array.isArray(resolved) && resolved.length > 0 && resolved[0]) {
          const ref = resolved[0] as Parameters<typeof pdf.getPageIndex>[0];
          const idx = await pdf.getPageIndex(ref);
          return typeof idx === 'number' && idx >= 0 ? idx : null;
        }
      } catch {
        return null;
      }
      return null;
    };

    const walk = async (
      nodes: Awaited<ReturnType<typeof pdf.getOutline>>,
      prefix: string
    ): Promise<ReaderOutlineItem[]> => {
      if (!nodes) return [];
      const out: ReaderOutlineItem[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const pageIndex = node.dest ? await resolvePage(node.dest) : null;
        const children = node.items && node.items.length > 0
          ? await walk(node.items, `${prefix}_${i}`)
          : [];
        out.push({
          id: `${prefix}_${i}`,
          title: (node.title || 'Bagian').trim(),
          pageIndex,
          children,
        });
      }
      return out;
    };

    return await walk(raw, 'out');
  } catch {
    return [];
  }
}

/**
 * Extracts normalized selectable text spans for a PDF page so users can select,
 * copy, and highlight search matches cleanly inside the PDF Reader.
 */
export async function extractPageTextLayer(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  extraRotation = 0
): Promise<ReaderTextSpan[]> {
  const page = await pdf.getPage(pageIndex + 1);
  const rotation = (page.rotate + extraRotation + 360) % 360;
  const viewport = page.getViewport({ scale: 1, rotation });
  const vw = viewport.width || 1;
  const vh = viewport.height || 1;
  const content = await page.getTextContent();
  const spans: ReaderTextSpan[] = [];

  for (const item of content.items) {
    if (!('str' in item) || !item.str) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    const angleDeg = (Math.atan2(tx[1], tx[0]) * 180) / Math.PI;
    const itemW = Math.max(0.5, item.width);
    const itemH = Math.max(fontHeight, item.height || fontHeight || 8);

    const left = tx[4] / vw;
    const top = (tx[5] - itemH * 0.85) / vh;
    const width = itemW / vw;
    const height = (itemH * 1.1) / vh;

    if (width <= 0 || height <= 0) continue;
    spans.push({
      str: item.str,
      left,
      top,
      width,
      height,
      fontSizeNorm: Math.max(0.004, fontHeight / vh),
      angleDeg,
    });
  }

  return spans;
}

export async function createPdfProxy(bytes: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy> {
  return openPdfJsDocument(bytes);
}

export async function loadPdfFromBytes(bytes: Uint8Array, name: string): Promise<LoadedPdf> {
  const safeBytes = cloneBytes(bytes);
  let pageCount = 0;
  let thumbnailUrl: string | undefined;

  const pdf = await openPdfJsDocument(safeBytes);
  try {
    pageCount = pdf.numPages;
    if (pageCount > 0) {
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 0.45 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      await page.render({ canvas, viewport }).promise;
      thumbnailUrl = canvas.toDataURL('image/jpeg', 0.78);
    }
  } finally {
    await destroyPdfProxy(pdf);
  }

  return {
    id: uid('pdf'),
    name,
    size: safeBytes.byteLength,
    pageCount,
    bytes: safeBytes,
    thumbnailUrl,
  };
}

export async function loadPdfFile(file: File): Promise<LoadedPdf> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  try {
    return await loadPdfFromBytes(bytes, file.name);
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/password/i.test(message)) {
      throw new Error(`Berkas "${file.name}" dilindungi kata sandi dan tidak dapat dibuka.`);
    }
    throw new Error(`Berkas "${file.name}" bukan PDF yang valid atau rusak.`);
  }
}

export async function renderAllThumbnails(
  bytes: Uint8Array,
  targetWidth = 260,
  onProgress?: ProgressCallback
): Promise<PageThumbnail[]> {
  const pdf = await openPdfJsDocument(bytes);
  const results: PageThumbnail[] = [];
  try {
    const total = pdf.numPages;
    for (let i = 0; i < total; i++) {
      const page = await pdf.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1, targetWidth / base.width);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      await page.render({ canvas, viewport }).promise;
      results.push({
        pageIndex: i,
        dataUrl: canvas.toDataURL('image/jpeg', 0.8),
        width: base.width,
        height: base.height,
      });
      onProgress?.(Math.round(((i + 1) / total) * 100), `Memuat halaman ${i + 1} dari ${total}`);
    }
    return results;
  } finally {
    await destroyPdfProxy(pdf);
  }
}

/**
 * Generates a realistic 3-page Indonesian business PDF so users can immediately
 * test every tool without needing a local file.
 */
export async function generateSamplePdf(variant: 'invoice' | 'appendix' = 'invoice'): Promise<LoadedPdf> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const line = rgb(0.86, 0.88, 0.91);
  const brand = rgb(0.78, 0.12, 0.17);
  const softBg = rgb(0.96, 0.97, 0.98);

  if (variant === 'appendix') {
    const page = doc.addPage([595.28, 841.89]);
    page.drawRectangle({ x: 0, y: 780, width: 595.28, height: 61.89, color: rgb(0.08, 0.11, 0.18) });
    page.drawText('LAMPIRAN A — SPESIFIKASI TEKNIS', {
      x: 48,
      y: 804,
      size: 14,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    page.drawText('PT Nusantara Karya Digital', { x: 48, y: 738, size: 11, font: fontBold, color: ink });
    page.drawText('Dokumen pendukung untuk pengujian penggabungan dan pemotongan PDF.', {
      x: 48,
      y: 720,
      size: 10,
      font: fontRegular,
      color: muted,
    });
    const rows = [
      ['Kode Proyek', 'NKD-2026-084'],
      ['Lingkup Pekerjaan', 'Desain Sistem & Pengarsipan Dokumen'],
      ['Durasi Pelaksanaan', '60 Hari Kerja'],
      ['Penanggung Jawab', 'Raka Pratama (Manajer Proyek)'],
      ['Status', 'Menunggu Penandatanganan'],
    ];
    let y = 668;
    for (const [k, v] of rows) {
      page.drawRectangle({ x: 48, y: y - 10, width: 499, height: 32, color: softBg });
      page.drawText(k, { x: 62, y: y + 2, size: 10, font: fontBold, color: ink });
      page.drawText(v, { x: 240, y: y + 2, size: 10, font: fontRegular, color: muted });
      y -= 40;
    }
    const bytes = await doc.save();
    return loadPdfFromBytes(bytes, 'Lampiran_Teknis_NKD.pdf');
  }

  // Page 1: Cover / Letter
  const p1 = doc.addPage([595.28, 841.89]);
  p1.drawRectangle({ x: 48, y: 778, width: 44, height: 6, color: brand });
  p1.drawText('PT NUSANTARA KARYA DIGITAL', { x: 48, y: 752, size: 11, font: fontBold, color: brand });
  p1.drawText('Jl. Jenderal Sudirman Kav. 52, Jakarta Selatan 12190', {
    x: 48,
    y: 736,
    size: 9,
    font: fontRegular,
    color: muted,
  });

  p1.drawText('Berita Acara & Ringkasan', { x: 48, y: 650, size: 28, font: fontBold, color: ink });
  p1.drawText('Penawaran Kerja Sama', { x: 48, y: 616, size: 28, font: fontBold, color: ink });

  p1.drawLine({ start: { x: 48, y: 586 }, end: { x: 547, y: 586 }, thickness: 1, color: line });

  p1.drawText('Nomor Dokumen : 042/NKD-PKS/XII/2026', { x: 48, y: 556, size: 10.5, font: fontBold, color: ink });
  p1.drawText('Tanggal       : 26 Desember 2026', { x: 48, y: 538, size: 10.5, font: fontRegular, color: muted });
  p1.drawText('Kepada Yth.   : Direksi PT Sinar Maju Bersama', { x: 48, y: 520, size: 10.5, font: fontRegular, color: muted });

  const introLines = [
    'Dengan hormat,',
    '',
    'Bersama surat ini kami sampaikan ringkasan proposal kerja sama serta rincian biaya',
    'untuk modernisasi alur kerja dokumen internal di lingkungan PT Sinar Maju Bersama.',
    'Seluruh tahapan implementasi dirancang agar mudah diadopsi oleh tim operasional',
    'tanpa mengganggu aktivitas bisnis harian.',
    '',
    'Ruang lingkup utama dalam penawaran ini meliputi:',
    '  1. Audit alur dokumen dan standarisasi format arsip digital.',
    '  2. Penyusunan template persetujuan, stempel resmi, dan tanda tangan elektronik.',
    '  3. Pelatihan singkat bagi staf administrasi dan tim manajemen.',
    '  4. Pendampingan teknis selama 30 hari setelah serah terima.',
  ];
  let ly = 468;
  for (const text of introLines) {
    if (text) {
      p1.drawText(text, { x: 48, y: ly, size: 10.5, font: fontRegular, color: ink });
    }
    ly -= 19;
  }

  p1.drawLine({ start: { x: 48, y: 76 }, end: { x: 547, y: 76 }, thickness: 0.75, color: line });
  p1.drawText('Halaman 1 dari 4  -  Dokumen Contoh', { x: 48, y: 58, size: 8.5, font: fontRegular, color: muted });

  // Page 2: Invoice Table
  const p2 = doc.addPage([595.28, 841.89]);
  p2.drawText('RINCIAN BIAYA & JADWAL', { x: 48, y: 778, size: 16, font: fontBold, color: ink });
  p2.drawText('Referensi: 042/NKD-PKS/XII/2026', { x: 48, y: 758, size: 9.5, font: fontRegular, color: muted });

  // Table header
  p2.drawRectangle({ x: 48, y: 700, width: 499, height: 28, color: ink });
  p2.drawText('No', { x: 60, y: 710, size: 9.5, font: fontBold, color: rgb(1, 1, 1) });
  p2.drawText('Uraian Pekerjaan', { x: 96, y: 710, size: 9.5, font: fontBold, color: rgb(1, 1, 1) });
  p2.drawText('Durasi', { x: 356, y: 710, size: 9.5, font: fontBold, color: rgb(1, 1, 1) });
  p2.drawText('Biaya (IDR)', { x: 448, y: 710, size: 9.5, font: fontBold, color: rgb(1, 1, 1) });

  const items = [
    ['01', 'Audit Alur Dokumen & Arsitektur Arsip', '2 Minggu', '12.500.000'],
    ['02', 'Penyusunan Template & Stempel Resmi', '1 Minggu', '6.000.000'],
    ['03', 'Integrasi & Pengujian Internal', '3 Minggu', '18.500.000'],
    ['04', 'Pelatihan Staf & Dokumentasi Panduan', '1 Minggu', '5.000.000'],
    ['05', 'Pendampingan Pasca Peluncuran', '4 Minggu', '4.000.000'],
  ];

  let ty = 670;
  items.forEach((row, idx) => {
    if (idx % 2 === 1) {
      p2.drawRectangle({ x: 48, y: ty - 8, width: 499, height: 28, color: softBg });
    }
    p2.drawText(row[0], { x: 60, y: ty + 2, size: 9.5, font: fontRegular, color: muted });
    p2.drawText(row[1], { x: 96, y: ty + 2, size: 9.5, font: fontRegular, color: ink });
    p2.drawText(row[2], { x: 356, y: ty + 2, size: 9.5, font: fontRegular, color: muted });
    p2.drawText(row[3], { x: 448, y: ty + 2, size: 9.5, font: fontBold, color: ink });
    p2.drawLine({ start: { x: 48, y: ty - 8 }, end: { x: 547, y: ty - 8 }, thickness: 0.5, color: line });
    ty -= 30;
  });

  p2.drawRectangle({ x: 320, y: 472, width: 227, height: 34, color: rgb(0.99, 0.95, 0.95) });
  p2.drawText('TOTAL PENAWARAN', { x: 334, y: 485, size: 10, font: fontBold, color: brand });
  p2.drawText('Rp 46.000.000', { x: 454, y: 485, size: 10.5, font: fontBold, color: ink });

  p2.drawText('Catatan Pembayaran:', { x: 48, y: 420, size: 10, font: fontBold, color: ink });
  p2.drawText('- Termin I sebesar 40% dibayarkan setelah dokumen ini ditandatangani.', {
    x: 48,
    y: 400,
    size: 9.5,
    font: fontRegular,
    color: muted,
  });
  p2.drawText('- Termin II sebesar 60% dibayarkan setelah berita acara serah terima.', {
    x: 48,
    y: 382,
    size: 9.5,
    font: fontRegular,
    color: muted,
  });

  p2.drawLine({ start: { x: 48, y: 76 }, end: { x: 547, y: 76 }, thickness: 0.75, color: line });
  p2.drawText('Halaman 2 dari 4  -  Dokumen Contoh', { x: 48, y: 58, size: 8.5, font: fontRegular, color: muted });

  // Page 3: Approval & Signature Block
  const p3 = doc.addPage([595.28, 841.89]);
  p3.drawText('LEMBAR PERSETUJUAN', { x: 48, y: 778, size: 16, font: fontBold, color: ink });
  p3.drawLine({ start: { x: 48, y: 762 }, end: { x: 547, y: 762 }, thickness: 1, color: line });

  p3.drawText(
    'Dengan menandatangani lembar ini, kedua belah pihak menyatakan telah membaca,',
    { x: 48, y: 720, size: 10.5, font: fontRegular, color: ink }
  );
  p3.drawText(
    'memahami, dan menyetujui seluruh ruang lingkup pekerjaan serta rincian biaya.',
    { x: 48, y: 702, size: 10.5, font: fontRegular, color: ink }
  );

  // Two clean signature boxes
  p3.drawRectangle({ x: 48, y: 490, width: 226, height: 150, borderColor: line, borderWidth: 1 });
  p3.drawText('Pihak Pertama', { x: 66, y: 616, size: 10, font: fontBold, color: ink });
  p3.drawText('PT Nusantara Karya Digital', { x: 66, y: 600, size: 9, font: fontRegular, color: muted });
  p3.drawLine({ start: { x: 66, y: 526 }, end: { x: 256, y: 526 }, thickness: 0.75, color: muted });
  p3.drawText('Budi Santoso — Direktur', { x: 66, y: 508, size: 9, font: fontRegular, color: ink });

  p3.drawRectangle({ x: 321, y: 490, width: 226, height: 150, borderColor: line, borderWidth: 1 });
  p3.drawText('Pihak Kedua', { x: 339, y: 616, size: 10, font: fontBold, color: ink });
  p3.drawText('PT Sinar Maju Bersama', { x: 339, y: 600, size: 9, font: fontRegular, color: muted });
  p3.drawLine({ start: { x: 339, y: 526 }, end: { x: 529, y: 526 }, thickness: 0.75, color: muted });
  p3.drawText('Sari Wijaya — Komisaris', { x: 339, y: 508, size: 9, font: fontRegular, color: ink });

  // Stamp placeholder frame
  p3.drawRectangle({ x: 196, y: 318, width: 204, height: 112, borderColor: line, borderWidth: 1, color: softBg });
  p3.drawText('Area Stempel Resmi', { x: 248, y: 370, size: 9.5, font: fontRegular, color: muted });

  p3.drawLine({ start: { x: 48, y: 76 }, end: { x: 547, y: 76 }, thickness: 0.75, color: line });
  p3.drawText('Halaman 3 dari 4  -  Dokumen Contoh', { x: 48, y: 58, size: 8.5, font: fontRegular, color: muted });

  // Page 4: Handover Sheet (also needs stamp + signature)
  const p4 = doc.addPage([595.28, 841.89]);
  p4.drawText('BERITA ACARA SERAH TERIMA', { x: 48, y: 778, size: 16, font: fontBold, color: ink });
  p4.drawLine({ start: { x: 48, y: 762 }, end: { x: 547, y: 762 }, thickness: 1, color: line });

  p4.drawText(
    'Lembar pengesahan serah terima hasil pekerjaan tahap pertama sesuai perjanjian.',
    { x: 48, y: 720, size: 10.5, font: fontRegular, color: ink }
  );
  p4.drawText(
    'Seluruh berkas telah diperiksa dan dinyatakan lengkap oleh kedua belah pihak.',
    { x: 48, y: 702, size: 10.5, font: fontRegular, color: ink }
  );

  p4.drawRectangle({ x: 48, y: 420, width: 226, height: 150, borderColor: line, borderWidth: 1 });
  p4.drawText('Pihak Pertama', { x: 66, y: 546, size: 10, font: fontBold, color: ink });
  p4.drawText('PT Nusantara Karya Digital', { x: 66, y: 530, size: 9, font: fontRegular, color: muted });
  p4.drawLine({ start: { x: 66, y: 456 }, end: { x: 256, y: 456 }, thickness: 0.75, color: muted });
  p4.drawText('Budi Santoso — Direktur', { x: 66, y: 438, size: 9, font: fontRegular, color: ink });

  p4.drawRectangle({ x: 321, y: 420, width: 226, height: 150, borderColor: line, borderWidth: 1 });
  p4.drawText('Pihak Kedua', { x: 339, y: 546, size: 10, font: fontBold, color: ink });
  p4.drawText('PT Sinar Maju Bersama', { x: 339, y: 530, size: 9, font: fontRegular, color: muted });
  p4.drawLine({ start: { x: 339, y: 456 }, end: { x: 529, y: 456 }, thickness: 0.75, color: muted });
  p4.drawText('Sari Wijaya — Komisaris', { x: 339, y: 438, size: 9, font: fontRegular, color: ink });

  p4.drawRectangle({ x: 196, y: 248, width: 204, height: 112, borderColor: line, borderWidth: 1, color: softBg });
  p4.drawText('Area Stempel Resmi', { x: 248, y: 300, size: 9.5, font: fontRegular, color: muted });

  p4.drawLine({ start: { x: 48, y: 76 }, end: { x: 547, y: 76 }, thickness: 0.75, color: line });
  p4.drawText('Halaman 4 dari 4  -  Dokumen Contoh', { x: 48, y: 58, size: 8.5, font: fontRegular, color: muted });

  doc.setTitle('Penawaran Kerja Sama PT Nusantara Karya Digital');
  doc.setAuthor('PT Nusantara Karya Digital');
  const bytes = await doc.save();
  return loadPdfFromBytes(bytes, 'Proposal_Kerja_Sama_Contoh.pdf');
}

/**
 * Merges multiple PDF files in the provided order.
 */
export async function mergePdfs(
  items: LoadedPdf[],
  onProgress?: ProgressCallback
): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  const total = items.length;

  for (let i = 0; i < total; i++) {
    const item = items[i];
    const src = await PDFDocument.load(cloneBytes(item.bytes), { ignoreEncryption: true });
    const indices = src.getPageIndices();
    const copied = await merged.copyPages(src, indices);
    for (const page of copied) {
      merged.addPage(page);
    }
    onProgress?.(Math.round(((i + 1) / total) * 90), `Menggabungkan ${item.name}`);
  }

  onProgress?.(96, 'Menyusun berkas akhir');
  const out = await merged.save({ useObjectStreams: true });
  onProgress?.(100, 'Selesai');
  return out;
}

/**
 * Extracts selected pages (with custom order & rotation) into a single PDF
 * or splits each selected page into its own PDF inside a ZIP archive.
 */
export async function exportSplitPdf(
  bytes: Uint8Array,
  selectedPages: SplitPageItem[],
  mode: 'single' | 'zip',
  baseName: string,
  onProgress?: ProgressCallback
): Promise<{ blob: Blob; filename: string; pdfBytes?: Uint8Array }> {
  const src = await PDFDocument.load(cloneBytes(bytes), { ignoreEncryption: true });
  const cleanBase = stripExtension(baseName);

  if (mode === 'single') {
    const outDoc = await PDFDocument.create();
    for (let i = 0; i < selectedPages.length; i++) {
      const item = selectedPages[i];
      const [copied] = await outDoc.copyPages(src, [item.originalIndex]);
      if (item.rotation !== 0) {
        const current = copied.getRotation().angle;
        copied.setRotation(degrees((current + item.rotation) % 360));
      }
      outDoc.addPage(copied);
      onProgress?.(Math.round(((i + 1) / selectedPages.length) * 90), `Memproses halaman ${item.originalIndex + 1}`);
    }
    const outBytes = await outDoc.save({ useObjectStreams: true });
    onProgress?.(100, 'Selesai');
    const copy = cloneBytes(outBytes);
    return {
      blob: new Blob([copy], { type: 'application/pdf' }),
      filename: `${cleanBase}_terpotong.pdf`,
      pdfBytes: outBytes,
    };
  }

  // Split every selected page into its own PDF inside a ZIP
  const zip = new JSZip();
  for (let i = 0; i < selectedPages.length; i++) {
    const item = selectedPages[i];
    const single = await PDFDocument.create();
    const [copied] = await single.copyPages(src, [item.originalIndex]);
    if (item.rotation !== 0) {
      const current = copied.getRotation().angle;
      copied.setRotation(degrees((current + item.rotation) % 360));
    }
    single.addPage(copied);
    const outBytes = await single.save({ useObjectStreams: true });
    const num = String(item.originalIndex + 1).padStart(2, '0');
    zip.file(`${cleanBase}_halaman_${num}.pdf`, outBytes);
    onProgress?.(Math.round(((i + 1) / selectedPages.length) * 85), `Memisahkan halaman ${item.originalIndex + 1}`);
  }

  onProgress?.(94, 'Mengemas arsip ZIP');
  const blob = await zip.generateAsync({ type: 'blob' });
  onProgress?.(100, 'Selesai');
  return {
    blob,
    filename: `${cleanBase}_terpisah.zip`,
  };
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Applies signature and stamp PNG overlays onto the PDF at exact normalized coordinates,
 * rotating cleanly around each overlay's center point.
 */
export async function applyOverlaysToPdf(
  bytes: Uint8Array,
  overlays: PdfOverlay[],
  onProgress?: ProgressCallback
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(cloneBytes(bytes), { ignoreEncryption: true });
  const pages = doc.getPages();
  const embedCache = new Map<string, Awaited<ReturnType<typeof doc.embedPng>>>();

  for (let i = 0; i < overlays.length; i++) {
    const ov = overlays[i];
    const page = pages[ov.pageIndex];
    if (!page) continue;

    let embedded = embedCache.get(ov.dataUrl);
    if (!embedded) {
      embedded = await doc.embedPng(dataUrlToUint8Array(ov.dataUrl));
      embedCache.set(ov.dataUrl, embedded);
    }

    const { width: pageW, height: pageH } = page.getSize();
    const w = ov.width * pageW;
    const h = ov.height * pageH;

    // Center in PDF bottom-left coordinate space
    const cx = (ov.x + ov.width / 2) * pageW;
    const cy = pageH - (ov.y + ov.height / 2) * pageH;

    // CSS rotation is clockwise; pdf-lib rotation is counter-clockwise
    const ccwDeg = -ov.rotation;
    const rad = (ccwDeg * Math.PI) / 180;
    const dx = (w / 2) * Math.cos(rad) - (h / 2) * Math.sin(rad);
    const dy = (w / 2) * Math.sin(rad) + (h / 2) * Math.cos(rad);

    page.drawImage(embedded, {
      x: cx - dx,
      y: cy - dy,
      width: w,
      height: h,
      rotate: degrees(ccwDeg),
      opacity: ov.opacity,
      blendMode: ov.blendMode === 'normal' ? BlendMode.Normal : BlendMode.Multiply,
    });

    onProgress?.(Math.round(((i + 1) / overlays.length) * 90), `Menerapkan elemen ${i + 1} dari ${overlays.length}`);
  }

  onProgress?.(96, 'Menyimpan dokumen PDF');
  const out = await doc.save({ useObjectStreams: true });
  onProgress?.(100, 'Selesai');
  return out;
}

/**
 * Converts PDF pages to PNG or JPG images (single file if 1 page, ZIP if multiple).
 */
export async function convertPdfToImages(
  bytes: Uint8Array,
  options: {
    format: 'png' | 'jpeg';
    dpi: number;
    quality: number; // 0.5 - 1 (jpeg)
    pageIndices: number[]; // 0-based
    baseName: string;
  },
  onProgress?: ProgressCallback
): Promise<{ blob: Blob; filename: string; count: number }> {
  const pdf = await openPdfJsDocument(bytes);
  const scale = options.dpi / 72;
  const mime = options.format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = options.format === 'png' ? 'png' : 'jpg';
  const cleanBase = stripExtension(options.baseName);

  try {
    const targets = options.pageIndices.length > 0
      ? options.pageIndices
      : Array.from({ length: pdf.numPages }, (_, i) => i);

    const renderPageBlob = async (pageIdx: number): Promise<Blob> => {
      const page = await pdf.getPage(pageIdx + 1);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      if (options.format === 'jpeg') {
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await page.render({ canvas, viewport }).promise;
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal merender gambar halaman.'))),
          mime,
          options.format === 'jpeg' ? options.quality : undefined
        );
      });
    };

    if (targets.length === 1) {
      onProgress?.(40, `Merender halaman ${targets[0] + 1}`);
      const blob = await renderPageBlob(targets[0]);
      onProgress?.(100, 'Selesai');
      return {
        blob,
        filename: `${cleanBase}_halaman_${String(targets[0] + 1).padStart(2, '0')}.${ext}`,
        count: 1,
      };
    }

    const zip = new JSZip();
    for (let i = 0; i < targets.length; i++) {
      const idx = targets[i];
      const blob = await renderPageBlob(idx);
      zip.file(`${cleanBase}_halaman_${String(idx + 1).padStart(2, '0')}.${ext}`, blob);
      onProgress?.(Math.round(((i + 1) / targets.length) * 88), `Merender halaman ${idx + 1}`);
    }
    onProgress?.(95, 'Mengemas arsip ZIP');
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    onProgress?.(100, 'Selesai');
    return {
      blob: zipBlob,
      filename: `${cleanBase}_gambar_${ext}.zip`,
      count: targets.length,
    };
  } finally {
    await destroyPdfProxy(pdf);
  }
}

async function fileToNormalizedImage(
  file: File
): Promise<{ bytes: Uint8Array; isPng: boolean; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Gambar "${file.name}" tidak dapat dibaca.`));
    };
    img.onload = async () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        // Convert directly for standard JPEG/PNG, or transcode WebP/BMP/GIF via canvas
        if (file.type === 'image/jpeg' || file.type === 'image/jpg') {
          const buf = await file.arrayBuffer();
          resolve({ bytes: new Uint8Array(buf), isPng: false, width: w, height: h });
        } else if (file.type === 'image/png') {
          const buf = await file.arrayBuffer();
          resolve({ bytes: new Uint8Array(buf), isPng: true, width: w, height: h });
        } else {
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0);
          const blob = await new Promise<Blob>((res, rej) =>
            canvas.toBlob((b) => (b ? res(b) : rej(new Error('Gagal mengonversi gambar.'))), 'image/jpeg', 0.92)
          );
          const buf = await blob.arrayBuffer();
          resolve({ bytes: new Uint8Array(buf), isPng: false, width: w, height: h });
        }
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.src = url;
  });
}

export async function convertImagesToPdf(
  images: QueuedImage[],
  options: {
    pageSize: ImagePageSize;
    orientation: ImageOrientation;
    marginPt: number;
  },
  onProgress?: ProgressCallback
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    const norm = await fileToNormalizedImage(item.file);
    const embedded = norm.isPng
      ? await doc.embedPng(norm.bytes)
      : await doc.embedJpg(norm.bytes);

    let pageW: number;
    let pageH: number;
    const margin = options.pageSize === 'fit' ? 0 : options.marginPt;

    if (options.pageSize === 'fit') {
      // Scale large photos down slightly to standard 72 DPI-friendly dimensions while keeping aspect ratio
      const maxPt = 1000;
      const scale = Math.min(1, maxPt / Math.max(norm.width, norm.height));
      pageW = Math.max(100, norm.width * scale);
      pageH = Math.max(100, norm.height * scale);
    } else {
      const base = options.pageSize === 'a4' ? [595.28, 841.89] : [612, 792];
      if (options.orientation === 'landscape') {
        pageW = base[1];
        pageH = base[0];
      } else {
        pageW = base[0];
        pageH = base[1];
      }
    }

    const page = doc.addPage([pageW, pageH]);
    const availW = Math.max(20, pageW - margin * 2);
    const availH = Math.max(20, pageH - margin * 2);
    const fitScale = Math.min(availW / norm.width, availH / norm.height);
    const drawW = norm.width * fitScale;
    const drawH = norm.height * fitScale;

    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });

    onProgress?.(Math.round(((i + 1) / images.length) * 90), `Menyusun gambar ${i + 1} dari ${images.length}`);
  }

  onProgress?.(96, 'Menyimpan PDF');
  const out = await doc.save({ useObjectStreams: true });
  onProgress?.(100, 'Selesai');
  return out;
}

/**
 * Extracts structured lines of text per page using PDF.js text content coordinates.
 */
export async function extractTextByPage(
  bytes: Uint8Array,
  onProgress?: ProgressCallback
): Promise<Array<{ pageNumber: number; lines: string[] }>> {
  const pdf = await openPdfJsDocument(bytes);
  const pages: Array<{ pageNumber: number; lines: string[] }> = [];

  try {
    const total = pdf.numPages;
    for (let i = 0; i < total; i++) {
      const page = await pdf.getPage(i + 1);
      const content = await page.getTextContent();
      const lineMap: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];

      for (const raw of content.items) {
        if (!('str' in raw)) continue;
        const text = raw.str;
        if (!text) continue;
        const x = raw.transform[4] ?? 0;
        const y = raw.transform[5] ?? 0;

        let bucket = lineMap.find((l) => Math.abs(l.y - y) <= 3.5);
        if (!bucket) {
          bucket = { y, items: [] };
          lineMap.push(bucket);
        }
        bucket.items.push({ x, str: text });
      }

      lineMap.sort((a, b) => b.y - a.y);
      const lines = lineMap
        .map((bucket) => {
          bucket.items.sort((a, b) => a.x - b.x);
          return bucket.items.map((it) => it.str).join(' ').replace(/\s{2,}/g, ' ').trim();
        })
        .filter(Boolean);

      pages.push({ pageNumber: i + 1, lines });
      onProgress?.(Math.round(((i + 1) / total) * 85), `Mengekstrak teks halaman ${i + 1}`);
    }
    return pages;
  } finally {
    await destroyPdfProxy(pdf);
  }
}

export interface IndexedPageLine {
  text: string;
  /** Top-down normalized vertical position (0 = top, 1 = bottom) */
  yNorm: number;
}

export const COMMON_SYNC_KEYWORDS = [
  'Tanda Tangan',
  'Mengetahui',
  'Disetujui',
  'Pihak Pertama',
  'Pihak Kedua',
  'Direktur',
  'Area Stempel Resmi',
  'Hormat kami',
  'Paraf',
  'Materai',
  'Lampiran',
];

/**
 * Indexes all text lines and their vertical positions across every page of a PDF
 * so keyword detection for multi-page stamp/signature synchronization is instant.
 */
export async function indexPdfPagesText(
  proxy: pdfjsLib.PDFDocumentProxy
): Promise<IndexedPageLine[][]> {
  const result: IndexedPageLine[][] = [];
  const total = proxy.numPages;

  for (let i = 0; i < total; i++) {
    const page = await proxy.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    const pageH = viewport.height || 842;
    const content = await page.getTextContent();

    const buckets: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];
    for (const raw of content.items) {
      if (!('str' in raw)) continue;
      const str = raw.str;
      if (!str || !str.trim()) continue;
      const x = raw.transform[4] ?? 0;
      const y = raw.transform[5] ?? 0;
      let bucket = buckets.find((b) => Math.abs(b.y - y) <= 4);
      if (!bucket) {
        bucket = { y, items: [] };
        buckets.push(bucket);
      }
      bucket.items.push({ x, str });
    }

    buckets.sort((a, b) => b.y - a.y);
    const lines: IndexedPageLine[] = buckets
      .map((b) => {
        b.items.sort((a, c) => a.x - c.x);
        const text = b.items.map((it) => it.str).join(' ').replace(/\s{2,}/g, ' ').trim();
        // Convert PDF bottom-left Y into top-down normalized 0..1 coordinate
        const yNorm = Math.max(0, Math.min(1, 1 - b.y / pageH));
        return { text, yNorm };
      })
      .filter((l) => l.text.length > 0);

    result.push(lines);
  }

  return result;
}

export function findKeywordMatchesInIndex(
  index: IndexedPageLine[][],
  keyword: string
): PageTextMatch[] {
  const query = keyword.trim().toLowerCase();
  if (!query) return [];

  const matches: PageTextMatch[] = [];
  index.forEach((lines, pageIndex) => {
    let firstLine: IndexedPageLine | null = null;
    let count = 0;

    for (const line of lines) {
      if (line.text.toLowerCase().includes(query)) {
        if (!firstLine) firstLine = line;
        count += 1;
      }
    }

    if (firstLine) {
      matches.push({
        pageIndex,
        snippet: firstLine.text,
        anchorYNorm: firstLine.yNorm,
        matchCount: count,
      });
    }
  });

  return matches;
}

export async function convertPdfToText(
  bytes: Uint8Array,
  baseName: string,
  onProgress?: ProgressCallback
): Promise<{ blob: Blob; filename: string; preview: string }> {
  const pages = await extractTextByPage(bytes, onProgress);
  const fullText = pages
    .map((p) => {
      const body = p.lines.length > 0 ? p.lines.join('\n') : '(Tidak ada teks yang dapat diekstrak pada halaman ini)';
      return `=== Halaman ${p.pageNumber} ===\n${body}`;
    })
    .join('\n\n');

  onProgress?.(100, 'Selesai');
  return {
    blob: new Blob([fullText], { type: 'text/plain;charset=utf-8' }),
    filename: `${stripExtension(baseName)}.txt`,
    preview: fullText,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function convertPdfToHtml(
  bytes: Uint8Array,
  baseName: string,
  onProgress?: ProgressCallback
): Promise<{ blob: Blob; filename: string; preview: string }> {
  const pages = await extractTextByPage(bytes, onProgress);
  const title = stripExtension(baseName);

  const sections = pages
    .map((p) => {
      const paragraphs = p.lines.length
        ? p.lines.map((line) => `    <p>${escapeHtml(line)}</p>`).join('\n')
        : '    <p class="empty">(Halaman tanpa teks yang dapat diekstrak)</p>';
      return `  <section class="page">\n    <h2>Halaman ${p.pageNumber}</h2>\n${paragraphs}\n  </section>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 780px; margin: 40px auto; padding: 0 24px; color: #0f172a; line-height: 1.65; }
    h1 { font-size: 1.6rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; }
    h2 { font-size: 1rem; color: #64748b; margin-top: 32px; }
    p { margin: 0 0 8px; }
    .empty { color: #94a3b8; font-style: italic; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
${sections}
</body>
</html>`;

  const preview = pages
    .map((p) => `Halaman ${p.pageNumber}\n${p.lines.join('\n')}`)
    .join('\n\n');

  onProgress?.(100, 'Selesai');
  return {
    blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
    filename: `${title}.html`,
    preview,
  };
}

export async function convertPdfToDocx(
  bytes: Uint8Array,
  baseName: string,
  onProgress?: ProgressCallback
): Promise<{ blob: Blob; filename: string; preview: string }> {
  const pages = await extractTextByPage(bytes, onProgress);
  const title = stripExtension(baseName);
  const children: Paragraph[] = [
    new Paragraph({
      text: title,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 240 },
    }),
  ];

  pages.forEach((p, idx) => {
    if (idx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
    children.push(
      new Paragraph({
        text: `Halaman ${p.pageNumber}`,
        heading: HeadingLevel.HEADING_3,
        spacing: { before: 120, after: 140 },
      })
    );
    if (p.lines.length === 0) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: '(Tidak ada teks yang dapat diekstrak pada halaman ini)', italics: true, color: '64748B' })],
        })
      );
    } else {
      for (const line of p.lines) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: line, size: 22 })],
            spacing: { after: 100 },
          })
        );
      }
    }
  });

  onProgress?.(94, 'Menyusun berkas Word (.docx)');
  const docx = new Document({
    sections: [{ children }],
  });
  const blob = await Packer.toBlob(docx);
  const preview = pages.map((p) => `Halaman ${p.pageNumber}\n${p.lines.join('\n')}`).join('\n\n');
  onProgress?.(100, 'Selesai');
  return {
    blob,
    filename: `${title}.docx`,
    preview,
  };
}

async function runLosslessOptimize(bytes: Uint8Array, stripMetadata: boolean): Promise<Uint8Array> {
  const src = await PDFDocument.load(cloneBytes(bytes), { ignoreEncryption: true });
  const fresh = await PDFDocument.create();
  const copied = await fresh.copyPages(src, src.getPageIndices());
  for (const page of copied) {
    fresh.addPage(page);
  }
  if (!stripMetadata) {
    if (src.getTitle()) fresh.setTitle(src.getTitle()!);
    if (src.getAuthor()) fresh.setAuthor(src.getAuthor()!);
    if (src.getSubject()) fresh.setSubject(src.getSubject()!);
  } else {
    fresh.setTitle('');
    fresh.setAuthor('');
    fresh.setSubject('');
    fresh.setKeywords([]);
    fresh.setProducer('');
    fresh.setCreator('');
  }
  return fresh.save({ useObjectStreams: true, addDefaultPage: false });
}

async function runRasterPass(
  pdf: pdfjsLib.PDFDocumentProxy,
  dpi: number,
  quality: number,
  grayscale: boolean,
  onStep?: (ratio: number, page: number, total: number) => void
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  const scale = dpi / 72;
  const total = pdf.numPages;

  for (let i = 0; i < total; i++) {
    const page = await pdf.getPage(i + 1);
    const baseViewport = page.getViewport({ scale: 1 });
    const renderViewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, viewport: renderViewport }).promise;

    if (grayscale) {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let p = 0; p < d.length; p += 4) {
        const g = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
        d[p] = g;
        d[p + 1] = g;
        d[p + 2] = g;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
    const jpegBytes = dataUrlToUint8Array(jpegDataUrl);
    const embedded = await outDoc.embedJpg(jpegBytes);

    const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
    outPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });

    onStep?.((i + 1) / total, i + 1, total);
  }

  outDoc.setProducer('');
  outDoc.setCreator('');
  return outDoc.save({ useObjectStreams: true });
}

/**
 * Compresses a PDF using either lossless structural optimization or adjustable
 * raster compression (with optional automatic target size fitting).
 */
export async function compressPdf(
  bytes: Uint8Array,
  options: CompressionOptions,
  onProgress?: ProgressCallback
): Promise<CompressionResult> {
  const originalSize = bytes.byteLength;

  if (options.engine === 'lossless') {
    onProgress?.(40, 'Mengoptimalkan struktur objek PDF');
    const out = await runLosslessOptimize(bytes, options.stripMetadata);
    onProgress?.(100, 'Selesai');
    const best = out.byteLength <= originalSize ? out : cloneBytes(bytes);
    const savedBytes = Math.max(0, originalSize - best.byteLength);
    const savedPercent = originalSize > 0 ? (savedBytes / originalSize) * 100 : 0;
    return {
      bytes: best,
      originalSize,
      compressedSize: best.byteLength,
      savedBytes,
      savedPercent,
      usedQuality: 1,
      usedDpi: 0,
      usedLosslessFallback: false,
      note:
        savedBytes === 0
          ? 'Berkas PDF ini sudah sangat ringkas. Untuk pengurangan lebih besar, gunakan mode Kompresi Gambar.'
          : undefined,
    };
  }

  const pdf = await openPdfJsDocument(bytes);
  try {
    let bestBytes: Uint8Array | null = null;
    let usedQuality = options.quality;
    let usedDpi = options.dpi;

    if (options.useTargetSize && options.targetKb > 0) {
      const targetBytes = options.targetKb * 1024;
      const candidates: Array<{ dpi: number; q: number }> = [
        { dpi: Math.min(options.dpi, 150), q: Math.min(options.quality, 0.78) },
        { dpi: Math.min(options.dpi, 120), q: Math.min(options.quality, 0.62) },
        { dpi: 96, q: 0.48 },
        { dpi: 80, q: 0.36 },
        { dpi: 72, q: 0.24 },
      ];

      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        const passBytes = await runRasterPass(pdf, cand.dpi, cand.q, options.grayscale, (r, pg, tot) => {
          const base = (c / candidates.length) * 90;
          onProgress?.(Math.round(base + r * (90 / candidates.length)), `Menyesuaikan target (tahap ${c + 1}, hal ${pg}/${tot})`);
        });
        if (!bestBytes || passBytes.byteLength < bestBytes.byteLength) {
          bestBytes = passBytes;
          usedQuality = cand.q;
          usedDpi = cand.dpi;
        }
        if (passBytes.byteLength <= targetBytes) {
          break;
        }
      }
    } else {
      bestBytes = await runRasterPass(pdf, options.dpi, options.quality, options.grayscale, (r, pg, tot) => {
        onProgress?.(Math.round(r * 90), `Mengompresi halaman ${pg} dari ${tot}`);
      });
    }

    // Compare with lossless fallback so we never bloat tiny pure-text PDFs silently
    onProgress?.(94, 'Membandingkan hasil terbaik');
    const lossless = await runLosslessOptimize(bytes, options.stripMetadata);
    let finalBytes = bestBytes!;
    let usedLosslessFallback = false;
    let note: string | undefined;

    if (lossless.byteLength < finalBytes.byteLength && lossless.byteLength < originalSize) {
      finalBytes = lossless;
      usedLosslessFallback = true;
      note =
        'Karena dokumen ini didominasi teks vektor yang sudah ringan, sistem otomatis memilih hasil optimalisasi struktural agar ukuran jauh lebih kecil dan teks tetap tajam.';
    } else if (finalBytes.byteLength >= originalSize) {
      finalBytes = cloneBytes(bytes);
      usedLosslessFallback = true;
      note =
        'PDF asli sudah lebih kecil dibandingkan hasil kompresi raster (umum terjadi pada dokumen teks vektor tipis). Ukuran asli dipertahankan tanpa perubahan.';
    } else if (options.useTargetSize && finalBytes.byteLength > options.targetKb * 1024) {
      note = `Ukuran terkecil yang dapat dicapai dengan tetap menjaga keterbacaan adalah ${Math.round(finalBytes.byteLength / 1024)} KB.`;
    }

    onProgress?.(100, 'Selesai');
    const savedBytes = Math.max(0, originalSize - finalBytes.byteLength);
    const savedPercent = originalSize > 0 ? (savedBytes / originalSize) * 100 : 0;

    return {
      bytes: finalBytes,
      originalSize,
      compressedSize: finalBytes.byteLength,
      savedBytes,
      savedPercent,
      usedQuality,
      usedDpi,
      usedLosslessFallback,
      note,
    };
  } finally {
    await destroyPdfProxy(pdf);
  }
}

export function readImageDimensions(file: File): Promise<{ width: number; height: number; previewUrl: string }> {
  return new Promise((resolve, reject) => {
    const previewUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(previewUrl);
      reject(new Error(`Tidak dapat memuat pratinjau "${file.name}".`));
    };
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight, previewUrl });
    };
    img.src = previewUrl;
  });
}

function hexToRgbTuple(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 0, g: 0, b: 0 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

/**
 * Replaces characters outside standard WinAnsi encoding so pdf-lib standard fonts never throw.
 */
function sanitizeWinAnsiText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
}

function wrapTextToWidth(
  text: string,
  maxWidth: number,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number
): string[] {
  const safeMax = Math.max(fontSize * 1.2, maxWidth);
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';
    for (const part of words) {
      const candidate = current + part;
      const w = font.widthOfTextAtSize(sanitizeWinAnsiText(candidate), fontSize);
      if (w <= safeMax || !current.trim()) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = part.trimStart();
      }
    }
    if (current) lines.push(current.trimEnd());
  }

  return lines.length > 0 ? lines : [''];
}

function inferFontMeta(fontName: string): {
  fontFamily: EditFontFamily;
  isBold: boolean;
  isItalic: boolean;
} {
  const lower = (fontName || '').toLowerCase();
  const isBold = /bold|black|heavy|semibold|demi/.test(lower);
  const isItalic = /italic|oblique/.test(lower);
  let fontFamily: EditFontFamily = 'helvetica';
  if (/times|serif|georgia|garamond|cambria/.test(lower)) {
    fontFamily = 'times';
  } else if (/courier|mono|consolas|menlo/.test(lower)) {
    fontFamily = 'courier';
  }
  return { fontFamily, isBold, isItalic };
}

/**
 * Detects editable text lines on a single PDF page with normalized top-down bounding boxes.
 */
export async function detectPageTextBlocks(
  proxy: pdfjsLib.PDFDocumentProxy,
  pageIndex: number
): Promise<DetectedTextBlock[]> {
  const page = await proxy.getPage(pageIndex + 1);
  const viewport = page.getViewport({ scale: 1 });
  const pageW = viewport.width || 595;
  const pageH = viewport.height || 842;
  const content = await page.getTextContent();
  const styles = (content.styles || {}) as Record<string, { fontFamily?: string }>;

  interface RawItem {
    str: string;
    x0: number;
    yTop: number;
    x1: number;
    yBottom: number;
    fontSize: number;
    fontName: string;
  }

  const items: RawItem[] = [];
  for (const raw of content.items) {
    if (!('str' in raw)) continue;
    const str = raw.str;
    if (!str || !str.trim()) continue;
    const tx = raw.transform;
    const fontHeight = Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Math.abs(raw.height || 0) || 10;
    const xPdf = tx[4] ?? 0;
    const yPdf = tx[5] ?? 0;
    const widthPdf = Math.abs(raw.width || str.length * fontHeight * 0.5);

    const pLeft = viewport.convertToViewportPoint(xPdf, yPdf + fontHeight * 0.85);
    const pRight = viewport.convertToViewportPoint(xPdf + widthPdf, yPdf - fontHeight * 0.22);

    const x0 = Math.min(pLeft[0], pRight[0]);
    const x1 = Math.max(pLeft[0], pRight[0]);
    const yTop = Math.min(pLeft[1], pRight[1]);
    const yBottom = Math.max(pLeft[1], pRight[1]);

    const styleFamily = styles[raw.fontName]?.fontFamily || '';
    items.push({
      str,
      x0,
      yTop,
      x1,
      yBottom,
      fontSize: fontHeight,
      fontName: `${raw.fontName || ''} ${styleFamily}`,
    });
  }

  // Group items that sit on the same horizontal baseline and are reasonably close horizontally
  items.sort((a, b) => a.yTop - b.yTop || a.x0 - b.x0);
  const groups: RawItem[][] = [];

  for (const it of items) {
    const lineTol = Math.max(4, it.fontSize * 0.55);
    const target = groups.find((g) => {
      const last = g[g.length - 1];
      const sameRow = Math.abs(last.yBottom - it.yBottom) <= lineTol;
      const closeX = it.x0 - last.x1 <= Math.max(24, it.fontSize * 2.4);
      const sameSize = Math.abs(last.fontSize - it.fontSize) <= Math.max(2.2, it.fontSize * 0.25);
      return sameRow && closeX && sameSize;
    });

    if (target) {
      target.push(it);
    } else {
      groups.push([it]);
    }
  }

  return groups.map((g, idx) => {
    g.sort((a, b) => a.x0 - b.x0);
    let combined = '';
    for (let i = 0; i < g.length; i++) {
      const cur = g[i];
      if (i > 0) {
        const prev = g[i - 1];
        const gap = cur.x0 - prev.x1;
        if (gap > cur.fontSize * 0.2 && !combined.endsWith(' ') && !cur.str.startsWith(' ')) {
          combined += ' ';
        }
      }
      combined += cur.str;
    }

    const minX = Math.min(...g.map((i) => i.x0));
    const maxX = Math.max(...g.map((i) => i.x1));
    const minY = Math.min(...g.map((i) => i.yTop));
    const maxY = Math.max(...g.map((i) => i.yBottom));
    const avgFontSize = g.reduce((acc, i) => acc + i.fontSize, 0) / g.length;
    const meta = inferFontMeta(g[0].fontName);

    const padX = 2;
    const padY = 1.5;

    return {
      id: `txtblk_${pageIndex}_${idx}`,
      pageIndex,
      text: combined.trim(),
      x: Math.max(0, (minX - padX) / pageW),
      y: Math.max(0, (minY - padY) / pageH),
      width: Math.min(1, Math.max(0.02, (maxX - minX + padX * 2) / pageW)),
      height: Math.min(1, Math.max(0.014, (maxY - minY + padY * 2) / pageH)),
      fontSizePt: Math.max(6, Math.min(72, Math.round(avgFontSize * 2) / 2)),
      isBold: meta.isBold,
      isItalic: meta.isItalic,
      fontFamily: meta.fontFamily,
    };
  }).filter((b) => b.text.length > 0);
}

// 1×1 fully transparent PNG used to cleanly blank out deleted image XObjects
const TRANSPARENT_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function multiplyMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrixToPoint(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function normalizePdfRef(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^(\d+)\s*(?:\d+\s*)?R$/i);
    return m ? `${m[1]}R` : undefined;
  }
  if (raw && typeof raw === 'object' && 'num' in raw) {
    const num = (raw as { num?: number }).num;
    if (typeof num === 'number') return `${num}R`;
  }
  return undefined;
}

function getPageObjAsync(
  store: { has: (name: string) => boolean; get: (name: string, cb?: (data: unknown) => void) => unknown },
  name: string,
  timeoutMs = 1500
): Promise<unknown> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: unknown) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    try {
      if (store.has(name)) {
        const direct = store.get(name, (data: unknown) => {
          window.clearTimeout(timer);
          finish(data);
        });
        if (direct !== undefined && direct !== null) {
          window.clearTimeout(timer);
          finish(direct);
        }
      } else {
        window.clearTimeout(timer);
        finish(null);
      }
    } catch {
      window.clearTimeout(timer);
      finish(null);
    }
  });
}

function convertPdfJsImageToDataUrl(obj: unknown, maxDim = 1600): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const imgObj = obj as {
    bitmap?: ImageBitmap;
    data?: Uint8Array | Uint8ClampedArray;
    width?: number;
    height?: number;
    kind?: number;
  };

  try {
    // Modern PDF.js returns an ImageBitmap
    if (imgObj.bitmap && imgObj.bitmap.width > 0 && imgObj.bitmap.height > 0) {
      const natW = imgObj.bitmap.width;
      const natH = imgObj.bitmap.height;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(imgObj.bitmap, 0, 0, w, h);
      return canvas.toDataURL('image/png');
    }

    // Raw HTMLImageElement / HTMLCanvasElement / ImageBitmap
    if (
      (typeof HTMLCanvasElement !== 'undefined' && obj instanceof HTMLCanvasElement) ||
      (typeof HTMLImageElement !== 'undefined' && obj instanceof HTMLImageElement) ||
      (typeof ImageBitmap !== 'undefined' && obj instanceof ImageBitmap)
    ) {
      const natW =
        obj instanceof HTMLImageElement ? obj.naturalWidth || obj.width : obj.width;
      const natH =
        obj instanceof HTMLImageElement ? obj.naturalHeight || obj.height : obj.height;
      if (!natW || !natH) return null;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(obj, 0, 0, w, h);
      return canvas.toDataURL('image/png');
    }

    // Raw pixel buffer (GRAYSCALE_1BPP = 1, RGB_24BPP = 2, RGBA_32BPP = 3)
    if (imgObj.data && imgObj.width && imgObj.height) {
      const w = imgObj.width;
      const h = imgObj.height;
      const kind = imgObj.kind ?? 2;
      const src = imgObj.data;
      const rgba = new Uint8ClampedArray(w * h * 4);

      if (kind === 3 || src.length === w * h * 4) {
        rgba.set(src.subarray(0, w * h * 4));
      } else if (kind === 2 || src.length === w * h * 3) {
        let si = 0;
        let di = 0;
        const count = w * h;
        for (let i = 0; i < count; i++) {
          rgba[di++] = src[si++] ?? 0;
          rgba[di++] = src[si++] ?? 0;
          rgba[di++] = src[si++] ?? 0;
          rgba[di++] = 255;
        }
      } else if (kind === 1) {
        const rowBytes = Math.ceil(w / 8);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const byte = src[y * rowBytes + (x >> 3)] ?? 0;
            const bit = (byte >> (7 - (x & 7))) & 1;
            const val = bit ? 255 : 0;
            const di = (y * w + x) * 4;
            rgba[di] = val;
            rgba[di + 1] = val;
            rgba[di + 2] = val;
            rgba[di + 3] = 255;
          }
        }
      } else {
        return null;
      }

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = w;
      rawCanvas.height = h;
      const rctx = rawCanvas.getContext('2d');
      if (!rctx) return null;
      rctx.putImageData(new ImageData(rgba, w, h), 0, 0);

      if (Math.max(w, h) > maxDim) {
        const scale = maxDim / Math.max(w, h);
        const outCanvas = document.createElement('canvas');
        outCanvas.width = Math.max(1, Math.round(w * scale));
        outCanvas.height = Math.max(1, Math.round(h * scale));
        const octx = outCanvas.getContext('2d');
        if (!octx) return rawCanvas.toDataURL('image/png');
        octx.drawImage(rawCanvas, 0, 0, outCanvas.width, outCanvas.height);
        return outCanvas.toDataURL('image/png');
      }
      return rawCanvas.toDataURL('image/png');
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Detects embedded images (XObject & inline images) on a single PDF page with exact
 * normalized viewport bounding boxes and PDF object references for clean deletion/editing.
 */
export async function detectPageImageBlocks(
  proxy: pdfjsLib.PDFDocumentProxy,
  pageIndex: number
): Promise<DetectedImageBlock[]> {
  const page = await proxy.getPage(pageIndex + 1);
  const viewport = page.getViewport({ scale: 1 });
  const pageW = viewport.width || 595;
  const pageH = viewport.height || 842;
  const opList = await page.getOperatorList();
  const OPS = pdfjsLib.OPS;

  const stack: number[][] = [];
  let ctm: number[] = [1, 0, 0, 1, 0, 0];

  interface RawImgEntry {
    objName: string;
    isInline: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
    pixelWidth: number;
    pixelHeight: number;
    inlineObj?: unknown;
  }

  const rawEntries: RawImgEntry[] = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];

    if (fn === OPS.save) {
      stack.push([...ctm]);
    } else if (fn === OPS.restore) {
      ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      ctm = multiplyMatrix(ctm, args as number[]);
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push([...ctm]);
      const mat = Array.isArray(args?.[0]) && args[0].length >= 6 ? (args[0] as number[]) : null;
      if (mat) {
        ctm = multiplyMatrix(ctm, mat);
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageXObjectRepeat
    ) {
      const isInline = fn === OPS.paintInlineImageXObject;
      const objName = isInline ? `inline_${pageIndex}_${rawEntries.length}` : String(args?.[0] ?? '');
      const pixelW = isInline
        ? Number((args?.[0] as { width?: number })?.width || 0)
        : Number(args?.[1] || 0);
      const pixelH = isInline
        ? Number((args?.[0] as { height?: number })?.height || 0)
        : Number(args?.[2] || 0);

      // Compute transformed corners of unit square [0,0]..[1,1]
      const corners = [
        applyMatrixToPoint(ctm, 0, 0),
        applyMatrixToPoint(ctm, 1, 0),
        applyMatrixToPoint(ctm, 1, 1),
        applyMatrixToPoint(ctm, 0, 1),
      ].map(([px, py]) => viewport.convertToViewportPoint(px, py));

      const minX = Math.min(...corners.map((c) => c[0]));
      const maxX = Math.max(...corners.map((c) => c[0]));
      const minY = Math.min(...corners.map((c) => c[1]));
      const maxY = Math.max(...corners.map((c) => c[1]));

      const x = Math.max(0, Math.min(1, minX / pageW));
      const y = Math.max(0, Math.min(1, minY / pageH));
      const xEnd = Math.max(0, Math.min(1, maxX / pageW));
      const yEnd = Math.max(0, Math.min(1, maxY / pageH));
      const width = xEnd - x;
      const height = yEnd - y;

      // Ignore invisible / 1-2px spacer artifacts
      if (width < 0.015 || height < 0.015) continue;

      rawEntries.push({
        objName,
        isInline,
        x,
        y,
        width,
        height,
        pixelWidth: pixelW,
        pixelHeight: pixelH,
        inlineObj: isInline ? args?.[0] : undefined,
      });
    }
  }

  // Resolve PDF object refs (for clean XObject deletion) & inline previews
  const resolved: DetectedImageBlock[] = [];
  const refCounts = new Map<string, number>();

  for (let idx = 0; idx < rawEntries.length; idx++) {
    const entry = rawEntries[idx];
    let pdfRef: string | undefined;
    let inlineDataUrl: string | undefined;
    let pW = entry.pixelWidth;
    let pH = entry.pixelHeight;

    if (entry.isInline && entry.inlineObj) {
      inlineDataUrl = convertPdfJsImageToDataUrl(entry.inlineObj, 1600) ?? undefined;
    } else if (entry.objName) {
      const store = entry.objName.startsWith('g_') ? page.commonObjs : page.objs;
      const obj = await getPageObjAsync(store, entry.objName, 600);
      if (obj && typeof obj === 'object') {
        const rec = obj as { ref?: unknown; width?: number; height?: number };
        pdfRef = normalizePdfRef(rec.ref);
        if (!pW && rec.width) pW = rec.width;
        if (!pH && rec.height) pH = rec.height;
      }
    }

    if (pdfRef) {
      refCounts.set(pdfRef, (refCounts.get(pdfRef) || 0) + 1);
    }

    resolved.push({
      id: `imgblk_${pageIndex}_${idx}`,
      pageIndex,
      objName: entry.objName,
      pdfRef,
      occurrenceCount: 1,
      isInline: entry.isInline,
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
      pixelWidth: pW,
      pixelHeight: pH,
      area: entry.width * entry.height,
      inlineDataUrl,
    });
  }

  // Populate accurate occurrence count per pdfRef on this page
  for (const blk of resolved) {
    if (blk.pdfRef) {
      blk.occurrenceCount = refCounts.get(blk.pdfRef) || 1;
    }
  }

  // Sort larger background images first so smaller foreground logos render on top and remain clickable
  resolved.sort((a, b) => b.area - a.area);
  return resolved;
}

/**
 * Extracts PNG pixels for a detected PDF image so the user can move, resize, rotate,
 * filter, or edit it as a floating PdfImageEdit. Falls back to cropping the rendered
 * canvas if the raw XObject object is unavailable.
 */
export async function extractPageImageDataUrl(
  proxy: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  block: DetectedImageBlock,
  renderedCanvas?: HTMLCanvasElement | null,
  maxDim = 1600
): Promise<string> {
  if (block.inlineDataUrl) {
    return block.inlineDataUrl;
  }

  if (!block.isInline && block.objName) {
    try {
      const page = await proxy.getPage(pageIndex + 1);
      const store = block.objName.startsWith('g_') ? page.commonObjs : page.objs;
      const obj = await getPageObjAsync(store, block.objName, 1800);
      const extracted = convertPdfJsImageToDataUrl(obj, maxDim);
      if (extracted) return extracted;
    } catch {
      // Fallback below
    }
  }

  // Fallback: crop exact region from the rendered PDF page canvas
  if (renderedCanvas && renderedCanvas.width > 0 && renderedCanvas.height > 0) {
    const sx = Math.max(0, Math.floor(block.x * renderedCanvas.width));
    const sy = Math.max(0, Math.floor(block.y * renderedCanvas.height));
    const sw = Math.max(1, Math.min(renderedCanvas.width - sx, Math.ceil(block.width * renderedCanvas.width)));
    const sh = Math.max(1, Math.min(renderedCanvas.height - sy, Math.ceil(block.height * renderedCanvas.height)));
    const crop = document.createElement('canvas');
    crop.width = sw;
    crop.height = sh;
    const ctx = crop.getContext('2d');
    if (ctx) {
      ctx.drawImage(renderedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      return crop.toDataURL('image/png');
    }
  }

  throw new Error('Tidak dapat mengekstrak piksel gambar asli dari halaman ini.');
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Replaces matching image XObject refs inside a page's Resources (and nested Form XObjects)
 * with a 1×1 transparent PNG, cloning dicts locally so other pages sharing the same image
 * stay completely untouched. Returns the set of pdfRef strings that were actually stripped.
 */
function stripImageRefsFromDict(
  doc: PDFDocument,
  resourcesDict: PDFDict,
  targetRefs: Set<string>,
  emptyImgRef: PDFRef,
  matched: Set<string>,
  visited: Set<string>,
  depth = 0
): PDFDict | null {
  if (depth > 4) return null;
  const xObjKey = PDFName.of('XObject');
  const rawXObj = resourcesDict.get(xObjKey);
  if (!rawXObj) return null;

  const xObjDict = doc.context.lookupMaybe(rawXObj, PDFDict);
  if (!xObjDict) return null;

  let clonedXObj: PDFDict | null = null;
  const ensureClonedXObj = () => {
    if (!clonedXObj) {
      clonedXObj = xObjDict.clone(doc.context);
    }
    return clonedXObj;
  };

  for (const [entryKey, entryVal] of xObjDict.entries()) {
    if (entryVal instanceof PDFRef) {
      const refStr = `${entryVal.objectNumber}R`;
      if (targetRefs.has(refStr)) {
        ensureClonedXObj().set(entryKey, emptyImgRef);
        matched.add(refStr);
        continue;
      }

      // Recurse into Form XObjects
      if (!visited.has(refStr)) {
        visited.add(refStr);
        const deref = doc.context.lookup(entryVal);
        if (deref instanceof PDFStream) {
          const subtype = deref.dict.get(PDFName.of('Subtype'));
          if (subtype?.toString() === '/Form') {
            const formRes = deref.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
            if (formRes) {
              const updatedFormRes = stripImageRefsFromDict(
                doc,
                formRes,
                targetRefs,
                emptyImgRef,
                matched,
                visited,
                depth + 1
              );
              if (updatedFormRes) {
                const clonedForm = deref.clone(doc.context);
                const updatedRef = doc.context.register(updatedFormRes);
                clonedForm.dict.set(PDFName.of('Resources'), updatedRef);
                ensureClonedXObj().set(entryKey, doc.context.register(clonedForm));
              }
            }
          }
        }
      }
    }
  }

  if (!clonedXObj) return null;
  const clonedRes = resourcesDict.clone(doc.context);
  clonedRes.set(xObjKey, doc.context.register(clonedXObj));
  return clonedRes;
}

/**
 * Strips specified embedded image XObjects from PDF pages and returns updated bytes
 * (used both for true live preview refresh and final PDF export).
 */
export async function removeOriginalImagesFromPdf(
  bytes: Uint8Array,
  removals: RemovedPdfImage[]
): Promise<{ bytes: Uint8Array; matchedIds: Set<string> }> {
  const matchedIds = new Set<string>();
  const xObjRemovals = removals.filter((r) => r.strategy === 'xobject' && r.pdfRef);
  if (xObjRemovals.length === 0) {
    return { bytes: cloneBytes(bytes), matchedIds };
  }

  const doc = await PDFDocument.load(cloneBytes(bytes), { ignoreEncryption: true });
  const pages = doc.getPages();
  const emptyImg = await doc.embedPng(base64ToUint8Array(TRANSPARENT_1X1_PNG_BASE64));

  const byPage = new Map<number, RemovedPdfImage[]>();
  for (const r of xObjRemovals) {
    const arr = byPage.get(r.pageIndex) || [];
    arr.push(r);
    byPage.set(r.pageIndex, arr);
  }

  for (const [pageIdx, list] of byPage.entries()) {
    const page = pages[pageIdx];
    if (!page) continue;
    const resDict = page.node.Resources();
    if (!resDict) continue;

    const targetRefs = new Set(list.map((r) => r.pdfRef!).filter(Boolean));
    const matchedRefs = new Set<string>();
    const updatedRes = stripImageRefsFromDict(
      doc,
      resDict,
      targetRefs,
      emptyImg.ref,
      matchedRefs,
      new Set<string>(),
      0
    );

    if (updatedRes) {
      page.node.set(PDFName.of('Resources'), doc.context.register(updatedRes));
      for (const r of list) {
        if (r.pdfRef && matchedRefs.has(r.pdfRef)) {
          matchedIds.add(r.id);
        }
      }
    }
  }

  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, matchedIds };
}

/**
 * Applies text, image, cover/whiteout edits, and original image removals onto a PDF document.
 */
export async function applyEditsToPdf(
  bytes: Uint8Array,
  elements: PdfEditElement[],
  onProgress?: ProgressCallback,
  removedImages: RemovedPdfImage[] = []
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(cloneBytes(bytes), { ignoreEncryption: true });
  const pages = doc.getPages();

  // Pass 0: Cleanly remove deleted/detached original image XObjects from page resources
  const matchedRemovedIds = new Set<string>();
  const xObjRemovals = removedImages.filter((r) => r.strategy === 'xobject' && r.pdfRef);
  if (xObjRemovals.length > 0) {
    const emptyImg = await doc.embedPng(base64ToUint8Array(TRANSPARENT_1X1_PNG_BASE64));
    const byPage = new Map<number, RemovedPdfImage[]>();
    for (const r of xObjRemovals) {
      const arr = byPage.get(r.pageIndex) || [];
      arr.push(r);
      byPage.set(r.pageIndex, arr);
    }
    for (const [pageIdx, list] of byPage.entries()) {
      const page = pages[pageIdx];
      if (!page) continue;
      const resDict = page.node.Resources();
      if (!resDict) continue;
      const targetRefs = new Set(list.map((r) => r.pdfRef!).filter(Boolean));
      const matchedRefs = new Set<string>();
      const updatedRes = stripImageRefsFromDict(
        doc,
        resDict,
        targetRefs,
        emptyImg.ref,
        matchedRefs,
        new Set<string>(),
        0
      );
      if (updatedRes) {
        page.node.set(PDFName.of('Resources'), doc.context.register(updatedRes));
        for (const r of list) {
          if (r.pdfRef && matchedRefs.has(r.pdfRef)) {
            matchedRemovedIds.add(r.id);
          }
        }
      }
    }
  }

  // Pass 0.5: Draw cover mask fallback for inline / shared-ref / unmatched removed images
  for (const r of removedImages) {
    if (matchedRemovedIds.has(r.id)) continue;
    const page = pages[r.pageIndex];
    if (!page) continue;
    const { width: pageW, height: pageH } = page.getSize();
    const c = hexToRgbTuple(r.coverColor || '#FFFFFF');
    page.drawRectangle({
      x: r.x * pageW - 0.5,
      y: pageH - (r.y + r.height) * pageH - 0.5,
      width: r.width * pageW + 1,
      height: r.height * pageH + 1,
      color: rgb(c.r, c.g, c.b),
    });
  }

  // Lazily embed standard font variants
  const fontCache = new Map<string, Awaited<ReturnType<typeof doc.embedFont>>>();
  const getFont = async (family: EditFontFamily, bold: boolean, italic: boolean) => {
    const key = `${family}_${bold ? 'b' : ''}_${italic ? 'i' : ''}`;
    const cached = fontCache.get(key);
    if (cached) return cached;

    let std = StandardFonts.Helvetica;
    if (family === 'helvetica') {
      if (bold && italic) std = StandardFonts.HelveticaBoldOblique;
      else if (bold) std = StandardFonts.HelveticaBold;
      else if (italic) std = StandardFonts.HelveticaOblique;
      else std = StandardFonts.Helvetica;
    } else if (family === 'times') {
      if (bold && italic) std = StandardFonts.TimesRomanBoldItalic;
      else if (bold) std = StandardFonts.TimesRomanBold;
      else if (italic) std = StandardFonts.TimesRomanItalic;
      else std = StandardFonts.TimesRoman;
    } else if (family === 'courier') {
      if (bold && italic) std = StandardFonts.CourierBoldOblique;
      else if (bold) std = StandardFonts.CourierBold;
      else if (italic) std = StandardFonts.CourierOblique;
      else std = StandardFonts.Courier;
    }

    const embedded = await doc.embedFont(std);
    fontCache.set(key, embedded);
    return embedded;
  };

  const imgCache = new Map<string, Awaited<ReturnType<typeof doc.embedPng>>>();

  // Pass 1: Draw original text coverRects first so replaced original text is always hidden cleanly
  for (const el of elements) {
    if (el.kind === 'text' && el.coverRect) {
      const page = pages[el.pageIndex];
      if (!page) continue;
      const { width: pageW, height: pageH } = page.getSize();
      const c = hexToRgbTuple(el.coverRect.color);
      page.drawRectangle({
        x: el.coverRect.x * pageW - 1,
        y: pageH - (el.coverRect.y + el.coverRect.height) * pageH - 1,
        width: el.coverRect.width * pageW + 2,
        height: el.coverRect.height * pageH + 2,
        color: rgb(c.r, c.g, c.b),
      });
    }
  }

  // Pass 2: Draw elements in user layer order
  const totalSteps = Math.max(1, elements.length);
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const page = pages[el.pageIndex];
    if (!page) continue;

    const { width: pageW, height: pageH } = page.getSize();

    if (el.kind === 'cover') {
      const fill = hexToRgbTuple(el.fillColor);
      const border = el.borderColor ? hexToRgbTuple(el.borderColor) : undefined;
      page.drawRectangle({
        x: el.x * pageW,
        y: pageH - (el.y + el.height) * pageH,
        width: el.width * pageW,
        height: el.height * pageH,
        color: rgb(fill.r, fill.g, fill.b),
        opacity: el.opacity,
        borderColor: border ? rgb(border.r, border.g, border.b) : undefined,
        borderWidth: border ? 1 : 0,
      });
    } else if (el.kind === 'image') {
      let embedded = imgCache.get(el.dataUrl);
      if (!embedded) {
        const isJpeg = el.dataUrl.startsWith('data:image/jpeg') || el.dataUrl.startsWith('data:image/jpg');
        const rawBytes = dataUrlToUint8Array(el.dataUrl);
        embedded = isJpeg ? await doc.embedJpg(rawBytes) : await doc.embedPng(rawBytes);
        imgCache.set(el.dataUrl, embedded);
      }

      const w = el.width * pageW;
      const h = el.height * pageH;
      const cx = (el.x + el.width / 2) * pageW;
      const cy = pageH - (el.y + el.height / 2) * pageH;
      const ccwDeg = -el.rotation;
      const rad = (ccwDeg * Math.PI) / 180;
      const dx = (w / 2) * Math.cos(rad) - (h / 2) * Math.sin(rad);
      const dy = (w / 2) * Math.sin(rad) + (h / 2) * Math.cos(rad);

      page.drawImage(embedded, {
        x: cx - dx,
        y: cy - dy,
        width: w,
        height: h,
        rotate: degrees(ccwDeg),
        opacity: el.opacity,
      });
    } else if (el.kind === 'text') {
      const boxX = el.x * pageW;
      const boxW = Math.max(12, el.width * pageW);
      const boxH = Math.max(10, el.height * pageH);
      const boxTopY = pageH - el.y * pageH;
      const boxBottomY = boxTopY - boxH;

      // Optional solid box background
      if (el.bgColor) {
        const bg = hexToRgbTuple(el.bgColor);
        page.drawRectangle({
          x: boxX,
          y: boxBottomY,
          width: boxW,
          height: boxH,
          color: rgb(bg.r, bg.g, bg.b),
          opacity: el.opacity,
        });
      }

      if (el.text.trim().length > 0) {
        const font = await getFont(el.fontFamily, el.bold, el.italic);
        const textColor = hexToRgbTuple(el.color);
        const fontSize = Math.max(6, Math.min(96, el.fontSizePt));
        const lineHeight = fontSize * 1.22;
        const padX = el.isReplacement ? 1.5 : 3;
        const lines = wrapTextToWidth(el.text, boxW - padX * 2, font, fontSize);

        for (let li = 0; li < lines.length; li++) {
          const safeLine = sanitizeWinAnsiText(lines[li]);
          if (!safeLine) continue;
          const lineW = font.widthOfTextAtSize(safeLine, fontSize);
          let lx = boxX + padX;
          if (el.align === 'center') {
            lx = boxX + (boxW - lineW) / 2;
          } else if (el.align === 'right') {
            lx = boxX + boxW - padX - lineW;
          }
          const ly = boxTopY - fontSize * 0.9 - li * lineHeight;

          page.drawText(safeLine, {
            x: lx,
            y: ly,
            size: fontSize,
            font,
            color: rgb(textColor.r, textColor.g, textColor.b),
            opacity: el.opacity,
          });
        }
      }
    }

    onProgress?.(
      Math.round(((i + 1) / totalSteps) * 90),
      `Menerapkan perubahan ${i + 1} dari ${elements.length}`
    );
  }

  onProgress?.(96, 'Menyusun dokumen PDF');
  const out = await doc.save({ useObjectStreams: true });
  onProgress?.(100, 'Selesai');
  return out;
}


