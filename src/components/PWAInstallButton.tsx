import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border border-[#D8D0C1] bg-white hover:bg-[#F6F3EC] text-[#1A1715] font-medium transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'w-full py-2.5 text-[14px]' : 'px-3.5 py-2 text-[13px]'
        }`}
      >
        <Download className="w-4 h-4 text-[#8C1D24]" />
        Pasang Aplikasi
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg border border-[#D8D0C1] bg-white hover:bg-[#F6F3EC] text-[#1A1715] font-medium transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'w-full py-2.5 text-[14px]' : 'px-3.5 py-2 text-[13px]'
          }`}
        >
          <Download className="w-4 h-4 text-[#8C1D24]" />
          Pasang di iOS
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1715]/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Panduan pemasangan iOS"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl bg-[#FBF9F5] border border-[#E5DFD3] p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-display text-[17px] font-semibold text-[#1A1715]">
                  Pasang di iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Tutup panduan"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#7A7267] hover:bg-[#EFECE5]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-[13.5px] text-[#575048] leading-relaxed">
                <li className="flex items-start gap-2">
                  <span className="font-mono font-semibold text-[#1A1715]">1.</span>
                  <span>
                    Ketuk tombol <strong className="text-[#1A1715]">Bagikan</strong> (
                    <Share className="inline w-3.5 h-3.5 align-text-bottom text-[#1A1715]" />
                    ) di bilah bawah atau atas Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono font-semibold text-[#1A1715]">2.</span>
                  <span>
                    Gulir ke bawah lalu pilih <strong className="text-[#1A1715]">Tambahkan ke Layar Utama</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-lg bg-[#1A1715] hover:bg-[#2F2A26] py-2 text-[13px] font-semibold text-white transition-colors"
              >
                Mengerti
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
