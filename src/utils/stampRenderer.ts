import type { StampConfig } from '../types/pdf';

export interface RenderedGraphic {
  dataUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
}

export const STAMP_PRESETS: Array<{ label: string; text: string; color: string }> = [
  { label: 'Disetujui', text: 'DISETUJUI', color: '#15803D' },
  { label: 'Lunas', text: 'LUNAS', color: '#1D4ED8' },
  { label: 'Rahasia', text: 'RAHASIA', color: '#C81E2B' },
  { label: 'Ditolak', text: 'DITOLAK', color: '#B91C1C' },
  { label: 'Draf', text: 'DRAF', color: '#475569' },
  { label: 'Asli', text: 'ASLI', color: '#0F766E' },
  { label: 'Salinan', text: 'SALINAN', color: '#B45309' },
  { label: 'Segera', text: 'SEGERA', color: '#C81E2B' },
  { label: 'Terverifikasi', text: 'TERVERIFIKASI', color: '#15803D' },
];

export const STAMP_COLORS: Array<{ name: string; value: string }> = [
  { name: 'Merah Stempel', value: '#C81E2B' },
  { name: 'Hijau Resmi', value: '#15803D' },
  { name: 'Biru Tua', value: '#1D4ED8' },
  { name: 'Toska', value: '#0F766E' },
  { name: 'Amber', value: '#B45309' },
  { name: 'Abu Gelap', value: '#334155' },
];

export type SignatureFontId = 'dancing' | 'caveat' | 'serif';

export const SIGNATURE_FONTS: Array<{
  id: SignatureFontId;
  label: string;
  cssFont: string;
  className: string;
}> = [
  { id: 'dancing', label: 'Klasik Mengalir', cssFont: '700 112px "Dancing Script", cursive', className: 'font-sig-dancing' },
  { id: 'caveat', label: 'Goresan Pena', cssFont: '700 116px "Caveat", cursive', className: 'font-sig-caveat' },
  { id: 'serif', label: 'Formal Miring', cssFont: 'italic 600 84px Georgia, "Times New Roman", serif', className: 'font-sig-serif' },
];

/**
 * Renders a crisp, high-DPI official rubber stamp PNG data URL.
 */
export function renderStampToPng(config: StampConfig): RenderedGraphic {
  const mainText = (config.text.trim() || 'STEMPEL').toUpperCase();
  const subText = config.subtext.trim();
  const color = config.color || '#C81E2B';

  if (config.shape === 'circle') {
    const size = 480;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Subtle ink tint inside ring
    ctx.save();
    ctx.globalAlpha = 0.04;
    ctx.beginPath();
    ctx.arc(cx, cy, 212, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Outer double ring
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 212, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 190, 0, Math.PI * 2);
    ctx.stroke();

    // Center horizontal divider band
    ctx.lineWidth = 4;
    const bandHalf = 66;
    const chord = Math.sqrt(190 * 190 - bandHalf * bandHalf);
    ctx.beginPath();
    ctx.moveTo(cx - chord, cy - bandHalf);
    ctx.lineTo(cx + chord, cy - bandHalf);
    ctx.moveTo(cx - chord, cy + bandHalf);
    ctx.lineTo(cx + chord, cy + bandHalf);
    ctx.stroke();

    // Top small accent label
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('•  RESMI  •', cx, cy - 122);

    // Main text scaled cleanly inside band
    let fontSize = 58;
    const maxW = chord * 1.84;
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    while (ctx.measureText(mainText).width > maxW && fontSize > 24) {
      fontSize -= 2;
      ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    }
    ctx.fillText(mainText, cx, cy + 2);

    // Subtext at bottom
    if (subText) {
      let subSize = 24;
      ctx.font = `600 ${subSize}px "JetBrains Mono", monospace`;
      while (ctx.measureText(subText).width > 240 && subSize > 14) {
        subSize -= 1;
        ctx.font = `600 ${subSize}px "JetBrains Mono", monospace`;
      }
      ctx.fillText(subText, cx, cy + 122);
    } else {
      ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('•  •  •', cx, cy + 122);
    }

    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: size,
      height: size,
      aspectRatio: 1,
    };
  }

  // Rectangular or rounded border stamp
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  const mainFontSize = mainText.length > 12 ? 60 : 74;
  mctx.font = `800 ${mainFontSize}px "Plus Jakarta Sans", sans-serif`;
  const mainWidth = mctx.measureText(mainText).width;

  const subFontSize = 24;
  mctx.font = `600 ${subFontSize}px "JetBrains Mono", monospace`;
  const subWidth = subText ? mctx.measureText(subText).width : 0;

  const padX = 78;
  const width = Math.max(420, Math.ceil(Math.max(mainWidth, subWidth) + padX * 2));
  const height = subText ? 216 : 168;
  const radius = config.shape === 'rounded' ? 36 : 8;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const drawRoundedRect = (x: number, y: number, w: number, h: number, r: number) => {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  };

  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  // Very subtle stamp fill
  ctx.save();
  ctx.globalAlpha = 0.04;
  drawRoundedRect(12, 12, width - 24, height - 24, radius);
  ctx.fill();
  ctx.restore();

  // Outer thick border
  ctx.lineWidth = 12;
  drawRoundedRect(12, 12, width - 24, height - 24, radius);
  ctx.stroke();

  // Inner thin hairline border
  ctx.lineWidth = 3.5;
  drawRoundedRect(28, 28, width - 56, height - 56, Math.max(2, radius - 12));
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${mainFontSize}px "Plus Jakarta Sans", sans-serif`;

  if (subText) {
    ctx.fillText(mainText, width / 2, height * 0.42);
    // Thin rule between main text and subtext
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.moveTo(58, height * 0.64);
    ctx.lineTo(width - 58, height * 0.64);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.font = `600 ${subFontSize}px "JetBrains Mono", monospace`;
    ctx.fillText(subText, width / 2, height * 0.77);
  } else {
    ctx.fillText(mainText, width / 2, height / 2 + 2);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
    aspectRatio: width / height,
  };
}

/**
 * Renders a typed signature string to a tightly-trimmed transparent PNG.
 */
export function renderTypedSignatureToPng(
  text: string,
  fontId: SignatureFontId,
  color: string
): RenderedGraphic | null {
  const cleaned = text.trim();
  if (!cleaned) return null;

  const fontDef = SIGNATURE_FONTS.find((f) => f.id === fontId) ?? SIGNATURE_FONTS[0];
  const temp = document.createElement('canvas');
  const tctx = temp.getContext('2d')!;
  tctx.font = fontDef.cssFont;
  const measured = Math.ceil(tctx.measureText(cleaned).width);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(480, measured + 160);
  canvas.height = 240;
  const ctx = canvas.getContext('2d')!;
  ctx.font = fontDef.cssFont;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cleaned, canvas.width / 2, canvas.height / 2 + 8);

  return trimTransparentCanvas(canvas, 18);
}

/**
 * Trims surrounding fully-transparent pixels from a canvas so signatures and stamps
 * have tight bounding boxes when placed onto a PDF page.
 */
export function trimTransparentCanvas(
  source: HTMLCanvasElement,
  padding = 12
): RenderedGraphic | null {
  const { width, height } = source;
  const ctx = source.getContext('2d');
  if (!ctx) return null;
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const out = document.createElement('canvas');
  out.width = cropW + padding * 2;
  out.height = cropH + padding * 2;
  const octx = out.getContext('2d')!;
  octx.drawImage(source, minX, minY, cropW, cropH, padding, padding, cropW, cropH);

  return {
    dataUrl: out.toDataURL('image/png'),
    width: out.width,
    height: out.height,
    aspectRatio: out.width / out.height,
  };
}

export interface UploadProcessOptions {
  removeWhiteBg: boolean;
  deepBlackInk?: boolean;
  tintColor?: string | null;
}

function parseHexColor(hex: string): [number, number, number] | null {
  const cleaned = hex.replace('#', '').trim();
  if (cleaned.length !== 6) return null;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

/**
 * Estimates paper background brightness from the brightest neutral pixels so
 * photographed signatures/stamps on off-white or shadowed paper still strip cleanly.
 */
function estimatePaperLuminance(data: Uint8ClampedArray): number {
  const hist = new Uint32Array(256);
  let neutralCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (sat < 40) {
      const lum = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
      hist[lum]++;
      neutralCount++;
    }
  }

  if (neutralCount < 32) return 240;

  const target = Math.floor(neutralCount * 0.85);
  let acc = 0;
  for (let lum = 0; lum < 256; lum++) {
    acc += hist[lum];
    if (acc >= target) {
      return Math.max(175, Math.min(250, lum));
    }
  }
  return 240;
}

/**
 * Processes an uploaded signature or stamp image:
 * - Automatically strips white/paper backgrounds with adaptive luminance detection
 * - Optionally converts signature strokes to crisp deep black (#080A0E)
 * - Optionally tints uploaded stamps to an official ink color
 */
export function processUploadedGraphic(
  file: File,
  options: UploadProcessOptions
): Promise<RenderedGraphic> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak dapat dimuat.'));
      img.onload = () => {
        const maxDim = 1000;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, w, h);

        const imageData = ctx.getImageData(0, 0, w, h);
        const d = imageData.data;
        const paperLum = estimatePaperLuminance(d);
        const tintRgb = options.tintColor ? parseHexColor(options.tintColor) : null;

        if (options.removeWhiteBg || options.deepBlackInk || tintRgb) {
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i];
            const g = d[i + 1];
            const b = d[i + 2];
            const a = d[i + 3];
            if (a === 0) continue;

            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            let outAlpha = a;

            if (options.removeWhiteBg) {
              const clearCutoff = options.deepBlackInk ? paperLum - 32 : paperLum - 22;
              const featherCutoff = options.deepBlackInk ? paperLum - 64 : paperLum - 48;

              if (lum >= clearCutoff && sat < 40) {
                outAlpha = 0;
              } else if (lum > featherCutoff && sat < 45) {
                const factor = (clearCutoff - lum) / Math.max(1, clearCutoff - featherCutoff);
                outAlpha = Math.round(a * Math.max(0, Math.min(1, factor)));
              }
            }

            if (outAlpha === 0) {
              d[i + 3] = 0;
              continue;
            }

            if (options.deepBlackInk) {
              // Deep black ink (#080A0E) with boosted opacity for crisp, high-contrast signatures
              d[i] = 8;
              d[i + 1] = 10;
              d[i + 2] = 14;
              const darknessBoost = lum < paperLum - 68 ? 1 : Math.min(1, (outAlpha / 255) * 1.25);
              d[i + 3] = Math.min(255, Math.round(darknessBoost * 255));
            } else if (tintRgb) {
              d[i] = tintRgb[0];
              d[i + 1] = tintRgb[1];
              d[i + 2] = tintRgb[2];
              d[i + 3] = outAlpha;
            } else {
              d[i + 3] = outAlpha;
            }
          }
          ctx.putImageData(imageData, 0, 0);
        }

        const trimmed = trimTransparentCanvas(canvas, 10);
        if (trimmed) {
          resolve(trimmed);
        } else {
          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            width: w,
            height: h,
            aspectRatio: w / h,
          });
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function processUploadedSignature(
  file: File,
  removeWhiteBg: boolean,
  deepBlackInk = true
): Promise<RenderedGraphic> {
  return processUploadedGraphic(file, { removeWhiteBg, deepBlackInk });
}

export function processUploadedStamp(
  file: File,
  removeWhiteBg: boolean,
  tintColor: string | null = null
): Promise<RenderedGraphic> {
  return processUploadedGraphic(file, { removeWhiteBg, deepBlackInk: false, tintColor });
}
