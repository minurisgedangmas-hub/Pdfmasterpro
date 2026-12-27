export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exponent);
  if (exponent === 0) return `${Math.round(value)} B`;
  if (value >= 100) return `${value.toFixed(0)} ${units[exponent]}`;
  if (value >= 10) return `${value.toFixed(1)} ${units[exponent]}`;
  return `${value.toFixed(2)} ${units[exponent]}`;
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function ensurePdfExtension(filename: string): string {
  const cleaned = filename.trim() || 'dokumen';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime = 'application/pdf'): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  downloadBlob(new Blob([copy], { type: mime }), filename);
}

/**
 * Parses a human-friendly 1-based page range string such as "1-3, 5, 8-10"
 * into a sorted, deduplicated list of 0-based page indices.
 */
export function parsePageRanges(input: string, totalPages: number): { indices: number[]; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) return { indices: [] };

  const result = new Set<number>();
  const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startRaw, endRaw, extra] = part.split('-').map((s) => s.trim());
      if (extra !== undefined || !startRaw || !endRaw) {
        return { indices: [], error: `Format rentang "${part}" tidak valid. Gunakan contoh: 1-3, 5.` };
      }
      const start = Number(startRaw);
      const end = Number(endRaw);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
        return { indices: [], error: `Nomor halaman pada "${part}" harus berupa angka bulat positif.` };
      }
      if (start > totalPages || end > totalPages) {
        return { indices: [], error: `Halaman melebihi jumlah total (${totalPages} halaman).` };
      }
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi; i++) {
        result.add(i - 1);
      }
    } else {
      const num = Number(part);
      if (!Number.isInteger(num) || num < 1) {
        return { indices: [], error: `Nomor halaman "${part}" tidak valid.` };
      }
      if (num > totalPages) {
        return { indices: [], error: `Halaman ${num} melebihi jumlah total (${totalPages} halaman).` };
      }
      result.add(num - 1);
    }
  }

  return { indices: Array.from(result).sort((a, b) => a - b) };
}

export function formatIndonesianDate(date = new Date()): string {
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
  ];
  const day = String(date.getDate()).padStart(2, '0');
  return `${day} ${months[date.getMonth()]} ${date.getFullYear()}`;
}

export function cloneBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}
