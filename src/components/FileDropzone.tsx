import React, { useRef, useState } from 'react';
import { Upload } from 'lucide-react';

interface FileDropzoneProps {
  accept: string;
  multiple?: boolean;
  title: string;
  subtitle: string;
  buttonLabel?: string;
  helperText?: string;
  onFilesSelected: (files: File[]) => void;
  onLoadSample?: () => void;
  sampleLabel?: string;
  loading?: boolean;
  compact?: boolean;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  accept,
  multiple = false,
  title,
  subtitle,
  buttonLabel = 'Pilih File',
  helperText,
  onFilesSelected,
  onLoadSample,
  sampleLabel = 'Muat Dokumen Contoh',
  loading = false,
  compact = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (loading) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      onFilesSelected(multiple ? dropped : [dropped[0]]);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!loading) setDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDragging(false);
      }}
      onDrop={handleDrop}
      onClick={() => {
        if (!loading) inputRef.current?.click();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !loading) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      className={`group rounded-xl border border-dashed transition-colors text-center ${
        dragging
          ? 'border-[#8C1D24] bg-[#FBF1F2]'
          : 'border-[#CFC7B8] bg-[#FBF9F5] hover:border-[#8C1D24]/60 hover:bg-white'
      } ${compact ? 'px-6 py-8' : 'px-6 py-14 sm:py-16'} ${loading ? 'opacity-65 pointer-events-none' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          if (picked.length > 0) {
            onFilesSelected(multiple ? picked : [picked[0]]);
          }
          e.target.value = '';
        }}
      />

      <div className="mx-auto w-11 h-11 rounded-lg bg-[#EFECE5] group-hover:bg-[#FBF1F2] flex items-center justify-center text-[#1A1715] group-hover:text-[#8C1D24] transition-colors mb-4">
        <Upload className="w-5 h-5" />
      </div>

      <h3 className="font-display text-[17px] font-semibold text-[#1A1715]">{title}</h3>
      <p className="mt-1.5 text-[14px] text-[#575048] max-w-md mx-auto">{subtitle}</p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <span className="inline-flex items-center justify-center px-5 py-2.5 text-[14px] font-semibold text-white bg-[#8C1D24] group-hover:bg-[#6E151B] rounded-lg transition-colors whitespace-nowrap">
          {loading ? 'Memproses...' : buttonLabel}
        </span>

        {onLoadSample && (
          <button
            type="button"
            disabled={loading}
            onClick={(e) => {
              e.stopPropagation();
              onLoadSample();
            }}
            className="inline-flex items-center justify-center px-4 py-2.5 text-[14px] font-medium text-[#1A1715] bg-white border border-[#E5DFD3] hover:bg-[#F6F3EC] rounded-lg transition-colors whitespace-nowrap"
          >
            {sampleLabel}
          </button>
        )}
      </div>

      {helperText && (
        <p className="mt-4 text-[12px] text-[#7A7267]">{helperText}</p>
      )}
    </div>
  );
};
