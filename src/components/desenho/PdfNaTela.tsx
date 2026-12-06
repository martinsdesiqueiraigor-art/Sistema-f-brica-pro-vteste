import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
// O worker vai embutido como texto: funciona no servidor e no HTML offline (sem arquivo extra).
import codigoWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw';

let workerPdf: Worker | null = null;
const garantirWorker = () => {
  if (workerPdf) return;
  const url = URL.createObjectURL(new Blob([codigoWorker], { type: 'text/javascript' }));
  workerPdf = new Worker(url, { type: 'module' });
  pdfjs.GlobalWorkerOptions.workerPort = workerPdf;
};

/** Limite de pixels por página, para não estourar a memória de tablets com desenhos A0/A1. */
const MAX_PIXELS = 16_000_000;

interface Props {
  url: string;
  /** 100 = página na largura da tela. */
  zoom: number;
  onFalha: (mensagem: string) => void;
}

/**
 * Desenha o PDF em <canvas> com o PDF.js. Assim o desenho aparece dentro da tela
 * em qualquer aparelho, inclusive celulares e tablets Android, que não mostram PDF em iframe.
 */
export const PdfNaTela: React.FC<Props> = ({ url, zoom, onFalha }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [largura, setLargura] = useState(0);
  const onFalhaRef = useRef(onFalha);
  onFalhaRef.current = onFalha;

  useEffect(() => {
    let ativo = true;
    let tarefa: ReturnType<typeof pdfjs.getDocument> | null = null;
    setPdf(null);
    (async () => {
      try {
        garantirWorker();
        const dados = new Uint8Array(await (await fetch(url)).arrayBuffer());
        if (!ativo) return;
        tarefa = pdfjs.getDocument({ data: dados });
        const doc = await tarefa.promise;
        if (ativo) setPdf(doc);
      } catch (err) {
        if (ativo) onFalhaRef.current(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      ativo = false;
      if (tarefa) void tarefa.destroy();
    };
  }, [url]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const medir = () => setLargura(el.clientWidth);
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="w-full" data-testid="pdf-na-tela">
      {!pdf || largura === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-slate-500 dark:text-slate-400 text-xs">
          <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
          <span>Abrindo o desenho...</span>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3" style={{ width: zoom > 100 ? `${zoom}%` : '100%' }}>
          {Array.from({ length: pdf.numPages }, (_, i) => (
            <PaginaPdf key={i} pdf={pdf} numero={i + 1} larguraCss={(largura * zoom) / 100} onFalha={onFalha} />
          ))}
        </div>
      )}
    </div>
  );
};

const PaginaPdf: React.FC<{
  pdf: PDFDocumentProxy;
  numero: number;
  larguraCss: number;
  onFalha: (mensagem: string) => void;
}> = ({ pdf, numero, larguraCss, onFalha }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let tarefa: RenderTask | null = null;
    let ativo = true;
    (async () => {
      try {
        const pagina = await pdf.getPage(numero);
        if (!ativo || !canvasRef.current) return;
        const base = pagina.getViewport({ scale: 1 });
        const escalaCss = larguraCss / base.width;
        let dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pixels = base.width * base.height * (escalaCss * dpr) ** 2;
        if (pixels > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / pixels);
        const viewport = pagina.getViewport({ scale: escalaCss * dpr });
        const canvas = canvasRef.current;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(larguraCss)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
        tarefa = pagina.render({ canvas, viewport });
        await tarefa.promise;
      } catch (err) {
        if (!ativo) return;
        if (err instanceof Error && err.name === 'RenderingCancelledException') return;
        onFalha(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      ativo = false;
      tarefa?.cancel();
    };
  }, [pdf, numero, larguraCss, onFalha]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={`Página ${numero} do desenho`}
      className="bg-white rounded-lg border border-slate-300 dark:border-slate-700 shadow-md max-w-none"
    />
  );
};
