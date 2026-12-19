import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeBoxProps {
  value: string;
  size?: number;
}

export function QrCodeBox({ value, size = 168 }: QrCodeBoxProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 1,
      color: {
        dark: '#17191F',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-xl bg-[#F7F8FA] border border-slate-200/80 flex items-center justify-center text-xs text-slate-400"
      >
        QR
      </div>
    );
  }

  return (
    <div className="inline-flex p-3 bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_10px_rgba(16,24,40,0.04)]">
      <img
        src={dataUrl}
        alt="Deposit Wallet QR Code"
        width={size}
        height={size}
        className="rounded-lg block"
      />
    </div>
  );
}
