import React, { useState } from 'react';
import {
  OrdemProducao,
  OrdemServico,
  Produto,
  BoM,
  CentroTrabalho,
  InspecaoQualidade,
  MaterialEstoque,
} from './types';
import {
  exportProducaoPDF,
  exportOSPDF,
  exportRoteiroPDF,
  exportHistoricoPDF,
} from './utils/pdfExport';
import { useFabricaStore } from './hooks';

import { Topbar } from './components/Topbar';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { KanbanView } from './components/KanbanView';
import { ProducaoView } from './components/ProducaoView';
import { OrdensServicoView } from './components/OrdensServicoView';
import { RoteiroView } from './components/RoteiroView';
import { ProdutosView } from './components/ProdutosView';
import { BomView } from './components/BomView';
import { WorkcentersView } from './components/WorkcentersView';
import { QualidadeView } from './components/QualidadeView';
import { EstoqueView } from './components/EstoqueView';
import { HistoricoView } from './components/HistoricoView';
import { ConfigView } from './components/ConfigView';
import { TerminalOperadorView } from './components/TerminalOperadorView';
import { ConsultaOPView } from './components/ConsultaOPView';
import { PainelAndonView } from './components/PainelAndonView';
import { LoginScreen } from './components/LoginScreen';

import { ConfirmDialog } from './components/modals/ConfirmDialog';
import { ModalNovaOrdem } from './components/modals/ModalNovaOrdem';
import { ModalNovoProduto } from './components/modals/ModalNovoProduto';
import { ModalNovaOS } from './components/modals/ModalNovaOS';
import {
  ModalNovoRoteiroProduto,
  ModalNovoComponente,
  ModalNovaOperacao,
} from './components/modals/ModalRoteiro';
import {
  ModalNovaBom,
  ModalNovoCentro,
  ModalNovaInspecao,
  ModalNovoMaterial,
  ModalMovimentacao,
} from './components/modals/ModalOutros';

import { CheckCircle2, AlertTriangle, XCircle, HelpCircle } from 'lucide-react';

export default function App() {
  const store = useFabricaStore();

  const [paginaAtiva, setPaginaAtiva] = useState('dashboard');
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [buscaGlobal, setBuscaGlobal] = useState('');
  const [modalAjudaOpen, setModalAjudaOpen] = useState(false);

  // Estados dos Modais
  const [modalNovaOrdemOpen, setModalNovaOrdemOpen] = useState(false);
  const [ordemParaEditar, setOrdemParaEditar] = useState<OrdemProducao | null>(null);

  const [modalNovoProdutoOpen, setModalNovoProdutoOpen] = useState(false);
  const [produtoParaEditar, setProdutoParaEditar] = useState<Produto | null>(null);

  const [modalNovaOSOpen, setModalNovaOSOpen] = useState(false);
  const [osParaEditar, setOsParaEditar] = useState<OrdemServico | null>(null);

  const [modalNovoRoteiroOpen, setModalNovoRoteiroOpen] = useState(false);
  const [modalNovoComponenteOpen, setModalNovoComponenteOpen] = useState(false);
  const [roteiroPreSelecionadoId, setRoteiroPreSelecionadoId] = useState<number | undefined>(
    undefined
  );

  const [modalNovaOperacaoOpen, setModalNovaOperacaoOpen] = useState(false);
  const [operacaoPreSelected, setOperacaoPreSelected] = useState<{
    roteiroId: number;
    componenteId: number;
    operacaoId?: number;
  } | null>(null);

  const [modalNovaBomOpen, setModalNovaBomOpen] = useState(false);
  const [bomParaEditar, setBomParaEditar] = useState<BoM | null>(null);

  const [modalNovoCentroOpen, setModalNovoCentroOpen] = useState(false);
  const [centroParaEditar, setCentroParaEditar] = useState<CentroTrabalho | null>(null);

  const [modalNovaInspecaoOpen, setModalNovaInspecaoOpen] = useState(false);
  const [inspecaoParaEditar, setInspecaoParaEditar] = useState<InspecaoQualidade | null>(null);

  const [modalNovoMaterialOpen, setModalNovoMaterialOpen] = useState(false);
  const [materialParaEditar, setMaterialParaEditar] = useState<MaterialEstoque | null>(null);

  const [modalMovimentacaoOpen, setModalMovimentacaoOpen] = useState(false);

  // Contadores para as badges da sidebar
  const totalOperacoes = store.roteiros.reduce(
    (acc, r) => acc + r.componentes.reduce((acc2, c) => acc2 + c.operacoes.length, 0),
    0
  );
  const paradasAtivasCount = store.paradas.filter((p) => p.status === 'Ativa').length;
  const atividadesAtivasCount = store.apontamentos.filter((a) => a.status === 'Ativo').length;

  const contadoresSidebar = {
    kanban: store.ordens.length,
    producao: store.ordens.filter((o) => o.status !== 'concluido').length,
    os: store.ordensServico.length,
    roteiro: totalOperacoes,
    bom: store.boms.length,
    centros: store.centros.length,
    produtos: store.produtos.length,
    qualidade: store.inspecoes.length,
    estoque: store.materiais.length,
    atividadesAtivas: atividadesAtivasCount,
    paradasAtivas: paradasAtivasCount,
  };

  if (store.backendMode === 'checking') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="text-3xl">🏭</div>
          <p className="text-sm font-semibold">Conectando ao servidor Fábrica PRO...</p>
        </div>
      </div>
    );
  }

  if (store.backendMode === 'online' && !store.isAuthenticated) {
    return (
      <LoginScreen
        authStatus={
          store.authStatus || {
            adminConfigured: true,
            envPasscodeActive: false,
            registrationLocked: true,
          }
        }
        loading={store.authLoading}
        error={store.authError}
        onLogin={store.login}
        onBootstrapAdmin={store.bootstrapAdmin}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-100 transition-colors">
      {/* Notificações Toasts Flutuantes */}
      <div className="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {store.notificacoes.map((n) => (
          <div
            key={n.id}
            className={`p-3.5 rounded-xl shadow-xl text-xs font-semibold flex items-center gap-2.5 pointer-events-auto border animate-in slide-in-from-top-2 duration-200 ${
              n.tipo === 'success'
                ? 'bg-slate-900 text-white border-emerald-500'
                : n.tipo === 'warning'
                ? 'bg-amber-900 text-white border-amber-500'
                : 'bg-red-900 text-white border-red-500'
            }`}
          >
            {n.tipo === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
            {n.tipo === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />}
            {n.tipo === 'error' && <XCircle className="w-4 h-4 text-red-400 shrink-0" />}
            <span className="flex-1 leading-snug">{n.mensagem}</span>
          </div>
        ))}
      </div>

      {/* Topbar Fixa com Indicador de Parada e Chão de Fábrica */}
      <Topbar
        usuario={store.usuario}
        temaEscuro={store.temaEscuro}
        onAlternarTema={() => store.setTemaEscuro(!store.temaEscuro)}
        onAbrirSidebar={() => setSidebarMobileOpen(true)}
        busca={buscaGlobal}
        onMudarBusca={setBuscaGlobal}
        totalNotificacoes={store.notificacoes.length}
        onAbrirNotificacoes={() => {
          if (store.notificacoes.length === 0) {
            store.addNotificacao('Sem notificações pendentes no momento.', 'warning');
          }
        }}
        onAbrirAjuda={() => setModalAjudaOpen(true)}
        onNavegar={setPaginaAtiva}
        paradasAtivasCount={paradasAtivasCount}
      />

      {/* Corpo Principal com Sidebar + Área de Conteúdo */}
      <div className="flex-1 flex overflow-hidden">
        <Sidebar
          paginaAtiva={paginaAtiva}
          onNavegar={setPaginaAtiva}
          isOpenMobile={sidebarMobileOpen}
          onCloseMobile={() => setSidebarMobileOpen(false)}
          usuario={store.usuario}
          onLogout={() => {
            if (store.backendMode === 'online') {
              void store.logout();
            } else {
              store.addNotificacao('Sessão alterada para modo visitante.', 'warning');
              setPaginaAtiva('config');
            }
          }}
          contadores={contadoresSidebar}
        />

        {/* Área Central da Página */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            {paginaAtiva === 'terminal-operador' && (
              <TerminalOperadorView
                ordens={store.ordens}
                centros={store.centros}
                operadores={store.operadores}
                apontamentos={store.apontamentos}
                paradas={store.paradas}
                operadorAtivo={store.operadorAtivo}
                onMudarOperador={store.setOperadorAtivo}
                onIniciarProducao={store.handleIniciarProducao}
                onFecharApontamento={store.handleFecharApontamento}
                onRegistrarParada={store.handleRegistrarParada}
                onRetomarParada={store.handleRetomarParada}
                isSubmitting={store.isSubmitting}
              />
            )}

            {paginaAtiva === 'painel-andon' && (
              <PainelAndonView
                centros={store.centros}
                apontamentos={store.apontamentos}
                paradas={store.paradas}
                ordens={store.ordens}
                onIrParaTerminal={() => setPaginaAtiva('terminal-operador')}
                onRegistrarParada={store.handleRegistrarParada}
                onRetomarParada={store.handleRetomarParada}
                onAlternarStatusMaquina={store.handleAlternarStatusMaquina}
              />
            )}

            {paginaAtiva === 'consulta-op' && (
              <ConsultaOPView ordens={store.ordens} apontamentos={store.apontamentos} />
            )}

            {paginaAtiva === 'dashboard' && (
              <DashboardView
                ordens={store.ordens}
                centros={store.centros}
                materiais={store.materiais}
                auditLog={store.auditLog}
                apontamentos={store.apontamentos}
                paradas={store.paradas}
                onAbrirNovaOrdem={() => {
                  setOrdemParaEditar(null);
                  setModalNovaOrdemOpen(true);
                }}
                onExportarPDF={() => exportProducaoPDF(store.ordens)}
                onAtualizar={store.recarregarDados}
                onNavegar={setPaginaAtiva}
              />
            )}

            {paginaAtiva === 'kanban' && (
              <KanbanView
                ordens={store.ordens}
                onAbrirNovaOrdem={() => {
                  setOrdemParaEditar(null);
                  setModalNovaOrdemOpen(true);
                }}
                onAvancarEtapa={store.handleAvancarEtapa}
                onFinalizarOrdem={store.handleFinalizarOrdem}
                onEditarOrdem={(o) => {
                  setOrdemParaEditar(o);
                  setModalNovaOrdemOpen(true);
                }}
                onExcluirOrdem={store.handleExcluirOrdem}
                onMudarStatus={store.handleMudarStatusOrdem}
              />
            )}

            {paginaAtiva === 'producao' && (
              <ProducaoView
                ordens={store.ordens}
                produtos={store.produtos}
                onAbrirNovaOrdem={() => {
                  setOrdemParaEditar(null);
                  setModalNovaOrdemOpen(true);
                }}
                onAvancarEtapa={store.handleAvancarEtapa}
                onFinalizarOrdem={store.handleFinalizarOrdem}
                onEditarOrdem={(o) => {
                  setOrdemParaEditar(o);
                  setModalNovaOrdemOpen(true);
                }}
                onExcluirOrdem={store.handleExcluirOrdem}
                onVerRoteiroProduto={() => setPaginaAtiva('roteiro')}
                onConsultarOP={() => setPaginaAtiva('consulta-op')}
                onApontarTerminal={() => setPaginaAtiva('terminal-operador')}
              />
            )}

            {paginaAtiva === 'ordens' && (
              <OrdensServicoView
                ordensServico={store.ordensServico}
                onAbrirNovaOS={() => {
                  setOsParaEditar(null);
                  setModalNovaOSOpen(true);
                }}
                onEditarOS={(os) => {
                  setOsParaEditar(os);
                  setModalNovaOSOpen(true);
                }}
                onExcluirOS={store.handleExcluirOS}
                onExportarPDF={() => exportOSPDF(store.ordensServico)}
              />
            )}

            {paginaAtiva === 'roteiro' && (
              <RoteiroView
                roteiros={store.roteiros}
                onAbrirNovoRoteiroProduto={() => setModalNovoRoteiroOpen(true)}
                onAbrirNovoComponente={(rId) => {
                  setRoteiroPreSelecionadoId(rId);
                  setModalNovoComponenteOpen(true);
                }}
                onAbrirNovaOperacao={(rId, cId) => {
                  setOperacaoPreSelected(
                    rId && cId ? { roteiroId: rId, componenteId: cId } : null
                  );
                  setModalNovaOperacaoOpen(true);
                }}
                onEditarOperacao={(rId, cId, opId) => {
                  setOperacaoPreSelected({ roteiroId: rId, componenteId: cId, operacaoId: opId });
                  setModalNovaOperacaoOpen(true);
                }}
                onExcluirOperacao={store.handleExcluirOperacao}
                onExcluirComponente={store.handleExcluirComponente}
                onExcluirRoteiro={store.handleExcluirRoteiro}
                onExportarPDF={() => exportRoteiroPDF(store.roteiros)}
              />
            )}

            {paginaAtiva === 'produtos' && (
              <ProdutosView
                produtos={store.produtos}
                onAbrirNovoProduto={() => {
                  setProdutoParaEditar(null);
                  setModalNovoProdutoOpen(true);
                }}
                onEditarProduto={(p) => {
                  setProdutoParaEditar(p);
                  setModalNovoProdutoOpen(true);
                }}
                onExcluirProduto={store.handleExcluirProduto}
                onCriarOpDoProduto={() => {
                  setOrdemParaEditar(null);
                  setModalNovaOrdemOpen(true);
                }}
              />
            )}

            {paginaAtiva === 'bom' && (
              <BomView
                boms={store.boms}
                onAbrirNovaBom={() => {
                  setBomParaEditar(null);
                  setModalNovaBomOpen(true);
                }}
                onEditarBom={(b) => {
                  setBomParaEditar(b);
                  setModalNovaBomOpen(true);
                }}
                onExcluirBom={store.handleExcluirBom}
              />
            )}

            {paginaAtiva === 'workcenters' && (
              <WorkcentersView
                centros={store.centros}
                paradas={store.paradas}
                onAbrirNovoCentro={() => {
                  setCentroParaEditar(null);
                  setModalNovoCentroOpen(true);
                }}
                onEditarCentro={(c) => {
                  setCentroParaEditar(c);
                  setModalNovoCentroOpen(true);
                }}
                onExcluirCentro={store.handleExcluirCentro}
                onAlternarStatus={store.handleAlternarStatusMaquina}
              />
            )}

            {paginaAtiva === 'qualidade' && (
              <QualidadeView
                inspecoes={store.inspecoes}
                onAbrirNovaInspecao={() => {
                  setInspecaoParaEditar(null);
                  setModalNovaInspecaoOpen(true);
                }}
                onEditarInspecao={(i) => {
                  setInspecaoParaEditar(i);
                  setModalNovaInspecaoOpen(true);
                }}
                onExcluirInspecao={store.handleExcluirInspecao}
              />
            )}

            {paginaAtiva === 'estoque' && (
              <EstoqueView
                materiais={store.materiais}
                onAbrirNovoMaterial={() => {
                  setMaterialParaEditar(null);
                  setModalNovoMaterialOpen(true);
                }}
                onAbrirMovimentacao={() => setModalMovimentacaoOpen(true)}
                onEditarMaterial={(m) => {
                  setMaterialParaEditar(m);
                  setModalNovoMaterialOpen(true);
                }}
                onExcluirMaterial={store.handleExcluirMaterial}
              />
            )}

            {paginaAtiva === 'historico' && (
              <HistoricoView
                auditLog={store.auditLog}
                onLimparHistorico={store.handleLimparHistorico}
                onExportarPDF={() => exportHistoricoPDF(store.auditLog)}
              />
            )}

            {paginaAtiva === 'config' && (
              <ConfigView
                usuario={store.usuario}
                backendMode={store.backendMode}
                operadores={store.operadores}
                onMudarUsuario={(novo) => {
                  store.setUsuario(novo);
                  store.addNotificacao(
                    `Sessão alterada para perfil: ${novo.name} (${novo.role})`,
                    'success'
                  );
                }}
                onLogout={() => void store.logout()}
                onNotify={store.addNotificacao}
                totalOrdens={store.ordens.length}
                totalProdutos={store.produtos.length}
                onBackup={store.handleBackup}
                onResetar={store.handleResetarPadrao}
                onRestaurarBackup={store.handleRestaurarBackup}
              />
            )}
          </div>
        </main>
      </div>

      {/* Modal de Confirmação Global (substitui window.confirm) */}
      <ConfirmDialog
        confirmacao={store.confirmacao}
        onConfirmar={store.executarConfirmacao}
        onCancelar={store.cancelarConfirmacao}
      />

      {/* Modais do Sistema */}
      <ModalNovaOrdem
        isOpen={modalNovaOrdemOpen}
        onClose={() => setModalNovaOrdemOpen(false)}
        produtos={store.produtos}
        ordemParaEditar={ordemParaEditar}
        boms={store.boms}
        materiais={store.materiais}
        onSalvar={store.handleSalvarOrdem}
        onAbrirCadastroProduto={() => {
          setProdutoParaEditar(null);
          setModalNovoProdutoOpen(true);
        }}
      />

      <ModalNovoProduto
        isOpen={modalNovoProdutoOpen}
        onClose={() => setModalNovoProdutoOpen(false)}
        produtoParaEditar={produtoParaEditar}
        onSalvar={store.handleSalvarProduto}
      />

      <ModalNovaOS
        isOpen={modalNovaOSOpen}
        onClose={() => setModalNovaOSOpen(false)}
        produtos={store.produtos}
        osParaEditar={osParaEditar}
        onSalvar={store.handleSalvarOS}
        onAbrirCadastroProduto={() => {
          setProdutoParaEditar(null);
          setModalNovoProdutoOpen(true);
        }}
      />

      <ModalNovoRoteiroProduto
        isOpen={modalNovoRoteiroOpen}
        onClose={() => setModalNovoRoteiroOpen(false)}
        produtos={store.produtos}
        roteiros={store.roteiros}
        onSalvar={store.handleSalvarRoteiroProduto}
      />

      <ModalNovoComponente
        isOpen={modalNovoComponenteOpen}
        onClose={() => setModalNovoComponenteOpen(false)}
        roteiros={store.roteiros}
        roteiroPreSelecionadoId={roteiroPreSelecionadoId}
        onSalvar={store.handleSalvarComponente}
      />

      <ModalNovaOperacao
        isOpen={modalNovaOperacaoOpen}
        onClose={() => setModalNovaOperacaoOpen(false)}
        roteiros={store.roteiros}
        centros={store.centros}
        preSelected={operacaoPreSelected}
        onSalvar={store.handleSalvarOperacao}
      />

      <ModalNovaBom
        isOpen={modalNovaBomOpen}
        onClose={() => setModalNovaBomOpen(false)}
        produtos={store.produtos}
        materiais={store.materiais}
        bomParaEditar={bomParaEditar}
        onSalvar={store.handleSalvarBom}
      />

      <ModalNovoCentro
        isOpen={modalNovoCentroOpen}
        onClose={() => setModalNovoCentroOpen(false)}
        centroParaEditar={centroParaEditar}
        onSalvar={store.handleSalvarCentro}
      />

      <ModalNovaInspecao
        isOpen={modalNovaInspecaoOpen}
        onClose={() => setModalNovaInspecaoOpen(false)}
        produtos={store.produtos}
        inspecaoParaEditar={inspecaoParaEditar}
        onSalvar={store.handleSalvarInspecao}
      />

      <ModalNovoMaterial
        isOpen={modalNovoMaterialOpen}
        onClose={() => setModalNovoMaterialOpen(false)}
        materialParaEditar={materialParaEditar}
        onSalvar={store.handleSalvarMaterial}
      />

      <ModalMovimentacao
        isOpen={modalMovimentacaoOpen}
        onClose={() => setModalMovimentacaoOpen(false)}
        materiais={store.materiais}
        onMovimentar={store.handleMovimentarEstoque}
      />

      {/* Modal Ajuda do Sistema */}
      {modalAjudaOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setModalAjudaOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-bold flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-amber-500" />
                <span>Sistema Fábrica PRO • MES & PCP Integrado</span>
              </h2>
              <button
                type="button"
                onClick={() => setModalAjudaOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300 max-h-[70vh] overflow-y-auto pr-1">
              <div className="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-lg border border-amber-200 dark:border-amber-900/50">
                <h4 className="font-bold text-amber-900 dark:text-amber-200 mb-1">
                  🏭 O que é esta versão integrada?
                </h4>
                <p>
                  Unificação completa do sistema de PCP & Engenharia com o sistema MES
                  (Manufacturing Execution System) de chão de fábrica.
                </p>
              </div>

              <h4 className="font-bold text-slate-800 dark:text-slate-100">Principais Recursos:</h4>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong>🧑‍🔧 Terminal Operador (MES):</strong> Apontamento direto pelo operador
                  com cronômetro ao vivo, registro de peças boas e refugos com controle rígido de
                  saldo residual.
                </li>
                <li>
                  <strong>🚨 Painel Andon & Paradas:</strong> Monitoramento visual dos postos e
                  acionamento de interrupções com bloqueio automático e retomada assistida.
                </li>
                <li>
                  <strong>🔍 Consulta & Ficha de OP:</strong> Rastreabilidade ponta a ponta com
                  visualização e impressão da ficha de processo física para acompanhar o lote na
                  fábrica.
                </li>
                <li>
                  <strong>📊 OEE Global Dinâmico:</strong> Indicador Overall Equipment Effectiveness
                  calculado a partir da disponibilidade de máquinas, performance e taxa de refugo.
                </li>
                <li>
                  <strong>📋 PCP & Engenharia:</strong> Catálogo de produtos, desenho técnico,
                  roteiro com múltiplos componentes e operações, e árvore de materiais (BoM).
                </li>
              </ul>
            </div>

            <div className="mt-5 pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setModalAjudaOpen(false)}
                className="px-4 py-2 bg-slate-800 dark:bg-amber-600 text-white rounded-lg text-xs font-semibold hover:bg-slate-700 cursor-pointer"
              >
                Fechar Guia
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
