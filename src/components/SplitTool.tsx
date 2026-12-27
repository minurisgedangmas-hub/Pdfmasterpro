import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Download,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { LoadedPdf, SplitPageItem, ToolId } from '../types/pdf';
import { downloadBlob, formatBytes, parsePageRanges, uid } from '../utils/format';
import {
  exportSplitPdf,
  generateSamplePdf,
  loadPdfFile,
  loadPdfFromBytes,
  renderAllThumbnails,
} from '../utils/pdfEngine';
import { FileDropzone } from './FileDropzone';
import { ToolHeader } from './ToolHeader';

interface SplitToolProps {
  activePdf: LoadedPdf | null;
  onSetActivePdf: (pdf: LoadedPdf) => void;
  onBackHome: () => void;
  onSendToTool: (pdf: LoadedPdf, tool: ToolId) => void;
}

export const SplitTool: React.FC<SplitToolProps> = ({
  activePdf,
  onSetActivePdf,
  onBackHome,
  onSendToTool,
}) => {
  const [pages, setPages] = useState<SplitPageItem[]>([]);
  const [loadingThumbs, setLoadingThumbs] = useState(false);
  const [thumbProgress, setThumbProgress] = useState(0);
  const [rangeInput, setRangeInput] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [exportMode, setExportMode] = useState<'single' | 'zip'>('single');
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ blob: Blob; filename: string; pdfBytes?: Uint8Array } | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    if (!activePdf) {
      setPages([]);
      return;
    }

    const load = async () => {
      setLoadingThumbs(true);
      setThumbProgress(0);
      setError(null);
      setLastResult(null);
      setRangeInput('');
      setRangeError(null);
      try {
        const thumbs = await renderAllThumbnails(activePdf.bytes, 280, (pct) => {
          if (!cancelled) setThumbProgress(pct);
        });
        if (!cancelled) {
          setPages(
            thumbs.map((t) => ({
              id: uid('pg'),
              originalIndex: t.pageIndex,
              selected: true,
              rotation: 0,
              thumbnailUrl: t.dataUrl,
            }))
          );
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal merender halaman PDF.');
        }
      } finally {
        if (!cancelled) setLoadingThumbs(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [activePdf]);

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

  const toggleSelect = (id: string) => {
    setLastResult(null);
    setPages((prev) =>
      prev.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p))
    );
  };

  const rotatePage = (id: string) => {
    setLastResult(null);
    setPages((prev) =>
      prev.map((p) => (p.id === id ? { ...p, rotation: (p.rotation + 90) % 360 } : p))
    );
  };

  const removePage = (id: string) => {
    setLastResult(null);
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const selectPreset = (kind: 'all' | 'none' | 'odd' | 'even') => {
    setLastResult(null);
    setRangeError(null);
    setPages((prev) =>
      prev.map((p) => {
        const num = p.originalIndex + 1;
        if (kind === 'all') return { ...p, selected: true };
        if (kind === 'none') return { ...p, selected: false };
        if (kind === 'odd') return { ...p, selected: num % 2 === 1 };
        return { ...p, selected: num % 2 === 0 };
      })
    );
  };

  const applyRange = () => {
    if (!activePdf) return;
    const { indices, error: err } = parsePageRanges(rangeInput, activePdf.pageCount);
    if (err) {
      setRangeError(err);
      return;
    }
    setRangeError(null);
    if (indices.length === 0) return;
    const set = new Set(indices);
    setPages((prev) => prev.map((p) => ({ ...p, selected: set.has(p.originalIndex) })));
  };

  const selectedPages = pages.filter((p) => p.selected);

  const handleExport = async () => {
    if (!activePdf) return;
    if (selectedPages.length === 0) {
      setError('Pilih minimal 1 halaman untuk disimpan.');
      return;
    }
    setError(null);
    setProcessing(true);
    setProgress(10);
    setProgressLabel('Menyiapkan pemotongan');
    try {
      const res = await exportSplitPdf(
        activePdf.bytes,
        selectedPages,
        exportMode,
        activePdf.name,
        (pct, label) => {
          setProgress(pct);
          if (label) setProgressLabel(label);
        }
      );
      setLastResult(res);
      downloadBlob(res.blob, res.filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memotong berkas PDF.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      <ToolHeader
        title="Potong & Atur Halaman"
        description="Pilih halaman yang ingin diambil, masukkan rentang halaman, putar orientasi, atau pisahkan menjadi beberapa berkas."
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
            title="Pilih berkas PDF untuk dipotong"
            subtitle="Setiap halaman akan ditampilkan sebagai pratinjau agar Anda mudah memilih halaman yang dibutuhkan."
            buttonLabel="Pilih Berkas PDF"
            onFilesSelected={(files) => void handleOpenFile(files)}
            onLoadSample={() => void handleLoadSample()}
          />
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
          {/* Page Thumbnails Grid */}
          <div>
            {loadingThumbs ? (
              <div className="bg-white border border-[#E5DFD3] rounded-xl p-12 text-center">
                <p className="text-[14px] font-medium text-[#1A1715]">
                  Memuat pratinjau halaman...
                </p>
                <div className="mt-4 max-w-xs mx-auto h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                  <div
                    className="h-full bg-[#8C1D24] transition-all duration-150"
                    style={{ width: `${thumbProgress}%` }}
                  />
                </div>
                <p className="mt-2 text-[12px] font-mono tabular-nums text-[#7A7267]">{thumbProgress}%</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                {pages.map((page) => (
                  <div
                    key={page.id}
                    className={`group rounded-xl border p-3 transition-colors ${
                      page.selected
                        ? 'bg-white border-[#8C1D24]'
                        : 'bg-[#FBF9F5] border-[#E5DFD3] opacity-65 hover:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSelect(page.id)}
                      className="relative w-full aspect-[3/4] rounded-md bg-[#EFECE5] overflow-hidden flex items-center justify-center"
                      aria-pressed={page.selected}
                      aria-label={`Halaman ${page.originalIndex + 1}`}
                    >
                      <img
                        src={page.thumbnailUrl}
                        alt={`Halaman ${page.originalIndex + 1}`}
                        className="max-w-full max-h-full object-contain transition-transform duration-200"
                        style={{ transform: `rotate(${page.rotation}deg)` }}
                      />
                      <span
                        className={`absolute top-2 left-2 w-6 h-6 rounded-md flex items-center justify-center border transition-colors ${
                          page.selected
                            ? 'bg-[#8C1D24] border-[#8C1D24] text-white'
                            : 'bg-white/90 border-[#D5CEC0] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>

                    <div className="mt-2.5 flex items-center justify-between">
                      <span className="text-[12px] font-mono tabular-nums font-medium text-[#1A1715]">
                        Hal. {page.originalIndex + 1}
                        {page.rotation !== 0 ? ` · ${page.rotation}°` : ''}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => rotatePage(page.id)}
                          aria-label={`Putar halaman ${page.originalIndex + 1} 90 derajat`}
                          title="Putar 90°"
                          className="w-7 h-7 inline-flex items-center justify-center rounded text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] transition-colors"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removePage(page.id)}
                          aria-label={`Hapus halaman ${page.originalIndex + 1}`}
                          title="Hapus dari daftar"
                          className="w-7 h-7 inline-flex items-center justify-center rounded text-[#7A7267] hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Inspector */}
          <aside className="lg:sticky lg:top-[84px] bg-white border border-[#E5DFD3] rounded-xl p-5 space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-[#1A1715]">Seleksi halaman</h2>
              <p className="mt-1 text-[13px] text-[#7A7267] font-mono tabular-nums">
                {selectedPages.length} dari {pages.length} halaman dipilih
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => selectPreset('all')}
                className="py-1.5 px-3 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
              >
                Pilih semua
              </button>
              <button
                type="button"
                onClick={() => selectPreset('none')}
                className="py-1.5 px-3 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
              >
                Hapus pilihan
              </button>
              <button
                type="button"
                onClick={() => selectPreset('odd')}
                className="py-1.5 px-3 text-[13px] font-medium text-[#575048] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
              >
                Ganjil saja
              </button>
              <button
                type="button"
                onClick={() => selectPreset('even')}
                className="py-1.5 px-3 text-[13px] font-medium text-[#575048] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
              >
                Genap saja
              </button>
            </div>

            <div>
              <label htmlFor="page-range" className="block text-[13px] font-medium text-[#1A1715] mb-1.5">
                Rentang halaman
              </label>
              <div className="flex gap-2">
                <input
                  id="page-range"
                  type="text"
                  value={rangeInput}
                  onChange={(e) => setRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyRange();
                  }}
                  placeholder="Contoh: 1-2, 4"
                  className="flex-1 min-w-0 px-3 py-2 text-[13px] text-[#1A1715] bg-white border border-[#D5CEC0] rounded-lg focus:border-[#8C1D24]"
                />
                <button
                  type="button"
                  onClick={applyRange}
                  className="px-3 py-2 text-[13px] font-medium text-[#1A1715] border border-[#D5CEC0] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
                >
                  Terapkan
                </button>
              </div>
              {rangeError && (
                <p className="mt-1.5 text-[12px] text-[#B91C1C]">{rangeError}</p>
              )}
            </div>

            <div className="pt-4 border-t border-[#EFECE5]">
              <p className="text-[13px] font-medium text-[#1A1715] mb-2">Mode keluaran</p>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setExportMode('single')}
                  className={`text-left px-3.5 py-2.5 rounded-lg border text-[13px] transition-colors ${
                    exportMode === 'single'
                      ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                      : 'border-[#E5DFD3] hover:bg-[#F6F3EC] text-[#575048]'
                  }`}
                >
                  <p className="font-semibold">Ekstrak ke 1 berkas PDF</p>
                  <p className="text-[12px] text-[#7A7267] mt-0.5">Satukan halaman terpilih dalam satu PDF baru.</p>
                </button>
                <button
                  type="button"
                  onClick={() => setExportMode('zip')}
                  className={`text-left px-3.5 py-2.5 rounded-lg border text-[13px] transition-colors ${
                    exportMode === 'zip'
                      ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                      : 'border-[#E5DFD3] hover:bg-[#F6F3EC] text-[#575048]'
                  }`}
                >
                  <p className="font-semibold">Pisahkan per halaman (ZIP)</p>
                  <p className="text-[12px] text-[#7A7267] mt-0.5">Setiap halaman menjadi berkas PDF terpisah.</p>
                </button>
              </div>
            </div>

            {processing && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-[12px] text-[#575048]">
                  <span className="truncate pr-2">{progressLabel}</span>
                  <span className="font-mono tabular-nums shrink-0">{progress}%</span>
                </div>
                <div className="h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                  <div className="h-full bg-[#8C1D24] transition-all duration-150" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={processing || loadingThumbs || selectedPages.length === 0}
              className="w-full py-2.5 px-4 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              {processing
                ? 'Memproses...'
                : exportMode === 'single'
                ? `Simpan ${selectedPages.length} Halaman`
                : `Unduh ${selectedPages.length} PDF (ZIP)`}
            </button>

            {lastResult && !processing && (
              <div className="pt-4 border-t border-[#E5DFD3] space-y-2.5">
                <div className="flex items-start gap-2 text-[13px] text-[#15803D]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-medium">Berkas siap</p>
                    <p className="text-[#575048] text-[12px] truncate">{lastResult.filename}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadBlob(lastResult.blob, lastResult.filename)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Unduh Ulang
                </button>
                {lastResult.pdfBytes && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!lastResult.pdfBytes) return;
                      const loaded = await loadPdfFromBytes(lastResult.pdfBytes, lastResult.filename);
                      onSendToTool(loaded, 'sign');
                    }}
                    className="w-full py-1.5 px-3 text-[12px] font-medium text-[#575048] border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors"
                  >
                    Lanjut ke Stempel &amp; TTD
                  </button>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
