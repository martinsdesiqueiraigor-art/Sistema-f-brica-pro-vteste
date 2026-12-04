import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode } from 'lucide-react';

interface QrCodeImgProps {
  value: string;
  size?: number;
  label?: string;
  className?: string;
}

export const QrCodeImg: React.FC<QrCodeImgProps> = ({
  value,
  size = 96,
  label,
  className = '',
}) => {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: Math.max(64, size * 2),
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div
      className={`inline-flex flex-col items-center bg-white p-1.5 rounded-lg border border-slate-200 text-slate-900 shrink-0 ${className}`}
      title={value}
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={label ? `QR Code: ${label}` : `QR Code: ${value}`}
          width={size}
          height={size}
          style={{ width: size, height: size, imageRendering: 'pixelated' }}
          className="block"
        />
      ) : (
        <div
          style={{ width: size, height: size }}
          className="flex items-center justify-center bg-slate-50 text-slate-400"
        >
          <QrCode className="w-6 h-6" />
        </div>
      )}
      {label && (
        <span className="mt-1 text-[9px] font-mono font-bold text-slate-700 leading-none tracking-tight">
          {label}
        </span>
      )}
    </div>
  );
};
