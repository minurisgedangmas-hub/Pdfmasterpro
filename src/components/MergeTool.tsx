import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileText,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import type { LoadedPdf, ToolId } from '../types/pdf';
import {
  downloadBytes,
  ensurePdfExtension,
  formatBytes,
} from '../utils/format';
import { generateSamplePdf, loadPdfFile, loadPdfFromBytes, mergePdfs } from '../utils/pdfEngine';
import { FileDropzone } from './FileDropzone';
import { ToolHeader } from './ToolHeader';

interface MergeToolProps {
  initialQueue: LoadedPdf[];
  onConsumeInitialQueue: () => void;
  onBackHome: () => void;
  onSendToTool: (pdf: LoadedPdf, tool: ToolId) => void;
}

export const MergeTool: React.FC<MergeToolProps> = ({
  initialQueue,
  onConsumeInitialQueue,
  onBackHome,
  onSendToTool,
}) => {
  const [items, setItems] = useState<LoadedPdf[]>([]);
  const [outputName, setOutputName] = useState('dokumen_gabungan.pdf');
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [resultName, setResultName] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const addInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialQueue.length > 0) {
      setItems((prev) => [...prev, ...initialQueue]);
      onConsumeInitialQueue();
    }
  }, [initialQueue, onConsumeInitialQueue]);

  const handleAddFiles = async (files: File[]) => {
    setError(null);
    setResultBytes(null);
    const pdfFiles = files.filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfFiles.length === 0) {
      setError('Harap pilih berkas berformat PDF (.pdf).');
      return;
    }

    setLoadingFiles(true);
    const loaded: LoadedPdf[] = [];
    const errors: string[] = [];

    for (const file of pdfFiles) {
      try {
        loaded.push(await loadPdfFile(file));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Gagal membuka ${file.name}.`);
      }
    }

    if (loaded.length > 0) {
      setItems((prev) => [...prev, ...loaded]);
    }
    if (errors.length > 0) {
      setError(errors.join(' '));
    }
    setLoadingFiles(false);
  };

  const handleLoadSamples = async () => {
    setError(null);
    setResultBytes(null);
    setLoadingFiles(true);
    try {
      const first = await generateSamplePdf('invoice');
      const second = await generateSamplePdf('appendix');
      setItems((prev) => [...prev, first, second]);
    } catch {
      setError('Gagal membuat dokumen contoh.');
    } finally {
      setLoadingFiles(false);
    }
  };

  const moveItem = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    setResultBytes(null);
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const removeItem = (id: string) => {
    setResultBytes(null);
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleMerge = async () => {
    if (items.length < 2) {
      setError('Tambahkan minimal 2 berkas PDF untuk digabungkan.');
      return;
    }
    setError(null);
    setProcessing(true);
    setProgress(5);
    setProgressLabel('Menyiapkan penggabungan');
    try {
      const bytes = await mergePdfs(items, (pct, label) => {
        setProgress(pct);
        if (label) setProgressLabel(label);
      });
      const finalName = ensurePdfExtension(outputName);
      setResultBytes(bytes);
      setResultName(finalName);
      downloadBytes(bytes, finalName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat menggabungkan PDF.');
    } finally {
      setProcessing(false);
    }
  };

  const handleContinueTo = async (tool: ToolId) => {
    if (!resultBytes) return;
    const loaded = await loadPdfFromBytes(resultBytes, resultName);
    onSendToTool(loaded, tool);
  };

  const totalPages = items.reduce((sum, it) => sum + it.pageCount, 0);
  const totalSize = items.reduce((sum, it) => sum + it.size, 0);

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      <ToolHeader
        title="Gabungkan PDF"
        description="Satukan beberapa berkas PDF menjadi satu dokumen dan atur urutannya dengan menyeret daftar."
        onBackHome={onBackHome}
        meta={
          items.length > 0
            ? `${items.length} berkas · ${totalPages} total halaman · ${formatBytes(totalSize)}`
            : undefined
        }
        actions={
          items.length > 0 ? (
            <>
              <input
                ref={addInputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  if (picked.length > 0) void handleAddFiles(picked);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => addInputRef.current?.click()}
                disabled={loadingFiles || processing}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Tambah PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  setItems([]);
                  setResultBytes(null);
                  setError(null);
                }}
                disabled={processing}
                className="px-3.5 py-2 text-[13px] font-medium text-[#575048] hover:text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg transition-colors whitespace-nowrap"
              >
                Kosongkan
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

      {items.length === 0 ? (
        <div className="mt-8">
          <FileDropzone
            accept="application/pdf,.pdf"
            multiple
            title="Pilih beberapa berkas PDF untuk digabungkan"
            subtitle="Anda dapat memilih dua atau lebih berkas sekaligus, lalu mengatur urutannya sebelum menyimpan."
            buttonLabel="Pilih Berkas PDF"
            helperText="Tanpa batas jumlah berkas · Diproses sepenuhnya di peramban Anda"
            onFilesSelected={(files) => void handleAddFiles(files)}
            onLoadSample={() => void handleLoadSamples()}
            sampleLabel="Muat 2 Dokumen Contoh"
            loading={loadingFiles}
          />
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
          {/* File Queue */}
          <div className="bg-white border border-[#E5DFD3] rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5DFD3] flex items-center justify-between text-[13px] text-[#7A7267]">
              <span>Urutan penggabungan (atas ke bawah)</span>
              <span>Seret ikon garis untuk memindah</span>
            </div>

            <ul className="divide-y divide-[#EFECE5]">
              {items.map((item, idx) => (
                <li
                  key={item.id}
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) {
                      moveItem(dragIndex, idx);
                    }
                    setDragIndex(null);
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`flex items-center gap-4 px-4 sm:px-5 py-3.5 transition-colors ${
                    dragIndex === idx ? 'bg-[#FBF1F2]' : 'hover:bg-[#FBF9F5]'
                  }`}
                >
                  <span
                    className="text-[#A39A8C] hover:text-[#575048] cursor-grab active:cursor-grabbing shrink-0"
                    title="Seret untuk mengubah urutan"
                  >
                    <GripVertical className="w-4 h-4" />
                  </span>

                  <span className="w-6 text-[13px] font-mono tabular-nums text-[#7A7267] shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>

                  <div className="w-11 h-14 rounded border border-[#E5DFD3] bg-[#F6F3EC] overflow-hidden flex items-center justify-center shrink-0">
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={`Pratinjau ${item.name}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <FileText className="w-4 h-4 text-[#7A7267]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-medium text-[#1A1715] truncate">{item.name}</p>
                    <p className="mt-0.5 text-[12px] text-[#7A7267] font-mono tabular-nums">
                      {item.pageCount} halaman · {formatBytes(item.size)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveItem(idx, idx - 1)}
                      disabled={idx === 0 || processing}
                      aria-label={`Pindahkan ${item.name} ke atas`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] disabled:opacity-30 transition-colors"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItem(idx, idx + 1)}
                      disabled={idx === items.length - 1 || processing}
                      aria-label={`Pindahkan ${item.name} ke bawah`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#575048] hover:bg-[#EFECE5] hover:text-[#1A1715] disabled:opacity-30 transition-colors"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      disabled={processing}
                      aria-label={`Hapus ${item.name}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#7A7267] hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Sticky Inspector */}
          <aside className="lg:sticky lg:top-[84px] bg-white border border-[#E5DFD3] rounded-xl p-5 space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-[#1A1715]">Pengaturan hasil</h2>
              <p className="mt-1 text-[13px] text-[#7A7267]">
                Semua halaman akan digabungkan sesuai urutan daftar tanpa mengurangi kualitas.
              </p>
            </div>

            <div className="space-y-2 text-[13px] py-4 border-y border-[#EFECE5]">
              <div className="flex justify-between">
                <span className="text-[#7A7267]">Jumlah berkas</span>
                <span className="font-mono tabular-nums font-medium text-[#1A1715]">{items.length} PDF</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#7A7267]">Total halaman</span>
                <span className="font-mono tabular-nums font-medium text-[#1A1715]">{totalPages} halaman</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#7A7267]">Perkiraan ukuran</span>
                <span className="font-mono tabular-nums font-medium text-[#1A1715]">{formatBytes(totalSize)}</span>
              </div>
            </div>

            <div>
              <label htmlFor="merge-filename" className="block text-[13px] font-medium text-[#1A1715] mb-1.5">
                Nama berkas hasil
              </label>
              <input
                id="merge-filename"
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="dokumen_gabungan.pdf"
                className="w-full px-3 py-2 text-[14px] text-[#1A1715] bg-white border border-[#D5CEC0] rounded-lg focus:border-[#8C1D24]"
              />
            </div>

            {processing && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-[12px] text-[#575048]">
                  <span className="truncate pr-2">{progressLabel}</span>
                  <span className="font-mono tabular-nums shrink-0">{progress}%</span>
                </div>
                <div className="h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                  <div
                    className="h-full bg-[#8C1D24] transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleMerge()}
              disabled={processing || items.length < 2}
              className="w-full py-2.5 px-4 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              {processing ? 'Menggabungkan...' : `Gabungkan ${items.length} PDF`}
            </button>

            {items.length < 2 && (
              <p className="text-[12px] text-[#7A7267] text-center">
                Tambahkan minimal satu berkas PDF lagi untuk mulai menggabungkan.
              </p>
            )}

            {resultBytes && !processing && (
              <div className="pt-4 border-t border-[#E5DFD3] space-y-3">
                <div className="flex items-start gap-2.5 text-[13px] text-[#15803D]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">Berhasil digabungkan</p>
                    <p className="text-[#575048] font-mono tabular-nums mt-0.5">
                      {resultName} · {formatBytes(resultBytes.byteLength)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadBytes(resultBytes, resultName)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-[13px] font-medium text-[#1A1715] bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Unduh Ulang
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleContinueTo('sign')}
                    className="py-1.5 px-2.5 text-[12px] font-medium text-[#575048] border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
                  >
                    Beri Stempel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleContinueTo('compress')}
                    className="py-1.5 px-2.5 text-[12px] font-medium text-[#575048] border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
                  >
                    Kompres Hasil
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
