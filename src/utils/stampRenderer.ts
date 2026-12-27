import type { InkProcessSettings, StampConfig } from '../types/pdf';

export interface RenderedGraphic {
  dataUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
}

export const DEFAULT_SIGNATURE_INK_SETTINGS: InkProcessSettings = {
  removeWhiteBg: true,
  cleanup: 52,
  intensity: 64,
  tintColor: '#14181F',
  despeckle: true,
  smoothEdges: true,
  naturalInk: true,
  thickness: 0,
};

export const DEFAULT_STAMP_INK_SETTINGS: InkProcessSettings = {
  removeWhiteBg: true,
  cleanup: 46,
  intensity: 60,
  tintColor: null,
  despeckle: true,
  smoothEdges: true,
  naturalInk: true,
  thickness: 0,
};

export const SIGNATURE_INK_PRESETS: Array<{ label: string; value: string | null }> = [
  { label: 'Asli', value: null },
  { label: 'Hitam Pena', value: '#14181F' },
  { label: 'Biru Bolpoin', value: '#183B8C' },
  { label: 'Biru Tua', value: '#0F2A66' },
  { label: 'Merah', value: '#9E1C23' },
];

export const STAMP_INK_PRESETS: Array<{ label: string; value: string | null }> = [
  { label: 'Asli', value: null },
  { label: 'Biru Resmi', value: '#1B439E' },
  { label: 'Merah Resmi', value: '#A61B24' },
  { label: 'Ungu', value: '#5B2C83' },
  { label: 'Hijau Resmi', value: '#156E3A' },
  { label: 'Hitam', value: '#1A1715' },
];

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
 * Deterministic fast hash for organic stamp ink-pad texture (no flickering on re-render).
 */
function hash2D(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * Applies a subtle, realistic rubber-stamp ink impression texture (fine micro-pores
 * and slight pressure unevenness) so generated stamps look genuinely pressed onto paper.
 */
function applyRealisticStampTexture(canvas: HTMLCanvasElement): void {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;

  // Coarser blotch grid for organic uneven pad pressure
  const gw = Math.max(2, Math.ceil(width / 18));
  const gh = Math.max(2, Math.ceil(height / 18));
  const coarse = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      coarse[gy * gw + gx] = hash2D(gx + 11, gy + 29);
    }
  }

  const sampleCoarse = (px: number, py: number): number => {
    const fx = (px / 18);
    const fy = (py / 18);
    const x0 = Math.min(gw - 1, Math.floor(fx));
    const y0 = Math.min(gh - 1, Math.floor(fy));
    const x1 = Math.min(gw - 1, x0 + 1);
    const y1 = Math.min(gh - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const top = coarse[y0 * gw + x0] * (1 - tx) + coarse[y0 * gw + x1] * tx;
    const bot = coarse[y1 * gw + x0] * (1 - tx) + coarse[y1 * gw + x1] * tx;
    return top * (1 - ty) + bot * ty;
  };

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x * 4;
      const a = d[idx + 3];
      if (a < 6) continue;

      const grain = hash2D(x, y);
      const mid = hash2D(x >> 1, y >> 1);
      const pressure = sampleCoarse(x, y);

      // Gentle ink-pad absorption variation (keeps text sharp & legible)
      let factor = 0.84 + pressure * 0.22;
      if (mid < 0.08 && grain < 0.45) {
        factor *= 0.42 + grain * 0.7;
      } else if (grain < 0.05) {
        factor *= 0.65;
      }

      d[idx + 3] = Math.min(255, Math.max(0, Math.round(a * Math.min(1, factor))));
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Renders a crisp, high-DPI official rubber stamp PNG data URL.
 */
export function renderStampToPng(config: StampConfig): RenderedGraphic {
  const mainText = (config.text.trim() || 'STEMPEL').toUpperCase();
  const subText = config.subtext.trim();
  const color = config.color || '#C81E2B';
  const withTexture = config.inkTexture !== false;

  if (config.shape === 'circle') {
    const size = 520;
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

    // Outer double ring
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.arc(cx, cy, 228, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 204, 0, Math.PI * 2);
    ctx.stroke();

    // Center horizontal divider band
    ctx.lineWidth = 4.5;
    const bandHalf = 70;
    const chord = Math.sqrt(204 * 204 - bandHalf * bandHalf);
    ctx.beginPath();
    ctx.moveTo(cx - chord, cy - bandHalf);
    ctx.lineTo(cx + chord, cy - bandHalf);
    ctx.moveTo(cx - chord, cy + bandHalf);
    ctx.lineTo(cx + chord, cy + bandHalf);
    ctx.stroke();

    // Top small accent label
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('•  RESMI  •', cx, cy - 130);

    // Main text scaled cleanly inside band
    let fontSize = 62;
    const maxW = chord * 1.84;
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    while (ctx.measureText(mainText).width > maxW && fontSize > 26) {
      fontSize -= 2;
      ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    }
    ctx.fillText(mainText, cx, cy + 2);

    // Subtext at bottom
    if (subText) {
      let subSize = 26;
      ctx.font = `600 ${subSize}px "JetBrains Mono", monospace`;
      while (ctx.measureText(subText).width > 260 && subSize > 15) {
        subSize -= 1;
        ctx.font = `600 ${subSize}px "JetBrains Mono", monospace`;
      }
      ctx.fillText(subText, cx, cy + 130);
    } else {
      ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('•  •  •', cx, cy + 130);
    }

    if (withTexture) {
      applyRealisticStampTexture(canvas);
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
  const mainFontSize = mainText.length > 12 ? 64 : 78;
  mctx.font = `800 ${mainFontSize}px "Plus Jakarta Sans", sans-serif`;
  const mainWidth = mctx.measureText(mainText).width;

  const subFontSize = 26;
  mctx.font = `600 ${subFontSize}px "JetBrains Mono", monospace`;
  const subWidth = subText ? mctx.measureText(subText).width : 0;

  const padX = 82;
  const width = Math.max(460, Math.ceil(Math.max(mainWidth, subWidth) + padX * 2));
  const height = subText ? 232 : 180;
  const radius = config.shape === 'rounded' ? 38 : 8;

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

  // Outer thick border
  ctx.lineWidth = 13;
  drawRoundedRect(12, 12, width - 24, height - 24, radius);
  ctx.stroke();

  // Inner thin hairline border
  ctx.lineWidth = 4;
  drawRoundedRect(29, 29, width - 58, height - 58, Math.max(2, radius - 12));
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${mainFontSize}px "Plus Jakarta Sans", sans-serif`;

  if (subText) {
    ctx.fillText(mainText, width / 2, height * 0.42);
    ctx.lineWidth = 2.8;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.moveTo(62, height * 0.64);
    ctx.lineTo(width - 62, height * 0.64);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.font = `600 ${subFontSize}px "JetBrains Mono", monospace`;
    ctx.fillText(subText, width / 2, height * 0.77);
  } else {
    ctx.fillText(mainText, width / 2, height / 2 + 2);
  }

  if (withTexture) {
    applyRealisticStampTexture(canvas);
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

function parseHexColor(hex: string): [number, number, number] | null {
  const cleaned = hex.replace('#', '').trim();
  if (cleaned.length !== 6) return null;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Separable 1D max filter over a 3-channel float buffer (removes ink strokes to estimate
 * local paper brightness smoothly even under shadows, creases, or uneven camera lighting).
 */
function dilateRgb(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowBase = y * w * 3;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let xx = x0; xx <= x1; xx++) {
        const idx = rowBase + xx * 3;
        if (src[idx] > mr) mr = src[idx];
        if (src[idx + 1] > mg) mg = src[idx + 1];
        if (src[idx + 2] > mb) mb = src[idx + 2];
      }
      const oi = rowBase + x * 3;
      tmp[oi] = mr;
      tmp[oi + 1] = mg;
      tmp[oi + 2] = mb;
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const idx = (yy * w + x) * 3;
        if (tmp[idx] > mr) mr = tmp[idx];
        if (tmp[idx + 1] > mg) mg = tmp[idx + 1];
        if (tmp[idx + 2] > mb) mb = tmp[idx + 2];
      }
      const oi = (y * w + x) * 3;
      out[oi] = mr;
      out[oi + 1] = mg;
      out[oi + 2] = mb;
    }
  }

  return out;
}

function blurRgb(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);

  for (let y = 0; y < h; y++) {
    const rowBase = y * w * 3;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let sr = 0;
      let sg = 0;
      let sb = 0;
      const cnt = x1 - x0 + 1;
      for (let xx = x0; xx <= x1; xx++) {
        const idx = rowBase + xx * 3;
        sr += src[idx];
        sg += src[idx + 1];
        sb += src[idx + 2];
      }
      const oi = rowBase + x * 3;
      tmp[oi] = sr / cnt;
      tmp[oi + 1] = sg / cnt;
      tmp[oi + 2] = sb / cnt;
    }
  }

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const cnt = y1 - y0 + 1;
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const idx = (yy * w + x) * 3;
        sr += tmp[idx];
        sg += tmp[idx + 1];
        sb += tmp[idx + 2];
      }
      const oi = (y * w + x) * 3;
      out[oi] = sr / cnt;
      out[oi + 1] = sg / cnt;
      out[oi + 2] = sb / cnt;
    }
  }

  return out;
}

/**
 * Builds a smooth low-resolution local paper illumination map so shadows, yellowing,
 * and uneven phone-camera lighting are divided out completely.
 */
function buildIlluminationMap(
  data: Uint8ClampedArray,
  w: number,
  h: number
): { map: Float32Array; bw: number; bh: number } {
  const maxLow = 160;
  const scale = Math.min(1, maxLow / Math.max(w, h));
  const bw = Math.max(8, Math.round(w * scale));
  const bh = Math.max(8, Math.round(h * scale));
  const cell = new Float32Array(bw * bh * 3);

  // Use 90th-percentile-like max across each downsampled cell (resists dark ink strokes)
  for (let by = 0; by < bh; by++) {
    const y0 = Math.floor((by * h) / bh);
    const y1 = Math.min(h, Math.max(y0 + 1, Math.floor(((by + 1) * h) / bh)));
    for (let bx = 0; bx < bw; bx++) {
      const x0 = Math.floor((bx * w) / bw);
      const x1 = Math.min(w, Math.max(x0 + 1, Math.floor(((bx + 1) * w) / bw)));
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let y = y0; y < y1; y++) {
        const rowOff = y * w * 4;
        for (let x = x0; x < x1; x++) {
          const i = rowOff + x * 4;
          if (data[i + 3] < 200) continue;
          if (data[i] > mr) mr = data[i];
          if (data[i + 1] > mg) mg = data[i + 1];
          if (data[i + 2] > mb) mb = data[i + 2];
        }
      }
      const oi = (by * bw + bx) * 3;
      if (mr === 0 && mg === 0 && mb === 0) {
        cell[oi] = 255;
        cell[oi + 1] = 255;
        cell[oi + 2] = 255;
      } else {
        cell[oi] = mr;
        cell[oi + 1] = mg;
        cell[oi + 2] = mb;
      }
    }
  }

  const maxRadius = Math.max(3, Math.round(Math.max(bw, bh) * 0.045));
  const dilated = dilateRgb(cell, bw, bh, maxRadius);
  const blurRadius = Math.max(2, Math.round(maxRadius * 0.65));
  const smoothed = blurRgb(blurRgb(dilated, bw, bh, blurRadius), bw, bh, blurRadius);
  return { map: smoothed, bw, bh };
}

/**
 * Removes isolated scanner dust specks while keeping valid punctuation and thin hairlines.
 */
function despeckleAlpha(data: Uint8ClampedArray, w: number, h: number): void {
  const alphaCopy = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    alphaCopy[i] = data[i * 4 + 3];
  }

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const a = alphaCopy[p];
      if (a === 0) continue;

      let strong = 0;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const na = alphaCopy[(y + dy) * w + (x + dx)];
          sum += na;
          if (na > 36) strong++;
        }
      }

      if (strong === 0 || (strong === 1 && a < 165 && sum < 240)) {
        data[p * 4 + 3] = 0;
      }
    }
  }
}

/**
 * Smoothly thickens thin scanned pen/stamp strokes using a resolution-adaptive
 * soft circular brush so curves look naturally bold like a thicker pen nib.
 * Preserves the exact ink color from neighboring pixels (no dark/gray seam).
 */
function thickenInkStrokes(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  thickness: number
): void {
  const level = clamp01(thickness / 100);
  if (level <= 0.01) return;

  const maxRadius = Math.max(2, Math.min(7.5, Math.max(w, h) / 115));
  const radius = level * maxRadius;
  const outer = radius + 0.85;
  const ceilR = Math.ceil(outer);

  const offsets: Array<{ dx: number; dy: number; weight: number }> = [];
  for (let dy = -ceilR; dy <= ceilR; dy++) {
    for (let dx = -ceilR; dx <= ceilR; dx++) {
      if (dx === 0 && dy === 0) continue;
      const dist = Math.hypot(dx, dy);
      if (dist > outer) continue;
      const weight = dist <= radius ? 1 : (outer - dist) / 0.85;
      if (weight > 0.04) {
        offsets.push({ dx, dy, weight });
      }
    }
  }
  if (offsets.length === 0) return;

  // Gently boost faint thin strokes as thickness rises
  const densityBoost = 1 + level * 0.35;
  const totalPx = w * h;
  const src = new Uint8ClampedArray(data);
  const outA = new Float32Array(totalPx);
  const outR = new Uint8Array(totalPx);
  const outG = new Uint8Array(totalPx);
  const outB = new Uint8Array(totalPx);

  for (let p = 0; p < totalPx; p++) {
    const i = p * 4;
    const a = src[i + 3];
    if (a > 0) {
      outA[p] = Math.min(255, a * densityBoost);
      outR[p] = src[i];
      outG[p] = src[i + 1];
      outB[p] = src[i + 2];
    }
  }

  // Sparse scatter: only expand from real inked pixels (transparent paper is skipped)
  for (let y = 0; y < h; y++) {
    const rowP = y * w;
    for (let x = 0; x < w; x++) {
      const p = rowP + x;
      const si = p * 4;
      const sa = src[si + 3];
      if (sa <= 6) continue;

      const sr = src[si];
      const sg = src[si + 1];
      const sb = src[si + 2];
      const boosted = Math.min(255, sa * densityBoost);

      for (let k = 0; k < offsets.length; k++) {
        const off = offsets[k];
        const nx = x + off.dx;
        const ny = y + off.dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const np = ny * w + nx;
        const candA = boosted * off.weight;
        if (candA > outA[np]) {
          outA[np] = candA;
          outR[np] = sr;
          outG[np] = sg;
          outB[np] = sb;
        }
      }
    }
  }

  for (let p = 0; p < totalPx; p++) {
    const a = outA[p];
    if (a <= 0) continue;
    const i = p * 4;
    data[i] = outR[p];
    data[i + 1] = outG[p];
    data[i + 2] = outB[p];
    data[i + 3] = Math.min(255, Math.round(a));
  }
}

/**
 * Gently smooths anti-aliased edge transitions on alpha so low-res scans look crisp
 * and vector-clean without jagged stair-stepping.
 */
function smoothAlphaEdges(data: Uint8ClampedArray, w: number, h: number): void {
  const alphaCopy = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    alphaCopy[i] = data[i * 4 + 3];
  }

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const c = alphaCopy[p];
      const n = alphaCopy[p - w];
      const s = alphaCopy[p + w];
      const l = alphaCopy[p - 1];
      const r = alphaCopy[p + 1];

      // Only smooth along stroke boundaries so solid cores stay crisp
      const isEdge = (c > 0 && c < 248) || (c === 255 && (n < 120 || s < 120 || l < 120 || r < 120));
      if (!isEdge) continue;

      const nw = alphaCopy[p - w - 1];
      const ne = alphaCopy[p - w + 1];
      const sw = alphaCopy[p + w - 1];
      const se = alphaCopy[p + w + 1];

      const smoothed = (c * 8 + (n + s + l + r) * 2 + (nw + ne + sw + se)) / 20;
      data[p * 4 + 3] = Math.round(smoothed);
    }
  }
}

/**
 * Processes an uploaded signature or stamp data URL with:
 * - Local adaptive flat-field illumination flattening (removes uneven shadows & paper yellowing)
 * - Color-preserving un-premultiplied ink extraction (eliminates white/gray scan halos)
 * - Dust despeckling & smooth anti-aliased stroke edges
 * - Natural ink richness preservation (looks like real pen/stamp ink, not a photocopy)
 */
export function processImageDataUrl(
  sourceDataUrl: string,
  options: InkProcessSettings
): Promise<RenderedGraphic> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Format gambar tidak dapat dimuat.'));
    img.onload = () => {
      const maxDim = 1400;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      const d = imageData.data;
      const totalPx = w * h;

      // Detect if image already has real transparency (e.g. pre-cut PNG)
      let transparentCount = 0;
      for (let i = 3; i < d.length; i += 4) {
        if (d[i] < 200) transparentCount++;
      }
      const alreadyTransparent = transparentCount > totalPx * 0.08;

      const tintRgb = options.tintColor ? parseHexColor(options.tintColor) : null;
      const doBgFlatten = options.removeWhiteBg && !alreadyTransparent;
      const illum = doBgFlatten ? buildIlluminationMap(d, w, h) : null;

      // Soft extraction window driven by cleanup (0..100)
      const cleanNorm = clamp01(options.cleanup / 100);
      const intNorm = clamp01(options.intensity / 100);
      const lowCut = 0.06 + cleanNorm * 0.27;
      const band = 0.16 + (1 - cleanNorm) * 0.11;
      const highCut = Math.min(0.86, lowCut + band);
      const gamma = Math.pow(2, (50 - options.intensity) / 42);

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const r = d[i];
          const g = d[i + 1];
          const b = d[i + 2];
          const a = d[i + 3];
          if (a === 0) continue;

          if (doBgFlatten && illum) {
            // Bilinearly sample smooth local paper color
            const fx = (x / Math.max(1, w - 1)) * (illum.bw - 1);
            const fy = (y / Math.max(1, h - 1)) * (illum.bh - 1);
            const x0 = Math.floor(fx);
            const y0 = Math.floor(fy);
            const x1 = Math.min(illum.bw - 1, x0 + 1);
            const y1 = Math.min(illum.bh - 1, y0 + 1);
            const tx = fx - x0;
            const ty = fy - y0;

            const idx00 = (y0 * illum.bw + x0) * 3;
            const idx10 = (y0 * illum.bw + x1) * 3;
            const idx01 = (y1 * illum.bw + x0) * 3;
            const idx11 = (y1 * illum.bw + x1) * 3;

            const bgR = Math.max(
              95,
              (illum.map[idx00] * (1 - tx) + illum.map[idx10] * tx) * (1 - ty) +
                (illum.map[idx01] * (1 - tx) + illum.map[idx11] * tx) * ty
            );
            const bgG = Math.max(
              95,
              (illum.map[idx00 + 1] * (1 - tx) + illum.map[idx10 + 1] * tx) * (1 - ty) +
                (illum.map[idx01 + 1] * (1 - tx) + illum.map[idx11 + 1] * tx) * ty
            );
            const bgB = Math.max(
              95,
              (illum.map[idx00 + 2] * (1 - tx) + illum.map[idx10 + 2] * tx) * (1 - ty) +
                (illum.map[idx01 + 2] * (1 - tx) + illum.map[idx11 + 2] * tx) * ty
            );

            // Divide out uneven lighting/paper tint so paper = pure (1,1,1)
            const nr = clamp01(r / bgR);
            const ng = clamp01(g / bgG);
            const nb = clamp01(b / bgB);

            const minC = Math.min(nr, ng, nb);
            const maxC = Math.max(nr, ng, nb);
            const sat = maxC - minC;
            const inkDist = 1 - minC;
            // Boost chromatic ink (red/blue/purple/green stamps) over neutral shadows
            const signal = Math.max(inkDist, sat * 1.15);

            if (signal <= lowCut) {
              d[i + 3] = 0;
              continue;
            }

            const t = clamp01((signal - lowCut) / Math.max(0.01, highCut - lowCut));
            let alpha = t * t * (3 - 2 * t);
            alpha = Math.pow(alpha, gamma);
            if (!options.naturalInk) {
              alpha = alpha > 0.35 ? Math.min(1, alpha * 1.3) : alpha;
            }

            const outAlpha = Math.round(clamp01(alpha) * (a / 255) * 255);
            if (outAlpha <= 2) {
              d[i + 3] = 0;
              continue;
            }

            if (tintRgb) {
              // Subtle luminance variation preserves real gel/ballpoint pen feel
              const shade = options.naturalInk
                ? 0.85 + 0.15 * (1 - clamp01(inkDist * 1.1))
                : 1;
              d[i] = Math.round(clamp01((tintRgb[0] / 255) * shade) * 255);
              d[i + 1] = Math.round(clamp01((tintRgb[1] / 255) * shade) * 255);
              d[i + 2] = Math.round(clamp01((tintRgb[2] / 255) * shade) * 255);
              d[i + 3] = outAlpha;
            } else {
              // Un-premultiply paper white so ZERO gray/white halo remains around ink edges
              const safeA = Math.max(alpha, 0.14);
              let ur = clamp01((nr - (1 - alpha)) / safeA);
              let ug = clamp01((ng - (1 - alpha)) / safeA);
              let ub = clamp01((nb - (1 - alpha)) / safeA);

              // Subtle vibrancy + richness so scanned stamps/blue pens look freshly inked
              const lum = 0.299 * ur + 0.587 * ug + 0.114 * ub;
              const satBoost = 1.2;
              ur = clamp01(lum + (ur - lum) * satBoost);
              ug = clamp01(lum + (ug - lum) * satBoost);
              ub = clamp01(lum + (ub - lum) * satBoost);

              // Gentle ink deepening based on intensity slider
              const deepen = 1 + (intNorm - 0.45) * 0.42;
              ur = Math.pow(ur, Math.max(0.75, deepen));
              ug = Math.pow(ug, Math.max(0.75, deepen));
              ub = Math.pow(ub, Math.max(0.75, deepen));

              d[i] = Math.round(ur * 255);
              d[i + 1] = Math.round(ug * 255);
              d[i + 2] = Math.round(ub * 255);
              d[i + 3] = outAlpha;
            }
          } else {
            // Already transparent PNG or background removal disabled
            let nr = r / 255;
            let ng = g / 255;
            let nb = b / 255;
            const outA = Math.round(Math.pow(a / 255, Math.min(1.2, Math.max(0.7, gamma))) * 255);

            if (tintRgb) {
              const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
              const shade = options.naturalInk ? 0.85 + 0.15 * lum : 1;
              d[i] = Math.round(clamp01((tintRgb[0] / 255) * shade) * 255);
              d[i + 1] = Math.round(clamp01((tintRgb[1] / 255) * shade) * 255);
              d[i + 2] = Math.round(clamp01((tintRgb[2] / 255) * shade) * 255);
            } else {
              const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
              const satBoost = 1.12;
              nr = clamp01(lum + (nr - lum) * satBoost);
              ng = clamp01(lum + (ng - lum) * satBoost);
              nb = clamp01(lum + (nb - lum) * satBoost);
              d[i] = Math.round(nr * 255);
              d[i + 1] = Math.round(ng * 255);
              d[i + 2] = Math.round(nb * 255);
            }
            d[i + 3] = outA;
          }
        }
      }

      if (options.despeckle && options.removeWhiteBg) {
        despeckleAlpha(d, w, h);
      }
      if ((options.thickness ?? 0) > 0) {
        thickenInkStrokes(d, w, h, options.thickness ?? 0);
      }
      if (options.smoothEdges) {
        smoothAlphaEdges(d, w, h);
      }

      ctx.putImageData(imageData, 0, 0);

      const trimmed = trimTransparentCanvas(canvas, 12);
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
    img.src = sourceDataUrl;
  });
}

/**
 * Reads an uploaded image File into a crisp normalized data URL suitable for
 * live non-destructive ink refinement.
 */
export function readRawGraphicDataUrl(file: File, maxDim = 1400): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak dapat dimuat.'));
      img.onload = () => {
        const natW = img.naturalWidth || img.width || 1;
        const natH = img.naturalHeight || img.height || 1;
        const scale = Math.min(1, maxDim / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, w, h);
        const isOpaqueJpg = file.type === 'image/jpeg' || file.type === 'image/jpg';
        resolve(
          isOpaqueJpg
            ? canvas.toDataURL('image/jpeg', 0.92)
            : canvas.toDataURL('image/png')
        );
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function processUploadedSignature(
  file: File,
  settings: InkProcessSettings = DEFAULT_SIGNATURE_INK_SETTINGS
): Promise<{ graphic: RenderedGraphic; originalDataUrl: string; settings: InkProcessSettings }> {
  const originalDataUrl = await readRawGraphicDataUrl(file);
  const graphic = await processImageDataUrl(originalDataUrl, settings);
  return { graphic, originalDataUrl, settings: { ...settings } };
}

export async function processUploadedStamp(
  file: File,
  settings: InkProcessSettings = DEFAULT_STAMP_INK_SETTINGS
): Promise<{ graphic: RenderedGraphic; originalDataUrl: string; settings: InkProcessSettings }> {
  const originalDataUrl = await readRawGraphicDataUrl(file);
  const graphic = await processImageDataUrl(originalDataUrl, settings);
  return { graphic, originalDataUrl, settings: { ...settings } };
}
