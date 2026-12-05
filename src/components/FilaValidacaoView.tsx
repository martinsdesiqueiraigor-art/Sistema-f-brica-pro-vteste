import React, { useState } from 'react';
import {
  ClipboardCheck,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Search,
  Lock,
} from 'lucide-react';
import { ApontamentoMES, OrdemProducao, ParametrosSistema, ValidacaoStatus } from '../types';

interface Props {
  apontamentos: ApontamentoMES[];
  ordens: OrdemProducao[];
  parametrosSistema: ParametrosSistema;
  onFecharTurno: () => Promise<boolean> | void;
  onAprovarValidacao: (
    idApontamento: number,
    qtdBoas: number,
    refugo: number,
    motivoRefugo?: string,
    justificativaSupervisor?: string
  ) => Promise<boolean> | void;
  onRejeitarValidacao: (
    idApontamento: number,
    justificativaSupervisor: string
  ) => Promise<boolean> | void;
  isSubmitting?: boolean;
}

interface EdicaoRow {
  qtdBoas: number;
  refugo: number;
  motivoRefugo: string;
  justificativa: string;
  erro?: string | null;
}

export const FilaValidacaoView: React.FC<Props> = ({
  apontamentos,
  ordens,
  parametrosSistema,
  onFecharTurno,
  onAprovarValidacao,
  onRejeitarValidacao,
  isSubmitting = false,
}) => {
  const [aba, setAba] = useState<ValidacaoStatus>('Pendente');
  const [busca, setBusca] = useState('');
  const [edicoes, setEdicoes] = useState<Record<number, EdicaoRow>>({});

  const ativosAgora = apontamentos.filter((a) => a.status === 'Ativo');
  const pendentes = apontamentos.filter((a) => a.validacaoStatus === 'Pendente');
  const aprovados = apontamentos.filter(
    (a) => a.status === 'Concluido' && (a.validacaoStatus || 'Aprovado') === 'Aprovado' && (a.fechadoAutomaticamente || a.validadoPor)
  );
  const rejeitados = apontamentos.filter((a) => a.validacaoStatus === 'Rejeitado');

  const getRowEdit = (ap: ApontamentoMES): EdicaoRow => {
    return (
      edicoes[ap.id] || {
        qtdBoas: ap.qtdBoas ?? 0,
        refugo: ap.refugo ?? 0,
        motivoRefugo: ap.motivoRefugo || '',
        justificativa: ap.justificativaSupervisor || '',
        erro: null,
      }
    );
  };

  const patchRowEdit = (ap: ApontamentoMES, patch: Partial<EdicaoRow>) => {
    const atual = getRowEdit(ap);
    setEdicoes((prev) => ({
      ...prev,
      [ap.id]: { ...atual, ...patch, erro: patch.erro !== undefined ? patch.erro : null },
    }));
  };

  const listaAtual =
    aba === 'Pendente' ? pendentes : aba === 'Aprovado' ? aprovados : rejeitados;

  const listaFiltrada = listaAtual.filter((ap) => {
    if (!busca.trim()) return true;
    const termo = busca.toLowerCase();
    const op = ordens.find((o) => o.id === ap.numOp);
    return (
      ap.numOp.toLowerCase().includes(termo) ||
      ap.operadorNome.toLowerCase().includes(termo) ||
      ap.codigoMaquina.toLowerCase().includes(termo) ||
      ap.descricaoEtapa.toLowerCase().includes(termo) ||
      (op?.produto || '').toLowerCase().includes(termo)
    );
  });

  const handleAprovar = async (ap: ApontamentoMES) => {
    const row = getRowEdit(ap);
    if (row.qtdBoas < 0 || row.refugo < 0) {
      patchRowEdit(ap, { erro: 'Quantidades não podem ser negativas.' });
      return;
    }
    if (row.refugo > 0 && !row.motivoRefugo.trim()) {
      patchRowEdit(ap, { erro: 'Informe o motivo do refugo antes de aprovar.' });
      return;
    }
    await onAprovarValidacao(
      ap.id,
      row.qtdBoas,
      row.refugo,
      row.refugo > 0 ? row.motivoRefugo.trim() : undefined,
      row.justificativa.trim() || undefined
    );
  };

  const handleRejeitar = async (ap: ApontamentoMES) => {
    const row = getRowEdit(ap);
    if (!row.justificativa.trim()) {
      patchRowEdit(ap, {
        erro: 'Justificativa do supervisor é obrigatória para rejeitar o apontamento.',
      });
      return;
    }
    await onRejeitarValidacao(ap.id, row.justificativa.trim());
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2.5">
            <ClipboardCheck className="w-6 h-6 text-amber-500 shrink-0" />
            <span>Fila de Validação & Governança de Turno</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Encerramento de apontamentos esquecidos em aberto no fim de turno e aprovação supervisionada antes do backflush de estoque.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5 text-amber-500" />
            <span>Fim de turno: {parametrosSistema.fimTurno}</span>
          </div>

          <button
            type="button"
            onClick={() => void onFecharTurno()}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Encerrar Turno Agora ({ativosAgora.length} em aberto)</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800">
          <span className="text-xs font-medium text-slate-400 block">Pendentes de Validação</span>
          <strong className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1 block">
            {pendentes.length}
          </strong>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-400 block">Apontamentos Ativos</span>
          <strong className="text-2xl font-extrabold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-1 block">
            {ativosAgora.length}
          </strong>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-400 block">Validados / Aprovados</span>
          <strong className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1 block">
            {aprovados.length}
          </strong>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-400 block">Rejeitados</span>
          <strong className="text-2xl font-extrabold font-mono tabular-nums text-red-600 dark:text-red-400 mt-1 block">
            {rejeitados.length}
          </strong>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'Pendente', label: `Pendentes (${pendentes.length})` },
              { id: 'Aprovado', label: `Aprovados (${aprovados.length})` },
              { id: 'Rejeitado', label: `Rejeitados (${rejeitados.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setAba(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                aba === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar OP, operador ou máquina..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>
      </div>

      {/* Lista */}
      {listaFiltrada.length === 0 ? (
        <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-xs">
          {aba === 'Pendente'
            ? 'Nenhum apontamento pendente de validação no momento. Quando um turno for encerrado com tarefas em aberto, elas aparecerão aqui.'
            : `Nenhum registro com status "${aba}" encontrado.`}
        </div>
      ) : aba === 'Pendente' ? (
        <div className="space-y-4">
          {listaFiltrada.map((ap) => {
            const op = ordens.find((o) => o.id === ap.numOp);
            const edit = getRowEdit(ap);

            return (
              <div
                key={ap.id}
                className="bg-white dark:bg-slate-900 rounded-xl border border-amber-300 dark:border-amber-800/80 p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-sm text-amber-600 dark:text-amber-400">
                        {ap.numOp}
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {op?.produto || 'Produto'}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        · Etapa {ap.numeroEtapa}: {ap.descricaoEtapa}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                      Máq {ap.codigoMaquina} · Operador {ap.operadorNome} (#{ap.operadorMatricula}) · Início{' '}
                      {new Date(ap.dataHoraInicio).toLocaleString('pt-BR')}
                      {ap.dataHoraFim ? ` → Fim ${new Date(ap.dataHoraFim).toLocaleTimeString('pt-BR')}` : ''}
                    </div>
                  </div>

                  <span className="text-xs font-bold px-2.5 py-1 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 whitespace-nowrap self-start sm:self-center">
                    {ap.fechadoAutomaticamente ? 'Fechado no Fim de Turno' : 'Aguardando Supervisão'}
                  </span>
                </div>

                {edit.erro && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{edit.erro}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Peças Boas
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={edit.qtdBoas}
                      onChange={(e) =>
                        patchRowEdit(ap, { qtdBoas: Math.max(0, parseInt(e.target.value, 10) || 0) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Refugo
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={edit.refugo}
                      onChange={(e) =>
                        patchRowEdit(ap, { refugo: Math.max(0, parseInt(e.target.value, 10) || 0) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono font-bold tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Motivo do Refugo {edit.refugo > 0 ? '*' : '(se houver)'}
                    </label>
                    <input
                      type="text"
                      value={edit.motivoRefugo}
                      onChange={(e) => patchRowEdit(ap, { motivoRefugo: e.target.value })}
                      placeholder="Ex: Tolerância fora da cota"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Justificativa Supervisor {`(obrigatória ao rejeitar)`}
                    </label>
                    <input
                      type="text"
                      value={edit.justificativa}
                      onChange={(e) => patchRowEdit(ap, { justificativa: e.target.value })}
                      placeholder="Ex: Conferido com operador do turno..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleRejeitar(ap)}
                    className="px-4 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Rejeitar Apontamento</span>
                  </button>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleAprovar(ap)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Aprovar & Baixar Estoque</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 text-[11px] uppercase">
                <th className="py-3 px-4">OP / Etapa</th>
                <th className="py-3 px-4">Operador</th>
                <th className="py-3 px-4">Máquina</th>
                <th className="py-3 px-4 text-right">Boas</th>
                <th className="py-3 px-4 text-right">Refugo</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Validado por</th>
                <th className="py-3 px-4">Justificativa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {listaFiltrada.map((ap) => (
                <tr key={ap.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3 px-4">
                    <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                      {ap.numOp}
                    </span>{' '}
                    · Et. {ap.numeroEtapa}
                  </td>
                  <td className="py-3 px-4">{ap.operadorNome}</td>
                  <td className="py-3 px-4 font-mono">{ap.codigoMaquina}</td>
                  <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {ap.qtdBoas ?? 0} un
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                    {ap.refugo} un
                  </td>
                  <td className="py-3 px-4 font-semibold">
                    {ap.validacaoStatus === 'Rejeitado' ? (
                      <span className="text-red-600 dark:text-red-400">Rejeitado</span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400">Aprovado</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-500">
                    {ap.validadoPor || '-'}
                  </td>
                  <td className="py-3 px-4 text-slate-500">
                    {ap.justificativaSupervisor || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
