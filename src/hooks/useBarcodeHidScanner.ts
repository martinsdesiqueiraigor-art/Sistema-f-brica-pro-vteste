import { useEffect, useRef } from 'react';

interface UseBarcodeHidScannerOptions {
  enabled: boolean;
  onScan: (code: string) => void;
}

/**
 * Listener global para leitores de código de barras / QR USB HID (emulação de teclado).
 * Leitores HID disparam caracteres rapidamente (< 65ms entre teclas) e finalizam com Enter/Tab.
 * Ignora digitação humana comum em campos de texto para não interferir em formulários.
 */
export const useBarcodeHidScanner = ({ enabled, onScan }: UseBarcodeHidScannerOptions) => {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    let buffer = '';
    let lastKeyTime = 0;

    const resetBuffer = () => {
      buffer = '';
      lastKeyTime = 0;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || '';
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      // Se o foco está em um campo comum (não dedicado ao leitor), não interceptar digitação
      const isScannerInput = target?.getAttribute('data-scanner-input') === 'true';
      if (isEditable && !isScannerInput) {
        resetBuffer();
        return;
      }

      // Em campos dedicados ao leitor, o próprio onSubmit do formulário cuida do Enter
      if (isScannerInput) {
        return;
      }

      const now = Date.now();
      if (now - lastKeyTime > 85) {
        buffer = '';
      }
      lastKeyTime = now;

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.trim().length >= 3) {
          e.preventDefault();
          const scanned = buffer.trim();
          resetBuffer();
          onScanRef.current(scanned);
        } else {
          resetBuffer();
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
};
