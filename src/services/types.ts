import {
  ApontamentoMES,
  BoM,
  CentroTrabalho,
  DesenhoAnexo,
  InspecaoQualidade,
  ItemBoM,
  LogAuditoria,
  MaterialEstoque,
  ModoLiberacaoMontagem,
  OperadorMES,
  OrdemProducao,
  OrdemServico,
  ParadaMaquina,
  ParametrosSistema,
  PrioridadeOrdem,
  Produto,
  ReservaMaterialOP,
  RoteiroProduto,
  StatusOrdem,
  TipoItemProduto,
} from '../types';

export interface FabricaDatabaseState {
  produtos: Produto[];
  ordens: OrdemProducao[];
  ordensServico: OrdemServico[];
  roteiros: RoteiroProduto[];
  boms: BoM[];
  centros: CentroTrabalho[];
  inspecoes: InspecaoQualidade[];
  materiais: MaterialEstoque[];
  auditLog: LogAuditoria[];
  operadores: OperadorMES[];
  apontamentos: ApontamentoMES[];
  paradas: ParadaMaquina[];
  desenhos: DesenhoAnexo[];
  parametrosSistema: ParametrosSistema;
}

export interface ServiceNotification {
  mensagem: string;
  tipo: 'success' | 'warning' | 'error';
}

export interface ServiceResult<T = FabricaDatabaseState> {
  ok: boolean;
  data: T;
  notifications: ServiceNotification[];
  errorCode?: string;
}

export interface SalvarOrdemDTO {
  id?: string;
  produto: string;
  produtoId?: number;
  serie: string;
  quantidade: number;
  dataInicio: string;
  previsaoEntrega?: string;
  status: StatusOrdem;
  operador: string;
  prioridade: PrioridadeOrdem;
  observacoes?: string;
  reservasMaterial?: ReservaMaterialOP[];
  statusEstoque?: 'Liberado' | 'Pendente de Matéria-Prima';
  modoLiberacaoMontagem?: ModoLiberacaoMontagem;
}

export interface SalvarProdutoDTO {
  id?: number;
  nome: string;
  codigo: string;
  categoria: string;
  tipoItem?: TipoItemProduto;
  spec: string;
  /** Formato FFF.TTT.NNN (família . tipo . desenho). Vazio = sem desenho. */
  numeroDesenho?: string;
  /** Revisão do desenho: A, B, ... */
  revisaoDesenho?: string;
}

export interface SalvarOSDTO {
  id?: string;
  cliente: string;
  produto: string;
  produtoId?: number;
  quantidade: number;
  valor: number;
  status: StatusOrdem;
  observacoes?: string;
}

export interface SalvarOperacaoDTO {
  roteiroId: number;
  componenteId: number;
  operacaoId?: number;
  titulo: string;
  descricao: string;
  centro: string;
  tempo: number;
}

export interface SalvarBomDTO {
  id?: number;
  nome: string;
  produtoId?: number;
  componentes: string[];
  itens: ItemBoM[];
}

export interface SalvarCentroDTO {
  id?: number;
  nome: string;
  capacidade: number;
  capacidadeHorasDia?: number;
  eficiencia: number;
  operador: string;
}

export interface SalvarInspecaoDTO {
  id?: number;
  produto: string;
  tipo: InspecaoQualidade['tipo'];
  resultado: InspecaoQualidade['resultado'];
  observacoes: string;
}

export interface SalvarMaterialDTO {
  id?: number;
  nome: string;
  categoria: MaterialEstoque['categoria'];
  quantidade: number;
  minimo: number;
  localizacao: string;
  unidade?: string;
  comprimentoBarraPadrao?: number;
}
