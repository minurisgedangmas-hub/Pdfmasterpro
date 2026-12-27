import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  ConvertMode,
  ImageOrientation,
  ImagePageSize,
  LoadedPdf,
  QueuedImage,
  ToolId,
} from '../types/pdf';
import {
  downloadBlob,
  downloadBytes,
  ensurePdfExtension,
  formatBytes,
  parsePageRanges,
  uid,
} from '../utils/format';
import {
  convertImagesToPdf,
  convertPdfToDocx,
  convertPdfToHtml,
  convertPdfToImages,
  convertPdfToText,
  generateSamplePdf,
  loadPdfFile,
  loadPdfFromBytes,
  readImageDimensions,
} from '../utils/pdfEngine';
import { FileDropzone } from './FileDropzone';
import { ToolHeader } from './ToolHeader';

interface ConvertToolProps {
  activePdf: LoadedPdf | null;
  initialMode?: ConvertMode;
  initialImages: QueuedImage[];
  onConsumeInitialImages: () => void;
  onSetActivePdf: (pdf: LoadedPdf) => void;
  onBackHome: () => void;
  onSendToTool: (pdf: LoadedPdf, tool: ToolId) => void;
}

const MODES: Array<{ id: ConvertMode; label: string; shortDesc: string }> = [
  { id: 'pdf-to-image', label: 'PDF ke Gambar', shortDesc: 'PNG atau JPG (ZIP)' },
  { id: 'image-to-pdf', label: 'Gambar ke PDF', shortDesc: 'PNG, JPG, WebP' },
  { id: 'pdf-to-docx', label: 'PDF ke Word', shortDesc: 'Dokumen .docx' },
  { id: 'pdf-to-txt', label: 'PDF ke Teks', shortDesc: 'Teks polos .txt' },
  { id: 'pdf-to-html', label: 'PDF ke HTML', shortDesc: 'Halaman web .html' },
];

export const ConvertTool: React.FC<ConvertToolProps> = ({
  activePdf,
  initialMode = 'pdf-to-image',
  initialImages,
  onConsumeInitialImages,
  onSetActivePdf,
  onBackHome,
  onSendToTool,
}) => {
  const [mode, setMode] = useState<ConvertMode>(initialMode);

  // PDF -> Image options
  const [imgFormat, setImgFormat] = useState<'png' | 'jpeg'>('png');
  const [imgDpi, setImgDpi] = useState(150);
  const [imgQuality, setImgQuality] = useState(0.9);
  const [pageRange, setPageRange] = useState('');

  // Image -> PDF state
  const [images, setImages] = useState<QueuedImage[]>([]);
  const [pageSize, setPageSize] = useState<ImagePageSize>('a4');
  const [orientation, setOrientation] = useState<ImageOrientation>('portrait');
  const [marginPt, setMarginPt] = useState(24);
  const [imgPdfName, setImgPdfName] = useState('gambar_ke_pdf.pdf');
  const addImgInputRef = useRef<HTMLInputElement>(null);

  // Shared processing/output state
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultPdfBytes, setResultPdfBytes] = useState<Uint8Array | null>(null);
  const [resultFilename, setResultFilename] = useState('');
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const replacePdfRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialImages.length > 0) {
      setImages((prev) => [...prev, ...initialImages]);
      onConsumeInitialImages();
    }
  }, [initialImages, onConsumeInitialImages]);

  const resetResult = () => {
    setResultBlob(null);
    setResultPdfBytes(null);
    setResultFilename('');
    setTextPreview(null);
    setError(null);
  };

  const handleModeChange = (next: ConvertMode) => {
    setMode(next);
    resetResult();
  };

  const handleOpenPdf = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    resetResult();
    try {
      const loaded = await loadPdfFile(file);
      onSetActivePdf(loaded);
      setPageRange('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuka PDF.');
    }
  };

  const handleLoadSample = async () => {
    resetResult();
    try {
      const sample = await generateSamplePdf('invoice');
      onSetActivePdf(sample);
      setPageRange('');
    } catch {
      setError('Gagal membuat dokumen contoh.');
    }
  };

  const handleAddImages = async (files: File[]) => {
    resetResult();
    const valid = files.filter((f) => f.type.startsWith('image/'));
    if (valid.length === 0) {
      setError('Harap pilih berkas gambar (PNG, JPG, atau WebP).');
      return;
    }
    const added: QueuedImage[] = [];
    for (const file of valid) {
      try {
        const dims = await readImageDimensions(file);
        added.push({
          id: uid('img'),
          name: file.name,
          size: file.size,
          file,
          previewUrl: dims.previewUrl,
          width: dims.width,
          height: dims.height,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : `Gagal memuat ${file.name}.`);
      }
    }
    if (added.length > 0) {
      setImages((prev) => [...prev, ...added]);
    }
  };

  const moveImage = (from: number, to: number) => {
    if (to < 0 || to >= images.length) return;
    resetResult();
    setImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const removeImage = (id: string) => {
    resetResult();
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleConvert = async () => {
    resetResult();
    setProcessing(true);
    setProgress(8);
    setProgressLabel('Memulai konversi');

    try {
      if (mode === 'image-to-pdf') {
        if (images.length === 0) {
          setError('Tambahkan minimal 1 gambar terlebih dahulu.');
          setProcessing(false);
          return;
        }
        const bytes = await convertImagesToPdf(
          images,
          { pageSize, orientation, marginPt },
          (pct, label) => {
            setProgress(pct);
            if (label) setProgressLabel(label);
          }
        );
        const filename = ensurePdfExtension(imgPdfName);
        setResultPdfBytes(bytes);
        setResultFilename(filename);
        downloadBytes(bytes, filename);
        return;
      }

      if (!activePdf) {
        setError('Pilih berkas PDF terlebih dahulu.');
        setProcessing(false);
        return;
      }

      if (mode === 'pdf-to-image') {
        let indices: number[] = [];
        if (pageRange.trim()) {
          const parsed = parsePageRanges(pageRange, activePdf.pageCount);
          if (parsed.error) {
            setError(parsed.error);
            setProcessing(false);
            return;
          }
          indices = parsed.indices;
        }
        const res = await convertPdfToImages(
          activePdf.bytes,
          {
            format: imgFormat,
            dpi: imgDpi,
            quality: imgQuality,
            pageIndices: indices,
            baseName: activePdf.name,
          },
          (pct, label) => {
            setProgress(pct);
            if (label) setProgressLabel(label);
          }
        );
        setResultBlob(res.blob);
        setResultFilename(res.filename);
        downloadBlob(res.blob, res.filename);
      } else if (mode === 'pdf-to-docx') {
        const res = await convertPdfToDocx(activePdf.bytes, activePdf.name, (pct, label) => {
          setProgress(pct);
          if (label) setProgressLabel(label);
        });
        setResultBlob(res.blob);
        setResultFilename(res.filename);
        setTextPreview(res.preview);
        downloadBlob(res.blob, res.filename);
      } else if (mode === 'pdf-to-txt') {
        const res = await convertPdfToText(activePdf.bytes, activePdf.name, (pct, label) => {
          setProgress(pct);
          if (label) setProgressLabel(label);
        });
        setResultBlob(res.blob);
        setResultFilename(res.filename);
        setTextPreview(res.preview);
        downloadBlob(res.blob, res.filename);
      } else if (mode === 'pdf-to-html') {
        const res = await convertPdfToHtml(activePdf.bytes, activePdf.name, (pct, label) => {
          setProgress(pct);
          if (label) setProgressLabel(label);
        });
        setResultBlob(res.blob);
        setResultFilename(res.filename);
        setTextPreview(res.preview);
        downloadBlob(res.blob, res.filename);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat mengonversi berkas.');
    } finally {
      setProcessing(false);
    }
  };

  const handleCopyText = async () => {
    if (!textPreview) return;
    try {
      await navigator.clipboard.writeText(textPreview);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const isPdfSource = mode !== 'image-to-pdf';

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      <ToolHeader
        title="Konversi File"
        description="Ubah PDF ke gambar, Word, teks, atau HTML, serta susun kumpulan gambar menjadi berkas PDF."
        onBackHome={onBackHome}
        meta={
          isPdfSource && activePdf
            ? `${activePdf.name} · ${activePdf.pageCount} halaman · ${formatBytes(activePdf.size)}`
            : !isPdfSource && images.length > 0
            ? `${images.length} gambar · ${formatBytes(images.reduce((s, i) => s + i.size, 0))}`
            : undefined
        }
        actions={
          isPdfSource && activePdf ? (
            <>
              <input
                ref={replacePdfRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  if (picked.length > 0) void handleOpenPdf(picked);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => replacePdfRef.current?.click()}
                className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                Ganti PDF
              </button>
            </>
          ) : !isPdfSource && images.length > 0 ? (
            <>
              <input
                ref={addImgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  if (picked.length > 0) void handleAddImages(picked);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => addImgInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Tambah Gambar
              </button>
            </>
          ) : undefined
        }
      />

      {/* Mode Selector Bar */}
      <div className="mt-6 flex items-center gap-2 overflow-x-auto pb-1">
        {MODES.map((m) => {
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => handleModeChange(m.id)}
              className={`px-4 py-2.5 rounded-lg border text-left transition-colors shrink-0 ${
                active
                  ? 'border-[#8C1D24] bg-white text-[#1A1715]'
                  : 'border-[#E5DFD3] bg-[#FBF9F5] text-[#575048] hover:bg-white hover:text-[#1A1715]'
              }`}
            >
              <span className="block text-[13px] font-semibold whitespace-nowrap">{m.label}</span>
              <span className="block text-[11px] text-[#7A7267] whitespace-nowrap mt-0.5">{m.shortDesc}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="mt-5 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* IMAGE -> PDF */}
      {!isPdfSource ? (
        images.length === 0 ? (
          <div className="mt-6">
            <FileDropzone
              accept="image/png,image/jpeg,image/webp"
              multiple
              title="Pilih gambar untuk diubah menjadi PDF"
              subtitle="Unggah satu atau beberapa gambar PNG, JPG, atau WebP, lalu atur urutan dan ukuran kertas."
              buttonLabel="Pilih Gambar"
              onFilesSelected={(files) => void handleAddImages(files)}
            />
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
            <div className="bg-white border border-[#E5DFD3] rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-[#E5DFD3] text-[13px] text-[#7A7267]">
                Urutan gambar menjadi halaman PDF
              </div>
              <ul className="divide-y divide-[#EFECE5]">
                {images.map((img, idx) => (
                  <li key={img.id} className="flex items-center gap-4 px-5 py-3">
                    <span className="w-6 text-[12px] font-mono tabular-nums text-[#7A7267]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <img
                      src={img.previewUrl}
                      alt={img.name}
                      className="w-12 h-12 rounded object-cover border border-[#E5DFD3] bg-[#F6F3EC] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-[#1A1715] truncate">{img.name}</p>
                      <p className="text-[12px] text-[#7A7267] font-mono tabular-nums">
                        {img.width}×{img.height} px · {formatBytes(img.size)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveImage(idx, idx - 1)}
                        disabled={idx === 0}
                        aria-label="Naikkan"
                        className="w-8 h-8 inline-flex items-center justify-center rounded hover:bg-[#EFECE5] disabled:opacity-30"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveImage(idx, idx + 1)}
                        disabled={idx === images.length - 1}
                        aria-label="Turunkan"
                        className="w-8 h-8 inline-flex items-center justify-center rounded hover:bg-[#EFECE5] disabled:opacity-30"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeImage(img.id)}
                        aria-label="Hapus gambar"
                        className="w-8 h-8 inline-flex items-center justify-center rounded text-[#7A7267] hover:text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <aside className="lg:sticky lg:top-[84px] bg-white border border-[#E5DFD3] rounded-xl p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-[#1A1715]">Tata letak PDF</h2>

              <div>
                <p className="text-[13px] font-medium text-[#575048] mb-1.5">Ukuran halaman</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'a4', label: 'A4' },
                      { id: 'letter', label: 'Letter' },
                      { id: 'fit', label: 'Sesuai' },
                    ] as Array<{ id: ImagePageSize; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPageSize(opt.id)}
                      className={`py-2 text-[13px] font-medium rounded-lg border transition-colors ${
                        pageSize === opt.id
                          ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                          : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {pageSize !== 'fit' && (
                <>
                  <div>
                    <p className="text-[13px] font-medium text-[#575048] mb-1.5">Orientasi</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setOrientation('portrait')}
                        className={`py-2 text-[13px] font-medium rounded-lg border ${
                          orientation === 'portrait'
                            ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                            : 'border-[#E5DFD3] text-[#575048]'
                        }`}
                      >
                        Potret
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrientation('landscape')}
                        className={`py-2 text-[13px] font-medium rounded-lg border ${
                          orientation === 'landscape'
                            ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                            : 'border-[#E5DFD3] text-[#575048]'
                        }`}
                      >
                        Lanskap
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-[13px] font-medium text-[#575048] mb-1.5">Margin tepi</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { v: 0, label: '0' },
                        { v: 24, label: 'Kecil' },
                        { v: 48, label: 'Sedang' },
                      ].map((m) => (
                        <button
                          key={m.v}
                          type="button"
                          onClick={() => setMarginPt(m.v)}
                          className={`py-1.5 text-[12px] font-medium rounded-lg border ${
                            marginPt === m.v
                              ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                              : 'border-[#E5DFD3] text-[#575048]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <div>
                <label htmlFor="img-pdf-name" className="block text-[13px] font-medium text-[#575048] mb-1">
                  Nama berkas
                </label>
                <input
                  id="img-pdf-name"
                  type="text"
                  value={imgPdfName}
                  onChange={(e) => setImgPdfName(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] border border-[#D5CEC0] rounded-lg"
                />
              </div>

              {processing && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[12px] text-[#575048]">
                    <span className="truncate">{progressLabel}</span>
                    <span className="font-mono tabular-nums">{progress}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                    <div className="h-full bg-[#8C1D24]" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleConvert()}
                disabled={processing}
                className="w-full py-2.5 px-4 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] rounded-lg transition-colors"
              >
                {processing ? 'Menyusun PDF...' : `Buat PDF (${images.length} gambar)`}
              </button>

              {resultPdfBytes && !processing && (
                <div className="pt-4 border-t border-[#E5DFD3] space-y-2">
                  <div className="flex items-start gap-2 text-[13px] text-[#15803D]">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-medium">PDF berhasil dibuat</p>
                      <p className="text-[12px] text-[#575048] truncate">
                        {resultFilename} · {formatBytes(resultPdfBytes.byteLength)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadBytes(resultPdfBytes, resultFilename)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 text-[13px] font-medium bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    Unduh Ulang
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const loaded = await loadPdfFromBytes(resultPdfBytes, resultFilename);
                      onSendToTool(loaded, 'compress');
                    }}
                    className="w-full py-1.5 text-[12px] font-medium text-[#575048] border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg"
                  >
                    Lanjut Kompres PDF
                  </button>
                </div>
              )}
            </aside>
          </div>
        )
      ) : !activePdf ? (
        <div className="mt-6">
          <FileDropzone
            accept="application/pdf,.pdf"
            title="Pilih berkas PDF untuk dikonversi"
            subtitle="Konversi berlangsung cepat langsung di peramban tanpa mengirim dokumen ke server."
            buttonLabel="Pilih Berkas PDF"
            onFilesSelected={(files) => void handleOpenPdf(files)}
            onLoadSample={() => void handleLoadSample()}
          />
        </div>
      ) : (
        /* PDF -> IMAGE / DOCX / TXT / HTML */
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
          {/* Preview / Source Card */}
          <div className="bg-white border border-[#E5DFD3] rounded-xl p-6 space-y-5">
            <div className="flex items-start gap-4">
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
              <div className="min-w-0">
                <p className="text-[12px] text-[#7A7267]">Dokumen sumber</p>
                <h2 className="text-[16px] font-semibold text-[#1A1715] truncate mt-0.5">
                  {activePdf.name}
                </h2>
                <p className="text-[13px] text-[#7A7267] font-mono tabular-nums mt-1">
                  {activePdf.pageCount} halaman · {formatBytes(activePdf.size)}
                </p>
                {mode !== 'pdf-to-image' && (
                  <p className="mt-3 text-[13px] text-[#575048] leading-relaxed">
                    Konversi ini mengekstrak seluruh teks yang dapat dibaca per halaman. Untuk PDF hasil pindaian foto (gambar tanpa lapisan teks), pilih format <strong className="font-semibold text-[#1A1715]">PDF ke Gambar</strong>.
                  </p>
                )}
              </div>
            </div>

            {textPreview !== null && (
              <div className="pt-5 border-t border-[#E5DFD3] space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-[#1A1715]">Pratinjau teks hasil ekstraksi</h3>
                  <button
                    type="button"
                    onClick={() => void handleCopyText()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[#575048] hover:text-[#1A1715] hover:bg-[#EFECE5] rounded-md transition-colors"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Tersalin' : 'Salin Teks'}
                  </button>
                </div>
                <pre className="p-4 rounded-lg bg-[#F6F3EC] border border-[#E5DFD3] text-[12.5px] leading-relaxed text-[#1A1715] font-mono whitespace-pre-wrap max-h-[380px] overflow-auto">
                  {textPreview}
                </pre>
              </div>
            )}
          </div>

          {/* Right Options Inspector */}
          <aside className="lg:sticky lg:top-[84px] bg-white border border-[#E5DFD3] rounded-xl p-5 space-y-5">
            <h2 className="text-[15px] font-semibold text-[#1A1715]">
              Pengaturan {MODES.find((m) => m.id === mode)?.label}
            </h2>

            {mode === 'pdf-to-image' ? (
              <div className="space-y-4">
                <div>
                  <p className="text-[13px] font-medium text-[#575048] mb-1.5">Format gambar</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setImgFormat('png')}
                      className={`py-2 text-[13px] font-medium rounded-lg border ${
                        imgFormat === 'png'
                          ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                          : 'border-[#E5DFD3] text-[#575048]'
                      }`}
                    >
                      PNG (Tajam)
                    </button>
                    <button
                      type="button"
                      onClick={() => setImgFormat('jpeg')}
                      className={`py-2 text-[13px] font-medium rounded-lg border ${
                        imgFormat === 'jpeg'
                          ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                          : 'border-[#E5DFD3] text-[#575048]'
                      }`}
                    >
                      JPG (Ringkas)
                    </button>
                  </div>
                </div>

                <div>
                  <p className="text-[13px] font-medium text-[#575048] mb-1.5">Resolusi (DPI)</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { v: 72, label: '72 DPI', sub: 'Layar' },
                      { v: 150, label: '150 DPI', sub: 'Standar' },
                      { v: 300, label: '300 DPI', sub: 'Cetak' },
                    ].map((d) => (
                      <button
                        key={d.v}
                        type="button"
                        onClick={() => setImgDpi(d.v)}
                        className={`py-2 px-1 rounded-lg border text-center ${
                          imgDpi === d.v
                            ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                            : 'border-[#E5DFD3] text-[#575048]'
                        }`}
                      >
                        <span className="block text-[12px] font-mono tabular-nums font-semibold">{d.label}</span>
                        <span className="block text-[11px] text-[#7A7267]">{d.sub}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {imgFormat === 'jpeg' && (
                  <div>
                    <div className="flex justify-between text-[13px] text-[#575048] mb-1">
                      <span>Kualitas JPG</span>
                      <span className="font-mono tabular-nums">{Math.round(imgQuality * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={0.98}
                      step={0.02}
                      value={imgQuality}
                      onChange={(e) => setImgQuality(Number(e.target.value))}
                      className="studio-slider w-full"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="conv-range" className="block text-[13px] font-medium text-[#575048] mb-1">
                    Halaman (kosongkan untuk semua)
                  </label>
                  <input
                    id="conv-range"
                    type="text"
                    value={pageRange}
                    onChange={(e) => setPageRange(e.target.value)}
                    placeholder={`Contoh: 1 atau 1-${Math.min(2, activePdf.pageCount)}`}
                    className="w-full px-3 py-2 text-[13px] border border-[#D5CEC0] rounded-lg"
                  />
                  <p className="mt-1 text-[11px] text-[#7A7267]">
                    Jika lebih dari 1 halaman, gambar dikemas otomatis ke dalam berkas ZIP.
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-[#575048] leading-relaxed">
                Seluruh {activePdf.pageCount} halaman akan dikonversi secara terstruktur menjadi{' '}
                <strong className="font-semibold text-[#1A1715]">
                  {mode === 'pdf-to-docx'
                    ? 'dokumen Microsoft Word (.docx)'
                    : mode === 'pdf-to-txt'
                    ? 'berkas teks polos (.txt)'
                    : 'halaman web siap baca (.html)'}
                </strong>
                .
              </p>
            )}

            {processing && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-[12px] text-[#575048]">
                  <span className="truncate">{progressLabel}</span>
                  <span className="font-mono tabular-nums">{progress}%</span>
                </div>
                <div className="h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                  <div className="h-full bg-[#8C1D24]" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleConvert()}
              disabled={processing}
              className="w-full py-2.5 px-4 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] rounded-lg transition-colors"
            >
              {processing ? 'Mengonversi...' : 'Konversi & Unduh'}
            </button>

            {resultBlob && !processing && (
              <div className="pt-4 border-t border-[#E5DFD3] space-y-2.5">
                <div className="flex items-start gap-2 text-[13px] text-[#15803D]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-medium">Konversi selesai</p>
                    <p className="text-[12px] text-[#575048] truncate">
                      {resultFilename} · {formatBytes(resultBlob.size)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadBlob(resultBlob, resultFilename)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 text-[13px] font-medium bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg"
                >
                  <Download className="w-4 h-4" />
                  Unduh Ulang
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
