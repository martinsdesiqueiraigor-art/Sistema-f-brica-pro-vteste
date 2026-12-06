import React, { useCallback, useEffect, useState } from 'react';
import { X, Download, ZoomIn, ZoomOut, RotateCcw, FileText, AlertCircle, Loader2, ExternalLink } from 'lucide-react';
import { DesenhoAnexo } from '../../types';
import { apiClient, isOnlineServerSession } from '../../services';
import { PdfNaTela } from '../desenho/PdfNaTela';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  desenho: DesenhoAnexo | null;
  produtoNome?: string;
  numeroDesenho?: string;
}

/**
 * Plano B, só se o PDF.js falhar: celulares Android não mostram PDF em iframe
 * (fica em branco). Nesses casos oferecemos "Abrir PDF" no leitor do aparelho.
 */
const navegadorMostraPdfNaPagina = (): boolean => {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  if (typeof nav.pdfViewerEnabled === 'boolean') return nav.pdfViewerEnabled;
  return !/Android|iPhone|iPad/i.test(nav.userAgent || '');
};

const formatarBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const DesenhoViewerModal: React.FC<Props> = ({
  isOpen,
  onClose,
  desenho,
  produtoNome,
  numeroDesenho,
}) => {
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [falhaPdf, setFalhaPdf] = useState(false);
  const aoFalharPdf = useCallback((msg: string) => {
    console.warn('PDF.js não conseguiu abrir o desenho, usando o leitor do navegador:', msg);
    setFalhaPdf(true);
  }, []);

  useEffect(() => {
    if (!isOpen || !desenho) {
      setViewerUrl(null);
      setErro(null);
      setZoom(100);
      setFalhaPdf(false);
      return;
    }

    let revokedUrl: string | null = null;
    let active = true;

    const carregar = async () => {
      setErro(null);
      setZoom(100);
      setFalhaPdf(false);

      if (desenho.dataUrlOffline) {
        // data: não pode ser aberto em outra aba; vira blob: para o botão "Abrir PDF".
        try {
          const blob = await (await fetch(desenho.dataUrlOffline)).blob();
          if (!active) return;
          revokedUrl = URL.createObjectURL(blob);
          setViewerUrl(revokedUrl);
        } catch {
          setViewerUrl(desenho.dataUrlOffline);
        }
        return;
      }

      if (!isOnlineServerSession()) {
        setErro('Desenho disponível apenas quando conectado ao servidor ou anexado localmente.');
        return;
      }

      setLoading(true);
      try {
        const res = await apiClient.fetchDesenhoBlobUrl(desenho.id);
        if (!active) {
          URL.revokeObjectURL(res.url);
          return;
        }
        revokedUrl = res.url;
        setViewerUrl(res.url);
      } catch (err) {
        if (!active) return;
        setErro(err instanceof Error ? err.message : 'Erro ao carregar visualização do desenho.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void carregar();

    return () => {
      active = false;
      if (revokedUrl) {
        URL.revokeObjectURL(revokedUrl);
      }
    };
  }, [isOpen, desenho]);

  if (!isOpen || !desenho) return null;

  const isPdf = desenho.mimeType === 'application/pdf';
  const pdfNaTela = isPdf && !falhaPdf;
  const zoomMax = pdfNaTela ? 400 : 200;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-full sm:h-auto sm:max-h-[92vh] bg-white dark:bg-slate-900 sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden text-slate-800 dark:text-slate-100">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-5 h-5 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate" title={desenho.nomeArquivo}>
                {desenho.nomeArquivo}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {produtoNome ? `${produtoNome} · ` : ''}
                {numeroDesenho ? `${numeroDesenho} · ` : ''}
                {desenho.opId ? `OP ${desenho.opId} · ` : ''}
                {formatarBytes(desenho.tamanhoBytes)} · Enviado por {desenho.enviadoPor}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(!isPdf || pdfNaTela) && viewerUrl && (
              <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(50, z - 25))}
                  title="Reduzir Zoom"
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono font-semibold tabular-nums px-1.5">
                  {zoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(zoomMax, z + (z >= 200 ? 50 : 25)))}
                  title="Ampliar Zoom"
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  title="Resetar Zoom"
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {viewerUrl && (
              <a
                href={viewerUrl}
                download={desenho.nomeArquivo}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar</span>
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar visualizador"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Viewport */}
        <div
          className={`flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 min-h-[55vh] ${
            pdfNaTela && viewerUrl && !loading && !erro ? 'p-2 sm:p-4' : 'p-4 flex items-center justify-center'
          }`}
        >
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
              <span>Carregando desenho técnico autenticado...</span>
            </div>
          ) : erro ? (
            <div className="max-w-md p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{erro}</span>
            </div>
          ) : viewerUrl ? (
            pdfNaTela ? (
              <PdfNaTela url={viewerUrl} zoom={zoom} onFalha={aoFalharPdf} />
            ) : isPdf && !navegadorMostraPdfNaPagina() ? (
              <div className="max-w-sm text-center flex flex-col items-center gap-3 text-sm">
                <FileText className="w-12 h-12 text-amber-500" />
                <p className="text-slate-600 dark:text-slate-300">
                  Este aparelho não mostra PDF dentro da página. Toque abaixo para abrir o desenho no leitor de PDF.
                </p>
                <a
                  href={viewerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-11 px-5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Abrir PDF</span>
                </a>
              </div>
            ) : isPdf ? (
              <iframe
                src={viewerUrl}
                title={desenho.nomeArquivo}
                className="w-full h-[72vh] rounded-lg border border-slate-300 dark:border-slate-700 bg-white"
              />
            ) : (
              <div className="overflow-auto max-h-[75vh] max-w-full flex items-center justify-center">
                <img
                  src={viewerUrl}
                  alt={desenho.nomeArquivo}
                  style={{ width: `${zoom}%`, maxWidth: zoom <= 100 ? '100%' : 'none' }}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white shadow-md object-contain transition-transform duration-150"
                />
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
};
