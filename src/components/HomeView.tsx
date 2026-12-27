import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Combine,
  FilePenLine,
  Minimize2,
  RefreshCw,
  Scissors,
  Stamp,
} from 'lucide-react';
import type { LoadedPdf, ToolId } from '../types/pdf';
import { formatBytes } from '../utils/format';
import { FileDropzone } from './FileDropzone';
import { PWAInstallButton } from './PWAInstallButton';

interface HomeViewProps {
  activePdf: LoadedPdf | null;
  onNavigate: (tool: ToolId) => void;
  onDropFiles: (files: File[]) => void;
  onLoadSample: () => void;
  loading: boolean;
}

type ToolCategory = 'all' | 'pages' | 'editor' | 'optimize';

interface ToolItem {
  id: Exclude<ToolId, 'home'>;
  index: string;
  category: Exclude<ToolCategory, 'all'>;
  categoryLabel: string;
  title: string;
  description: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
}

const CATEGORY_TABS: Array<{ id: ToolCategory; label: string }> = [
  { id: 'all', label: 'Semua Alat' },
  { id: 'pages', label: 'Baca & Halaman' },
  { id: 'editor', label: 'Editor & TTD' },
  { id: 'optimize', label: 'Konversi & Optimasi' },
];

const TOOLS: ToolItem[] = [
  {
    id: 'reader',
    index: '01',
    category: 'pages',
    categoryLabel: 'Baca & Halaman',
    title: 'Baca PDF',
    description:
      'Ruang baca tenang dengan gulir halus, seleksi teks, pencarian kata, daftar isi, markah, mode sepia dan gelap.',
    detail: 'Pengingat halaman terakhir',
    icon: BookOpen,
  },
  {
    id: 'merge',
    index: '02',
    category: 'pages',
    categoryLabel: 'Baca & Halaman',
    title: 'Gabungkan PDF',
    description:
      'Satukan beberapa berkas PDF menjadi satu dokumen utuh dan atur urutannya dengan mudah.',
    detail: 'Seret untuk mengurutkan',
    icon: Combine,
  },
  {
    id: 'split',
    index: '03',
    category: 'pages',
    categoryLabel: 'Baca & Halaman',
    title: 'Potong & Atur Halaman',
    description:
      'Ekstrak rentang halaman tertentu, pisahkan per lembar ke ZIP, putar, atau hapus halaman.',
    detail: 'Pratinjau tiap halaman',
    icon: Scissors,
  },
  {
    id: 'edit',
    index: '04',
    category: 'editor',
    categoryLabel: 'Editor & TTD',
    title: 'Edit Teks & Gambar',
    description:
      'Ubah teks asli, tambahkan teks baru, sisipkan atau putar gambar, dan tutupi bagian dokumen.',
    detail: 'Edit langsung di kanvas',
    icon: FilePenLine,
  },
  {
    id: 'sign',
    index: '05',
    category: 'editor',
    categoryLabel: 'Editor & TTD',
    title: 'Stempel & Tanda Tangan',
    description:
      'Gambar, ketik, atau unggah tanda tangan digital serta stempel resmi langsung di halaman PDF.',
    detail: 'Sinkronisasi multi-halaman',
    icon: Stamp,
  },
  {
    id: 'convert',
    index: '06',
    category: 'optimize',
    categoryLabel: 'Konversi & Optimasi',
    title: 'Konversi File',
    description:
      'Ubah PDF ke gambar PNG/JPG, Word (.docx), teks, atau HTML. Gabungkan gambar menjadi PDF.',
    detail: 'Multi-format cepat',
    icon: RefreshCw,
  },
  {
    id: 'compress',
    index: '07',
    category: 'optimize',
    categoryLabel: 'Konversi & Optimasi',
    title: 'Kompres Ukuran PDF',
    description:
      'Perkecil ukuran berkas dengan preset kualitas, slider kustom, target KB, atau mode hitam-putih.',
    detail: 'Ukuran dapat disesuaikan',
    icon: Minimize2,
  },
];

export const HomeView: React.FC<HomeViewProps> = ({
  activePdf,
  onNavigate,
  onDropFiles,
  onLoadSample,
  loading,
}) => {
  const [category, setCategory] = useState<ToolCategory>('all');

  const visibleTools = useMemo(
    () => (category === 'all' ? TOOLS : TOOLS.filter((t) => t.category === category)),
    [category]
  );

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-12 sm:pt-16 pb-20">
      {/* Editorial Hero */}
      <section className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 pb-8 border-b border-[#E5DFD3]">
        <div className="max-w-3xl">
          <p className="text-[13px] font-medium text-[#7A7267]">
            Tanpa watermark
            <span aria-hidden="true" className="mx-2 text-[#C9C1B2]">·</span>
            Bebas iklan sepenuhnya
            <span aria-hidden="true" className="mx-2 text-[#C9C1B2]">·</span>
            Diproses lokal di perangkat Anda
          </p>

          <h1 className="font-display mt-4 text-[clamp(2rem,4.3vw,3.35rem)] font-semibold tracking-tight leading-[1.1] text-[#1A1715] text-balance">
            Ruang kerja PDF yang presisi, tenang, dan terjaga privasinya.
          </h1>

          <p className="mt-4 text-[16px] sm:text-[17px] leading-relaxed text-[#575048] max-w-2xl">
            Baca dokumen dengan nyaman, gabungkan, potong, edit teks dan gambar, bubuhkan stempel serta tanda tangan digital, konversi format, dan perkecil ukuran PDF langsung di peramban.
          </p>
        </div>

        <div className="hidden md:flex items-center shrink-0">
          <PWAInstallButton />
        </div>
      </section>

      {/* Active loaded file shortcut bar */}
      {activePdf && (
        <section className="mt-8 bg-[#FBF9F5] border border-[#E5DFD3] rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[12.5px] font-medium text-[#7A7267]">Dokumen aktif saat ini</p>
            <p className="font-display text-[16px] font-semibold text-[#1A1715] truncate mt-0.5">
              {activePdf.name}
            </p>
            <p className="text-[13px] text-[#575048] font-mono tabular-nums mt-0.5">
              {activePdf.pageCount} halaman · {formatBytes(activePdf.size)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('reader')}
              className="px-3.5 py-2 text-[13px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] rounded-lg transition-colors whitespace-nowrap"
            >
              Baca PDF
            </button>
            <button
              type="button"
              onClick={() => onNavigate('edit')}
              className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#EFECE5] rounded-lg transition-colors whitespace-nowrap"
            >
              Edit Teks &amp; Gambar
            </button>
            <button
              type="button"
              onClick={() => onNavigate('sign')}
              className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#EFECE5] rounded-lg transition-colors whitespace-nowrap"
            >
              Stempel &amp; TTD
            </button>
            <button
              type="button"
              onClick={() => onNavigate('split')}
              className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#EFECE5] rounded-lg transition-colors whitespace-nowrap"
            >
              Potong
            </button>
            <button
              type="button"
              onClick={() => onNavigate('compress')}
              className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#EFECE5] rounded-lg transition-colors whitespace-nowrap"
            >
              Kompres
            </button>
            <button
              type="button"
              onClick={() => onNavigate('convert')}
              className="px-3.5 py-2 text-[13px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#EFECE5] rounded-lg transition-colors whitespace-nowrap"
            >
              Konversi
            </button>
          </div>
        </section>
      )}

      {/* Quick Dropzone */}
      <section className="mt-8">
        <FileDropzone
          accept="application/pdf,.pdf,image/png,image/jpeg,image/webp"
          multiple
          title="Letakkan berkas PDF atau gambar di sini"
          subtitle="Seret beberapa PDF untuk langsung menggabungkan, satu PDF untuk mulai mengedit, atau gambar untuk diubah menjadi PDF."
          buttonLabel="Pilih File dari Perangkat"
          helperText="Mendukung PDF, PNG, JPG, dan WebP · Berkas tidak pernah dikirim ke internet"
          onFilesSelected={onDropFiles}
          onLoadSample={onLoadSample}
          sampleLabel="Coba Dokumen Contoh"
          loading={loading}
          compact
        />
      </section>

      {/* Structured Tool Directory with Category Filter */}
      <section className="mt-14" aria-labelledby="tools-heading">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <h2
              id="tools-heading"
              className="font-display text-[22px] sm:text-[24px] font-semibold tracking-tight text-[#1A1715]"
            >
              Direktori Alat PDF
            </h2>
            <p className="mt-1 text-[14px] text-[#575048]">
              Pilih rangkaian kerja sesuai kebutuhan dokumen Anda.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Filter kategori alat PDF"
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#EAE5DA] rounded-lg self-start md:self-auto"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategory(tab.id)}
                  className={`px-3 py-1.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-[#1A1715] shadow-xs'
                      : 'text-[#575048] hover:text-[#1A1715]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onNavigate(tool.id)}
                className="group text-left bg-white border border-[#E5DFD3] hover:border-[#8C1D24]/60 rounded-xl p-6 flex flex-col justify-between transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="w-10 h-10 rounded-lg bg-[#F6F3EC] group-hover:bg-[#FBF1F2] text-[#1A1715] group-hover:text-[#8C1D24] flex items-center justify-center transition-colors">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-[12px] font-mono tabular-nums text-[#7A7267]">
                      {tool.index} · {tool.categoryLabel}
                    </span>
                  </div>

                  <h3 className="font-display mt-5 text-[18px] font-semibold tracking-tight text-[#1A1715]">
                    {tool.title}
                  </h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-[#575048]">
                    {tool.description}
                  </p>
                </div>

                <div className="mt-6 pt-4 border-t border-[#EFECE5] flex items-center justify-between text-[13px]">
                  <span className="text-[#7A7267]">{tool.detail}</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[#1A1715] group-hover:text-[#8C1D24] transition-colors">
                    Buka
                    <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quiet 3-column Privacy & Quality Strip */}
      <section className="mt-20 pt-12 border-t border-[#E5DFD3] grid grid-cols-1 md:grid-cols-3 gap-8">
        <div>
          <h3 className="font-display text-[16px] font-semibold text-[#1A1715]">
            01. Pemrosesan lokal penuh
          </h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[#575048]">
            Seluruh penggabungan, pemotongan, edit teks, stempel, konversi, dan kompresi dijalankan langsung di memori peramban Anda. Dokumen sensitif tetap aman di perangkat.
          </p>
        </div>
        <div>
          <h3 className="font-display text-[16px] font-semibold text-[#1A1715]">
            02. Bersih tanpa watermark
          </h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[#575048]">
            Setiap berkas hasil unduhan siap cetak dan siap dikirim, tanpa tambahan tanda air, logo promosi, atau pemotongan halaman.
          </p>
        </div>
        <div>
          <h3 className="font-display text-[16px] font-semibold text-[#1A1715]">
            03. Bebas iklan dan tanpa akun
          </h3>
          <p className="mt-2 text-[14px] leading-relaxed text-[#575048]">
            Mulai bekerja seketika tanpa mendaftar akun, tanpa banner iklan yang mengganggu, dan tanpa pop-up di tengah pekerjaan Anda.
          </p>
        </div>
      </section>
    </div>
  );
};
