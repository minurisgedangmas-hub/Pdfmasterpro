import React, { useCallback, useRef, useState } from 'react';
import type { ConvertMode, LoadedPdf, QueuedImage, ToolId } from './types/pdf';
import { uid } from './utils/format';
import { generateSamplePdf, loadPdfFile, readImageDimensions } from './utils/pdfEngine';
import { CompressTool } from './components/CompressTool';
import { ConvertTool } from './components/ConvertTool';
import { EditPdfTool } from './components/EditPdfTool';
import { HomeView } from './components/HomeView';
import { MergeTool } from './components/MergeTool';
import { Navbar } from './components/Navbar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PdfReaderTool } from './components/PdfReaderTool';
import { SignStampTool } from './components/SignStampTool';
import { SplitTool } from './components/SplitTool';

export function App() {
  const [activeTool, setActiveTool] = useState<ToolId>('home');
  const [activePdf, setActivePdf] = useState<LoadedPdf | null>(null);
  const [mergeQueue, setMergeQueue] = useState<LoadedPdf[]>([]);
  const [convertMode, setConvertMode] = useState<ConvertMode>('pdf-to-image');
  const [queuedImages, setQueuedImages] = useState<QueuedImage[]>([]);
  const [globalLoading, setGlobalLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const pendingCommitRef = useRef<(() => Promise<LoadedPdf | null>) | null>(null);
  const navigatingRef = useRef(false);

  const registerCommitHandler = useCallback(
    (fn: (() => Promise<LoadedPdf | null>) | null) => {
      pendingCommitRef.current = fn;
    },
    []
  );

  const navigate = useCallback(
    async (tool: ToolId) => {
      if (tool === activeTool) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (navigatingRef.current) return;
      navigatingRef.current = true;
      setGlobalError(null);
      try {
        const committer = pendingCommitRef.current;
        pendingCommitRef.current = null;
        if (committer) {
          setGlobalLoading(true);
          const committedPdf = await committer();
          if (committedPdf) {
            setActivePdf(committedPdf);
          }
        }
        setActiveTool(tool);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        setGlobalError(
          err instanceof Error
            ? err.message
            : 'Gagal menerapkan perubahan sementara sebelum berpindah alat.'
        );
        setActiveTool(tool);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } finally {
        setGlobalLoading(false);
        navigatingRef.current = false;
      }
    },
    [activeTool]
  );

  const handleIncomingFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setGlobalError(null);
      setGlobalLoading(true);

      const pdfFiles = files.filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      const imageFiles = files.filter((f) => f.type.startsWith('image/'));

      try {
        if (pdfFiles.length > 1) {
          const loaded: LoadedPdf[] = [];
          for (const f of pdfFiles) {
            loaded.push(await loadPdfFile(f));
          }
          setMergeQueue(loaded);
          setActiveTool('merge');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (pdfFiles.length === 1) {
          const loaded = await loadPdfFile(pdfFiles[0]);
          if (activeTool === 'merge') {
            setMergeQueue([loaded]);
          } else {
            setActivePdf(loaded);
            if (activeTool === 'home') {
              // Stay on home so user sees the quick action bar for the loaded document
            } else if (activeTool === 'convert' && convertMode === 'image-to-pdf') {
              setConvertMode('pdf-to-image');
            }
          }
        } else if (imageFiles.length > 0) {
          const imgs: QueuedImage[] = [];
          for (const f of imageFiles) {
            const dims = await readImageDimensions(f);
            imgs.push({
              id: uid('img'),
              name: f.name,
              size: f.size,
              file: f,
              previewUrl: dims.previewUrl,
              width: dims.width,
              height: dims.height,
            });
          }
          setQueuedImages(imgs);
          setConvertMode('image-to-pdf');
          setActiveTool('convert');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          setGlobalError('Format berkas tidak didukung. Gunakan PDF, PNG, JPG, atau WebP.');
        }
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : 'Gagal membuka berkas.');
      } finally {
        setGlobalLoading(false);
      }
    },
    [activeTool, convertMode]
  );

  const handleLoadHomeSample = useCallback(async () => {
    setGlobalError(null);
    setGlobalLoading(true);
    try {
      const sample = await generateSamplePdf('invoice');
      setActivePdf(sample);
    } catch {
      setGlobalError('Gagal membuat dokumen contoh.');
    } finally {
      setGlobalLoading(false);
    }
  }, []);

  const handleSendToTool = useCallback((pdf: LoadedPdf, tool: ToolId) => {
    pendingCommitRef.current = null;
    setActivePdf(pdf);
    if (tool === 'convert') {
      setConvertMode('pdf-to-image');
    }
    setActiveTool(tool);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const consumeMergeQueue = useCallback(() => setMergeQueue([]), []);
  const consumeQueuedImages = useCallback(() => setQueuedImages([]), []);

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F3EC] text-[#1A1715]">
      <Navbar
        activeTool={activeTool}
        onNavigate={(tool) => void navigate(tool)}
        onQuickOpenFiles={(fileList) => void handleIncomingFiles(Array.from(fileList))}
      />

      {globalError && (
        <div className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 pt-4">
          <div
            role="alert"
            className="flex items-center justify-between gap-4 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]"
          >
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="text-[12px] font-semibold underline shrink-0"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeTool === 'home' && (
          <HomeView
            activePdf={activePdf}
            onNavigate={(tool) => void navigate(tool)}
            onDropFiles={(files) => void handleIncomingFiles(files)}
            onLoadSample={() => void handleLoadHomeSample()}
            loading={globalLoading}
          />
        )}

        {activeTool === 'reader' && (
          <PdfReaderTool
            activePdf={activePdf}
            onSetActivePdf={setActivePdf}
            onBackHome={() => void navigate('home')}
            onNavigate={(tool) => void navigate(tool)}
          />
        )}

        {activeTool === 'merge' && (
          <MergeTool
            initialQueue={mergeQueue}
            onConsumeInitialQueue={consumeMergeQueue}
            onBackHome={() => navigate('home')}
            onSendToTool={handleSendToTool}
          />
        )}

        {activeTool === 'split' && (
          <SplitTool
            activePdf={activePdf}
            onSetActivePdf={setActivePdf}
            onBackHome={() => navigate('home')}
            onSendToTool={handleSendToTool}
          />
        )}

        {activeTool === 'edit' && (
          <EditPdfTool
            activePdf={activePdf}
            onSetActivePdf={setActivePdf}
            onBackHome={() => void navigate('home')}
            onSendToTool={handleSendToTool}
            onRegisterCommitHandler={registerCommitHandler}
          />
        )}

        {activeTool === 'sign' && (
          <SignStampTool
            activePdf={activePdf}
            onSetActivePdf={setActivePdf}
            onBackHome={() => void navigate('home')}
            onRegisterCommitHandler={registerCommitHandler}
          />
        )}

        {activeTool === 'convert' && (
          <ConvertTool
            activePdf={activePdf}
            initialMode={convertMode}
            initialImages={queuedImages}
            onConsumeInitialImages={consumeQueuedImages}
            onSetActivePdf={setActivePdf}
            onBackHome={() => navigate('home')}
            onSendToTool={handleSendToTool}
          />
        )}

        {activeTool === 'compress' && (
          <CompressTool
            activePdf={activePdf}
            onSetActivePdf={setActivePdf}
            onBackHome={() => navigate('home')}
          />
        )}
      </main>

      <footer className="border-t border-[#E5DFD3] bg-[#FBF9F5]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-[13px] text-[#7A7267]">
          <span className="font-display font-semibold text-[#1A1715]">PDF Master Pro</span>
          <span>Developer@MasRoni</span>
        </div>
      </footer>

      <OfflineIndicator />
    </div>
  );
}

export default App;
