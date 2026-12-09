import type { MaterialEstoque, StatusOrdem } from '../types';

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export const fmtNum = (n: number, minFractionDigits = 0): string =>
  round3(n).toLocaleString('pt-BR', {
    minimumFractionDigits: minFractionDigits,
    maximumFractionDigits: 3,
  });

export const isMaterialLinear = (mat?: Pick<MaterialEstoque, 'unidade'>): boolean => {
  if (!mat) return false;
  const u = (mat.unidade || '').trim().toLowerCase();
  return u === 'metros' || u === 'm';
};

export const calcularConsumoLinearMetros = (
  medidaMm: number,
  perdaCorteMm: number,
  qtdPecasPorProduto: number
): number => {
  return round3(
    ((Math.max(1, medidaMm) + Math.max(0, perdaCorteMm)) / 1000) *
      Math.max(1, qtdPecasPorProduto)
  );
};

export const formatarDuracaoHMS = (inicioIso: string, agoraMs: number = Date.now()): string => {
  const inicio = new Date(inicioIso).getTime();
  if (Number.isNaN(inicio)) return '00:00:00';
  const diffSeg = Math.max(0, Math.floor((agoraMs - inicio) / 1000));
  const horas = Math.floor(diffSeg / 3600);
  const minutos = Math.floor((diffSeg % 3600) / 60);
  const segundos = diffSeg % 60;
  return `${String(horas).padStart(2, '0')}:${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`;
};

const ROTULO_STATUS_ORDEM: Record<StatusOrdem, string> = {
  planejado: 'Planejado',
  producao: 'Em produção',
  teste: 'Em teste',
  concluido: 'Concluído',
  pendente: 'Pendente',
};

/** Texto do status da OP para a tela (o código interno não tem acento). */
export const rotuloStatusOrdem = (status: StatusOrdem | string): string =>
  ROTULO_STATUS_ORDEM[status as StatusOrdem] ?? String(status);
