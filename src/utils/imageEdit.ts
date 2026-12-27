/**
 * Reads an image File into a normalized PNG/JPEG data URL and natural aspect ratio.
 * Scales overly huge photos down smoothly to maxDim so client-side editing stays snappy.
 */
export function readEditableImage(
  file: File,
  maxDim = 1600
): Promise<{ dataUrl: string; width: number; height: number; aspectRatio: number; label: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Gagal membaca gambar "${file.name}".`));
    reader.onload = () => {
      const srcUrl = String(reader.result);
      const img = new Image();
      img.onerror = () => reject(new Error(`Berkas "${file.name}" bukan gambar yang valid.`));
      img.onload = () => {
        const natW = img.naturalWidth || 1;
        const natH = img.naturalHeight || 1;
        const scale = Math.min(1, maxDim / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, w, h);

        // Preserve PNG transparency; use JPEG for opaque photos if original was JPEG
        const useJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg';
        const dataUrl = useJpeg
          ? canvas.toDataURL('image/jpeg', 0.9)
          : canvas.toDataURL('image/png');

        resolve({
          dataUrl,
          width: w,
          height: h,
          aspectRatio: w / h,
          label: file.name.replace(/\.[^.]+$/, '') || 'Gambar',
        });
      };
      img.src = srcUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Applies optional grayscale & automatic white-background removal non-destructively
 * from the element's originalDataUrl.
 */
export function processEditableImage(
  originalDataUrl: string,
  options: { grayscale: boolean; removeWhiteBg: boolean }
): Promise<string> {
  if (!options.grayscale && !options.removeWhiteBg) {
    return Promise.resolve(originalDataUrl);
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Gagal memproses gambar.'));
    img.onload = () => {
      const w = img.naturalWidth || 1;
      const h = img.naturalHeight || 1;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;

      for (let i = 0; i < d.length; i += 4) {
        let r = d[i];
        let g = d[i + 1];
        let b = d[i + 2];
        let a = d[i + 3];

        if (options.removeWhiteBg && a > 0) {
          const minC = Math.min(r, g, b);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum > 240 && minC > 228) {
            a = 0;
          } else if (lum > 205 && minC > 190) {
            const fade = (240 - lum) / 35;
            a = Math.round(a * Math.max(0, Math.min(1, fade)));
          }
        }

        if (options.grayscale) {
          const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
          r = gray;
          g = gray;
          b = gray;
        }

        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = a;
      }

      ctx.putImageData(imgData, 0, 0);
      // Always output PNG when transparency may exist
      resolve(canvas.toDataURL('image/png'));
    };
    img.src = originalDataUrl;
  });
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

/**
 * Samples the dominant light background color just outside a normalized rectangle on the
 * rendered PDF canvas, so whiteout/replacement text blends naturally into tinted or white pages.
 */
export function sampleBackgroundHex(
  canvas: HTMLCanvasElement | null,
  normRect: { x: number; y: number; width: number; height: number }
): string {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return '#FFFFFF';
  const ctx = canvas.getContext('2d');
  if (!ctx) return '#FFFFFF';

  const cw = canvas.width;
  const ch = canvas.height;
  const x0 = Math.max(0, Math.floor(normRect.x * cw));
  const y0 = Math.max(0, Math.floor(normRect.y * ch));
  const x1 = Math.min(cw - 1, Math.ceil((normRect.x + normRect.width) * cw));
  const y1 = Math.min(ch - 1, Math.ceil((normRect.y + normRect.height) * ch));

  const samples: Array<{ r: number; g: number; b: number; lum: number }> = [];
  const pushPx = (px: number, py: number) => {
    const sx = Math.max(0, Math.min(cw - 1, px));
    const sy = Math.max(0, Math.min(ch - 1, py));
    try {
      const data = ctx.getImageData(sx, sy, 1, 1).data;
      const lum = 0.299 * data[0] + 0.587 * data[1] + 0.114 * data[2];
      samples.push({ r: data[0], g: data[1], b: data[2], lum });
    } catch {
      // Ignore canvas read error
    }
  };

  // Sample perimeter just outside the text box (top & bottom edges)
  const stepX = Math.max(1, Math.floor((x1 - x0) / 8));
  for (let x = x0; x <= x1; x += stepX) {
    pushPx(x, y0 - 2);
    pushPx(x, y1 + 2);
  }
  pushPx(x0 - 2, Math.floor((y0 + y1) / 2));
  pushPx(x1 + 2, Math.floor((y0 + y1) / 2));

  if (samples.length === 0) return '#FFFFFF';

  // Pick the brighter 50% (background paper rather than neighboring dark glyph ink)
  samples.sort((a, b) => b.lum - a.lum);
  const top = samples.slice(0, Math.max(1, Math.ceil(samples.length * 0.6)));
  const avgR = top.reduce((s, p) => s + p.r, 0) / top.length;
  const avgG = top.reduce((s, p) => s + p.g, 0) / top.length;
  const avgB = top.reduce((s, p) => s + p.b, 0) / top.length;

  return `#${toHexByte(avgR)}${toHexByte(avgG)}${toHexByte(avgB)}`;
}
