import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Combine,
  FilePenLine,
  Menu,
  Minimize2,
  RefreshCw,
  Scissors,
  Stamp,
  X,
} from 'lucide-react';
import type { ToolId } from '../types/pdf';
import { PWAInstallButton } from './PWAInstallButton';

interface NavbarProps {
  activeTool: ToolId;
  onNavigate: (tool: ToolId) => void;
  onQuickOpenFiles: (files: FileList) => void;
}

interface SubMenuItem {
  id: Exclude<ToolId, 'home'>;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  key: string;
  label: string;
  toolId?: ToolId;
  items?: SubMenuItem[];
}

const NAV_GROUPS: NavGroup[] = [
  { key: 'home', label: 'Beranda', toolId: 'home' },
  { key: 'reader', label: 'Baca PDF', toolId: 'reader' },
  {
    key: 'pages',
    label: 'Halaman',
    items: [
      {
        id: 'merge',
        label: 'Gabungkan PDF',
        description: 'Satukan dan atur urutan beberapa berkas PDF.',
        icon: Combine,
      },
      {
        id: 'split',
        label: 'Potong & Atur',
        description: 'Ekstrak rentang, putar, atau pisahkan ke ZIP.',
        icon: Scissors,
      },
    ],
  },
  {
    key: 'editor',
    label: 'Editor & TTD',
    items: [
      {
        id: 'edit',
        label: 'Edit Teks & Gambar',
        description: 'Ubah teks asli, sisipkan gambar, dan whiteout.',
        icon: FilePenLine,
      },
      {
        id: 'sign',
        label: 'Stempel & Tanda Tangan',
        description: 'Bubuhkan tanda tangan digital dan cap resmi.',
        icon: Stamp,
      },
    ],
  },
  { key: 'convert', label: 'Konversi', toolId: 'convert' },
  { key: 'compress', label: 'Kompres', toolId: 'compress' },
];

const MOBILE_SECTIONS: Array<{ title: string; items: SubMenuItem[] }> = [
  {
    title: 'Membaca',
    items: [
      {
        id: 'reader',
        label: 'Baca PDF',
        description: 'Baca nyaman, cari teks, markah, sepia & mode gelap.',
        icon: BookOpen,
      },
    ],
  },
  {
    title: 'Kelola Halaman',
    items: NAV_GROUPS[2].items!,
  },
  {
    title: 'Editor & Pengesahan',
    items: NAV_GROUPS[3].items!,
  },
  {
    title: 'Konversi & Optimasi',
    items: [
      {
        id: 'convert',
        label: 'Konversi File',
        description: 'PDF ke PNG/JPG, Word, Teks, atau Gambar ke PDF.',
        icon: RefreshCw,
      },
      {
        id: 'compress',
        label: 'Kompres Ukuran PDF',
        description: 'Perkecil ukuran dengan preset atau target KB.',
        icon: Minimize2,
      },
    ],
  },
];

export const Navbar: React.FC<NavbarProps> = ({ activeTool, onNavigate, onQuickOpenFiles }) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenDropdown(null);
        setMobileOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  const handleSelect = (tool: ToolId) => {
    setMobileOpen(false);
    setOpenDropdown(null);
    onNavigate(tool);
  };

  return (
    <header className="sticky top-0 z-40 h-[62px] bg-[#FBF9F5]/95 backdrop-blur-md border-b border-[#E5DFD3]">
      <div className="max-w-[1280px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line editorial brand lockup */}
        <button
          type="button"
          onClick={() => handleSelect('home')}
          className="inline-flex items-center gap-2.5 text-[17px] font-display font-semibold tracking-tight text-[#1A1715] whitespace-nowrap shrink-0"
          aria-label="Beranda PDF Master Pro"
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <path
              d="M5 3.5C5 2.67157 5.67157 2 6.5 2H14L19 7V20.5C19 21.3284 18.3284 22 17.5 22H6.5C5.67157 22 5 21.3284 5 20.5V3.5Z"
              fill="#8C1D24"
            />
            <path d="M14 2L19 7H15.2C14.5373 7 14 6.46274 14 5.8V2Z" fill="#5A1015" />
            <path
              d="M8.5 12H15.5M8.5 15.5H13"
              stroke="#FBF9F5"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          </svg>
          <span>PDF Master Pro</span>
        </button>

        {/* Zone 2: 5 concise single-line structured menu items */}
        <nav
          ref={navRef}
          aria-label="Menu utama alat PDF"
          className="hidden md:flex items-center gap-7 h-full"
        >
          {NAV_GROUPS.map((group) => {
            if (group.items) {
              const hasActiveChild = group.items.some((item) => item.id === activeTool);
              const isOpen = openDropdown === group.key;

              return (
                <div key={group.key} className="relative h-full flex items-center">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-haspopup="menu"
                    onClick={() => setOpenDropdown((prev) => (prev === group.key ? null : group.key))}
                    className={`relative h-full inline-flex items-center gap-1 text-[14px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      hasActiveChild || isOpen
                        ? 'text-[#1A1715]'
                        : 'text-[#575048] hover:text-[#1A1715]'
                    }`}
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        isOpen ? 'rotate-180 text-[#8C1D24]' : 'text-[#7A7267]'
                      }`}
                    />
                    {hasActiveChild && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-[2px] bg-[#8C1D24]"
                      />
                    )}
                  </button>

                  {isOpen && (
                    <div
                      role="menu"
                      className="absolute left-0 top-[calc(100%+6px)] w-[300px] rounded-xl bg-white border border-[#E5DFD3] shadow-lg p-2 z-50"
                    >
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const isChildActive = activeTool === item.id;
                        return (
                          <button
                            key={item.id}
                            role="menuitem"
                            type="button"
                            onClick={() => handleSelect(item.id)}
                            className={`w-full flex items-start gap-3 p-2.5 rounded-lg text-left transition-colors ${
                              isChildActive
                                ? 'bg-[#FBF1F2]'
                                : 'hover:bg-[#F6F3EC]'
                            }`}
                          >
                            <div
                              className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                                isChildActive
                                  ? 'bg-[#8C1D24] text-white'
                                  : 'bg-[#EFECE5] text-[#1A1715]'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-[13.5px] font-semibold ${
                                    isChildActive ? 'text-[#8C1D24]' : 'text-[#1A1715]'
                                  }`}
                                >
                                  {item.label}
                                </span>
                                {isChildActive && <Check className="w-3.5 h-3.5 text-[#8C1D24] shrink-0" />}
                              </div>
                              <p className="mt-0.5 text-[12px] leading-snug text-[#575048]">
                                {item.description}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            const isActive = activeTool === group.toolId;
            return (
              <button
                key={group.key}
                type="button"
                onClick={() => handleSelect(group.toolId!)}
                className={`relative h-full inline-flex items-center text-[14px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-[#1A1715]'
                    : 'text-[#575048] hover:text-[#1A1715]'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                {group.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#8C1D24]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action on desktop */}
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onQuickOpenFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="hidden md:inline-flex items-center justify-center px-4 py-2 text-[13px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Buka File PDF
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 text-[#1A1715] hover:bg-[#EFECE5] rounded-lg transition-colors"
            aria-label={mobileOpen ? 'Tutup menu' : 'Buka menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile structured navigation drawer */}
      {mobileOpen && (
        <div className="md:hidden bg-[#FBF9F5] border-b border-[#E5DFD3] px-4 py-4 space-y-4 max-h-[82vh] overflow-y-auto shadow-lg">
          <button
            type="button"
            onClick={() => handleSelect('home')}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-[14px] font-semibold transition-colors ${
              activeTool === 'home'
                ? 'bg-[#FBF1F2] text-[#8C1D24]'
                : 'text-[#1A1715] hover:bg-[#EFECE5]'
            }`}
          >
            Beranda
          </button>

          {MOBILE_SECTIONS.map((sec) => (
            <div key={sec.title} className="space-y-1">
              <p className="px-3 text-[11.5px] font-semibold tracking-wide text-[#7A7267]">
                {sec.title}
              </p>
              {sec.items.map((item) => {
                const Icon = item.icon;
                const active = activeTool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                      active
                        ? 'bg-[#FBF1F2] text-[#8C1D24]'
                        : 'text-[#1A1715] hover:bg-[#EFECE5]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#8C1D24]' : 'text-[#575048]'}`} />
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium leading-tight">{item.label}</p>
                      <p className="text-[12px] text-[#575048] truncate mt-0.5">{item.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}

          <div className="pt-3 border-t border-[#E5DFD3] space-y-2">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                inputRef.current?.click();
              }}
              className="w-full py-2.5 text-[14px] font-semibold text-white bg-[#8C1D24] hover:bg-[#6E151B] rounded-lg transition-colors"
            >
              Buka File PDF
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
