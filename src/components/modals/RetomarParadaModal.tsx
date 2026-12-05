import React, { useEffect, useState } from 'react';
import { Wrench, AlertTriangle, Clock, X } from 'lucide-react';
import { ParadaMaquina } from '../../types';
import { calcularDuracaoMinutos, exigeComentarioRetomada } from '../../domain';

interface Props {
  parada: ParadaMaquina | null;
  minMinutosComentario: number;
  onClose: () => void;
  onConfirmar: (idParada: number, comentarioRetomada?: string) => Promise<boolean | void> | void;
  isSubmitting?: boolean;
}

export const RetomarParadaModal: React.FC<Props> = ({
  parada,
  minMinutosComentario,
  onClose,
  onConfirmar,
  isSubmitting = false,
}) => {
  const [comentario, setComentario] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [agoraMs, setAgoraMs] = useState(() => Date.now());

  useEffect(() => {
    setComentario('');
    setErro(null);
    setAgoraMs(Date.now());
  }, [parada?.id]);

  useEffect(() => {
    if (!parada) return;
    const t = setInterval(() => setAgoraMs(Date.now()), 5000);
    return () => clearInterval(t);
  }, [parada]);

  if (!parada) return null;

  const duracaoMin = calcularDuracaoMinutos(parada.dataHoraInicio, agoraMs);
  const comentarioObrigatorio = exigeComentarioRetomada(
    parada,
    minMinutosComentario,
    agoraMs
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);

    if (comentarioObrigatorio && !comentario.trim()) {
      setErro(
        `Esta parada atingiu ${duracaoMin} min (>= ${minMinutosComentario} min). Informe um comentário técnico antes de retomar.`
      );
      return;
    }

    const ok = await onConfirmar(parada.id, comentario.trim() || undefined);
    if (ok !== false) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
          <div className="flex items-center gap-2">
            <Wrench className="w-5 h-5 text-emerald-500" />
            <h3 className="text-base font-bold">
              Retomar Máquina — {parada.codigoMaquina}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Motivo registrado:</span>
              <span className="font-bold text-red-600 dark:text-red-400">{parada.motivo}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Tempo decorrido:</span>
              <span className="font-mono font-bold tabular-nums flex items-center gap-1 text-slate-800 dark:text-slate-100">
                <Clock className="w-3.5 h-3.5 text-amber-500" />
                {duracaoMin} min
              </span>
            </div>
            {parada.observacoes && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700">
                Observação inicial: {parada.observacoes}
              </div>
            )}
          </div>

          {comentarioObrigatorio && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>Comentário obrigatório:</strong> Paradas com duração igual ou superior a{' '}
                <strong>{minMinutosComentario} min</strong> exigem relato técnico da solução aplicada.
              </span>
            </div>
          )}

          {erro && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
              {erro}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1.5 text-slate-700 dark:text-slate-300">
              Comentário de Retomada / Solução Aplicada {comentarioObrigatorio ? '*' : '(opcional)'}
            </label>
            <textarea
              rows={3}
              value={comentario}
              onChange={(e) => setComentario(e.target.value)}
              placeholder="Ex: Pastilha substituída e ponto zero conferido pelo operador..."
              required={comentarioObrigatorio}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || (comentarioObrigatorio && !comentario.trim())}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>{isSubmitting ? 'Retomando...' : 'Confirmar Retomada'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
