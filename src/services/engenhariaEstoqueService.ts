import { REVISAO_INICIAL, fmtNum, normalizarRevisao, round3, validarMovimentacaoEstoque } from '../domain';
import {
  BoM,
  CentroTrabalho,
  DesenhoAnexo,
  InspecaoQualidade,
  MaterialEstoque,
  Produto,
  RoteiroProduto,
} from '../types';
import { apiClient, isOnlineServerSession } from './apiClient';
import { appendAuditEntry, getDefaultState, storageRepository } from './storageRepository';
import {
  FabricaDatabaseState,
  SalvarBomDTO,
  SalvarCentroDTO,
  SalvarInspecaoDTO,
  SalvarMaterialDTO,
  SalvarOperacaoDTO,
  SalvarProdutoDTO,
  ServiceResult,
} from './types';

export const engenhariaEstoqueService = {
  // Produtos
  async salvarProduto(
    state: FabricaDatabaseState,
    params: { dados: SalvarProdutoDTO; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { dados, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/produtos', 'POST', state, dados);
    }

    if (dados.id) {
      const nextProdutos = state.produtos.map((p) =>
        p.id === dados.id ? {
              ...p,
              ...dados,
              numeroDesenho: dados.numeroDesenho?.trim() || undefined,
              revisaoDesenho: normalizarRevisao(dados.revisaoDesenho) || REVISAO_INICIAL,
            } : p
      );
      const nextAudit = appendAuditEntry(
        state.auditLog,
        usuarioNome,
        'Produto Atualizado',
        `${dados.nome} (${dados.codigo})`
      );
      const nextState = await storageRepository.commit({
        ...state,
        produtos: nextProdutos,
        auditLog: nextAudit,
      });
      return {
        ok: true,
        data: nextState,
        notifications: [
          { mensagem: `Produto "${dados.nome}" atualizado no catálogo!`, tipo: 'success' },
        ],
      };
    }

    const novoId = Math.max(0, ...state.produtos.map((p) => p.id)) + 1;
    const novoProduto: Produto = {
      id: novoId,
      nome: dados.nome,
      codigo: dados.codigo,
      numeroDesenho: dados.numeroDesenho?.trim() || undefined,
      revisaoDesenho: normalizarRevisao(dados.revisaoDesenho) || REVISAO_INICIAL,
      categoria: dados.categoria,
      tipoItem: dados.tipoItem || 'acabado',
      spec: dados.spec,
      ativo: true,
    };
    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Novo Produto Cadastrado',
      `${dados.nome} (${dados.codigo})`
    );
    const nextState = await storageRepository.commit({
      ...state,
      produtos: [...state.produtos, novoProduto],
      auditLog: nextAudit,
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Produto "${dados.nome}" cadastrado com sucesso!`, tipo: 'success' },
      ],
    };
  },

  async excluirProduto(
    state: FabricaDatabaseState,
    params: { id: number; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/produtos/${id}`, 'DELETE', state);
    }

    const prod = state.produtos.find((p) => p.id === id);
    if (!prod) return { ok: false, data: state, notifications: [] };

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Produto Excluído',
      prod.nome
    );
    const nextState = await storageRepository.commit({
      ...state,
      produtos: state.produtos.filter((p) => p.id !== id),
      auditLog: nextAudit,
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Produto "${prod.nome}" excluído do catálogo!`, tipo: 'warning' },
      ],
    };
  },

  // Roteiros
  async salvarRoteiroProduto(
    state: FabricaDatabaseState,
    params: { produtoId: number; produtoNome: string; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { produtoId, produtoNome, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/roteiros', 'POST', state, { produtoId, produtoNome });
    }

    const now = Date.now();
    const novoRoteiro: RoteiroProduto = {
      id: now,
      produtoId,
      produtoNome,
      componentes: [
        {
          id: now + 1,
          nome: 'Componente Principal',
          operacoes: [
            {
              id: now + 2,
              titulo: 'Corte e Preparação',
              centro: 'Corte',
              codigoMaquinaPadrao: 'SR-01',
              tempo: 15,
            },
          ],
        },
      ],
    };

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Roteiro Criado',
      produtoNome
    );
    const nextState = await storageRepository.commit({
      ...state,
      roteiros: [...state.roteiros, novoRoteiro],
      auditLog: nextAudit,
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Roteiro criado para "${produtoNome}"!`, tipo: 'success' },
      ],
    };
  },

  async salvarComponente(
    state: FabricaDatabaseState,
    params: { roteiroId: number; nomeComponente: string }
  ): Promise<ServiceResult> {
    const { roteiroId, nomeComponente } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/roteiros/${roteiroId}/componentes`, 'POST', state, {
        nomeComponente,
      });
    }

    const nextRoteiros = state.roteiros.map((r) => {
      if (r.id !== roteiroId) return r;
      return {
        ...r,
        componentes: [
          ...r.componentes,
          { id: Date.now(), nome: nomeComponente, operacoes: [] },
        ],
      };
    });
    const nextState = await storageRepository.commit({ ...state, roteiros: nextRoteiros });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Componente "${nomeComponente}" adicionado ao roteiro!`, tipo: 'success' },
      ],
    };
  },

  async salvarOperacao(
    state: FabricaDatabaseState,
    dados: SalvarOperacaoDTO
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate(
        `/roteiros/${dados.roteiroId}/componentes/${dados.componenteId}/operacoes`,
        'POST',
        state,
        dados
      );
    }

    const nextRoteiros = state.roteiros.map((r) => {
      if (r.id !== dados.roteiroId) return r;
      const comps = r.componentes.map((c) => {
        if (c.id !== dados.componenteId) return c;
        if (dados.operacaoId) {
          const ops = c.operacoes.map((op) =>
            op.id === dados.operacaoId
              ? {
                  ...op,
                  titulo: dados.titulo,
                  descricao: dados.descricao,
                  centro: dados.centro,
                  tempo: dados.tempo,
                }
              : op
          );
          return { ...c, operacoes: ops };
        }
        return {
          ...c,
          operacoes: [
            ...c.operacoes,
            {
              id: Date.now(),
              titulo: dados.titulo,
              descricao: dados.descricao,
              centro: dados.centro,
              tempo: dados.tempo,
            },
          ],
        };
      });
      return { ...r, componentes: comps };
    });

    const nextState = await storageRepository.commit({ ...state, roteiros: nextRoteiros });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Operação "${dados.titulo}" salva no roteiro!`, tipo: 'success' },
      ],
    };
  },

  async excluirOperacao(
    state: FabricaDatabaseState,
    params: { roteiroId: number; componenteId: number; operacaoId: number }
  ): Promise<ServiceResult> {
    const { roteiroId, componenteId, operacaoId } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(
        `/roteiros/${roteiroId}/componentes/${componenteId}/operacoes/${operacaoId}`,
        'DELETE',
        state
      );
    }

    const nextRoteiros = state.roteiros.map((r) => {
      if (r.id !== roteiroId) return r;
      return {
        ...r,
        componentes: r.componentes.map((c) =>
          c.id === componenteId
            ? { ...c, operacoes: c.operacoes.filter((op) => op.id !== operacaoId) }
            : c
        ),
      };
    });
    const nextState = await storageRepository.commit({ ...state, roteiros: nextRoteiros });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Operação excluída do roteiro!', tipo: 'warning' }],
    };
  },

  async excluirComponente(
    state: FabricaDatabaseState,
    params: { roteiroId: number; componenteId: number }
  ): Promise<ServiceResult> {
    const { roteiroId, componenteId } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(
        `/roteiros/${roteiroId}/componentes/${componenteId}`,
        'DELETE',
        state
      );
    }

    const nextRoteiros = state.roteiros.map((r) =>
      r.id === roteiroId
        ? { ...r, componentes: r.componentes.filter((c) => c.id !== componenteId) }
        : r
    );
    const nextState = await storageRepository.commit({ ...state, roteiros: nextRoteiros });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Componente excluído do roteiro!', tipo: 'warning' }],
    };
  },

  async excluirRoteiro(
    state: FabricaDatabaseState,
    roteiroId: number
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate(`/roteiros/${roteiroId}`, 'DELETE', state);
    }

    const nextState = await storageRepository.commit({
      ...state,
      roteiros: state.roteiros.filter((r) => r.id !== roteiroId),
    });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Roteiro do produto excluído!', tipo: 'warning' }],
    };
  },

  // BoMs
  async salvarBom(state: FabricaDatabaseState, dados: SalvarBomDTO): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/boms', 'POST', state, dados);
    }

    if (dados.id) {
      const nextBoms = state.boms.map((b) =>
        b.id === dados.id ? { ...b, ...dados } : b
      );
      const nextState = await storageRepository.commit({ ...state, boms: nextBoms });
      return {
        ok: true,
        data: nextState,
        notifications: [
          { mensagem: `Estrutura BoM de "${dados.nome}" atualizada!`, tipo: 'success' },
        ],
      };
    }

    const novaBom: BoM = {
      id: Date.now(),
      nome: dados.nome,
      produtoId: dados.produtoId,
      componentes: dados.componentes,
      itens: dados.itens,
    };
    const nextState = await storageRepository.commit({
      ...state,
      boms: [...state.boms, novaBom],
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `BoM criada para "${dados.nome}"!`, tipo: 'success' },
      ],
    };
  },

  async excluirBom(state: FabricaDatabaseState, id: number): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate(`/boms/${id}`, 'DELETE', state);
    }

    const nextState = await storageRepository.commit({
      ...state,
      boms: state.boms.filter((b) => b.id !== id),
    });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'BoM excluída!', tipo: 'warning' }],
    };
  },

  // Centros de Trabalho
  async salvarCentro(
    state: FabricaDatabaseState,
    dados: SalvarCentroDTO
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/centros', 'POST', state, dados);
    }

    if (dados.id) {
      const nextCentros = state.centros.map((c) =>
        c.id === dados.id ? { ...c, ...dados } : c
      );
      const nextState = await storageRepository.commit({ ...state, centros: nextCentros });
      return {
        ok: true,
        data: nextState,
        notifications: [
          { mensagem: `Centro "${dados.nome}" atualizado!`, tipo: 'success' },
        ],
      };
    }

    const codigoGerado = `M-${String(state.centros.length + 1).padStart(2, '0')}`;
    const novoCentro: CentroTrabalho = {
      id: Date.now(),
      codigo: codigoGerado,
      nome: dados.nome,
      capacidade: dados.capacidade,
      capacidadeHorasDia: dados.capacidadeHorasDia ?? 8,
      eficiencia: dados.eficiencia,
      operador: dados.operador,
      status: 'ativo',
      statusOperacional: 'Ativa',
    };
    const nextState = await storageRepository.commit({
      ...state,
      centros: [...state.centros, novoCentro],
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Novo centro "${dados.nome}" cadastrado com código ${codigoGerado}!`,
          tipo: 'success',
        },
      ],
    };
  },

  async excluirCentro(state: FabricaDatabaseState, id: number): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate(`/centros/${id}`, 'DELETE', state);
    }

    const nextState = await storageRepository.commit({
      ...state,
      centros: state.centros.filter((c) => c.id !== id),
    });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Centro excluído!', tipo: 'warning' }],
    };
  },

  // Qualidade
  async salvarInspecao(
    state: FabricaDatabaseState,
    params: { dados: SalvarInspecaoDTO; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { dados, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/inspecoes', 'POST', state, dados);
    }

    if (dados.id) {
      const nextInsp = state.inspecoes.map((i) =>
        i.id === dados.id ? { ...i, ...dados } : i
      );
      const nextState = await storageRepository.commit({ ...state, inspecoes: nextInsp });
      return {
        ok: true,
        data: nextState,
        notifications: [{ mensagem: 'Laudo de inspeção atualizado!', tipo: 'success' }],
      };
    }

    const novaInsp: InspecaoQualidade = {
      id: Date.now(),
      produto: dados.produto,
      tipo: dados.tipo,
      resultado: dados.resultado,
      observacoes: dados.observacoes,
      data: new Date().toISOString().split('T')[0],
      inspetor: usuarioNome,
    };
    const nextState = await storageRepository.commit({
      ...state,
      inspecoes: [novaInsp, ...state.inspecoes],
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Nova inspeção registrada (${dados.resultado})!`, tipo: 'success' },
      ],
    };
  },

  async excluirInspecao(state: FabricaDatabaseState, id: number): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate(`/inspecoes/${id}`, 'DELETE', state);
    }

    const nextState = await storageRepository.commit({
      ...state,
      inspecoes: state.inspecoes.filter((i) => i.id !== id),
    });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Inspeção excluída!', tipo: 'warning' }],
    };
  },

  // Estoque
  async salvarMaterial(
    state: FabricaDatabaseState,
    dados: SalvarMaterialDTO
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/materiais', 'POST', state, dados);
    }

    if (dados.id) {
      const nextMats = state.materiais.map((m) =>
        m.id === dados.id
          ? {
              ...m,
              ...dados,
              quantidade: round3(dados.quantidade),
              minimo: round3(dados.minimo),
            }
          : m
      );
      const nextState = await storageRepository.commit({ ...state, materiais: nextMats });
      return {
        ok: true,
        data: nextState,
        notifications: [
          { mensagem: `Item "${dados.nome}" atualizado no estoque!`, tipo: 'success' },
        ],
      };
    }

    const novoMat: MaterialEstoque = {
      id: Date.now(),
      nome: dados.nome,
      categoria: dados.categoria,
      quantidade: round3(dados.quantidade),
      minimo: round3(dados.minimo),
      localizacao: dados.localizacao,
      unidade: dados.unidade,
      comprimentoBarraPadrao: dados.comprimentoBarraPadrao,
    };
    const nextState = await storageRepository.commit({
      ...state,
      materiais: [...state.materiais, novoMat],
    });
    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Material "${dados.nome}" adicionado ao almoxarifado!`, tipo: 'success' },
      ],
    };
  },

  async movimentarEstoque(
    state: FabricaDatabaseState,
    params: {
      materialId: number;
      tipo: 'entrada' | 'saida';
      quantidade: number;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { materialId, tipo, quantidade, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/materiais/${materialId}/movimentar`, 'POST', state, {
        tipo,
        quantidade,
      });
    }

    const mat = state.materiais.find((m) => m.id === materialId);
    const validacao = validarMovimentacaoEstoque(mat, tipo, quantidade);
    if ('mensagem' in validacao) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: validacao.mensagem, tipo: 'error' }],
        errorCode: 'ESTOQUE_SALDO_INSUFICIENTE',
      };
    }

    const nextMats = state.materiais.map((m) => {
      if (m.id !== materialId) return m;
      const saldo =
        tipo === 'entrada'
          ? round3(m.quantidade + quantidade)
          : round3(Math.max(0, m.quantidade - quantidade));
      return { ...m, quantidade: saldo };
    });

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Movimentação Estoque',
      `${tipo.toUpperCase()}: ${quantidade} ${mat!.unidade || 'un'} de ${mat!.nome}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      materiais: nextMats,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `${tipo === 'entrada' ? 'Entrada' : 'Saída'} de ${fmtNum(quantidade)} ${mat!.unidade || 'un'} de "${mat!.nome}" registrada!`,
          tipo: 'success',
        },
      ],
    };
  },

  async excluirMaterial(state: FabricaDatabaseState, id: number): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate(`/materiais/${id}`, 'DELETE', state);
    }

    const nextState = await storageRepository.commit({
      ...state,
      materiais: state.materiais.filter((m) => m.id !== id),
    });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Material excluído!', tipo: 'warning' }],
    };
  },

  // Auditoria & Backup
  async limparHistorico(state: FabricaDatabaseState): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/auditoria', 'DELETE', state);
    }

    const nextState = await storageRepository.commit({ ...state, auditLog: [] });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: 'Histórico de auditoria limpo!', tipo: 'warning' }],
    };
  },

  async restaurarBackup(
    state: FabricaDatabaseState,
    params: { dadosJson: string; usuarioNome: string }
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/sistema/restore', 'POST', state, {
        dadosJson: params.dadosJson,
      });
    }

    try {
      const parsed = JSON.parse(params.dadosJson);
      const nextRaw: FabricaDatabaseState = {
        produtos: Array.isArray(parsed.produtos) ? parsed.produtos : state.produtos,
        ordens: Array.isArray(parsed.ordens) ? parsed.ordens : state.ordens,
        ordensServico: Array.isArray(parsed.ordensServico)
          ? parsed.ordensServico
          : state.ordensServico,
        roteiros: Array.isArray(parsed.roteiros) ? parsed.roteiros : state.roteiros,
        boms: Array.isArray(parsed.boms) ? parsed.boms : state.boms,
        centros: Array.isArray(parsed.centros) ? parsed.centros : state.centros,
        inspecoes: Array.isArray(parsed.inspecoes) ? parsed.inspecoes : state.inspecoes,
        materiais: Array.isArray(parsed.materiais) ? parsed.materiais : state.materiais,
        auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : state.auditLog,
        operadores: Array.isArray(parsed.operadores) ? parsed.operadores : state.operadores,
        apontamentos: Array.isArray(parsed.apontamentos)
          ? parsed.apontamentos
          : state.apontamentos,
        paradas: Array.isArray(parsed.paradas) ? parsed.paradas : state.paradas,
        desenhos: Array.isArray(parsed.desenhos) ? parsed.desenhos : state.desenhos,
        parametrosSistema:
          parsed.parametrosSistema && typeof parsed.parametrosSistema === 'object'
            ? {
                fimTurno: String(parsed.parametrosSistema.fimTurno || state.parametrosSistema.fimTurno),
                comentarioParadaMin: Math.max(
                  1,
                  Number(parsed.parametrosSistema.comentarioParadaMin || state.parametrosSistema.comentarioParadaMin)
                ),
              }
            : state.parametrosSistema,
      };
      nextRaw.auditLog = appendAuditEntry(
        nextRaw.auditLog,
        params.usuarioNome,
        'Restauração de Backup',
        'Dados carregados de arquivo JSON'
      );
      const nextState = await storageRepository.commit(nextRaw);
      return {
        ok: true,
        data: nextState,
        notifications: [{ mensagem: 'Backup importado com sucesso!', tipo: 'success' }],
      };
    } catch {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: 'Arquivo de backup inválido ou corrompido!', tipo: 'error' },
        ],
        errorCode: 'BACKUP_INVALIDO',
      };
    }
  },

  async resetarPadrao(
    usuarioNome: string,
    currentState?: FabricaDatabaseState
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/sistema/reset', 'POST', currentState || getDefaultState());
    }

    const defaults = await storageRepository.reset();
    const withAudit: FabricaDatabaseState = {
      ...defaults,
      auditLog: appendAuditEntry(
        defaults.auditLog,
        usuarioNome,
        'Reset de Dados',
        'Padrões de fábrica restabelecidos'
      ),
    };
    const nextState = await storageRepository.commit(withAudit);
    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: 'Dados restaurados para os valores padrão de fábrica!',
          tipo: 'warning',
        },
      ],
    };
  },

  // Desenhos Técnicos (PDF/PNG/JPEG)
  async anexarDesenho(
    state: FabricaDatabaseState,
    params: {
      produtoId: number;
      opId?: string | null;
      nomeArquivo: string;
      mimeType: DesenhoAnexo['mimeType'];
      tamanhoBytes: number;
      conteudoBase64: string;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const {
      produtoId,
      opId = null,
      nomeArquivo,
      mimeType,
      tamanhoBytes,
      conteudoBase64,
      usuarioNome,
    } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/desenhos', 'POST', state, {
        produtoId,
        opId,
        nomeArquivo,
        mimeType,
        conteudoBase64,
      });
    }

    if (!['application/pdf', 'image/png', 'image/jpeg'].includes(mimeType)) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Formato não permitido. Envie apenas PDF, PNG ou JPEG.', tipo: 'error' }],
        errorCode: 'MIME_NAO_PERMITIDO',
      };
    }

    if (tamanhoBytes <= 0 || tamanhoBytes > 10 * 1024 * 1024) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Arquivo vazio ou excede o limite de 10 MB.', tipo: 'error' }],
        errorCode: 'TAMANHO_EXCEDIDO',
      };
    }

    const prod = state.produtos.find((p) => p.id === produtoId);
    if (!prod) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Produto não encontrado.', tipo: 'error' }],
        errorCode: 'PRODUTO_NAO_ENCONTRADO',
      };
    }

    const cleanDataUrl = conteudoBase64.startsWith('data:')
      ? conteudoBase64
      : `data:${mimeType};base64,${conteudoBase64}`;

    const novoDesenho: DesenhoAnexo = {
      id: Date.now(),
      produtoId,
      opId,
      nomeArquivo,
      mimeType,
      tamanhoBytes,
      enviadoPor: usuarioNome,
      criadoEm: new Date().toISOString(),
      dataUrlOffline: cleanDataUrl,
    };

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Desenho Técnico Anexado',
      `Produto: ${prod.nome} (${prod.numeroDesenho || `ID ${prod.id}`})${opId ? ` | OP: ${opId}` : ''} | Arquivo: ${nomeArquivo}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      desenhos: [novoDesenho, ...state.desenhos],
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Desenho "${nomeArquivo}" anexado com sucesso a ${prod.nome}!`,
          tipo: 'success',
        },
      ],
    };
  },

  async excluirDesenho(
    state: FabricaDatabaseState,
    params: { id: number; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, usuarioNome } = params;
    if (isOnlineServerSession()) {
      return apiClient.mutate(`/desenhos/${id}`, 'DELETE', state);
    }

    const alvo = state.desenhos.find((d) => d.id === id);
    if (!alvo) return { ok: false, data: state, notifications: [] };

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Desenho Técnico Excluído',
      `Arquivo: ${alvo.nomeArquivo} (#${id})`
    );

    const nextState = await storageRepository.commit({
      ...state,
      desenhos: state.desenhos.filter((d) => d.id !== id),
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: `Desenho "${alvo.nomeArquivo}" removido.`, tipo: 'warning' }],
    };
  },

  // Parâmetros Operacionais (Turno, Andon, OEE & Retenção)
  async salvarParametrosSistema(
    state: FabricaDatabaseState,
    params: {
      fimTurno: string;
      comentarioParadaMin: number;
      oeeMetaPadrao?: number;
      retencaoBackupDias?: number;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const fimTurno = String(params.fimTurno || '22:00').trim();
    const comentarioParadaMin = Math.round(Number(params.comentarioParadaMin || 15));
    const oeeMetaPadrao = Math.round(
      Number(params.oeeMetaPadrao ?? state.parametrosSistema?.oeeMetaPadrao ?? 85)
    );
    const retencaoBackupDias = Math.round(
      Number(params.retencaoBackupDias ?? state.parametrosSistema?.retencaoBackupDias ?? 30)
    );

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(fimTurno)) {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: 'Informe o horário de fim de turno no formato HH:MM (ex: 22:00).', tipo: 'warning' },
        ],
        errorCode: 'HORARIO_INVALIDO',
      };
    }

    if (comentarioParadaMin < 1 || comentarioParadaMin > 1440) {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: 'Informe o tempo mínimo de parada entre 1 e 1440 minutos.', tipo: 'warning' },
        ],
        errorCode: 'MINUTOS_INVALIDOS',
      };
    }

    if (oeeMetaPadrao < 1 || oeeMetaPadrao > 100) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Meta de OEE deve estar entre 1 e 100%.', tipo: 'warning' }],
        errorCode: 'OEE_META_INVALIDA',
      };
    }

    if (retencaoBackupDias < 1 || retencaoBackupDias > 365) {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: 'Retenção de backups deve estar entre 1 e 365 dias.', tipo: 'warning' },
        ],
        errorCode: 'RETENCAO_INVALIDA',
      };
    }

    if (isOnlineServerSession()) {
      return apiClient.mutate('/sistema/parametros', 'PUT', state, {
        fimTurno,
        comentarioParadaMin,
        oeeMetaPadrao,
        retencaoBackupDias,
      });
    }

    const nextAudit = appendAuditEntry(
      state.auditLog,
      params.usuarioNome,
      'Parâmetros Operacionais Atualizados',
      `Fim de Turno: ${fimTurno} | Parada >= ${comentarioParadaMin} min | Meta OEE: ${oeeMetaPadrao}% | Retenção Backup: ${retencaoBackupDias}d`
    );

    const nextState = await storageRepository.commit({
      ...state,
      parametrosSistema: {
        fimTurno,
        comentarioParadaMin,
        oeeMetaPadrao,
        retencaoBackupDias,
      },
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Parâmetros atualizados: Fim de Turno ${fimTurno} | Meta OEE ${oeeMetaPadrao}% | Retenção ${retencaoBackupDias}d.`,
          tipo: 'success',
        },
      ],
    };
  },
};
