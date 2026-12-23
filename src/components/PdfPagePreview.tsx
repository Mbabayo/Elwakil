import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, FileText, Loader2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

interface PdfPagePreviewProps {
  documentId: number;
  schoolId: number;
  pageNumber: number;
  onPageChange?: (nextPage: number) => void;
  title?: string;
}

export function PdfPagePreview({
  documentId,
  schoolId,
  pageNumber,
  onPageChange,
  title,
}: PdfPagePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [scale, setScale] = useState<number>(1.15);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let currentTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function loadPdf() {
      setLoading(true);
      setError(null);
      try {
        const res = await authFetch(`/api/curriculum/documents/${documentId}/file`, {
          headers: { 'x-school-id': String(schoolId) },
        });
        if (!res.ok) {
          throw new Error('Unable to stream PDF file');
        }
        const buffer = await res.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer), verbosity: 0 });
        currentTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'PDF preview failed');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
      if (currentTask) void currentTask.destroy();
    };
  }, [documentId, schoolId]);

  useEffect(() => {
    let renderTask: pdfjsLib.RenderTask | null = null;
    let cancelled = false;

    async function renderPage() {
      if (!pdfDoc || !canvasRef.current) return;
      const safePage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));
      try {
        const page = await pdfDoc.getPage(safePage);
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.height = viewport.height;
        canvas.width = viewport.width;

        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
      } catch {
        // ignore cancelled render tasks
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  const clampedPage = totalPages > 0 ? Math.max(1, Math.min(pageNumber, totalPages)) : pageNumber;

  return (
    <div className="flex flex-col border border-slate-200 rounded-lg bg-slate-50 overflow-hidden h-full min-h-[420px]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#0B1F3A] text-white text-xs">
        <div className="flex items-center gap-2 truncate">
          <FileText className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="font-medium truncate">{title ?? 'Source PDF Page'}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={clampedPage <= 1}
            onClick={() => onPageChange?.(clampedPage - 1)}
            className="p-1 rounded hover:bg-white/10 disabled:opacity-40"
            title="Previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono tabular-nums px-1.5">
            Pg {clampedPage} / {totalPages || '—'}
          </span>
          <button
            type="button"
            disabled={totalPages > 0 && clampedPage >= totalPages}
            onClick={() => onPageChange?.(clampedPage + 1)}
            className="p-1 rounded hover:bg-white/10 disabled:opacity-40"
            title="Next page"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <span className="mx-1 text-slate-400">|</span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.65, Number((s - 0.15).toFixed(2))))}
            className="p-1 rounded hover:bg-white/10"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
            className="p-1 rounded hover:bg-white/10"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3 flex justify-center items-start bg-slate-100">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-500 text-sm gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-[#0284C7]" />
            <span>Rendering PDF page...</span>
          </div>
        ) : error ? (
          <div className="text-center py-12 px-4 text-sm text-red-600">{error}</div>
        ) : (
          <canvas ref={canvasRef} className="shadow-sm border border-slate-300 bg-white max-w-full h-auto" />
        )}
      </div>
    </div>
  );
}
