import React from 'react';
import { Printer, X, QrCode } from 'lucide-react';
import { CentroTrabalho, OperadorMES, OrdemProducao } from '../../types';
import {
  buildQrEtapa,
  buildQrMaquina,
  buildQrOp,
  buildQrOperador,
  buildQrParadaMaquina,
  formatarDesenho,
} from '../../domain';
import { QrCodeImg } from '../QrCodeImg';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  modo: 'operadores' | 'maquinas' | 'ordens';
  operadores?: OperadorMES[];
  centros?: CentroTrabalho[];
  ordens?: OrdemProducao[];
}

export const QrLabelsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  modo,
  operadores = [],
  centros = [],
  ordens = [],
}) => {
  if (!isOpen) return null;

  const titulo =
    modo === 'operadores'
      ? 'Crachás QR de Operadores (MES)'
      : modo === 'maquinas'
      ? 'Etiquetas QR de Máquinas & Postos (Andon / MES)'
      : 'Etiquetas QR de Ordens de Produção (OPs & Etapas)';

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 text-slate-900 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 no-print">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <h3 className="text-base font-bold">{titulo}</h3>
              <p className="text-xs text-slate-500">
                Central Administrativa · Imprima e plastifique para leitura via câmera ou leitor USB HID no chão de fábrica
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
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

        {modo === 'operadores' && (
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
                      Casillas Fábrica · Crachá MES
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
        )}

        {modo === 'maquinas' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {centros.map((c) => {
              const qrMaq = buildQrMaquina(c.codigo);
              const qrParar = buildQrParadaMaquina(c.codigo);
              const horasDia = c.capacidadeHorasDia ?? 8;
              return (
                <div
                  key={c.id}
                  className="border-2 border-slate-800 rounded-xl p-4 bg-white space-y-3 break-inside-avoid"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2 gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-slate-900 text-white">
                        {c.codigo}
                      </span>
                      <h4 className="text-sm font-bold text-slate-900 mt-1 truncate">{c.nome}</h4>
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-slate-600 shrink-0">
                      {horasDia} h/dia · OEE {c.eficiencia}%
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="flex flex-col items-center p-2 rounded-lg border border-slate-200 bg-slate-50">
                      <span className="text-[10px] font-bold text-emerald-700 uppercase mb-1.5 text-center">
                        Selecionar / Fechar Posto
                      </span>
                      <QrCodeImg value={qrMaq} size={84} label={qrMaq} />
                    </div>
                    <div className="flex flex-col items-center p-2 rounded-lg border border-red-200 bg-red-50/40">
                      <span className="text-[10px] font-bold text-red-700 uppercase mb-1.5 text-center">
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

        {modo === 'ordens' && (
          <div className="space-y-4">
            {ordens.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                Nenhuma Ordem de Produção cadastrada para geração de etiquetas.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {ordens.map((op) => {
                  const qrOp = buildQrOp(op.id);
                  return (
                    <div
                      key={op.id}
                      className="border-2 border-slate-800 rounded-xl p-4 bg-white space-y-3 break-inside-avoid"
                    >
                      <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-slate-900 text-white tabular-nums">
                              {op.id}
                            </span>
                            {op.tipoOp === 'pai_montagem' && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                OP Pai
                              </span>
                            )}
                            {op.tipoOp === 'filha_componente' && op.opPaiId && (
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800">
                                Filha de {op.opPaiId}
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-bold text-slate-900 leading-snug">
                            {op.produto}
                          </h4>
                          <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                            Meta: {op.quantidade} pç · Desenho: {formatarDesenho(op.numeroDesenho, op.revisaoDesenho)}
                          </p>
                        </div>
                        <div className="shrink-0">
                          <QrCodeImg value={qrOp} size={76} label={qrOp} />
                        </div>
                      </div>

                      {op.etapas && op.etapas.length > 0 && (
                        <div className="grid grid-cols-2 gap-2">
                          {op.etapas.map((et) => {
                            const qrEt = buildQrEtapa(op.id, et.numeroEtapa);
                            return (
                              <div
                                key={et.id}
                                className="flex items-center gap-2 p-1.5 rounded-lg border border-slate-200 bg-slate-50"
                              >
                                <QrCodeImg value={qrEt} size={44} className="shrink-0" />
                                <div className="min-w-0 text-[10px]">
                                  <div className="font-bold text-slate-800">
                                    Et. {et.numeroEtapa} · {et.codigoMaquinaPadrao}
                                  </div>
                                  <div className="text-slate-500 truncate">{et.descricaoEtapa}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

