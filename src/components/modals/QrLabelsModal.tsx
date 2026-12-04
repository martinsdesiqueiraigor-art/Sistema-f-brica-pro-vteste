import React from 'react';
import { Printer, X, QrCode } from 'lucide-react';
import { CentroTrabalho, OperadorMES } from '../../types';
import {
  buildQrMaquina,
  buildQrOperador,
  buildQrParadaMaquina,
} from '../../domain';
import { QrCodeImg } from '../QrCodeImg';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  modo: 'operadores' | 'maquinas';
  operadores?: OperadorMES[];
  centros?: CentroTrabalho[];
}

export const QrLabelsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  modo,
  operadores = [],
  centros = [],
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 text-slate-900 space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 no-print">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-amber-600" />
            <div>
              <h3 className="text-base font-bold">
                {modo === 'operadores'
                  ? 'Crachás QR de Operadores (MES)'
                  : 'Etiquetas QR de Máquinas & Postos (Andon / MES)'}
              </h3>
              <p className="text-xs text-slate-500">
                Imprima e plastifique para leitura instantânea via câmera ou leitor USB HID no chão de fábrica
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Etiquetas</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {modo === 'operadores' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {operadores.map((op) => {
              const qrVal = buildQrOperador(op.matricula);
              return (
                <div
                  key={op.matricula}
                  className="border-2 border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3 bg-white break-inside-avoid"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                      Fábrica PRO · Crachá MES
                    </div>
                    <div className="text-sm font-black text-slate-900 truncate">{op.nome}</div>
                    <div className="text-xs font-mono font-bold text-slate-700">
                      Matrícula: #{op.matricula}
                    </div>
                    <div className="text-[11px] text-slate-500">{op.turno}</div>
                    <div className="text-[10px] font-mono text-slate-400 pt-1">{qrVal}</div>
                  </div>
                  <QrCodeImg value={qrVal} size={84} />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {centros.map((c) => {
              const qrMaq = buildQrMaquina(c.codigo);
              const qrParar = buildQrParadaMaquina(c.codigo);
              return (
                <div
                  key={c.id}
                  className="border-2 border-slate-800 rounded-xl p-4 bg-white space-y-3 break-inside-avoid"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div>
                      <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-slate-900 text-white">
                        {c.codigo}
                      </span>
                      <h4 className="text-sm font-bold text-slate-900 mt-1">{c.nome}</h4>
                    </div>
                    <span className="text-[10px] font-mono text-slate-500">
                      Cap. {c.capacidade} pç/dia
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="flex flex-col items-center p-2 rounded-lg border border-slate-200 bg-slate-50">
                      <span className="text-[10px] font-bold text-emerald-700 uppercase mb-1.5">
                        Selecionar / Fechar Posto
                      </span>
                      <QrCodeImg value={qrMaq} size={84} label={qrMaq} />
                    </div>
                    <div className="flex flex-col items-center p-2 rounded-lg border border-red-200 bg-red-50/40">
                      <span className="text-[10px] font-bold text-red-700 uppercase mb-1.5">
                        Acionar Parada Andon
                      </span>
                      <QrCodeImg value={qrParar} size={84} label={qrParar} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
