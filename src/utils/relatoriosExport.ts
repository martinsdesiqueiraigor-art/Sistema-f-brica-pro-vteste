import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ApontamentoMES,
  ApsCargaMaquinasResultado,
  RelatorioAgingOpItem,
  RelatorioOeeMaquinaItem,
  RelatorioParetoParadaItem,
  RelatorioProdutividadeOperadorItem,
} from '../types';

export type FormatoExportacao = 'csv' | 'xls' | 'pdf';

const todayTag = () => new Date().toISOString().split('T')[0];

const triggerBlobDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
};

const escapeCsvCell = (val: string | number | null | undefined): string => {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(';') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const exportCsv = (
  headers: string[],
  rows: Array<Array<string | number>>,
  filenameBase: string
) => {
  const lines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((row) => row.map(escapeCsvCell).join(';')),
  ];
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerBlobDownload(blob, `${filenameBase}_${todayTag()}.csv`);
};

const escapeXml = (val: string | number): string =>
  String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const exportExcelXml = (
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  filenameBase: string
) => {
  const safeSheet = escapeXml(sheetName.slice(0, 31));
  const headerXml = headers
    .map(
      (h) =>
        `<Cell ss:StyleID="hdr"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`
    )
    .join('');

  const rowsXml = rows
    .map((r) => {
      const cells = r
        .map((cell) => {
          const isNum = typeof cell === 'number' && Number.isFinite(cell);
          return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${escapeXml(cell)}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1E293B" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="${safeSheet}">
  <Table>
   <Row>${headerXml}</Row>
   ${rowsXml}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerBlobDownload(blob, `${filenameBase}_${todayTag()}.xls`);
};

const exportGenericPdf = (
  titulo: string,
  subtitulo: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  filenameBase: string
) => {
  const doc = new jsPDF('l', 'mm', 'a4');
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 297, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`SISTEMA FÁBRICA PRO — ${titulo}`, 14, 14);

  doc.setTextColor(60, 60, 60);
  doc.setFontSize(9);
  doc.text(`${subtitulo} | Gerado em: ${new Date().toLocaleString('pt-BR')}`, 14, 29);

  autoTable(doc, {
    startY: 34,
    head: [headers],
    body: rows.map((r) => r.map((c) => String(c))),
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 8, cellPadding: 2.2 },
  });

  doc.save(`${filenameBase}_${todayTag()}.pdf`);
};

export function exportOeeMaquinas(
  items: RelatorioOeeMaquinaItem[],
  formato: FormatoExportacao
) {
  const headers = [
    'Máquina',
    'Posto',
    'Cap. (h/dia)',
    'Disponibilidade (%)',
    'Performance (%)',
    'Qualidade (%)',
    'OEE (%)',
    'Meta (%)',
    'Peças Boas',
    'Refugo',
    'Min. Parados',
  ];
  const rows = items.map((i) => [
    i.codigoMaquina,
    i.nomeMaquina,
    i.capacidadeHorasDia,
    i.disponibilidade,
    i.performance,
    i.qualidade,
    i.oee,
    i.metaOee,
    i.pecasBoas,
    i.refugo,
    i.minutosParados,
  ]);
  const base = 'relatorio_oee_maquinas';
  if (formato === 'csv') return exportCsv(headers, rows, base);
  if (formato === 'xls') return exportExcelXml('OEE por Maquina', headers, rows, base);
  return exportGenericPdf(
    'RELATÓRIO OEE POR MÁQUINA (D × P × Q)',
    `Total de postos analisados: ${items.length}`,
    headers,
    rows,
    base
  );
}

export function exportParetoParadas(
  items: RelatorioParetoParadaItem[],
  formato: FormatoExportacao
) {
  const headers = [
    'Motivo da Parada',
    'Ocorrências',
    'Minutos Perdidos',
    '% Isolado',
    '% Acumulado',
  ];
  const rows = items.map((i) => [
    i.motivo,
    i.ocorrencias,
    i.minutosPerdidos,
    i.percentualIsolado,
    i.percentualAcumulado,
  ]);
  const base = 'relatorio_pareto_paradas';
  if (formato === 'csv') return exportCsv(headers, rows, base);
  if (formato === 'xls') return exportExcelXml('Pareto Paradas', headers, rows, base);
  return exportGenericPdf(
    'PARETO DE PARADAS DE MÁQUINA (80/20)',
    `Motivos consolidados: ${items.length}`,
    headers,
    rows,
    base
  );
}

export function exportAgingOps(
  items: RelatorioAgingOpItem[],
  formato: FormatoExportacao
) {
  const headers = [
    'OP',
    'Produto',
    'Desenho',
    'Status',
    'Início',
    'Previsão',
    'Dias Aberta',
    'Atrasada',
    'Meta (pç)',
    'Produzidas',
    'Saldo',
    'Progresso (%)',
  ];
  const rows = items.map((i) => [
    i.opId,
    i.produto,
    i.numeroDesenho || '-',
    i.status.toUpperCase(),
    i.dataInicio,
    i.previsaoEntrega || '-',
    i.diasAberta,
    i.atrasada ? 'Sim' : 'Não',
    i.meta,
    i.produzidas,
    i.saldo,
    i.progresso,
  ]);
  const base = 'relatorio_aging_ops';
  if (formato === 'csv') return exportCsv(headers, rows, base);
  if (formato === 'xls') return exportExcelXml('Aging de OPs', headers, rows, base);
  return exportGenericPdf(
    'AGING & SALDO DE ORDENS DE PRODUÇÃO',
    `Total de OPs: ${items.length}`,
    headers,
    rows,
    base
  );
}

export function exportProdutividadeOperadores(
  items: RelatorioProdutividadeOperadorItem[],
  formato: FormatoExportacao
) {
  const headers = [
    'Matrícula',
    'Operador',
    'Turno',
    'Apontamentos',
    'Tempo Trabalhado (min)',
    'Peças Boas',
    'Refugo',
    'Qualidade (%)',
    'Ritmo (pç/h)',
  ];
  const rows = items.map((i) => [
    i.matricula,
    i.nome,
    i.turno,
    i.totalApontamentos,
    i.minutosTrabalhados,
    i.pecasBoas,
    i.refugo,
    i.taxaQualidade,
    i.pecasPorHora,
  ]);
  const base = 'relatorio_produtividade_operadores';
  if (formato === 'csv') return exportCsv(headers, rows, base);
  if (formato === 'xls') return exportExcelXml('Produtividade Operadores', headers, rows, base);
  return exportGenericPdf(
    'PRODUTIVIDADE & QUALIDADE POR OPERADOR',
    `Total de operadores: ${items.length}`,
    headers,
    rows,
    base
  );
}

export function exportHistoricoGlobalApontamentos(
  items: ApontamentoMES[],
  formato: FormatoExportacao
) {
  const headers = [
    'ID',
    'OP',
    'Etapa',
    'Operador',
    'Matrícula',
    'Máquina',
    'Início',
    'Fim',
    'Boas',
    'Refugo',
    'Status Execução',
    'Validação',
  ];
  const rows = items.map((a) => [
    a.id,
    a.numOp,
    `${a.numeroEtapa} - ${a.descricaoEtapa}`,
    a.operadorNome,
    a.operadorMatricula,
    a.codigoMaquina,
    new Date(a.dataHoraInicio).toLocaleString('pt-BR'),
    a.dataHoraFim ? new Date(a.dataHoraFim).toLocaleString('pt-BR') : 'Em aberto',
    a.qtdBoas ?? 0,
    a.refugo ?? 0,
    a.status,
    a.validacaoStatus || 'Aprovado',
  ]);
  const base = 'historico_global_apontamentos';
  if (formato === 'csv') return exportCsv(headers, rows, base);
  if (formato === 'xls') return exportExcelXml('Historico Apontamentos', headers, rows, base);
  return exportGenericPdf(
    'HISTÓRICO GLOBAL DE APONTAMENTOS MES',
    `Registros exportados: ${items.length}`,
    headers,
    rows,
    base
  );
}

export function exportCargaMaquinasAps(
  aps: ApsCargaMaquinasResultado,
  formato: FormatoExportacao
) {
  const headers = [
    'OP',
    'Produto',
    'Prioridade',
    'Status',
    'Início Planejado',
    'Fim Previsto',
    'Entrega Alvo',
    'Atraso (dias)',
    'Horas Restantes',
    'Máquinas',
  ];
  const rows = aps.cronogramaOps.map((op) => [
    op.opId,
    op.produto,
    op.prioridade.toUpperCase(),
    op.status.toUpperCase(),
    op.dataInicioPlanejada,
    op.dataFimPrevista,
    op.previsaoEntrega || '-',
    op.atrasoDias,
    op.horasRestantes,
    op.maquinasEnvolvidas.join(', '),
  ]);
  const base = 'aps_carga_maquinas_cronograma';
  if (formato === 'csv') return exportCsv(headers, rows, base);
  if (formato === 'xls') return exportExcelXml('Cronograma APS', headers, rows, base);
  return exportGenericPdf(
    `CRONOGRAMA APS & CARGA DE MÁQUINAS (${aps.modo === 'finita' ? 'CAP. FINITA' : 'CARGA BRUTA'})`,
    `Base: ${aps.dataBaseIso} | Horizonte: ${aps.horizonteDias} dias | OPs abertas: ${aps.totalOpsAbertas} | Total horas: ${aps.totalHorasProgramadas}h`,
    headers,
    rows,
    base
  );
}

