import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Info,
} from 'lucide-react';
import type {
  CompressionOptions,
  CompressionPreset,
  CompressionResult,
  LoadedPdf,
} from '../types/pdf';
import { downloadBytes, formatBytes, stripExtension } from '../utils/format';
import { compressPdf, generateSamplePdf, loadPdfFile } from '../utils/pdfEngine';
import { FileDropzone } from './FileDropzone';
import { ToolHeader } from './ToolHeader';

interface CompressToolProps {
  activePdf: LoadedPdf | null;
  onSetActivePdf: (pdf: LoadedPdf) => void;
  onBackHome: () => void;
}

const PRESETS: Array<{
  id: Exclude<CompressionPreset, 'custom'>;
  label: string;
  desc: string;
  dpi: number;
  quality: number;
}> = [
  { id: 'light', label: 'Ringan', desc: 'Kualitas tinggi, sangat tajam', dpi: 150, quality: 0.82 },
  { id: 'balanced', label: 'Seimbang', desc: 'Cocok untuk email & unggah', dpi: 115, quality: 0.62 },
  { id: 'maximum', label: 'Maksimal', desc: 'Ukuran terkecil, sangat hemat', dpi: 82, quality: 0.4 },
];

const QUICK_TARGETS_KB = [200, 500, 1024, 2048];

export const CompressTool: React.FC<CompressToolProps> = ({
  activePdf,
  onSetActivePdf,
  onBackHome,
}) => {
  const [options, setOptions] = useState<CompressionOptions>({
    engine: 'raster',
    preset: 'balanced',
    quality: 0.62,
    dpi: 115,
    grayscale: false,
    stripMetadata: true,
    useTargetSize: false,
    targetKb: 500,
  });

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompressionResult | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const handleOpenFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      const loaded = await loadPdfFile(file);
      onSetActivePdf(loaded);
      // Suggest sensible default target (~45% of original size)
      const suggested = Math.max(50, Math.round((loaded.size / 1024) * 0.45));
      setOptions((prev) => ({ ...prev, targetKb: suggested }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka PDF.');
    }
  };

  const handleLoadSample = async () => {
    setError(null);
    setResult(null);
    try {
      const sample = await generateSamplePdf('invoice');
      onSetActivePdf(sample);
    } catch {
      setError('Gagal membuat dokumen contoh.');
    }
  };

  const applyPreset = (id: Exclude<CompressionPreset, 'custom'>) => {
    const found = PRESETS.find((p) => p.id === id)!;
    setResult(null);
    setOptions((prev) => ({
      ...prev,
      preset: id,
      dpi: found.dpi,
      quality: found.quality,
      useTargetSize: false,
    }));
  };

  const handleCompress = async () => {
    if (!activePdf) return;
    setError(null);
    setProcessing(true);
    setProgress(6);
    setProgressLabel('Menyiapkan kompresi');
    try {
      const res = await compressPdf(activePdf.bytes, options, (pct, label) => {
        setProgress(pct);
        if (label) setProgressLabel(label);
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompresi PDF.');
    } finally {
      setProcessing(false);
    }
  };

  const outputFilename = activePdf ? `${stripExtension(activePdf.name)}_kompres.pdf` : 'kompres.pdf';

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      <ToolHeader
        title="Kompres Ukuran PDF"
        description="Perkecil ukuran berkas sesuai kebutuhan dengan preset, slider resolusi dan kualitas, atau target ukuran maksimal."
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
            title="Pilih berkas PDF untuk diperkecil ukurannya"
            subtitle="Atur tingkat kompresi secara fleksibel—cocok untuk lampiran email, formulir daring, atau pengarsipan."
            buttonLabel="Pilih Berkas PDF"
            onFilesSelected={(files) => void handleOpenFile(files)}
            onLoadSample={() => void handleLoadSample()}
          />
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
          {/* Left: Document summary & before/after result */}
          <div className="space-y-6">
            <div className="bg-white border border-[#E5DFD3] rounded-xl p-6 flex items-start gap-5">
              <div className="w-20 h-26 rounded-md border border-[#E5DFD3] bg-[#F6F3EC] overflow-hidden flex items-center justify-center shrink-0">
                {activePdf.thumbnailUrl ? (
                  <img
                    src={activePdf.thumbnailUrl}
                    alt={`Pratinjau ${activePdf.name}`}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <FileText className="w-6 h-6 text-[#7A7267]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-[#7A7267]">Berkas asli</p>
                <h2 className="text-[17px] font-semibold text-[#1A1715] truncate mt-0.5">
                  {activePdf.name}
                </h2>
                <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4 pt-4 border-t border-[#EFECE5]">
                  <div>
                    <p className="text-[12px] text-[#7A7267]">Ukuran awal</p>
                    <p className="text-[18px] font-mono tabular-nums font-semibold text-[#1A1715] mt-0.5">
                      {formatBytes(activePdf.size)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[12px] text-[#7A7267]">Jumlah halaman</p>
                    <p className="text-[18px] font-mono tabular-nums font-semibold text-[#1A1715] mt-0.5">
                      {activePdf.pageCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[12px] text-[#7A7267]">Rata-rata / halaman</p>
                    <p className="text-[18px] font-mono tabular-nums font-semibold text-[#1A1715] mt-0.5">
                      {formatBytes(activePdf.size / Math.max(1, activePdf.pageCount))}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {processing && (
              <div className="bg-white border border-[#E5DFD3] rounded-xl p-6 space-y-3">
                <div className="flex justify-between text-[14px]">
                  <span className="font-medium text-[#1A1715]">{progressLabel}</span>
                  <span className="font-mono tabular-nums text-[#575048]">{progress}%</span>
                </div>
                <div className="h-2.5 rounded-full bg-[#EFECE5] overflow-hidden">
                  <div
                    className="h-full bg-[#8C1D24] transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {result && !processing && (
              <div className="bg-white border border-[#E5DFD3] rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-[16px] font-semibold text-[#1A1715]">
                        {result.savedBytes > 0
                          ? `Ukuran berkurang ${result.savedPercent.toFixed(1)}%`
                          : 'Pemeriksaan selesai'}
                      </h3>
                      <p className="text-[13px] text-[#575048] mt-0.5">
                        {result.savedBytes > 0
                          ? `Menghemat ${formatBytes(result.savedBytes)} dari ukuran semula.`
                          : 'Berkas sudah berada pada ukuran optimal.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadBytes(result.bytes, outputFilename)}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-[14px] font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    Unduh Hasil
                  </button>
                </div>

                {/* Comparison Bars */}
                <div className="space-y-3 pt-4 border-t border-[#EFECE5]">
                  <div>
                    <div className="flex justify-between text-[13px] mb-1">
                      <span className="text-[#7A7267]">Asli</span>
                      <span className="font-mono tabular-nums text-[#1A1715]">{formatBytes(result.originalSize)}</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-[#E2E8F0] w-full" />
                  </div>
                  <div>
                    <div className="flex justify-between text-[13px] mb-1">
                      <span className="font-medium text-[#1A1715]">Hasil kompresi</span>
                      <span className="font-mono tabular-nums font-semibold text-[#15803D]">
                        {formatBytes(result.compressedSize)}
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-[#EFECE5] overflow-hidden">
                      <div
                        className="h-full bg-[#15803D] rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(4, Math.min(100, (result.compressedSize / Math.max(1, result.originalSize)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {options.engine === 'raster' && !result.usedLosslessFallback && (
                  <p className="text-[12px] text-[#7A7267] font-mono tabular-nums">
                    Setelan diterapkan: {result.usedDpi} DPI · Kualitas {Math.round(result.usedQuality * 100)}%
                    {options.grayscale ? ' · Hitam-putih' : ''}
                  </p>
                )}

                {result.note && (
                  <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-[#F8FAFC] border border-[#E5DFD3] text-[13px] text-[#575048]">
                    <Info className="w-4 h-4 text-[#7A7267] shrink-0 mt-0.5" />
                    <p>{result.note}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Adjustable Compression Controls */}
          <aside className="lg:sticky lg:top-[84px] bg-white border border-[#E5DFD3] rounded-xl p-5 space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-[#1A1715]">Metode kompresi</h2>
              <div className="mt-2.5 grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setOptions((p) => ({ ...p, engine: 'raster' }));
                  }}
                  className={`text-left px-3.5 py-2.5 rounded-lg border text-[13px] transition-colors ${
                    options.engine === 'raster'
                      ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                      : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                  }`}
                >
                  <p className="font-semibold">Kompresi Gambar (Ukuran Terkecil)</p>
                  <p className="text-[12px] text-[#7A7267] mt-0.5">
                    Ideal untuk PDF berisi foto, pindaian, atau batas unggah ketat.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setOptions((p) => ({ ...p, engine: 'lossless' }));
                  }}
                  className={`text-left px-3.5 py-2.5 rounded-lg border text-[13px] transition-colors ${
                    options.engine === 'lossless'
                      ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                      : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                  }`}
                >
                  <p className="font-semibold">Optimalisasi Ringan (Teks Tajam)</p>
                  <p className="text-[12px] text-[#7A7267] mt-0.5">
                    Menjaga teks tetap dapat disalin dan diseleksi tanpa rasterisasi.
                  </p>
                </button>
              </div>
            </div>

            {options.engine === 'raster' && (
              <>
                <div className="pt-4 border-t border-[#EFECE5]">
                  <p className="text-[13px] font-medium text-[#1A1715] mb-2">Tingkat kompresi</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.id)}
                        className={`py-2 px-1.5 rounded-lg border text-center transition-colors ${
                          options.preset === preset.id && !options.useTargetSize
                            ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                            : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                        }`}
                      >
                        <span className="block text-[12px] font-semibold">{preset.label}</span>
                        <span className="block text-[10.5px] font-mono text-[#7A7267] mt-0.5">
                          {preset.dpi} DPI
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom Sliders */}
                <div className={`space-y-4 ${options.useTargetSize ? 'opacity-50 pointer-events-none' : ''}`}>
                  <div>
                    <div className="flex justify-between text-[13px] text-[#575048] mb-1">
                      <span>Kualitas gambar</span>
                      <span className="font-mono tabular-nums font-medium text-[#1A1715]">
                        {Math.round(options.quality * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={0.95}
                      step={0.01}
                      value={options.quality}
                      onChange={(e) => {
                        setResult(null);
                        setOptions((p) => ({ ...p, preset: 'custom', quality: Number(e.target.value) }));
                      }}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[13px] text-[#575048] mb-1">
                      <span>Resolusi halaman</span>
                      <span className="font-mono tabular-nums font-medium text-[#1A1715]">
                        {options.dpi} DPI
                      </span>
                    </div>
                    <input
                      type="range"
                      min={72}
                      max={200}
                      step={4}
                      value={options.dpi}
                      onChange={(e) => {
                        setResult(null);
                        setOptions((p) => ({ ...p, preset: 'custom', dpi: Number(e.target.value) }));
                      }}
                      className="studio-slider w-full"
                    />
                  </div>
                </div>

                {/* Optional Target Size */}
                <div className="pt-4 border-t border-[#EFECE5] space-y-2.5">
                  <label className="flex items-center gap-2 text-[13px] font-medium text-[#1A1715]">
                    <input
                      type="checkbox"
                      checked={options.useTargetSize}
                      onChange={(e) => {
                        setResult(null);
                        setOptions((p) => ({ ...p, useTargetSize: e.target.checked }));
                      }}
                      className="accent-[#8C1D24]"
                    />
                    Tentukan target ukuran maksimal
                  </label>
                  {options.useTargetSize && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={20}
                          max={50000}
                          value={options.targetKb}
                          onChange={(e) =>
                            setOptions((p) => ({ ...p, targetKb: Math.max(20, Number(e.target.value) || 0) }))
                          }
                          className="flex-1 px-3 py-1.5 text-[13px] font-mono tabular-nums border border-[#D5CEC0] rounded-lg"
                        />
                        <span className="text-[13px] font-mono text-[#7A7267]">KB</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_TARGETS_KB.map((kb) => (
                          <button
                            key={kb}
                            type="button"
                            onClick={() => setOptions((p) => ({ ...p, targetKb: kb }))}
                            className="px-2 py-1 text-[11px] font-mono tabular-nums text-[#575048] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded"
                          >
                            {kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[13px] text-[#575048]">
                  <input
                    type="checkbox"
                    checked={options.grayscale}
                    onChange={(e) => {
                      setResult(null);
                      setOptions((p) => ({ ...p, grayscale: e.target.checked }));
                    }}
                    className="accent-[#8C1D24]"
                  />
                  Ubah ke hitam-putih (grayscale)
                </label>
              </>
            )}

            <label className="flex items-center gap-2 text-[13px] text-[#575048]">
              <input
                type="checkbox"
                checked={options.stripMetadata}
                onChange={(e) => {
                  setResult(null);
                  setOptions((p) => ({ ...p, stripMetadata: e.target.checked }));
                }}
                className="accent-[#8C1D24]"
              />
              Hapus metadata dokumen (penulis, judul)
            </label>

            <button
              type="button"
              onClick={() => void handleCompress()}
              disabled={processing}
              className="w-full py-2.5 px-4 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] rounded-lg transition-colors"
            >
              {processing ? 'Mengompresi...' : 'Kompres PDF Sekarang'}
            </button>
          </aside>
        </div>
      )}
    </div>
  );
};
