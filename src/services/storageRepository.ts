import {
  APONTAMENTOS_INICIAIS,
  AUDIT_INICIAL,
  BOMS_INICIAIS,
  CENTROS_INICIAIS,
  INSPECOES_INICIAIS,
  MATERIAIS_INICIAIS,
  OPERADORES_INICIAIS,
  ORDENS_INICIAIS,
  ORDENS_SERVICO_INICIAIS,
  PARADAS_INICIAIS,
  PRODUTOS_INICIAIS,
  ROTEIROS_INICIAIS,
} from './defaultSeed';
import { LogAuditoria } from '../types';
import { safeStorage } from '../utils/storage';
import { FabricaDatabaseState } from './types';

export const STORAGE_KEY = 'fabrica_pro_dados_v70';
export const TEMA_STORAGE_KEY = 'fabrica_tema';

export const getDefaultState = (): FabricaDatabaseState => ({
  produtos: PRODUTOS_INICIAIS,
  ordens: ORDENS_INICIAIS,
  ordensServico: ORDENS_SERVICO_INICIAIS,
  roteiros: ROTEIROS_INICIAIS,
  boms: BOMS_INICIAIS,
  centros: CENTROS_INICIAIS,
  inspecoes: INSPECOES_INICIAIS,
  materiais: MATERIAIS_INICIAIS,
  auditLog: AUDIT_INICIAL,
  operadores: OPERADORES_INICIAIS,
  apontamentos: APONTAMENTOS_INICIAIS,
  paradas: PARADAS_INICIAIS,
  desenhos: [],
  parametrosSistema: {
    fimTurno: '22:00',
    comentarioParadaMin: 15,
    oeeMetaPadrao: 85,
    retencaoBackupDias: 30,
  },
});

export const loadSnapshotSync = (): FabricaDatabaseState => {
  const defaults = getDefaultState();
  try {
    const saved = safeStorage.getItem(STORAGE_KEY);
    if (!saved) return defaults;
    const parsed = JSON.parse(saved);
    return {
      produtos:
        Array.isArray(parsed.produtos) && parsed.produtos.length > 0
          ? parsed.produtos
          : defaults.produtos,
      ordens: Array.isArray(parsed.ordens) ? parsed.ordens : defaults.ordens,
      ordensServico: Array.isArray(parsed.ordensServico)
        ? parsed.ordensServico
        : defaults.ordensServico,
      roteiros: Array.isArray(parsed.roteiros) ? parsed.roteiros : defaults.roteiros,
      boms: Array.isArray(parsed.boms) ? parsed.boms : defaults.boms,
      centros: Array.isArray(parsed.centros) ? parsed.centros : defaults.centros,
      inspecoes: Array.isArray(parsed.inspecoes) ? parsed.inspecoes : defaults.inspecoes,
      materiais: Array.isArray(parsed.materiais) ? parsed.materiais : defaults.materiais,
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : defaults.auditLog,
      operadores: Array.isArray(parsed.operadores) ? parsed.operadores : defaults.operadores,
      apontamentos: Array.isArray(parsed.apontamentos)
        ? parsed.apontamentos
        : defaults.apontamentos,
      paradas: Array.isArray(parsed.paradas) ? parsed.paradas : defaults.paradas,
      desenhos: Array.isArray(parsed.desenhos) ? parsed.desenhos : defaults.desenhos,
      parametrosSistema:
        parsed.parametrosSistema && typeof parsed.parametrosSistema === 'object'
          ? {
              fimTurno: String(parsed.parametrosSistema.fimTurno || '22:00'),
              comentarioParadaMin: Math.max(
                1,
                Number(parsed.parametrosSistema.comentarioParadaMin || 15)
              ),
              oeeMetaPadrao: Math.max(
                1,
                Math.min(100, Number(parsed.parametrosSistema.oeeMetaPadrao || 85))
              ),
              retencaoBackupDias: Math.max(
                1,
                Math.min(365, Number(parsed.parametrosSistema.retencaoBackupDias || 30))
              ),
            }
          : defaults.parametrosSistema,
    };
  } catch (e) {
    console.error('Erro ao ler dados locais:', e);
    return defaults;
  }
};

export const saveSnapshotSync = (state: FabricaDatabaseState): void => {
  try {
    safeStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    safeStorage.setItem('fabrica_ativado', 'true');
  } catch (e) {
    console.error('Erro ao salvar dados locais:', e);
  }
};

export const appendAuditEntry = (
  auditLog: LogAuditoria[],
  usuarioNome: string,
  acao: string,
  detalhes: string
): LogAuditoria[] => {
  const novoLog: LogAuditoria = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    usuario: usuarioNome,
    acao,
    detalhes,
    data: new Date().toISOString(),
  };
  return [novoLog, ...auditLog.slice(0, 199)];
};

export const storageRepository = {
  async load(): Promise<FabricaDatabaseState> {
    return loadSnapshotSync();
  },

  async commit(nextState: FabricaDatabaseState): Promise<FabricaDatabaseState> {
    saveSnapshotSync(nextState);
    return nextState;
  },

  async reset(): Promise<FabricaDatabaseState> {
    safeStorage.removeItem(STORAGE_KEY);
    const defaults = getDefaultState();
    saveSnapshotSync(defaults);
    return defaults;
  },

  getTheme(): 'dark' | 'light' {
    // Padrão Casillas: tema escuro, a não ser que o usuário tenha escolhido o claro.
    return safeStorage.getItem(TEMA_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  },

  setTheme(dark: boolean): void {
    safeStorage.setItem(TEMA_STORAGE_KEY, dark ? 'dark' : 'light');
  },
};
