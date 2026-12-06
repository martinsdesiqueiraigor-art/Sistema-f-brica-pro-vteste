import React, { useRef, useState } from 'react';
import { Plus, Edit3, Trash2, ArrowRight, FileText, Upload, Eye, AlertCircle } from 'lucide-react';
import { DesenhoAnexo, Produto, UsuarioApp } from '../types';
import { formatarDesenho } from '../domain';
import { DesenhoViewerModal } from './modals/DesenhoViewerModal';

interface Props {
  produtos: Produto[];
  desenhos: DesenhoAnexo[];
  usuarioRole?: UsuarioApp['role'];
  onAbrirNovoProduto: () => void;
  onEditarProduto: (produto: Produto) => void;
  onExcluirProduto: (id: number) => void;
  onCriarOpDoProduto: (produtoNome: string) => void;
  onCriarRoteiroDoProduto?: (produtoId: number, produtoNome: string) => void;
  onAnexarDesenho: (params: {
    produtoId: number;
    opId?: string | null;
    nomeArquivo: string;
    mimeType: DesenhoAnexo['mimeType'];
    tamanhoBytes: number;
    conteudoBase64: string;
  }) => Promise<boolean> | void;
  onExcluirDesenho: (id: number) => void;
}

const MAX_DESENHO_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set<DesenhoAnexo['mimeType']>([
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

export const ProdutosView: React.FC<Props> = ({
  produtos,
  desenhos,
  usuarioRole = 'admin',
  onAbrirNovoProduto,
  onEditarProduto,
  onExcluirProduto,
  onCriarOpDoProduto,
  onAnexarDesenho,
  onExcluirDesenho,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadProdutoId, setUploadProdutoId] = useState<number | null>(null);
  const [erroUpload, setErroUpload] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [desenhoParaVer, setDesenhoParaVer] = useState<{
    desenho: DesenhoAnexo;
    produtoNome: string;
    numeroDesenho?: string;
  } | null>(null);

  const podeGerenciarDesenhos = usuarioRole === 'admin' || usuarioRole === 'engenheiro';

  const iniciarUploadParaProduto = (produtoId: number) => {
    setErroUpload(null);
    setUploadProdutoId(produtoId);
    fileInputRef.current?.click();
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetProdutoId = uploadProdutoId;
    e.target.value = '';
    if (!file || targetProdutoId === null) return;

    if (!ALLOWED_MIME_TYPES.has(file.type as DesenhoAnexo['mimeType'])) {
      setErroUpload(`Formato inválido (${file.type || 'desconhecido'}). Envie apenas PDF, PNG ou JPEG.`);
      return;
    }

    if (file.size > MAX_DESENHO_BYTES) {
      setErroUpload(`O arquivo "${file.name}" excede o limite de 10 MB.`);
      return;
    }

    setErroUpload(null);
    setUploading(true);

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.includes(',') ? result.split(',')[1] : '';
        if (!base64) {
          setErroUpload('Não foi possível ler o conteúdo do arquivo selecionado.');
          return;
        }
        await onAnexarDesenho({
          produtoId: targetProdutoId,
          nomeArquivo: file.name,
          mimeType: file.type as DesenhoAnexo['mimeType'],
          tamanhoBytes: file.size,
          conteudoBase64: base64,
        });
      } finally {
        setUploading(false);
        setUploadProdutoId(null);
      }
    };
    reader.onerror = () => {
      setErroUpload('Falha ao ler arquivo selecionado.');
      setUploading(false);
      setUploadProdutoId(null);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            Catálogo de Produtos & Desenhos Técnicos
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Cadastro de itens, matérias-primas, semiacabados e anexos de engenharia (PDF / PNG / JPEG)
          </p>
        </div>

        <button
          id="btnNovoProdutoHeader"
          type="button"
          onClick={onAbrirNovoProduto}
          className="px-4 py-2 bg-slate-800 dark:bg-amber-600 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>+ Novo Produto</span>
        </button>
      </div>

      {erroUpload && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{erroUpload}</span>
          </div>
          <button
            type="button"
            onClick={() => setErroUpload(null)}
            className="text-xs font-bold underline cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Grid de Produtos */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {produtos.length === 0 ? (
          <div className="col-span-full p-12 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 text-sm">
            Nenhum produto cadastrado no catálogo.
            <div className="mt-3">
              <button
                type="button"
                onClick={onAbrirNovoProduto}
                className="px-4 py-2 bg-amber-600 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                Cadastrar Primeiro Produto
              </button>
            </div>
          </div>
        ) : (
          produtos.map((p) => {
            const specLinhas = p.spec ? p.spec.split('\n').filter((s) => s.trim()) : [];
            const desenhosProduto = desenhos.filter((d) => d.produtoId === p.id);

            return (
              <div
                key={p.id}
                id={`cardProduto-${p.id}`}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs hover:shadow-md transition-all flex flex-col justify-between space-y-3"
              >
                <div>
                  {/* Topo do Card */}
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                                            <div className="min-w-0">
                        <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 leading-snug truncate">
                          {p.nome}
                        </h3>
                        <span className="text-[10px] font-mono text-slate-400">
                          Cód: <strong className="text-slate-600 dark:text-slate-300">{p.codigo || 'N/A'}</strong>
                          {p.numeroDesenho ? ` · ${formatarDesenho(p.numeroDesenho, p.revisaoDesenho)}` : ''}
                          {' · '}
                          <span className={p.tipoItem === 'semiacabado' ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}>
                            {p.tipoItem === 'semiacabado'
                              ? 'Semiacabado (OP Filha)'
                              : p.tipoItem === 'insumo'
                              ? 'Insumo'
                              : p.tipoItem === 'materia_prima'
                              ? 'Matéria-Prima'
                              : 'Produto Acabado'}
                          </span>
                        </span>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 shrink-0">
                      Ativo
                    </span>
                  </div>

                  {/* Grid de Especificações */}
                  <div className="pt-3">
                    {specLinhas.length > 0 ? (
                      <div className="grid grid-cols-2 gap-1.5 text-xs">
                        {specLinhas.map((linha, idx) => {
                          const parts = linha.split(':');
                          if (parts.length >= 2) {
                            const chave = parts[0].trim();
                            const valor = parts.slice(1).join(':').trim();
                            return (
                              <div
                                key={idx}
                                className="p-2 rounded-md bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800/80"
                              >
                                <span className="text-[10px] uppercase text-slate-400 font-semibold block leading-tight">
                                  {chave}
                                </span>
                                <strong className="text-slate-800 dark:text-slate-200 text-xs truncate block font-mono">
                                  {valor}
                                </strong>
                              </div>
                            );
                          }
                          return (
                            <div
                              key={idx}
                              className="col-span-2 p-2 rounded-md bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-600 dark:text-slate-300"
                            >
                              {linha}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="p-2.5 rounded-md bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-400 italic">
                        Sem especificações cadastradas.
                      </div>
                    )}
                  </div>

                  {/* Desenhos Técnicos Anexados */}
                  <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-amber-500" />
                        <span>Desenhos Anexos ({desenhosProduto.length})</span>
                      </span>

                      {podeGerenciarDesenhos && (
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => iniciarUploadParaProduto(p.id)}
                          className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Upload className="w-3 h-3 text-amber-500" />
                          <span>Anexar PDF/Img</span>
                        </button>
                      )}
                    </div>

                    {desenhosProduto.length > 0 ? (
                      <div className="space-y-1.5">
                        {desenhosProduto.map((d) => (
                          <div
                            key={d.id}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-800 dark:text-slate-200 truncate" title={d.nomeArquivo}>
                                {d.nomeArquivo}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {d.mimeType === 'application/pdf' ? 'PDF' : 'IMAGEM'} · {Math.max(1, Math.round(d.tamanhoBytes / 1024))} KB
                                {d.opId ? ` · OP ${d.opId}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setDesenhoParaVer({
                                    desenho: d,
                                    produtoNome: p.nome,
                                    numeroDesenho: formatarDesenho(p.numeroDesenho, p.revisaoDesenho),
                                  })
                                }
                                className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Ver</span>
                              </button>
                              {podeGerenciarDesenhos && (
                                <button
                                  type="button"
                                  onClick={() => onExcluirDesenho(d.id)}
                                  title="Excluir desenho anexo"
                                  className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 italic">
                        Nenhum desenho técnico anexado.
                      </p>
                    )}
                  </div>
                </div>

                {/* Botões do Card */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => onCriarOpDoProduto(p.nome)}
                    className="w-full py-1.5 px-3 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>+ Criar Nova Ordem (OP)</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  <div className="flex items-center justify-end gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onEditarProduto(p)}
                      className="px-2.5 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md font-medium flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onExcluirProduto(p.id)}
                      className="px-2.5 py-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md font-medium flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <DesenhoViewerModal
        isOpen={desenhoParaVer !== null}
        onClose={() => setDesenhoParaVer(null)}
        desenho={desenhoParaVer?.desenho || null}
        produtoNome={desenhoParaVer?.produtoNome}
        numeroDesenho={desenhoParaVer?.numeroDesenho}
      />
    </div>
  );
};
