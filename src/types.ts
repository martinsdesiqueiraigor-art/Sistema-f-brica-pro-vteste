export type StatusOrdem = 'planejado' | 'producao' | 'teste' | 'concluido' | 'pendente';
export type PrioridadeOrdem = 'baixa' | 'media' | 'alta' | 'urgente';
export type TipoItemProduto = 'materia_prima' | 'insumo' | 'semiacabado' | 'acabado';
export type TipoOrdemProducao = 'padrao' | 'pai_montagem' | 'filha_componente';
export type ModoLiberacaoMontagem = 'jogo_completo' | 'estrito_100';

export interface Produto {
  id: number;
  nome: string;
  codigo: string;
  numeroDesenho?: string;
  /** Revisão atual do desenho: A, B, ... */
  revisaoDesenho?: string;
  categoria?: string;
  tipoItem?: TipoItemProduto;
  spec?: string;
  ativo?: boolean;
}

export interface OperadorMES {
  matricula: string; // Ex: '1024'
  nome: string;
  turno: 'Turno A' | 'Turno B' | 'Turno C';
  senha?: string;
  ativo: boolean;
  avatar?: string;
}

export interface OperacaoRoteiro {
  id: number;
  titulo: string;
  descricao?: string;
  centro: string;
  codigoMaquinaPadrao?: string;
  tempo: number; // minutos
  concluida?: boolean;
}

export interface ComponenteRoteiro {
  id: number;
  nome: string;
  operacoes: OperacaoRoteiro[];
}

export interface RoteiroProduto {
  id: number;
  produtoId: number;
  produtoNome: string;
  numeroDesenho?: string;
  componentes: ComponenteRoteiro[];
}

export interface EtapaExecucaoOP {
  id: number;
  numeroEtapa: number; // 10, 20, 30...
  descricaoEtapa: string;
  codigoMaquinaPadrao: string;
  tempoCicloMinutos: number;
  saldoResidual: number;
  statusExecucao: 'Pendente' | 'Em Execução' | 'Concluída';
}

export type ValidacaoStatus = 'Aprovado' | 'Pendente' | 'Rejeitado';

export interface ApontamentoMES {
  id: number;
  numOp: string;
  numeroEtapa: number;
  descricaoEtapa: string;
  operadorMatricula: string;
  operadorNome: string;
  codigoMaquina: string;
  qtdBoas: number | null; // null enquanto estiver em andamento (Ativo)
  refugo: number;
  motivoRefugo?: string;
  dataHoraInicio: string; // ISO string
  dataHoraFim?: string;
  status: 'Ativo' | 'Concluido';
  validacaoStatus?: ValidacaoStatus;
  fechadoAutomaticamente?: boolean;
  validadoPor?: string;
  validadoEm?: string;
  justificativaSupervisor?: string;
}

export interface ParadaMaquina {
  id: number;
  codigoMaquina: string;
  operadorMatricula: string;
  operadorNome: string;
  motivo:
    | 'Falta de Matéria-Prima'
    | 'Quebra de Ferramenta / Componente'
    | 'Setup / Troca de Dispositivo'
    | 'Manutenção Preventiva'
    | 'Aguardando Inspeção de Qualidade'
    | 'Outro';
  status: 'Ativa' | 'Encerrada';
  dataHoraInicio: string;
  dataHoraFim?: string;
  observacoes?: string;
  comentarioRetomada?: string;
}

export interface DesenhoAnexo {
  id: number;
  produtoId: number;
  opId?: string | null;
  nomeArquivo: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  tamanhoBytes: number;
  enviadoPor: string;
  criadoEm: string;
  dataUrlOffline?: string;
}

export interface ParametrosSistema {
  fimTurno: string; // HH:MM ex: "22:00"
  comentarioParadaMin: number; // minutos ex: 15
  oeeMetaPadrao?: number; // % ex: 85
  retencaoBackupDias?: number; // dias ex: 30
}

export interface ReservaMaterialOP {
  materialId: number;
  materialNome: string;
  quantidadeNecessaria: number;
  quantidadeReservada: number;
  unidade?: string;
  atendido: boolean;
  faltante: number;
  detalheCalculo?: string;
}

export interface OrdemProducao {
  id: string; // Ex: 0001 (OP pai) ou 0001.002 (OP filha)
  produto: string;
  produtoId?: number;
  numeroDesenho?: string;
  /** Revisão do desenho com que a OP foi liberada */
  revisaoDesenho?: string;
  serie: string;
  quantidade: number;
  dataInicio: string;
  previsaoEntrega?: string;
  status: StatusOrdem;
  progresso: number;
  operador: string;
  prioridade?: PrioridadeOrdem;
  observacoes?: string;
  etapaAtual?: string;
  etapas?: EtapaExecucaoOP[];
  reservasMaterial?: ReservaMaterialOP[];
  statusEstoque?: 'Liberado' | 'Pendente de Matéria-Prima';
  opPaiId?: string | null;
  tipoOp?: TipoOrdemProducao;
  modoLiberacaoMontagem?: ModoLiberacaoMontagem;
}

export interface OrdemServico {
  id: string; // Ex: OS-001
  cliente: string;
  produto: string;
  produtoId?: number;
  quantidade: number;
  data: string;
  valor: number;
  status: StatusOrdem;
  observacoes?: string;
}

export interface ItemBoM {
  materialId?: number;
  materialNome: string;
  componenteProdutoId?: number; // Referência para subitem fabricado internamente (semiacabado)
  componenteProdutoNome?: string;
  tipoConsumo?: 'linear_metros' | 'unitario';
  nomePeca?: string; // Ex: "Haste", "Camisa", "Êmbolo"
  medidaMm?: number; // Comprimento de corte da peça em mm (para barras/tubos)
  perdaCorteMm?: number; // Perda de corte / sobremetal em mm
  qtdPecasPorProduto?: number; // Quantas peças dessa medida por unidade do produto
  quantidadePorUnidade: number; // Em metros (se linear) ou unidade do material / subproduto
  unidade?: string;
}

export interface BoM {
  id: number;
  nome: string;
  produtoId?: number;
  componentes: string[];
  itens?: ItemBoM[];
}

export interface CentroTrabalho {
  id: number;
  codigo: string; // Ex: TR-01, CNC-01, SR-01
  nome: string;
  capacidade: number; // pecas/dia (referência calculada ou legado)
  capacidadeHorasDia?: number; // horas disponíveis por dia (ex: 8h/dia)
  eficiencia: number; // %
  operador: string;
  status: 'ativo' | 'manutencao' | 'parado';
  statusOperacional?: 'Ativa' | 'Parada' | 'Manutenção';
}

export interface InspecaoQualidade {
  id: number;
  produto: string;
  numOp?: string;
  tipo: 'Hidráulico' | 'Dimensional' | 'Visual' | 'Funcional';
  resultado: 'aprovado' | 'reprovado' | 'pendente';
  pressaoEnsaioBar?: number;
  tempoSustentacaoMin?: number;
  estanqueidade?: 'Sem vazamento' | 'Gotejamento' | 'Falha de vedação';
  observacoes?: string;
  data?: string;
  inspetor?: string;
}

export interface MaterialEstoque {
  id: number;
  nome: string;
  categoria: 'Matéria-prima' | 'Produtos Acabados' | 'Insumos' | 'Componentes';
  quantidade: number;
  minimo: number;
  localizacao: string;
  unidade?: string;
  reservado?: number; // Saldo comprometido/reservado para Ordens de Produção
  comprimentoBarraPadrao?: number; // Ex: 6 metros por barra comercial (informativo)
}

export interface LogAuditoria {
  id: number;
  usuario: string;
  acao: string;
  detalhes: string;
  data: string;
}

export interface UsuarioApp {
  username: string;
  name: string;
  matricula?: string;
  role: 'admin' | 'engenheiro' | 'producao' | 'operador';
  turno?: string;
  trocarSenhaProximoAcesso?: boolean;
}

export interface BackupHistoricoItem {
  id: number;
  arquivoNome: string;
  tamanhoBytes: number;
  tipo: 'automatico' | 'manual';
  criadoPor: string;
  criadoEm: string;
}

export interface SaudeSistemaInfo {
  dbSizeBytes: number;
  walSizeBytes: number;
  desenhosBytes: number;
  backupsTotalBytes: number;
  totalOrdens: number;
  totalApontamentos: number;
  totalParadas: number;
  totalAuditoria: number;
  uptimeSeconds: number;
  ultimoBackupEm: string | null;
  horasDesdeUltimoBackup: number | null;
  alertaSemBackup24h: boolean;
  retencaoBackupDias: number;
  oeeMetaPadrao: number;
  backups: BackupHistoricoItem[];
}

export interface RelatorioOeeMaquinaItem {
  codigoMaquina: string;
  nomeMaquina: string;
  capacidadeHorasDia: number;
  disponibilidade: number;
  performance: number;
  qualidade: number;
  oee: number;
  pecasBoas: number;
  refugo: number;
  minutosTrabalhados: number;
  minutosParados: number;
  metaOee: number;
  /** false = máquina sem apontamento concluído no período (OEE não medido) */
  temProducao?: boolean;
}

export interface RelatorioParetoParadaItem {
  motivo: string;
  ocorrencias: number;
  minutosPerdidos: number;
  percentualIsolado: number;
  percentualAcumulado: number;
}

export interface RelatorioAgingOpItem {
  opId: string;
  produto: string;
  numeroDesenho: string;
  status: StatusOrdem;
  dataInicio: string;
  previsaoEntrega?: string;
  diasAberta: number;
  atrasada: boolean;
  meta: number;
  produzidas: number;
  saldo: number;
  progresso: number;
}

export interface RelatorioProdutividadeOperadorItem {
  matricula: string;
  nome: string;
  turno: string;
  totalApontamentos: number;
  minutosTrabalhados: number;
  pecasBoas: number;
  refugo: number;
  taxaQualidade: number;
  pecasPorHora: number;
}

export interface HistoricoApontamentosPage {
  items: ApontamentoMES[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type ModoAps = 'infinita' | 'finita';

export interface ApsAlocacaoBloco {
  opId: string;
  opPaiId?: string | null;
  tipoOp?: TipoOrdemProducao;
  produto: string;
  numeroEtapa: number;
  descricaoEtapa: string;
  codigoMaquina: string;
  prioridade: PrioridadeOrdem;
  statusOp: StatusOrdem;
  saldoPecas: number;
  horasNecessarias: number;
  dataInicioPrevista: string;
  dataFimPrevista: string;
  previsaoEntrega?: string;
  atrasoEntregaDias: number;
  bloqueadaPorFilhas: boolean;
  alocacaoPorDia: Record<string, number>;
}

export interface ApsDiaCargaMaquina {
  dataIso: string;
  labelDia: string;
  isFimDeSemana: boolean;
  horasCapacidade: number;
  horasAlocadas: number;
  ocupacaoPercent: number;
  sobrecarga: boolean;
  blocos: Array<{
    opId: string;
    produto: string;
    numeroEtapa: number;
    descricaoEtapa: string;
    horasAlocadas: number;
    atrasada: boolean;
  }>;
}

export interface ApsCargaMaquinaResumo {
  codigoMaquina: string;
  nomeMaquina: string;
  statusOperacional: string;
  capacidadeHorasDia: number;
  eficiencia: number;
  horasDisponiveisDia: number;
  horasTotaisProgramadas: number;
  horasTotaisCapacidade: number;
  ocupacaoMediaPercent: number;
  picoOcupacaoPercent: number;
  diasSobrecarga: number;
  ehGargalo: boolean;
  filaEtapas: ApsAlocacaoBloco[];
  dias: ApsDiaCargaMaquina[];
}

export interface ApsCronogramaOpResumo {
  opId: string;
  opPaiId?: string | null;
  tipoOp?: TipoOrdemProducao;
  produto: string;
  prioridade: PrioridadeOrdem;
  quantidade: number;
  status: StatusOrdem;
  dataInicioOriginal: string;
  dataInicioPlanejada: string;
  dataFimPrevista: string;
  previsaoEntrega?: string;
  atrasoDias: number;
  horasRestantes: number;
  maquinasEnvolvidas: string[];
  etapasAlocadas: ApsAlocacaoBloco[];
}

export interface ApsCargaMaquinasResultado {
  dataBaseIso: string;
  horizonteDias: number;
  modo: ModoAps;
  incluirFinsDeSemana: boolean;
  totalOpsAbertas: number;
  totalHorasProgramadas: number;
  maquinasEmGargalo: number;
  opsComAtraso: number;
  diasHorizon: Array<{
    dataIso: string;
    labelDia: string;
    isFimDeSemana: boolean;
  }>;
  maquinas: ApsCargaMaquinaResumo[];
  cronogramaOps: ApsCronogramaOpResumo[];
}


