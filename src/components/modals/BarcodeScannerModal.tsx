import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, QrCode, ScanLine, X, AlertCircle, RefreshCw } from 'lucide-react';

interface CameraDevice {
  id: string;
  label: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  titulo?: string;
  subtitulo?: string;
}

export const BarcodeScannerModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onDetected,
  titulo = 'Leitor de Código de Barras & QR Code',
  subtitulo = 'Aponte a câmera ou utilize um leitor USB HID para bipar OP, Etapa, Máquina ou Crachá',
}) => {
  const readerDomId = useId().replace(/:/g, '_');
  const containerId = `qr_reader_${readerDomId}`;

  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [cameraStatus, setCameraStatus] = useState<'loading' | 'active' | 'error'>('loading');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [continuo, setContinuo] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [ultimoCodigo, setUltimoCodigo] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScanRef = useRef<{ code: string; ts: number }>({ code: '', ts: 0 });
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const continuoRef = useRef(continuo);
  continuoRef.current = continuo;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const stopScannerSafe = async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (!inst) return;
    try {
      const state = inst.getState();
      if (state === 2 || state === 3) {
        await inst.stop();
      }
    } catch {
      // ignore stop errors when camera was not active
    }
    try {
      inst.clear();
    } catch {
      // ignore clear errors
    }
  };

  useEffect(() => {
    if (!isOpen) {
      void stopScannerSafe();
      setUltimoCodigo(null);
      setManualInput('');
      return;
    }

    let cancelled = false;
    setCameraStatus('loading');
    setCameraError(null);

    Html5Qrcode.getCameras()
      .then((devices) => {
        if (cancelled) return;
        const mapped = devices.map((d, idx) => ({
          id: d.id,
          label: d.label || `Câmera ${idx + 1}`,
        }));
        setCameras(mapped);
        if (mapped.length === 0) {
          setCameraStatus('error');
          setCameraError(
            'Nenhuma câmera detectada neste dispositivo. Utilize o leitor USB ou digite o código abaixo.'
          );
          return;
        }
        const preferred =
          mapped.find((c) => /back|traseira|rear|environment/i.test(c.label)) || mapped[0];
        setSelectedCameraId((prev) => prev || preferred.id);
      })
      .catch(() => {
        if (cancelled) return;
        setCameraStatus('error');
        setCameraError(
          'Permissão de câmera indisponível ou bloqueada. Utilize o leitor USB ou o campo abaixo.'
        );
      });

    return () => {
      cancelled = true;
      void stopScannerSafe();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !selectedCameraId) return;

    let cancelled = false;
    setCameraStatus('loading');
    setCameraError(null);

    const startCamera = async () => {
      await stopScannerSafe();
      if (cancelled) return;

      const el = document.getElementById(containerId);
      if (!el) return;

      const scanner = new Html5Qrcode(containerId, {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.ITF,
        ],
        verbose: false,
      });
      scannerRef.current = scanner;

      try {
        await scanner.start(
          selectedCameraId,
          {
            fps: 10,
            qrbox: { width: 240, height: 240 },
          },
          (decodedText) => {
            const now = Date.now();
            if (
              lastScanRef.current.code === decodedText &&
              now - lastScanRef.current.ts < 1400
            ) {
              return;
            }
            lastScanRef.current = { code: decodedText, ts: now };
            setUltimoCodigo(decodedText);
            onDetectedRef.current(decodedText);
            if (!continuoRef.current) {
              void stopScannerSafe().then(() => onCloseRef.current());
            }
          },
          () => {
            // frame without barcode - ignore
          }
        );
        if (!cancelled) {
          setCameraStatus('active');
        }
      } catch {
        if (!cancelled) {
          setCameraStatus('error');
          setCameraError(
            'Não foi possível iniciar o vídeo da câmera. Verifique as permissões ou use o leitor USB / entrada manual.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      void stopScannerSafe();
    };
  }, [isOpen, selectedCameraId, containerId]);

  if (!isOpen) return null;

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = manualInput.trim();
    if (!code) return;
    setUltimoCodigo(code);
    onDetected(code);
    setManualInput('');
    if (!continuo) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 text-slate-800 dark:text-slate-100 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold">{titulo}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitulo}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar leitor"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controles da Câmera */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {cameras.length > 0 ? (
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Camera className="w-4 h-4 text-slate-400 shrink-0" />
              <select
                value={selectedCameraId}
                onChange={(e) => setSelectedCameraId(e.target.value)}
                className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium outline-none focus:border-amber-500"
              >
                {cameras.map((cam) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="text-slate-400 text-xs flex items-center gap-1.5">
              <Camera className="w-4 h-4" />
              <span>Leitura via USB HID ou câmera</span>
            </span>
          )}

          <label className="flex items-center gap-2 cursor-pointer select-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
            <input
              type="checkbox"
              checked={continuo}
              onChange={(e) => setContinuo(e.target.checked)}
              className="rounded accent-amber-600"
            />
            <span className="font-semibold">Leitura contínua</span>
          </label>
        </div>

        {/* Visor de Câmera */}
        <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 min-h-[240px] flex items-center justify-center">
          <div id={containerId} className="w-full" />

          {cameraStatus === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 text-slate-300 text-xs">
              <RefreshCw className="w-6 h-6 animate-spin text-amber-500" />
              <span>Inicializando câmera para leitura...</span>
            </div>
          )}

          {cameraStatus === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center bg-slate-900 text-slate-300 text-xs">
              <AlertCircle className="w-7 h-7 text-amber-500" />
              <p className="max-w-sm leading-relaxed">{cameraError}</p>
            </div>
          )}
        </div>

        {ultimoCodigo && (
          <div className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
            <span className="font-semibold">Última leitura:</span>
            <span className="font-mono font-bold truncate">{ultimoCodigo}</span>
          </div>
        )}

        {/* Entrada USB HID / Manual */}
        <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
            Leitor USB HID ou Código Direto (Enter para aplicar)
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <ScanLine className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="text"
                autoFocus
                data-scanner-input="true"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Ex: OP-001, FPRO:ETAPA:OP-001:10, SR-01 ou 1024"
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              Aplicar Código
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
