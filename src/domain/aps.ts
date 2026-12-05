import {
  ApsAlocacaoBloco,
  ApsCargaMaquinaResumo,
  ApsCargaMaquinasResultado,
  ApsCronogramaOpResumo,
  ApsDiaCargaMaquina,
  CentroTrabalho,
  ModoAps,
  OrdemProducao,
  PrioridadeOrdem,
} from '../types';

const DIAS_SEMANA_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const PRIORIDADE_RANK: Record<PrioridadeOrdem, number> = {
  urgente: 0,
  alta: 1,
  media: 2,
  baixa: 3,
};

const round2 = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

export const parseIsoDayUtc = (isoDate?: string | null): number | null => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return null;
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
};

export const formatUtcMsToIso = (utcMs: number): string =>
  new Date(utcMs).toISOString().slice(0, 10);

export const addUtcDaysIso = (baseIso: string, offsetDays: number): string => {
  const baseMs = parseIsoDayUtc(baseIso) ?? Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  return formatUtcMsToIso(baseMs + offsetDays * 86400000);
};

export const diffUtcDays = (fromIso: string, toIso: string): number => {
  const a = parseIsoDayUtc(fromIso);
  const b = parseIsoDayUtc(toIso);
  if (a === null || b === null) return 0;
  return Math.round((b - a) / 86400000);
};

const buildDiaLabel = (utcMs: number): { labelDia: string; isFimDeSemana: boolean } => {
  const dt = new Date(utcMs);
  const dow = dt.getUTCDay();
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return {
    labelDia: `${DIAS_SEMANA_PT[dow]} ${dd}/${mm}`,
    isFimDeSemana: dow === 0 || dow === 6,
  };
};

interface WorkingMachineBucket {
  codigoMaquina: string;
  nomeMaquina: string;
  statusOperacional: string;
  capacidadeHorasDia: number;
  eficiencia: number;
  horasDisponiveisDia: number;
  usedByDay: Map<number, number>;
  blocosByDay: Map<
    number,
    Array<{
      opId: string;
      produto: string;
      numeroEtapa: number;
      descricaoEtapa: string;
      horasAlocadas: number;
      atrasada: boolean;
    }>
  >;
  filaEtapas: ApsAlocacaoBloco[];
}

export const calcularCargaMaquinasAPS = ({
  ordens,
  centros,
  dataBaseIso,
  horizonteDias = 14,
  modo = 'infinita',
  incluirFinsDeSemana = false,
  filtroMaquina,
}: {
  ordens: OrdemProducao[];
  centros: CentroTrabalho[];
  dataBaseIso?: string;
  horizonteDias?: number;
  modo?: ModoAps;
  incluirFinsDeSemana?: boolean;
  filtroMaquina?: string;
}): ApsCargaMaquinasResultado => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const safeBaseIso =
    dataBaseIso && /^\d{4}-\d{2}-\d{2}$/.test(dataBaseIso) ? dataBaseIso : todayIso;
  const baseMs = parseIsoDayUtc(safeBaseIso)!;
  const safeHorizonte = Math.max(7, Math.min(60, Math.round(horizonteDias || 14)));
  const maxScheduleDays = Math.max(120, safeHorizonte + 60);

  const dayMeta: Array<{ idx: number; dataIso: string; labelDia: string; isFimDeSemana: boolean }> =
    [];
  for (let i = 0; i < maxScheduleDays; i++) {
    const ms = baseMs + i * 86400000;
    const dataIso = formatUtcMsToIso(ms);
    const { labelDia, isFimDeSemana } = buildDiaLabel(ms);
    dayMeta.push({ idx: i, dataIso, labelDia, isFimDeSemana });
  }

  const isWorkingDay = (dayIdx: number): boolean => {
    const meta = dayMeta[dayIdx];
    if (!meta) return true;
    return incluirFinsDeSemana || !meta.isFimDeSemana;
  };

  const nextWorkingDay = (startIdx: number): number => {
    let idx = Math.max(0, startIdx);
    while (idx < maxScheduleDays - 1 && !isWorkingDay(idx)) {
      idx += 1;
    }
    return idx;
  };

  const machineMap = new Map<string, WorkingMachineBucket>();

  const ensureMachine = (codigoRaw: string): WorkingMachineBucket => {
    const codigo = (codigoRaw || 'CNC-01').trim() || 'CNC-01';
    const existing = machineMap.get(codigo);
    if (existing) return existing;

    const centro = centros.find((c) => c.codigo === codigo);
    const capH = Math.max(1, Number(centro?.capacidadeHorasDia ?? 8));
    const eff = Math.max(1, Math.min(100, Number(centro?.eficiencia ?? 90)));
    const dispDia = round2(capH * (eff / 100));
    const statusOp =
      centro?.statusOperacional ||
      (centro?.status === 'parado'
        ? 'Parada'
        : centro?.status === 'manutencao'
        ? 'Manutenção'
        : 'Ativa');

    const bucket: WorkingMachineBucket = {
      codigoMaquina: codigo,
      nomeMaquina: centro?.nome || `Posto ${codigo}`,
      statusOperacional: statusOp,
      capacidadeHorasDia: capH,
      eficiencia: eff,
      horasDisponiveisDia: dispDia,
      usedByDay: new Map<number, number>(),
      blocosByDay: new Map(),
      filaEtapas: [],
    };
    machineMap.set(codigo, bucket);
    return bucket;
  };

  centros.forEach((c) => ensureMachine(c.codigo));

  const openOps = ordens.filter((o) => o.status !== 'concluido');

  const sortOps = (a: OrdemProducao, b: OrdemProducao): number => {
    const pa = PRIORIDADE_RANK[a.prioridade || 'media'] ?? 2;
    const pb = PRIORIDADE_RANK[b.prioridade || 'media'] ?? 2;
    if (pa !== pb) return pa - pb;
    const ea = a.previsaoEntrega || '9999-12-31';
    const eb = b.previsaoEntrega || '9999-12-31';
    if (ea !== eb) return ea.localeCompare(eb);
    const da = a.dataInicio || safeBaseIso;
    const db = b.dataInicio || safeBaseIso;
    if (da !== db) return da.localeCompare(db);
    return a.id.localeCompare(b.id);
  };

  // Agendar primeiro OPs independentes / filhas e depois OPs Pai de Montagem
  const nonParents = openOps.filter((o) => o.tipoOp !== 'pai_montagem').sort(sortOps);
  const parents = openOps.filter((o) => o.tipoOp === 'pai_montagem').sort(sortOps);
  const orderedOps = [...nonParents, ...parents];

  const opFimDayIdx = new Map<string, number>();
  const opFirstUnitDayIdx = new Map<string, number>();
  const cronogramaOps: ApsCronogramaOpResumo[] = [];

  for (const op of orderedOps) {
    const rawStartDiff = op.dataInicio ? diffUtcDays(safeBaseIso, op.dataInicio) : 0;
    let cursorIdx = nextWorkingDay(Math.max(0, rawStartDiff));

    let bloqueadaPorFilhas = false;
    if (op.tipoOp === 'pai_montagem') {
      const filhasAbertas = openOps.filter((f) => f.opPaiId === op.id);
      if (filhasAbertas.length > 0) {
        if (op.modoLiberacaoMontagem === 'estrito_100') {
          const maxFilhaFim = filhasAbertas.reduce(
            (mx, f) => Math.max(mx, opFimDayIdx.get(f.id) ?? cursorIdx),
            cursorIdx
          );
          cursorIdx = nextWorkingDay(Math.max(cursorIdx, maxFilhaFim));
          bloqueadaPorFilhas = filhasAbertas.some((f) => f.progresso < 100);
        } else {
          const maxPrimeiroJogo = filhasAbertas.reduce(
            (mx, f) => Math.max(mx, opFirstUnitDayIdx.get(f.id) ?? cursorIdx),
            cursorIdx
          );
          cursorIdx = nextWorkingDay(Math.max(cursorIdx, maxPrimeiroJogo));
          bloqueadaPorFilhas = filhasAbertas.every((f) => f.progresso === 0);
        }
      }
    }

    const etapasPendentes = (op.etapas || [])
      .slice()
      .sort((a, b) => a.numeroEtapa - b.numeroEtapa)
      .filter((e) => e.statusExecucao !== 'Concluída' && Number(e.saldoResidual ?? op.quantidade) > 0);

    const etapasFallback =
      etapasPendentes.length > 0
        ? etapasPendentes
        : (op.etapas || []).length === 0
        ? [
            {
              id: 0,
              numeroEtapa: 10,
              descricaoEtapa: op.etapaAtual || 'Produção Geral',
              codigoMaquinaPadrao: centros[0]?.codigo || 'CNC-01',
              tempoCicloMinutos: 20,
              saldoResidual: op.quantidade,
              statusExecucao: 'Pendente' as const,
            },
          ]
        : [];

    const etapasAlocadas: ApsAlocacaoBloco[] = [];
    const maquinasSet = new Set<string>();
    let opStartIdx: number | null = null;
    let opEndIdx = cursorIdx;
    let horasRestantesOp = 0;

    for (let eIdx = 0; eIdx < etapasFallback.length; eIdx++) {
      const et = etapasFallback[eIdx];
      const saldoPecas = Math.max(0, Number(et.saldoResidual ?? op.quantidade));
      const cicloMin = Math.max(1, Number(et.tempoCicloMinutos || 15));
      const horasNecessarias = round2((saldoPecas * cicloMin) / 60);
      if (horasNecessarias <= 0) continue;

      const machine = ensureMachine(et.codigoMaquinaPadrao);
      maquinasSet.add(machine.codigoMaquina);
      horasRestantesOp = round2(horasRestantesOp + horasNecessarias);

      let remaining = horasNecessarias;
      let dIdx = nextWorkingDay(cursorIdx);
      let stageStartIdx: number | null = null;
      let stageEndIdx = dIdx;
      const alocacaoPorDia: Record<string, number> = {};
      const dailyLimitInfinita = Math.max(0.5, machine.horasDisponiveisDia);

      while (remaining > 0.001 && dIdx < maxScheduleDays) {
        if (!isWorkingDay(dIdx)) {
          dIdx += 1;
          continue;
        }

        const alreadyUsed = machine.usedByDay.get(dIdx) || 0;
        let alloc = 0;

        if (modo === 'finita') {
          const free = round2(Math.max(0, machine.horasDisponiveisDia - alreadyUsed));
          if (free <= 0.01) {
            dIdx += 1;
            continue;
          }
          alloc = round2(Math.min(remaining, free));
        } else {
          alloc = round2(Math.min(remaining, dailyLimitInfinita));
        }

        if (alloc <= 0) {
          dIdx += 1;
          continue;
        }

        if (stageStartIdx === null) stageStartIdx = dIdx;
        stageEndIdx = dIdx;

        const dataIso = dayMeta[dIdx].dataIso;
        alocacaoPorDia[dataIso] = round2((alocacaoPorDia[dataIso] || 0) + alloc);
        machine.usedByDay.set(dIdx, round2(alreadyUsed + alloc));

        const atrasadaEtapa = Boolean(op.previsaoEntrega && dataIso > op.previsaoEntrega);
        const list = machine.blocosByDay.get(dIdx) || [];
        list.push({
          opId: op.id,
          produto: op.produto,
          numeroEtapa: et.numeroEtapa,
          descricaoEtapa: et.descricaoEtapa,
          horasAlocadas: alloc,
          atrasada: atrasadaEtapa,
        });
        machine.blocosByDay.set(dIdx, list);

        remaining = round2(remaining - alloc);
        if (remaining > 0.001) {
          dIdx += 1;
        }
      }

      const resolvedStartIdx = stageStartIdx ?? cursorIdx;
      const resolvedEndIdx = stageEndIdx;
      if (opStartIdx === null) opStartIdx = resolvedStartIdx;
      opEndIdx = Math.max(opEndIdx, resolvedEndIdx);

      const dataInicioPrevista = dayMeta[resolvedStartIdx]?.dataIso || safeBaseIso;
      const dataFimPrevista = dayMeta[resolvedEndIdx]?.dataIso || safeBaseIso;
      const atrasoEntregaDias = op.previsaoEntrega
        ? Math.max(0, diffUtcDays(op.previsaoEntrega, dataFimPrevista))
        : 0;

      const bloco: ApsAlocacaoBloco = {
        opId: op.id,
        opPaiId: op.opPaiId ?? null,
        tipoOp: op.tipoOp || 'padrao',
        produto: op.produto,
        numeroEtapa: et.numeroEtapa,
        descricaoEtapa: et.descricaoEtapa,
        codigoMaquina: machine.codigoMaquina,
        prioridade: op.prioridade || 'media',
        statusOp: op.status,
        saldoPecas,
        horasNecessarias,
        dataInicioPrevista,
        dataFimPrevista,
        previsaoEntrega: op.previsaoEntrega,
        atrasoEntregaDias,
        bloqueadaPorFilhas: eIdx === 0 ? bloqueadaPorFilhas : false,
        alocacaoPorDia,
      };

      etapasAlocadas.push(bloco);
      machine.filaEtapas.push(bloco);

      // Fluxo sequencial contínuo: etapa seguinte inicia a partir do término da etapa atual
      cursorIdx = resolvedEndIdx;
    }

    const startFinalIdx = opStartIdx ?? cursorIdx;
    const endFinalIdx = opEndIdx;
    opFimDayIdx.set(op.id, endFinalIdx);
    opFirstUnitDayIdx.set(op.id, startFinalIdx);

    const dataInicioPlanejada = dayMeta[startFinalIdx]?.dataIso || safeBaseIso;
    const dataFimPrevista = dayMeta[endFinalIdx]?.dataIso || safeBaseIso;
    const atrasoDias = op.previsaoEntrega
      ? Math.max(0, diffUtcDays(op.previsaoEntrega, dataFimPrevista))
      : 0;

    cronogramaOps.push({
      opId: op.id,
      opPaiId: op.opPaiId ?? null,
      tipoOp: op.tipoOp || 'padrao',
      produto: op.produto,
      prioridade: op.prioridade || 'media',
      quantidade: op.quantidade,
      status: op.status,
      dataInicioOriginal: op.dataInicio || safeBaseIso,
      dataInicioPlanejada,
      dataFimPrevista,
      previsaoEntrega: op.previsaoEntrega,
      atrasoDias,
      horasRestantes: round2(horasRestantesOp),
      maquinasEnvolvidas: Array.from(maquinasSet),
      etapasAlocadas,
    });
  }

  const visibleDays = dayMeta.slice(0, safeHorizonte);
  const maquinas: ApsCargaMaquinaResumo[] = [];

  Array.from(machineMap.values())
    .filter((m) => !filtroMaquina || m.codigoMaquina === filtroMaquina)
    .sort((a, b) => a.codigoMaquina.localeCompare(b.codigoMaquina))
    .forEach((m) => {
      let horasTotaisProgramadas = 0;
      let horasTotaisCapacidade = 0;
      let picoOcupacaoPercent = 0;
      let diasSobrecarga = 0;

      const dias: ApsDiaCargaMaquina[] = visibleDays.map((dm) => {
        const workDay = incluirFinsDeSemana || !dm.isFimDeSemana;
        const horasCapacidade = workDay ? m.horasDisponiveisDia : 0;
        const horasAlocadas = round2(m.usedByDay.get(dm.idx) || 0);
        const ocupacaoPercent =
          horasCapacidade > 0
            ? Math.round((horasAlocadas / horasCapacidade) * 100)
            : horasAlocadas > 0
            ? 999
            : 0;
        const sobrecarga = horasAlocadas > horasCapacidade + 0.01;

        horasTotaisProgramadas = round2(horasTotaisProgramadas + horasAlocadas);
        horasTotaisCapacidade = round2(horasTotaisCapacidade + horasCapacidade);
        if (ocupacaoPercent > picoOcupacaoPercent) picoOcupacaoPercent = ocupacaoPercent;
        if (sobrecarga) diasSobrecarga += 1;

        return {
          dataIso: dm.dataIso,
          labelDia: dm.labelDia,
          isFimDeSemana: dm.isFimDeSemana,
          horasCapacidade,
          horasAlocadas,
          ocupacaoPercent,
          sobrecarga,
          blocos: m.blocosByDay.get(dm.idx) || [],
        };
      });

      const ocupacaoMediaPercent =
        horasTotaisCapacidade > 0
          ? Math.round((horasTotaisProgramadas / horasTotaisCapacidade) * 100)
          : 0;

      maquinas.push({
        codigoMaquina: m.codigoMaquina,
        nomeMaquina: m.nomeMaquina,
        statusOperacional: m.statusOperacional,
        capacidadeHorasDia: m.capacidadeHorasDia,
        eficiencia: m.eficiencia,
        horasDisponiveisDia: m.horasDisponiveisDia,
        horasTotaisProgramadas,
        horasTotaisCapacidade,
        ocupacaoMediaPercent,
        picoOcupacaoPercent,
        diasSobrecarga,
        ehGargalo: diasSobrecarga > 0 || picoOcupacaoPercent > 100,
        filaEtapas: m.filaEtapas,
        dias,
      });
    });

  const filteredOps = filtroMaquina
    ? cronogramaOps.filter((op) => op.maquinasEnvolvidas.includes(filtroMaquina))
    : cronogramaOps;

  const totalHorasProgramadas = round2(
    maquinas.reduce((acc, m) => acc + m.horasTotaisProgramadas, 0)
  );
  const maquinasEmGargalo = maquinas.filter((m) => m.ehGargalo).length;
  const opsComAtraso = filteredOps.filter((op) => op.atrasoDias > 0).length;

  return {
    dataBaseIso: safeBaseIso,
    horizonteDias: safeHorizonte,
    modo,
    incluirFinsDeSemana,
    totalOpsAbertas: filteredOps.length,
    totalHorasProgramadas,
    maquinasEmGargalo,
    opsComAtraso,
    diasHorizon: visibleDays.map((d) => ({
      dataIso: d.dataIso,
      labelDia: d.labelDia,
      isFimDeSemana: d.isFimDeSemana,
    })),
    maquinas,
    cronogramaOps: filteredOps,
  };
};
