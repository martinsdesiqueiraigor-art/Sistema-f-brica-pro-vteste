import React, { useState } from 'react';
import { BookOpen, Search, Play, ClipboardCheck, Layers, Settings } from 'lucide-react';
import { UsuarioApp } from '../types';

interface Props {
  usuarioRole: UsuarioApp['role'];
  onNavegar: (pagina: string) => void;
}

interface TopicoManual {
  titulo: string;
  resumo: string;
  passos: string[];
  atalhoPagina?: string;
  atalhoRotulo?: string;
}

const CONTEUDO_POR_PERFIL: Record<
  'operador' | 'producao' | 'engenheiro' | 'admin',
  { titulo: string; subtitulo: string; topicos: TopicoManual[] }
> = {
  operador: {
    titulo: 'Operador de Chão de Fábrica (MES)',
    subtitulo: 'Fluxo diário de apontamento, leitura QR Code, desenhos técnicos e registro de paradas Andon.',
    topicos: [
      {
        titulo: '1. Seleção rápida por Crachá ou QR Code',
        resumo: 'Use a câmera ou leitor USB HID no Terminal Operador para preencher OP, etapa e posto automaticamente.',
        passos: [
          'Bipe o código de barras/QR do seu crachá para assumir o turno ativo.',
          'Bipe a ficha de OP ou a etiqueta do posto de trabalho (ex.: CNC-01, SR-01).',
          'Ative o Modo Kiosk para operar em tablet/tela cheia sem distrações.',
        ],
        atalhoPagina: 'terminal-operador',
        atalhoRotulo: 'Abrir Terminal Operador',
      },
      {
        titulo: '2. Fluxo Contínuo e Consulta de Desenho Técnico',
        resumo: 'Consulte cotas e tolerâncias antes de usinar e respeite a sequência liberada das etapas.',
        passos: [
          'Clique em "Desenho Técnico" no Terminal ou na Consulta de OP para abrir PDF ou imagem com zoom.',
          'Etapas seguintes liberam assim que a etapa anterior for iniciada, limitadas às peças boas já aprovadas.',
          'Em OPs de Montagem Final (OP Pai), acompanhe quantos jogos completos já foram concluídos pelas OPs filhas.',
        ],
        atalhoPagina: 'consulta-op',
        atalhoRotulo: 'Consultar Ficha OP',
      },
      {
        titulo: '3. Paradas Andon e Retomada Assistida',
        resumo: 'Qualquer parada bloqueia novos apontamentos na máquina e aciona o alerta vermelho global no topo.',
        passos: [
          'Ao interromper uma máquina, selecione o motivo correto (Setup, Falta MP, Quebra, etc.).',
          'Ao retomar a máquina, se a duração atingiu o tempo mínimo configurado pela fábrica, informe obrigatoriamente o comentário técnico da solução.',
          'Ao encerrar a produção, aponte peças boas, refugos e motivo da não-conformidade.',
        ],
        atalhoPagina: 'painel-andon',
        atalhoRotulo: 'Ver Painel Andon',
      },
    ],
  },
  producao: {
    titulo: 'Produção & Supervisão (PCP / Turno)',
    subtitulo: 'Planejamento multinível de OPs, acompanhamento Kanban por operação e validação de fim de turno.',
    topicos: [
      {
        titulo: '1. Criação de OPs com Explosão Multinível',
        resumo: 'Produtos montados com subitens semiacabados geram OPs filhas automaticamente com reserva de barras/materiais.',
        passos: [
          'Ao criar uma OP de Produto Acabado com BoM multinível, o sistema gera OPs filhas vinculadas para cada peça fabricada.',
          'Escolha entre liberação por Jogo Completo (1 conjunto pronto libera montagem) ou Estrito 100%.',
          'No Quadro Kanban, acompanhe as peças concluídas por etapa (ex.: 4/10 pç) e reordene status quando permitido.',
        ],
        atalhoPagina: 'producao',
        atalhoRotulo: 'Ir para Ordens de Produção',
      },
      {
        titulo: '2. Encerramento de Turno e Fila de Validação',
        resumo: 'Nenhum apontamento esquecido em aberto perde rastreabilidade ou baixa estoque sem conferência.',
        passos: [
          'Na tela Fila de Validação, clique em "Encerrar Turno Agora" para fechar atividades esquecidas em aberto.',
          'Registros fechados automaticamente entram como Pendentes com 0 peças para conferência do supervisor.',
          'Ajuste peças boas/refugos e clique em "Aprovar & Baixar Estoque", ou rejeite informando justificativa obrigatória.',
        ],
        atalhoPagina: 'validacao',
        atalhoRotulo: 'Abrir Fila de Validação',
      },
      {
        titulo: '3. Relatórios Gerenciais (OEE, Pareto & Aging)',
        resumo: 'Analise desempenho por máquina, principais motivos de parada 80/20, atrasos de OP e ritmo por operador.',
        passos: [
          'Acesse Relatórios Gerenciais e filtre por período, máquina ou operador.',
          'Verifique as paradas dominantes no gráfico de Pareto 80/20 e o saldo das OPs no Aging.',
          'Exporte os quadros gerenciais em CSV, Excel (.xls) ou PDF para reuniões diárias de PCP.',
        ],
        atalhoPagina: 'relatorios',
        atalhoRotulo: 'Abrir Relatórios',
      },
      {
        titulo: '4. Carga de Máquinas & Linha do Tempo (APS)',
        resumo: 'Detecte gargalos acima de 100%, nivele etapas em capacidade finita e reagende OPs em cascata.',
        passos: [
          'Em Carga & Agenda (APS), use Carga Bruta para identificar dias e máquinas com sobrecarga (>100% das horas/dia).',
          'Alterne para Nivelamento Finito para simular prazos reais respeitando a sequência de etapas e dependências entre OP Pai e OPs Filhas.',
          'Na aba Linha do Tempo / Gantt, clique em Ajustar para alterar data de início, entrega ou prioridade da OP.',
        ],
        atalhoPagina: 'carga-maquinas',
        atalhoRotulo: 'Abrir Carga & Agenda (APS)',
      },
    ],
  },
  engenheiro: {
    titulo: 'Engenharia de Produto & Processos',
    subtitulo: 'Cadastro técnico, anexos de desenho PDF/Imagem, BoM linear e roteiros em tabela.',
    topicos: [
      {
        titulo: '1. Catálogo de Produtos e Desenhos Técnicos',
        resumo: 'Diferencie matérias-primas, semiacabados e produtos acabados e anexe o desenho técnico oficial.',
        passos: [
          'Em Desenhos & Produtos, classifique corretamente itens semiacabados vs acabados.',
          'Anexe arquivos PDF, PNG ou JPEG (até 10 MB) diretamente no card do produto.',
          'Os operadores acessam esses anexos diretamente no Terminal MES e na Consulta de OP.',
        ],
        atalhoPagina: 'produtos',
        atalhoRotulo: 'Abrir Desenhos & Produtos',
      },
      {
        titulo: '2. BoM com Corte Linear e Roteiros em Cards ou Tabela',
        resumo: 'Padronize consumo de barras/tubos em mm com perda de corte e visualize operações em grade.',
        passos: [
          'Na Estrutura (BoM), associe subitens fabricados (semiacabados) ou matérias-primas com medida de corte em mm e sobremetal.',
          'Em Roteiros de Fabricação, alterne entre Visão Cards e Visão Tabela filtrada por produto/desenho.',
          'Nos Postos & Máquinas, configure a capacidade em horas por dia e simule peças/dia por tempo de ciclo.',
        ],
        atalhoPagina: 'roteiro',
        atalhoRotulo: 'Abrir Roteiros',
      },
    ],
  },
  admin: {
    titulo: 'Administrador & Governança On-Premise',
    subtitulo: 'Gestão de usuários RBAC, segurança de contas, parâmetros globais, QR Codes e backups SQLite.',
    topicos: [
      {
        titulo: '1. Usuários, Bloqueio de Acesso e Parâmetros Operacionais',
        resumo: 'Gerencie senhas temporárias, desbloqueio de contas e metas operacionais da fábrica.',
        passos: [
          'Contas com 5 tentativas inválidas são bloqueadas por 15 min e podem ser desbloqueadas em Configurações.',
          'Utilize Resetar Senha para definir senha temporária exigindo troca no próximo acesso do colaborador.',
          'Configure Fim de Turno, tempo mínimo de comentário de parada, Meta de OEE (%) e Retenção de Backups (dias).',
        ],
        atalhoPagina: 'config',
        atalhoRotulo: 'Ir para Configurações',
      },
      {
        titulo: '2. Histórico Global, Saúde do Sistema & Backups Físicos',
        resumo: 'Monitore o arquivo SQLite (.db + WAL), execute backups consistentes e consulte apontamentos paginados.',
        passos: [
          'Em Saúde & Backups, acompanhe tamanho em disco, alertas (> 24h sem cópia) e gere backups físicos .db para download.',
          'Em Histórico & Logs, consulte apontamentos filtrados por OP/máquina/data ou a trilha completa de auditoria.',
          'Centralize crachás de operadores e etiquetas QR de máquinas/OPs em Configurações.',
        ],
        atalhoPagina: 'saude-sistema',
        atalhoRotulo: 'Abrir Saúde & Backups',
      },
    ],
  },
};

export const ManualView: React.FC<Props> = ({ usuarioRole, onNavegar }) => {
  const [perfilSelecionado, setPerfilSelecionado] = useState<
    'operador' | 'producao' | 'engenheiro' | 'admin'
  >(usuarioRole);
  const [busca, setBusca] = useState('');

  const secaoAtual = CONTEUDO_POR_PERFIL[perfilSelecionado];
  const topicosFiltrados = secaoAtual.topicos.filter((t) => {
    if (!busca.trim()) return true;
    const termo = busca.toLowerCase();
    return (
      t.titulo.toLowerCase().includes(termo) ||
      t.resumo.toLowerCase().includes(termo) ||
      t.passos.some((p) => p.toLowerCase().includes(termo))
    );
  });

  const tabs = [
    { id: 'operador' as const, label: 'Operador MES', icon: Play },
    { id: 'producao' as const, label: 'Produção / Supervisor', icon: ClipboardCheck },
    { id: 'engenheiro' as const, label: 'Engenharia', icon: Layers },
    { id: 'admin' as const, label: 'Administrador', icon: Settings },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2.5">
            <BookOpen className="w-6 h-6 text-amber-500 shrink-0" />
            <span>Manual Operacional do Sistema</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Guia prático por perfil com regras de apontamento MES, BOM multinível, validação de turno e Andon.
          </p>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar no manual (ex: QR, Andon, BoM)..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>
      </div>

      {/* Seletor de Perfil */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const ativo = perfilSelecionado === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPerfilSelecionado(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                ativo
                  ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Cabeçalho do Perfil */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          {secaoAtual.titulo}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {secaoAtual.subtitulo}
        </p>
      </div>

      {/* Tópicos */}
      {topicosFiltrados.length === 0 ? (
        <div className="p-8 text-center rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
          Nenhum tópico encontrado para "{busca}".
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {topicosFiltrados.map((topico, idx) => (
            <div
              key={idx}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {topico.titulo}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {topico.resumo}
                  </p>
                </div>

                <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {topico.passos.map((passo, pIdx) => (
                    <li key={pIdx}>{passo}</li>
                  ))}
                </ol>
              </div>

              {topico.atalhoPagina && topico.atalhoRotulo && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onNavegar(topico.atalhoPagina!)}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    {topico.atalhoRotulo} →
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
