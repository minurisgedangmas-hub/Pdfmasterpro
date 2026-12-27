import React, { useEffect, useMemo, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import { Check, Link2, Search, X } from 'lucide-react';
import type { PageTextMatch, PdfOverlay } from '../types/pdf';
import { parsePageRanges } from '../utils/format';
import {
  COMMON_SYNC_KEYWORDS,
  findKeywordMatchesInIndex,
  type IndexedPageLine,
} from '../utils/pdfEngine';

export interface SyncApplyPayload {
  scope: 'single' | 'all-on-page';
  targetPageIndices: number[];
  liveSync: boolean;
  /** Optional map of pageIndex -> Y delta relative to currentPageIndex based on matched keyword position */
  pageAnchorYMap?: Record<number, number>;
  sourceAnchorY?: number;
}

interface SyncPagesDialogProps {
  open: boolean;
  onClose: () => void;
  pageCount: number;
  currentPageIndex: number;
  sourceOverlay: PdfOverlay;
  currentPageOverlays: PdfOverlay[];
  pdfProxy: pdfjsLib.PDFDocumentProxy | null;
  textIndex: IndexedPageLine[][] | null;
  indexingText: boolean;
  onApply: (payload: SyncApplyPayload) => void;
}

export const SyncPagesDialog: React.FC<SyncPagesDialogProps> = ({
  open,
  onClose,
  pageCount,
  currentPageIndex,
  sourceOverlay,
  currentPageOverlays,
  pdfProxy,
  textIndex,
  indexingText,
  onApply,
}) => {
  const [tab, setTab] = useState<'keyword' | 'manual'>('keyword');
  const [scope, setScope] = useState<'single' | 'all-on-page'>(
    currentPageOverlays.length > 1 ? 'all-on-page' : 'single'
  );
  const [keyword, setKeyword] = useState('');
  const [alignToKeywordY, setAlignToKeywordY] = useState(true);
  const [liveSync, setLiveSync] = useState(true);
  const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
  const [rangeInput, setRangeInput] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  // Reset scope when dialog opens
  useEffect(() => {
    if (!open) return;
    setScope(currentPageOverlays.length > 1 ? 'all-on-page' : 'single');
    setRangeError(null);
  }, [open, currentPageOverlays.length]);

  // Discover common keywords that appear in at least 2 pages (or 1+ page) of this PDF
  const discoveredKeywords = useMemo(() => {
    if (!textIndex) return [];
    const found: Array<{ phrase: string; pages: number[] }> = [];
    for (const phrase of COMMON_SYNC_KEYWORDS) {
      const matches = findKeywordMatchesInIndex(textIndex, phrase);
      if (matches.length > 0) {
        found.push({ phrase, pages: matches.map((m) => m.pageIndex) });
      }
    }
    found.sort((a, b) => b.pages.length - a.pages.length);
    return found;
  }, [textIndex]);

  // Auto-select first multi-page keyword if no keyword typed yet
  useEffect(() => {
    if (!open || keyword.trim() || discoveredKeywords.length === 0) return;
    const multi = discoveredKeywords.find((k) => k.pages.length >= 2) ?? discoveredKeywords[0];
    if (multi) {
      setKeyword(multi.phrase);
      setSelectedPages(new Set(multi.pages.filter((p) => p !== currentPageIndex)));
    }
  }, [open, discoveredKeywords, keyword, currentPageIndex]);

  // Switch to manual tab automatically if PDF has no extractable text at all
  useEffect(() => {
    if (!open || indexingText || !textIndex) return;
    const totalLines = textIndex.reduce((sum, lines) => sum + lines.length, 0);
    if (totalLines === 0) {
      setTab('manual');
    }
  }, [open, indexingText, textIndex]);

  // Lazy-render lightweight thumbnails for visual manual selection (up to 24 pages)
  useEffect(() => {
    if (!open || !pdfProxy || pageCount > 24) return;
    let cancelled = false;

    const renderThumbs = async () => {
      for (let i = 0; i < pageCount; i++) {
        if (cancelled) return;
        if (thumbs[i]) continue;
        try {
          const page = await pdfProxy.getPage(i + 1);
          const base = page.getViewport({ scale: 1 });
          const scale = Math.min(0.45, 140 / base.width);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          await page.render({ canvas, viewport }).promise;
          if (!cancelled) {
            const url = canvas.toDataURL('image/jpeg', 0.72);
            setThumbs((prev) => ({ ...prev, [i]: url }));
          }
        } catch {
          // Ignore individual thumbnail failure
        }
      }
    };

    void renderThumbs();
    return () => {
      cancelled = true;
    };
  }, [open, pdfProxy, pageCount, thumbs]);

  const keywordMatches: PageTextMatch[] = useMemo(() => {
    if (!textIndex || !keyword.trim()) return [];
    return findKeywordMatchesInIndex(textIndex, keyword);
  }, [textIndex, keyword]);

  const currentPageKeywordMatch = useMemo(
    () => keywordMatches.find((m) => m.pageIndex === currentPageIndex) ?? null,
    [keywordMatches, currentPageIndex]
  );

  const handleSelectKeyword = (phrase: string) => {
    setKeyword(phrase);
    if (!textIndex) return;
    const matches = findKeywordMatchesInIndex(textIndex, phrase);
    setSelectedPages(new Set(matches.map((m) => m.pageIndex).filter((p) => p !== currentPageIndex)));
  };

  const handleKeywordChange = (val: string) => {
    setKeyword(val);
    if (!textIndex) return;
    if (!val.trim()) {
      setSelectedPages(new Set());
      return;
    }
    const matches = findKeywordMatchesInIndex(textIndex, val);
    setSelectedPages(new Set(matches.map((m) => m.pageIndex).filter((p) => p !== currentPageIndex)));
  };

  const togglePage = (pg: number) => {
    if (pg === currentPageIndex) return;
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (next.has(pg)) next.delete(pg);
      else next.add(pg);
      return next;
    });
  };

  const selectPattern = (pattern: 'all' | 'odd' | 'even' | 'following' | 'none') => {
    setRangeError(null);
    const next = new Set<number>();
    for (let i = 0; i < pageCount; i++) {
      if (i === currentPageIndex) continue;
      if (pattern === 'all') next.add(i);
      else if (pattern === 'odd' && (i + 1) % 2 === 1) next.add(i);
      else if (pattern === 'even' && (i + 1) % 2 === 0) next.add(i);
      else if (pattern === 'following' && i > currentPageIndex) next.add(i);
    }
    setSelectedPages(next);
  };

  const applyRange = () => {
    const parsed = parsePageRanges(rangeInput, pageCount);
    if (parsed.error) {
      setRangeError(parsed.error);
      return;
    }
    setRangeError(null);
    const next = new Set<number>();
    for (const idx of parsed.indices) {
      if (idx !== currentPageIndex) next.add(idx);
    }
    setSelectedPages(next);
  };

  const handleConfirm = () => {
    const targets = Array.from(selectedPages)
      .filter((p) => p !== currentPageIndex && p >= 0 && p < pageCount)
      .sort((a, b) => a - b);

    if (targets.length === 0) return;

    let pageAnchorYMap: Record<number, number> | undefined;
    let sourceAnchorY: number | undefined;

    if (tab === 'keyword' && alignToKeywordY && currentPageKeywordMatch) {
      sourceAnchorY = currentPageKeywordMatch.anchorYNorm;
      pageAnchorYMap = {};
      for (const m of keywordMatches) {
        pageAnchorYMap[m.pageIndex] = m.anchorYNorm;
      }
    }

    onApply({
      scope,
      targetPageIndices: targets,
      liveSync,
      pageAnchorYMap,
      sourceAnchorY,
    });
  };

  if (!open) return null;

  const targetCount = Array.from(selectedPages).filter((p) => p !== currentPageIndex).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1A1715]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-dialog-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E5DFD3] rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E5DFD3] flex items-start justify-between gap-4">
          <div>
            <h2 id="sync-dialog-title" className="text-[17px] font-bold text-[#1A1715]">
              Sinkronkan Stempel &amp; Tanda Tangan
            </h2>
            <p className="text-[13px] text-[#575048] mt-0.5">
              Terapkan ke lembar lain yang memiliki kebutuhan sama tanpa menempel ulang satu per satu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#7A7267] hover:text-[#1A1715] hover:bg-[#EFECE5]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Scope Selector */}
          {currentPageOverlays.length > 1 && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold text-[#1A1715]">Elemen yang disinkronkan</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScope('all-on-page')}
                  className={`text-left px-3.5 py-2.5 rounded-lg border text-[13px] transition-colors ${
                    scope === 'all-on-page'
                      ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                      : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                  }`}
                >
                  <p className="font-semibold">
                    Semua elemen di Hal. {currentPageIndex + 1} ({currentPageOverlays.length})
                  </p>
                  <p className="text-[11.5px] text-[#7A7267] mt-0.5">
                    Sinkronkan stempel &amp; tanda tangan sekaligus.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setScope('single')}
                  className={`text-left px-3.5 py-2.5 rounded-lg border text-[13px] transition-colors ${
                    scope === 'single'
                      ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                      : 'border-[#E5DFD3] text-[#575048] hover:bg-[#F6F3EC]'
                  }`}
                >
                  <p className="font-semibold truncate">Hanya &ldquo;{sourceOverlay.label}&rdquo;</p>
                  <p className="text-[11.5px] text-[#7A7267] mt-0.5">
                    Sinkronkan elemen yang sedang dipilih saja.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* Method Tabs */}
          <div className="flex p-1 bg-[#EFECE5] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('keyword')}
              className={`flex-1 py-2 text-[13px] font-semibold rounded-md transition-colors ${
                tab === 'keyword'
                  ? 'bg-white text-[#1A1715] shadow-xs'
                  : 'text-[#575048] hover:text-[#1A1715]'
              }`}
            >
              Deteksi Teks / Kata Kunci
            </button>
            <button
              type="button"
              onClick={() => setTab('manual')}
              className={`flex-1 py-2 text-[13px] font-semibold rounded-md transition-colors ${
                tab === 'manual'
                  ? 'bg-white text-[#1A1715] shadow-xs'
                  : 'text-[#575048] hover:text-[#1A1715]'
              }`}
            >
              Pilih Halaman &amp; Pola
            </button>
          </div>

          {tab === 'keyword' ? (
            <div className="space-y-4">
              <div>
                <label htmlFor="sync-keyword" className="block text-[12px] font-medium text-[#575048] mb-1.5">
                  Cari teks yang menandai lembar dengan kebutuhan sama
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-[#7A7267] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="sync-keyword"
                    type="text"
                    value={keyword}
                    onChange={(e) => handleKeywordChange(e.target.value)}
                    placeholder="Contoh: Mengetahui, Direktur, Tanda Tangan, Paraf"
                    className="w-full pl-9 pr-3 py-2 text-[13px] border border-[#D5CEC0] rounded-lg focus:border-[#8C1D24]"
                  />
                </div>
              </div>

              {indexingText ? (
                <p className="text-[13px] text-[#7A7267]">Memindai teks di seluruh halaman dokumen...</p>
              ) : (
                <>
                  {discoveredKeywords.length > 0 && (
                    <div>
                      <p className="text-[12px] text-[#7A7267] mb-2">
                        Kata kunci yang terdeteksi di dokumen ini:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {discoveredKeywords.map((item) => (
                          <button
                            key={item.phrase}
                            type="button"
                            onClick={() => handleSelectKeyword(item.phrase)}
                            className={`px-2.5 py-1.5 text-[12px] font-medium rounded-lg border transition-colors ${
                              keyword.toLowerCase() === item.phrase.toLowerCase()
                                ? 'border-[#8C1D24] bg-[#FBF1F2] text-[#1A1715]'
                                : 'border-[#E5DFD3] bg-white text-[#575048] hover:bg-[#F6F3EC]'
                            }`}
                          >
                            {item.phrase}{' '}
                            <span className="font-mono tabular-nums text-[#7A7267]">
                              ({item.pages.length} hal.)
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {keyword.trim() ? (
                    keywordMatches.length === 0 ? (
                      <div className="p-4 rounded-lg bg-[#FBF9F5] border border-[#E5DFD3] text-[13px] text-[#575048]">
                        Tidak ditemukan halaman yang memuat teks &ldquo;{keyword}&rdquo;. Coba kata kunci lain atau pilih halaman secara manual pada tab sebelah.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[12px] text-[#7A7267]">
                          <span>
                            Ditemukan pada{' '}
                            <strong className="font-semibold text-[#1A1715] font-mono tabular-nums">
                              {keywordMatches.length} halaman
                            </strong>
                          </span>
                          <span>Centang halaman tujuan</span>
                        </div>

                        <ul className="divide-y divide-[#EFECE5] border border-[#E5DFD3] rounded-lg overflow-hidden max-h-[210px] overflow-y-auto">
                          {keywordMatches.map((m) => {
                            const isSource = m.pageIndex === currentPageIndex;
                            const isChecked = isSource || selectedPages.has(m.pageIndex);
                            return (
                              <li key={m.pageIndex}>
                                <button
                                  type="button"
                                  disabled={isSource}
                                  onClick={() => togglePage(m.pageIndex)}
                                  className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors ${
                                    isSource
                                      ? 'bg-[#FBF9F5] opacity-80 cursor-default'
                                      : isChecked
                                      ? 'bg-white hover:bg-[#FBF9F5]'
                                      : 'bg-[#FBF9F5] opacity-60 hover:opacity-100'
                                  }`}
                                >
                                  <span
                                    className={`w-5 h-5 rounded flex items-center justify-center border shrink-0 ${
                                      isChecked
                                        ? 'bg-[#8C1D24] border-[#8C1D24] text-white'
                                        : 'bg-white border-[#D5CEC0] text-transparent'
                                    }`}
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-[13px] font-medium text-[#1A1715]">
                                      Halaman {m.pageIndex + 1}
                                      {isSource && (
                                        <span className="ml-2 text-[11px] font-normal text-[#7A7267]">
                                          (Halaman asal)
                                        </span>
                                      )}
                                    </p>
                                    <p className="text-[11.5px] text-[#7A7267] truncate">{m.snippet}</p>
                                  </div>
                                </button>
                              </li>
                            );
                          })}
                        </ul>

                        {currentPageKeywordMatch && (
                          <label className="flex items-start gap-2.5 pt-1 text-[12.5px] text-[#1A1715]">
                            <input
                              type="checkbox"
                              checked={alignToKeywordY}
                              onChange={(e) => setAlignToKeywordY(e.target.checked)}
                              className="mt-0.5 accent-[#8C1D24]"
                            />
                            <span>
                              Sesuaikan posisi vertikal mengikuti letak &ldquo;{keyword}&rdquo; di tiap halaman
                              <span className="block text-[11.5px] text-[#7A7267]">
                                Berguna jika kolom tanda tangan berada lebih atas atau lebih bawah di halaman lain.
                              </span>
                            </span>
                          </label>
                        )}
                      </div>
                    )
                  ) : (
                    <div className="p-4 rounded-lg bg-[#FBF9F5] border border-[#E5DFD3] text-[13px] text-[#7A7267]">
                      Ketik kata kunci (misalnya nama jabatan, &ldquo;Mengetahui&rdquo;, atau &ldquo;Disetujui&rdquo;) untuk mendeteksi lembar mana saja yang memerlukan stempel &amp; tanda tangan ini.
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => selectPattern('all')}
                  className="px-3 py-1.5 text-[12px] font-medium bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg"
                >
                  Semua halaman
                </button>
                <button
                  type="button"
                  onClick={() => selectPattern('following')}
                  className="px-3 py-1.5 text-[12px] font-medium bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg"
                >
                  Halaman {currentPageIndex + 2}–{pageCount}
                </button>
                <button
                  type="button"
                  onClick={() => selectPattern('odd')}
                  className="px-3 py-1.5 text-[12px] font-medium bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg"
                >
                  Ganjil
                </button>
                <button
                  type="button"
                  onClick={() => selectPattern('even')}
                  className="px-3 py-1.5 text-[12px] font-medium bg-[#F6F3EC] hover:bg-[#EAE5DA] rounded-lg"
                >
                  Genap
                </button>
                <button
                  type="button"
                  onClick={() => selectPattern('none')}
                  className="px-3 py-1.5 text-[12px] font-medium text-[#7A7267] hover:bg-[#F6F3EC] rounded-lg"
                >
                  Kosongkan
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={rangeInput}
                  onChange={(e) => setRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyRange();
                  }}
                  placeholder={`Rentang halaman, mis: 1-3, ${Math.min(pageCount, 5)}`}
                  className="flex-1 px-3 py-1.5 text-[13px] border border-[#D5CEC0] rounded-lg"
                />
                <button
                  type="button"
                  onClick={applyRange}
                  className="px-3 py-1.5 text-[12px] font-medium border border-[#D5CEC0] hover:bg-[#F6F3EC] rounded-lg whitespace-nowrap"
                >
                  Pilih Rentang
                </button>
              </div>
              {rangeError && <p className="text-[12px] text-[#B91C1C]">{rangeError}</p>}

              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5 max-h-[250px] overflow-y-auto p-0.5">
                {Array.from({ length: pageCount }, (_, i) => {
                  const isSource = i === currentPageIndex;
                  const isChecked = isSource || selectedPages.has(i);
                  const thumbUrl = thumbs[i];
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={isSource}
                      onClick={() => togglePage(i)}
                      className={`relative rounded-lg border p-2 text-left transition-colors ${
                        isSource
                          ? 'border-[#1A1715] bg-[#FBF9F5] cursor-default'
                          : isChecked
                          ? 'border-[#8C1D24] bg-[#FBF1F2]/50'
                          : 'border-[#E5DFD3] bg-white hover:border-[#A39A8C]'
                      }`}
                    >
                      {thumbUrl ? (
                        <div className="aspect-[3/4] w-full rounded bg-[#EFECE5] overflow-hidden mb-1.5">
                          <img src={thumbUrl} alt={`Hal. ${i + 1}`} className="w-full h-full object-cover" />
                        </div>
                      ) : (
                        <div className="aspect-[3/4] w-full rounded bg-[#F6F3EC] flex items-center justify-center mb-1.5 text-[14px] font-mono text-[#7A7267]">
                          {i + 1}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono tabular-nums font-medium text-[#1A1715]">
                          Hal. {i + 1}
                        </span>
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border ${
                            isChecked
                              ? 'bg-[#8C1D24] border-[#8C1D24] text-white'
                              : 'bg-white border-[#D5CEC0] text-transparent'
                          }`}
                        >
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live Sync Toggle */}
          <div className="pt-4 border-t border-[#E5DFD3]">
            <label className="flex items-start gap-2.5 text-[13px] text-[#1A1715]">
              <input
                type="checkbox"
                checked={liveSync}
                onChange={(e) => setLiveSync(e.target.checked)}
                className="mt-0.5 accent-[#8C1D24]"
              />
              <span>
                <span className="font-medium inline-flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[#8C1D24]" />
                  Aktifkan sinkronisasi langsung antar halaman
                </span>
                <span className="block text-[12px] text-[#7A7267] mt-0.5">
                  Setiap pergeseran, perubahan ukuran, rotasi, atau opasitas pada satu halaman akan otomatis menyelaraskan seluruh halaman lain yang terhubung.
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E5DFD3] bg-[#FBF9F5] flex items-center justify-between gap-3">
          <span className="text-[13px] text-[#575048] font-mono tabular-nums">
            {targetCount > 0 ? `${targetCount} halaman tujuan dipilih` : 'Belum ada halaman tujuan'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-[13px] font-medium text-[#575048] hover:text-[#1A1715] rounded-lg"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={targetCount === 0}
              onClick={handleConfirm}
              className="px-4 py-2 text-[13px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] disabled:bg-[#D5CEC0] disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
            >
              Terapkan ke {targetCount} Halaman
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
