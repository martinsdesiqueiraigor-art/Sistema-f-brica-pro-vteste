import React, { useEffect, useState } from 'react';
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
import { calcularDuracaoMinutos } from './domain';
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
import { FilaValidacaoView } from './components/FilaValidacaoView';
import { RelatoriosView } from './components/RelatoriosView';
import { CargaMaquinasView } from './components/CargaMaquinasView';
import { SaudeSistemaView } from './components/SaudeSistemaView';
import { ManualView } from './components/ManualView';
import { LoginScreen } from './components/LoginScreen';

import { ConfirmDialog } from './components/modals/ConfirmDialog';
import { TrocarSenhaModal } from './components/modals/TrocarSenhaModal';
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

import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { CasillasSimbolo } from './components/brand/CasillasLogo';

export default function App() {
  const store = useFabricaStore();

  const [paginaAtiva, setPaginaAtiva] = useState('dashboard');
  const [opConsultaId, setOpConsultaId] = useState<string | undefined>(undefined);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [buscaGlobal, setBuscaGlobal] = useState('');
  const [agoraBannerMs, setAgoraBannerMs] = useState(() => Date.now());

  // Operador não abre Configurações nem Saúde & Backups (nem por atalho ou link).
  const ehOperador = store.usuario.role === 'producao' || store.usuario.role === 'operador';
  useEffect(() => {
    if (ehOperador && (paginaAtiva === 'config' || paginaAtiva === 'saude-sistema')) {
      setPaginaAtiva('terminal-operador');
    }
  }, [ehOperador, paginaAtiva]);

  useEffect(() => {
    const t = setInterval(() => setAgoraBannerMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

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
  const [modalTrocarSenhaOpen, setModalTrocarSenhaOpen] = useState(false);

  // Contadores para as badges da sidebar
  const totalOperacoes = store.roteiros.reduce(
    (acc, r) => acc + r.componentes.reduce((acc2, c) => acc2 + c.operacoes.length, 0),
    0
  );
  const paradasAtivas = store.paradas.filter((p) => p.status === 'Ativa');
  const paradasAtivasCount = paradasAtivas.length;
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
    validacaoPendente: store.validacaoPendenteCount,
  };

  if (store.backendMode === 'checking') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <CasillasSimbolo className="h-12 w-auto mx-auto" />
          <p className="text-sm font-semibold">Conectando ao servidor Casillas Fábrica...</p>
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
        onAbrirAjuda={() => setPaginaAtiva('manual')}
        onNavegar={setPaginaAtiva}
        paradasAtivasCount={paradasAtivasCount}
        paginaAtiva={paginaAtiva}
      />

      {/* Banner Global Fixo de Alerta Andon */}
      {paradasAtivas.length > 0 && (
        <div
          id="bannerGlobalAndon"
          role="alert"
          className="bg-red-600 dark:bg-red-700 text-white px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 border-b border-red-800 shadow-xs"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="font-extrabold uppercase tracking-wide">
              ANDON — {paradasAtivas.length} máquina(s) parada(s):
            </span>
            <span className="font-mono tabular-nums truncate">
              {paradasAtivas
                .slice(0, 3)
                .map(
                  (p) =>
                    `${p.codigoMaquina} (${p.motivo} · ${calcularDuracaoMinutos(
                      p.dataHoraInicio,
                      agoraBannerMs
                    )} min)`
                )
                .join('  |  ')}
              {paradasAtivas.length > 3 ? `  +${paradasAtivas.length - 3}` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setPaginaAtiva('painel-andon')}
            className="px-3 py-1 rounded-md bg-white text-red-700 hover:bg-red-50 font-bold text-[11px] shrink-0 cursor-pointer whitespace-nowrap"
          >
            Abrir Painel Andon
          </button>
        </div>
      )}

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
            } else if (store.usuario.role !== 'admin') {
              // Modo offline: o Operador não vê Configurações; o botão do avatar volta para Admin.
              store.setUsuario({ username: 'admin', name: 'Administrador PCP', role: 'admin' });
              store.addNotificacao('Sessão voltou para Administrador PCP.', 'success');
              setPaginaAtiva('config');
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
                desenhos={store.desenhos}
                produtos={store.produtos}
                parametrosSistema={store.parametrosSistema}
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
                parametrosSistema={store.parametrosSistema}
                onIrParaTerminal={() => setPaginaAtiva('terminal-operador')}
                onRegistrarParada={store.handleRegistrarParada}
                onRetomarParada={store.handleRetomarParada}
                onAlternarStatusMaquina={store.handleAlternarStatusMaquina}
              />
            )}

            {paginaAtiva === 'consulta-op' && (
              <ConsultaOPView
                ordens={store.ordens}
                apontamentos={store.apontamentos}
                desenhos={store.desenhos}
                opInicialId={opConsultaId}
              />
            )}

            {paginaAtiva === 'dashboard' && (
              <DashboardView
                ordens={store.ordens}
                centros={store.centros}
                materiais={store.materiais}
                auditLog={store.auditLog}
                apontamentos={store.apontamentos}
                paradas={store.paradas}
                parametrosSistema={store.parametrosSistema}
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
                apontamentos={store.apontamentos}
                onAbrirNovaOrdem={() => {
                  setOrdemParaEditar(null);
                  setModalNovaOrdemOpen(true);
                }}
                onFinalizarOrdem={store.handleFinalizarOrdem}
                onEditarOrdem={(o) => {
                  setOrdemParaEditar(o);
                  setModalNovaOrdemOpen(true);
                }}
                onExcluirOrdem={store.handleExcluirOrdem}
                onMudarStatus={store.handleMudarStatusOrdem}
                onConsultarOP={(id) => {
                  setOpConsultaId(id);
                  setPaginaAtiva('consulta-op');
                }}
              />
            )}

            {paginaAtiva === 'producao' && (
              <ProducaoView
                ordens={store.ordens}
                produtos={store.produtos}
                apontamentos={store.apontamentos}
                onAbrirNovaOrdem={() => {
                  setOrdemParaEditar(null);
                  setModalNovaOrdemOpen(true);
                }}
                onFinalizarOrdem={store.handleFinalizarOrdem}
                onEditarOrdem={(o) => {
                  setOrdemParaEditar(o);
                  setModalNovaOrdemOpen(true);
                }}
                onExcluirOrdem={store.handleExcluirOrdem}
                onVerRoteiroProduto={() => setPaginaAtiva('roteiro')}
                onConsultarOP={(id) => {
                  setOpConsultaId(id);
                  setPaginaAtiva('consulta-op');
                }}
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

            {paginaAtiva === 'validacao' && (
              <FilaValidacaoView
                apontamentos={store.apontamentos}
                ordens={store.ordens}
                parametrosSistema={store.parametrosSistema}
                onFecharTurno={() => {
                  const emAberto = store.apontamentos.filter((a) => a.status === 'Ativo').length;
                  if (emAberto === 0) {
                    return store.handleFecharTurno();
                  }
                  store.solicitarConfirmacao({
                    titulo: 'Encerrar Turno Agora',
                    mensagem: `Existem ${emAberto} apontamento(s) em aberto. Todos serão fechados automaticamente com 0 peças e enviados para esta Fila de Validação.`,
                    textoConfirmar: 'Encerrar Turno',
                    onConfirm: async () => {
                      await store.handleFecharTurno();
                    },
                  });
                }}
                onAprovarValidacao={store.handleAprovarValidacao}
                onRejeitarValidacao={store.handleRejeitarValidacao}
                isSubmitting={store.isSubmitting}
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
                desenhos={store.desenhos}
                usuarioRole={store.usuario.role}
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
                onAnexarDesenho={store.handleAnexarDesenho}
                onExcluirDesenho={store.handleExcluirDesenho}
              />
            )}

            {paginaAtiva === 'bom' && (
              <BomView
                boms={store.boms}
                materiais={store.materiais}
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
                roteiros={store.roteiros}
                apontamentos={store.apontamentos}
                ordens={store.ordens}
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
                onVerCargaMaquinas={() => setPaginaAtiva('carga-maquinas')}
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

            {paginaAtiva === 'relatorios' && (
              <RelatoriosView
                centros={store.centros}
                ordens={store.ordens}
                operadores={store.operadores}
                apontamentos={store.apontamentos}
                paradas={store.paradas}
                parametrosSistema={store.parametrosSistema}
                onNotify={store.addNotificacao}
              />
            )}

            {paginaAtiva === 'carga-maquinas' && (
              <CargaMaquinasView
                ordens={store.ordens}
                centros={store.centros}
                usuarioRole={store.usuario.role}
                onReagendarOrdem={store.handleReagendarOrdemAps}
                onConsultarOP={(id) => {
                  setOpConsultaId(id);
                  setPaginaAtiva('consulta-op');
                }}
                onIrParaCentros={() => setPaginaAtiva('workcenters')}
                onNotify={store.addNotificacao}
              />
            )}

            {paginaAtiva === 'historico' && (
              <HistoricoView
                auditLog={store.auditLog}
                apontamentos={store.apontamentos}
                operadores={store.operadores}
                centros={store.centros}
                isAdmin={store.usuario.role === 'admin'}
                onLimparHistorico={store.handleLimparHistorico}
                onExportarPDF={() => exportHistoricoPDF(store.auditLog)}
                onNotify={store.addNotificacao}
              />
            )}

            {paginaAtiva === 'saude-sistema' && (
              <SaudeSistemaView
                usuario={store.usuario}
                backendMode={store.backendMode}
                parametrosSistema={store.parametrosSistema}
                totalOrdens={store.ordens.length}
                totalApontamentos={store.apontamentos.length}
                totalParadas={store.paradas.length}
                totalAuditoria={store.auditLog.length}
                onNotify={store.addNotificacao}
                onNavegar={setPaginaAtiva}
                onExportarJsonOffline={store.handleBackup}
              />
            )}

            {paginaAtiva === 'config' && (
              <ConfigView
                usuario={store.usuario}
                backendMode={store.backendMode}
                operadores={store.operadores}
                centros={store.centros}
                ordens={store.ordens}
                parametrosSistema={store.parametrosSistema}
                onSalvarParametros={store.handleSalvarParametros}
                onAbrirTrocarSenha={
                  store.backendMode === 'online'
                    ? () => setModalTrocarSenhaOpen(true)
                    : undefined
                }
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

            {paginaAtiva === 'manual' && (
              <ManualView usuarioRole={store.usuario.role} onNavegar={setPaginaAtiva} />
            )}
          </div>
        </main>
      </div>

      {/* Modal de Troca de Senha (Obrigatória após reset admin ou autoatendimento) */}
      <TrocarSenhaModal
        isOpen={
          store.backendMode === 'online' &&
          store.isAuthenticated &&
          (Boolean(store.usuario.trocarSenhaProximoAcesso) || modalTrocarSenhaOpen)
        }
        obrigatorio={Boolean(store.usuario.trocarSenhaProximoAcesso)}
        username={store.usuario.username}
        onSalvar={store.handleTrocarMinhaSenha}
        onClose={() => setModalTrocarSenhaOpen(false)}
        onLogout={() => {
          setModalTrocarSenhaOpen(false);
          void store.logout();
        }}
      />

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
        operadores={store.operadores.filter((o) => o.ativo !== false).map((o) => o.nome)}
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

    </div>
  );
}
