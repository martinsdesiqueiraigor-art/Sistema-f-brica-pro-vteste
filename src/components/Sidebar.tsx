import React from 'react';
import {
  LayoutDashboard,
  Trello,
  Factory,
  ClipboardList,
  GitBranch,
  Layers,
  Wrench,
  Package,
  CheckCircle,
  Boxes,
  History,
  Settings,
  LogOut,
  X,
  Play,
  Search,
  AlertTriangle,
  Monitor,
  ClipboardCheck,
  BookOpen,
  BarChart3,
  HeartPulse,
  CalendarClock,
  ChevronDown,
} from 'lucide-react';
import { UsuarioApp } from '../types';
import { CasillasMarca } from './brand/CasillasLogo';

interface Props {
  paginaAtiva: string;
  onNavegar: (pagina: string) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  usuario: UsuarioApp;
  onLogout: () => void;
  contadores: {
    kanban: number;
    producao: number;
    os: number;
    roteiro: number;
    bom: number;
    centros: number;
    produtos: number;
    qualidade: number;
    estoque: number;
    atividadesAtivas?: number;
    paradasAtivas?: number;
    validacaoPendente?: number;
  };
}

export const Sidebar: React.FC<Props> = ({
  paginaAtiva,
  onNavegar,
  isOpenMobile,
  onCloseMobile,
  usuario,
  onLogout,
  contadores,
}) => {
  const isOperador = usuario.role === 'producao' || usuario.role === 'operador';

  const handleClickItem = (pagina: string) => {
    onNavegar(pagina);
    onCloseMobile();
  };

  interface ItemMenu {
    id: string;
    rotulo: string;
    icone: React.ComponentType<{ className?: string }>;
    count: number | null;
    alertCount?: number;
    badgeColor?: string;
    hidden?: boolean;
  }
  interface SecaoMenu {
    titulo: string;
    hidden?: boolean;
    itens: ItemMenu[];
  }

  const menuSections: SecaoMenu[] = [
    {
      titulo: 'Chão de Fábrica (MES)',
      itens: [
        {
          id: 'terminal-operador',
          rotulo: 'Terminal Operador',
          icone: Play,
          count: contadores.atividadesAtivas !== undefined ? contadores.atividadesAtivas : null,
          badgeColor: 'bg-emerald-500 text-white',
        },
        {
          id: 'painel-andon',
          rotulo: 'Painel Andon (Máquinas)',
          icone: Monitor,
          count: contadores.centros,
          alertCount: contadores.paradasAtivas,
        },
        {
          id: 'consulta-op',
          rotulo: 'Consulta & Ficha OP',
          icone: Search,
          count: null,
        },
      ],
    },
    {
      titulo: 'PCP & Planejamento',
      itens: [
        { id: 'dashboard', rotulo: 'Dashboard Geral', icone: LayoutDashboard, count: null },
        { id: 'kanban', rotulo: 'Quadro Kanban', icone: Trello, count: contadores.kanban },
        { id: 'producao', rotulo: 'Ordens de Produção (OP)', icone: Factory, count: contadores.producao },
        { id: 'ordens', rotulo: 'Ordens de Serviço (OS)', icone: ClipboardList, count: contadores.os, hidden: isOperador },
        {
          id: 'validacao',
          rotulo: 'Fila de Validação',
          icone: ClipboardCheck,
          count: contadores.validacaoPendente ?? 0,
          badgeColor:
            (contadores.validacaoPendente ?? 0) > 0
              ? 'bg-amber-500 text-white'
              : undefined,
          hidden: usuario.role !== 'admin' && usuario.role !== 'producao',
        },
        {
          id: 'carga-maquinas',
          rotulo: 'Carga & Agenda (APS)',
          icone: CalendarClock,
          count: null,
          hidden: usuario.role === 'operador',
        },
        {
          id: 'relatorios',
          rotulo: 'Relatórios Gerenciais',
          icone: BarChart3,
          count: null,
          hidden: usuario.role === 'operador',
        },
      ],
    },
    {
      titulo: 'Engenharia',
      hidden: isOperador,
      itens: [
        { id: 'roteiro', rotulo: 'Roteiros de Fabricação', icone: GitBranch, count: contadores.roteiro },
        { id: 'bom', rotulo: 'Estruturas (BoM)', icone: Layers, count: contadores.bom },
        {
          id: 'workcenters',
          rotulo: 'Postos & Máquinas',
          icone: Wrench,
          count: contadores.centros,
          alertCount: contadores.paradasAtivas,
        },
        { id: 'produtos', rotulo: 'Desenhos & Produtos', icone: Package, count: contadores.produtos },
      ],
    },
    {
      titulo: 'Qualidade & Almoxarifado',
      hidden: isOperador,
      itens: [
        { id: 'qualidade', rotulo: 'Controle de Qualidade', icone: CheckCircle, count: contadores.qualidade },
        { id: 'estoque', rotulo: 'Estoque de Materiais', icone: Boxes, count: contadores.estoque },
      ],
    },
    {
      titulo: 'Sistema & Auditoria',
      itens: [
        { id: 'historico', rotulo: 'Histórico & Logs', icone: History, count: null },
        {
          id: 'saude-sistema',
          rotulo: 'Saúde & Backups',
          icone: HeartPulse,
          count: null,
          hidden: isOperador,
        },
        { id: 'config', rotulo: 'Configurações & Backup', icone: Settings, count: null, hidden: isOperador },
        { id: 'manual', rotulo: 'Manual do Sistema', icone: BookOpen, count: null },
      ],
    },
  ];

  const [termo, setTermo] = React.useState('');
  const buscando = termo.trim().length > 0;
  const termoNorm = termo.trim().toLowerCase();

  const secaoDaPaginaAtiva = menuSections.find((sec) => sec.itens.some((i) => i.id === paginaAtiva))?.titulo;
  const [abertos, setAbertos] = React.useState<string[]>(() =>
    Array.from(new Set([menuSections[0].titulo, secaoDaPaginaAtiva].filter(Boolean) as string[]))
  );
  React.useEffect(() => {
    if (secaoDaPaginaAtiva && !abertos.includes(secaoDaPaginaAtiva)) {
      setAbertos((prev) => [...prev, secaoDaPaginaAtiva]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secaoDaPaginaAtiva]);

  const alternarSecao = (titulo: string) => {
    setAbertos((prev) => (prev.includes(titulo) ? prev.filter((t) => t !== titulo) : [...prev, titulo]));
  };

  const secoesVisiveis = menuSections
    .filter((sec) => !sec.hidden)
    .map((sec) => ({
      ...sec,
      itens: sec.itens.filter(
        (item) => !item.hidden && (!buscando || item.rotulo.toLowerCase().includes(termoNorm))
      ),
    }))
    .filter((sec) => sec.itens.length > 0);
  const totalResultados = secoesVisiveis.reduce((acc, sec) => acc + sec.itens.length, 0);

  const todosItens = menuSections.filter((s) => !s.hidden).flatMap((s) => s.itens.filter((i) => !i.hidden));
  const curtos: Record<string, string> = {
    'terminal-operador': 'Terminal',
    'painel-andon': 'Andon',
    dashboard: 'Dashboard',
    producao: 'OPs',
  };
  const atalhos = Object.keys(curtos)
    .map((id) => todosItens.find((i) => i.id === id))
    .filter((i): i is ItemMenu => Boolean(i))
    .map((i) => ({ ...i, curto: curtos[i.id] }));

  return (
    <>
      {/* Overlay mobile */}
      {isOpenMobile && (
        <div
          id="sidebarMobileOverlay"
          onClick={onCloseMobile}
          className="fixed inset-0 bg-black/50 z-40 lg:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      {/* Sidebar container */}
      <aside
        id="appSidebar"
        className={`fixed lg:static top-0 bottom-0 left-0 z-50 w-[85vw] max-w-80 lg:w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between transition-transform duration-300 ease-in-out ${
          isOpenMobile ? 'translate-x-0 shadow-2xl' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Topo no mobile para fechar */}
        <div className="lg:hidden flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
          <div className="flex items-center gap-2">
            <CasillasMarca tamanho="sm" />
          </div>
          <button
            onClick={onCloseMobile}
            className="p-1 rounded-md text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Busca, atalhos fixados e grupos que expandem */}
        <div className="flex-1 overflow-y-auto py-3 px-3 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-blue-500 dark:text-blue-400 pointer-events-none" />
            <label htmlFor="menuBusca" className="sr-only">
              Buscar tela
            </label>
            <input
              id="menuBusca"
              type="search"
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              placeholder="Buscar tela..."
              className="w-full h-11 lg:h-9 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-base lg:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-blue-500"
            />
          </div>

          {!buscando && atalhos.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Fixados
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {atalhos.map((item) => {
                  const Icon = item.icone;
                  const ativo = paginaAtiva === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleClickItem(item.id)}
                      className={`relative min-h-16 flex flex-col items-center justify-center gap-1 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer ${
                        ativo
                          ? 'border-amber-500 bg-amber-500/10 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-amber-500'
                      }`}
                    >
                      <Icon className="w-5 h-5 text-amber-500" />
                      {item.curto}
                      {item.alertCount && item.alertCount > 0 ? (
                        <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                          {item.alertCount}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {buscando && (
            <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
              {totalResultados > 0
                ? `${totalResultados} resultado(s) em todos os setores`
                : `Nada encontrado para "${termo}"`}
            </div>
          )}

          {secoesVisiveis.map((sec) => {
            const aberto = buscando || abertos.includes(sec.titulo);
            const alertasSecao = sec.itens.reduce((acc, item) => acc + (item.alertCount || 0), 0);
            return (
              <div key={sec.titulo} className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <button
                  type="button"
                  onClick={() => alternarSecao(sec.titulo)}
                  aria-expanded={aberto}
                  className="w-full min-h-11 lg:min-h-9 flex items-center justify-between px-3 bg-slate-50 dark:bg-slate-800/60 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {sec.titulo}
                    {!aberto && alertasSecao > 0 ? (
                      <span className="px-1.5 rounded-full bg-red-500 text-white text-[10px] normal-case tracking-normal">
                        {alertasSecao}
                      </span>
                    ) : null}
                  </span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${aberto ? '' : '-rotate-90'}`} />
                </button>
                {aberto && (
                  <div className="p-1 space-y-0.5">
                    {sec.itens.map((item) => {
                      const Icon = item.icone;
                      const ativo = paginaAtiva === item.id;
                      const alertCount = item.alertCount;
                      return (
                        <button
                          key={item.id}
                          id={`menuItem-${item.id}`}
                          type="button"
                          onClick={() => handleClickItem(item.id)}
                          className={`relative w-full min-h-11 lg:min-h-9 flex items-center justify-between px-3 rounded-lg text-sm lg:text-xs font-semibold transition-colors cursor-pointer ${
                            ativo
                              ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {ativo && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-amber-500" />}
                          <div className="flex items-center gap-2.5">
                            <Icon className={`w-4 h-4 ${ativo ? 'text-amber-500' : 'text-slate-500 dark:text-slate-400'}`} />
                            <span>{item.rotulo}</span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {alertCount && alertCount > 0 ? (
                              <span
                                className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500 text-white flex items-center gap-0.5"
                                title={`${alertCount} máquina(s) parada(s)`}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                {alertCount}
                              </span>
                            ) : null}

                            {item.count !== null && item.count !== undefined ? (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold font-mono ${
                                  item.badgeColor
                                    ? item.badgeColor
                                    : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {item.count}
                              </span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Rodapé com Usuário & Logout */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-full bg-slate-800 dark:bg-amber-600 text-white font-bold flex items-center justify-center text-xs shrink-0 shadow-xs">
                {usuario.name.charAt(0)}
              </div>
              <div className="overflow-hidden">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                  {usuario.name}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-semibold">
                  {usuario.role === 'admin' ? 'Supervisor / PCP' : isOperador ? 'Operador' : usuario.role}
                </div>
              </div>
            </div>

            <button
              id="sidebarBtnLogout"
              type="button"
              onClick={onLogout}
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
              title={isOperador ? 'Voltar para Administrador / Sair' : 'Trocar usuário / Sair'}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
