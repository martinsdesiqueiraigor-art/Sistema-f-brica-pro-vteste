import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR.parent / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "fabrica_pro.db"
SCHEMA_PATH = BASE_DIR / "schema.sql"


def round3(n: float) -> float:
    return round(float(n) * 1000.0) / 1000.0


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


@contextmanager
def db_transaction(write: bool = False) -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        if write:
            conn.execute("BEGIN IMMEDIATE;")
        yield conn
        if write:
            conn.execute("COMMIT;")
    except Exception:
        if write:
            try:
                conn.execute("ROLLBACK;")
            except sqlite3.Error:
                pass
        raise
    finally:
        conn.close()


def init_db_and_seed() -> None:
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with db_transaction(write=True) as conn:
        conn.executescript(schema_sql)
        count_prod = conn.execute("SELECT COUNT(*) FROM produtos").fetchone()[0]
        if count_prod == 0:
            seed_initial_data(conn)


def seed_initial_data(conn: sqlite3.Connection) -> None:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    delivery_5d = (datetime.now(timezone.utc) + timedelta(days=5)).strftime("%Y-%m-%d")
    delivery_4d = (datetime.now(timezone.utc) + timedelta(days=4)).strftime("%Y-%m-%d")

    operadores = [
        ("1024", "Carlos Silva", "Turno A", 1),
        ("1025", "Maria Santos", "Turno A", 1),
        ("1026", "João Pereira", "Turno B", 1),
        ("1027", "Alexandre Souza", "Turno B", 1),
        ("1028", "Mariana Costa", "Turno C", 1),
    ]
    conn.executemany(
        "INSERT OR IGNORE INTO operadores_mes (matricula, nome, turno, ativo) VALUES (?, ?, ?, ?)",
        operadores,
    )

    produtos = [
        (
            1,
            "Cilindro Hidráulico CH-100",
            "CH-100",
            "DES-100",
            "Cilindros Hidráulicos",
            'Camisa: Tubo Ø120mm x 850mm\nHaste: Barra Cromada Ø50mm x 920mm\nÊmbolo: Barra SAE 1045 Ø100mm x 85mm\nPressão Trabalho: 250 bar',
            1,
        ),
        (
            2,
            "Eixo Haste Especial Ø50mm",
            "EH-050",
            "DES-050",
            "Componentes",
            'Material: Barra Cromada SAE 1045 Ø50mm\nComprimento de Corte: 1200mm\nTolerância Retífica: h7 (±0,01mm)',
            1,
        ),
        (
            3,
            "Bloco Hidráulico 4 Vias",
            "BH-400",
            "DES-400",
            "Hidráulica",
            'Material: Tarugo Aço Nodular GGG40 150x150mm\nComprimento de Corte: 205mm\nPressão Máxima: 350 bar\nPórticos: 4x SAE 3/4" JIC',
            1,
        ),
    ]
    conn.executemany(
        "INSERT INTO produtos (id, nome, codigo, numero_desenho, categoria, spec, ativo) VALUES (?, ?, ?, ?, ?, ?, ?)",
        produtos,
    )

    centros = [
        (1, "SR-01", "Serra Fita (Corte)", 60, 95, "Carlos Silva", "ativo", "Ativa"),
        (2, "CNC-01", "Centro de Usinagem / Torno CNC", 45, 94, "Alexandre Souza", "ativo", "Ativa"),
        (3, "RET-01", "Retífica Cilíndrica", 30, 92, "João Pereira", "ativo", "Ativa"),
        (4, "SOL-01", "Solda MIG / Robotizada", 35, 96, "Mariana Costa", "ativo", "Ativa"),
        (5, "MON-01", "Bancada de Montagem", 25, 93, "Maria Santos", "ativo", "Ativa"),
        (6, "TST-01", "Banco de Testes Hidráulicos", 20, 98, "Mariana Costa", "ativo", "Ativa"),
    ]
    conn.executemany(
        "INSERT INTO centros_trabalho (id, codigo, nome, capacidade, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        centros,
    )

    materiais = [
        (1, "Tubo Mecânico Seamless ST52 Ø120mm", "Matéria-prima", 30, 12, "Rua A - Rack 01", "metros", 8.55, 6),
        (2, "Barra Cromada Aço SAE 1045 Ø50mm", "Matéria-prima", 24, 10, "Rua A - Rack 02", "metros", 9.25, 6),
        (3, "Barra Redonda Aço SAE 1045 Ø100mm", "Matéria-prima", 12, 4, "Rua A - Rack 03", "metros", 0.9, 6),
        (4, "Tarugo Aço Nodular GGG40 150x150mm", "Matéria-prima", 9, 3, "Rua B - Pátio Pesado", "metros", 1.05, 3),
        (5, "Kit Vedação Poliuretano Ø100mm", "Insumos", 35, 10, "Almoxarifado B1", "jogos", 15, None),
        (6, "Óleo Hidráulico ISO VG 68", "Insumos", 180, 60, "Depósito Químicos", "litros", 25, None),
        (7, "Vareta / Arame Solda ER70S-6 1.2mm", "Insumos", 40, 10, "Almoxarifado Solda", "kg", 3.5, None),
        (8, "Olhal Forjado com Rótula Ø50mm", "Componentes", 28, 10, "Almoxarifado B3", "un", 10, None),
        (9, 'Pórtico / Niple SAE 3/4" JIC', "Componentes", 60, 20, "Almoxarifado B4", "un", 20, None),
        (10, "Cilindro Hidráulico CH-100 (Acabado)", "Produtos Acabados", 4, 2, "Expedição Setor C", "peças", 0, None),
    ]
    conn.executemany(
        "INSERT INTO materiais_estoque (id, nome, categoria, quantidade, minimo, localizacao, unidade, reservado, comprimento_barra_padrao) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        materiais,
    )

    boms_meta = [
        (
            1,
            "Cilindro Hidráulico CH-100",
            1,
            json.dumps([
                "Camisa (Tubo Mecânico Seamless ST52 Ø120mm - 850mm)",
                "Haste (Barra Cromada Aço SAE 1045 Ø50mm - 920mm)",
                "Êmbolo (Barra Redonda Aço SAE 1045 Ø100mm - 85mm)",
                "Kit Vedação Poliuretano Ø100mm",
                "Óleo Hidráulico ISO VG 68",
                "Vareta / Arame Solda ER70S-6 1.2mm",
                "Olhal Forjado com Rótula Ø50mm",
            ]),
        ),
        (
            2,
            "Eixo Haste Especial Ø50mm",
            2,
            json.dumps([
                "Haste Especial (Barra Cromada Aço SAE 1045 Ø50mm - 1200mm)",
                "Vareta / Arame Solda ER70S-6 1.2mm",
            ]),
        ),
        (
            3,
            "Bloco Hidráulico 4 Vias",
            3,
            json.dumps([
                "Corpo do Bloco (Tarugo Aço Nodular GGG40 150x150mm - 205mm)",
                "Kit Vedação Poliuretano Ø100mm",
                'Pórtico / Niple SAE 3/4" JIC',
            ]),
        ),
    ]
    conn.executemany(
        "INSERT INTO boms (id, nome, produto_id, componentes_json) VALUES (?, ?, ?, ?)",
        boms_meta,
    )

    bom_itens = [
        (1, 1, "Tubo Mecânico Seamless ST52 Ø120mm", "linear_metros", "Camisa", 850, 5, 1, 0.855, "metros"),
        (1, 2, "Barra Cromada Aço SAE 1045 Ø50mm", "linear_metros", "Haste", 920, 5, 1, 0.925, "metros"),
        (1, 3, "Barra Redonda Aço SAE 1045 Ø100mm", "linear_metros", "Êmbolo / Pistão", 85, 5, 1, 0.09, "metros"),
        (1, 5, "Kit Vedação Poliuretano Ø100mm", "unitario", None, None, 0, 1, 1, "jogos"),
        (1, 6, "Óleo Hidráulico ISO VG 68", "unitario", None, None, 0, 1, 2.5, "litros"),
        (1, 7, "Vareta / Arame Solda ER70S-6 1.2mm", "unitario", None, None, 0, 1, 0.35, "kg"),
        (1, 8, "Olhal Forjado com Rótula Ø50mm", "unitario", None, None, 0, 1, 1, "un"),
        (2, 2, "Barra Cromada Aço SAE 1045 Ø50mm", "linear_metros", "Haste Especial", 1200, 5, 1, 1.205, "metros"),
        (2, 7, "Vareta / Arame Solda ER70S-6 1.2mm", "unitario", None, None, 0, 1, 0.15, "kg"),
        (3, 4, "Tarugo Aço Nodular GGG40 150x150mm", "linear_metros", "Corpo do Bloco", 205, 5, 1, 0.21, "metros"),
        (3, 5, "Kit Vedação Poliuretano Ø100mm", "unitario", None, None, 0, 1, 1, "jogos"),
        (3, 9, 'Pórtico / Niple SAE 3/4" JIC', "unitario", None, None, 0, 1, 4, "un"),
    ]
    conn.executemany(
        "INSERT INTO bom_itens (bom_id, material_id, material_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        bom_itens,
    )

    conn.executemany(
        "INSERT INTO roteiros (id, produto_id, produto_nome, numero_desenho) VALUES (?, ?, ?, ?)",
        [
            (1, 1, "Cilindro Hidráulico CH-100", "DES-100"),
            (2, 2, "Eixo Haste Especial Ø50mm", "DES-050"),
            (3, 3, "Bloco Hidráulico 4 Vias", "DES-400"),
        ],
    )
    conn.executemany(
        "INSERT INTO roteiro_componentes (id, roteiro_id, nome, ordem) VALUES (?, ?, ?, ?)",
        [
            (1, 1, "Corte & Preparação", 1),
            (2, 1, "Usinagem CNC", 2),
            (3, 1, "Soldagem", 3),
            (4, 1, "Montagem & Teste", 4),
            (5, 2, "Fabricação Eixo", 1),
            (6, 3, "Usinagem Bloco", 1),
        ],
    )
    conn.executemany(
        "INSERT INTO roteiro_operacoes (id, componente_id, titulo, descricao, centro, codigo_maquina_padrao, tempo, concluida, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
        [
            (1, 1, "Corte de Camisa (850mm), Haste (920mm) e Êmbolo (85mm)", "Corte na serra fita com +5mm de sobremetal por peça", "Serra Fita (Corte)", "SR-01", 18, 1),
            (2, 2, "Torneamento e Mandrilamento Interno", "Mandrilamento da camisa e canais de vedação no êmbolo", "Centro de Usinagem / Torno CNC", "CNC-01", 35, 1),
            (3, 3, "Solda do Fundo e Olhal na Haste", "Solda MIG ER70S-6 1.2mm com inspeção visual", "Solda MIG / Robotizada", "SOL-01", 20, 1),
            (4, 4, "Montagem Hidráulica e Teste 250 bar", "Aplicação dos kits de vedação, óleo ISO VG 68 e teste de estanqueidade", "Banco de Testes Hidráulicos", "TST-01", 25, 1),
            (5, 5, "Corte Barra Cromada Ø50mm (1200mm)", "Corte na serra fita com +5mm de sobremetal", "Serra Fita (Corte)", "SR-01", 10, 1),
            (6, 5, "Torneamento de Pontas e Roscas", "Usinagem de rosca M30x1.5", "Centro de Usinagem / Torno CNC", "CNC-01", 22, 2),
            (7, 5, "Retífica Cilíndrica de Acabamento", "Acabamento Ra 0.2µm", "Retífica Cilíndrica", "RET-01", 18, 3),
            (8, 6, "Corte Tarugo GGG40 (205mm)", "Corte de bloco bruto com +5mm de faceamento", "Serra Fita (Corte)", "SR-01", 12, 1),
            (9, 6, "Furação Profunda e Pórticos SAE", "Centro de usinagem CNC 4 vias", "Centro de Usinagem / Torno CNC", "CNC-01", 40, 2),
            (10, 6, "Montagem de Pórticos e Teste 350 bar", "Instalação dos 4 niples SAE e teste de pressão", "Banco de Testes Hidráulicos", "TST-01", 20, 3),
        ],
    )

    conn.executemany(
        "INSERT INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, etapa_atual, status_estoque) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                "OP-001",
                "Cilindro Hidráulico CH-100",
                1,
                "DES-100",
                "CH-100",
                10,
                today,
                delivery_5d,
                "planejado",
                0,
                "Carlos Silva",
                "alta",
                "Lote teste pronto para iniciar corte na Etapa 10 e testar baixa automática em metros.",
                "Etapa 10 - Corte & Preparação: Corte de Camisa (850mm), Haste (920mm) e Êmbolo (85mm)",
                "Liberado",
            ),
            (
                "OP-002",
                "Bloco Hidráulico 4 Vias",
                3,
                "DES-400",
                "BH-400",
                5,
                today,
                delivery_4d,
                "planejado",
                0,
                "Alexandre Souza",
                "media",
                "Lote para teste de consumo de tarugo em metros e componentes unitários.",
                "Etapa 10 - Usinagem Bloco: Corte Tarugo GGG40 (205mm)",
                "Liberado",
            ),
        ],
    )

    conn.executemany(
        "INSERT INTO op_etapas (op_id, numero_etapa, descricao_etapa, codigo_maquina_padrao, tempo_ciclo_minutos, saldo_residual, status_execucao) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            ("OP-001", 10, "Corte & Preparação: Corte de Camisa (850mm), Haste (920mm) e Êmbolo (85mm)", "SR-01", 18, 10, "Pendente"),
            ("OP-001", 20, "Usinagem CNC: Torneamento e Mandrilamento Interno", "CNC-01", 35, 10, "Pendente"),
            ("OP-001", 30, "Soldagem: Solda do Fundo e Olhal na Haste", "SOL-01", 20, 10, "Pendente"),
            ("OP-001", 40, "Montagem & Teste: Montagem Hidráulica e Teste 250 bar", "TST-01", 25, 10, "Pendente"),
            ("OP-002", 10, "Usinagem Bloco: Corte Tarugo GGG40 (205mm)", "SR-01", 12, 5, "Pendente"),
            ("OP-002", 20, "Usinagem Bloco: Furação Profunda e Pórticos SAE", "CNC-01", 40, 5, "Pendente"),
            ("OP-002", 30, "Usinagem Bloco: Montagem de Pórticos e Teste 350 bar", "TST-01", 20, 5, "Pendente"),
        ],
    )

    conn.executemany(
        "INSERT INTO op_reservas_material (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            ("OP-001", 1, "Tubo Mecânico Seamless ST52 Ø120mm", 8.55, 8.55, "metros", 1, 0, "Camisa: 1x 850mm (+5mm corte) = 0,855 m/un"),
            ("OP-001", 2, "Barra Cromada Aço SAE 1045 Ø50mm", 9.25, 9.25, "metros", 1, 0, "Haste: 1x 920mm (+5mm corte) = 0,925 m/un"),
            ("OP-001", 3, "Barra Redonda Aço SAE 1045 Ø100mm", 0.9, 0.9, "metros", 1, 0, "Êmbolo / Pistão: 1x 85mm (+5mm corte) = 0,09 m/un"),
            ("OP-001", 5, "Kit Vedação Poliuretano Ø100mm", 10, 10, "jogos", 1, 0, "1 jogos/un"),
            ("OP-001", 6, "Óleo Hidráulico ISO VG 68", 25, 25, "litros", 1, 0, "2,5 litros/un"),
            ("OP-001", 7, "Vareta / Arame Solda ER70S-6 1.2mm", 3.5, 3.5, "kg", 1, 0, "0,35 kg/un"),
            ("OP-001", 8, "Olhal Forjado com Rótula Ø50mm", 10, 10, "un", 1, 0, "1 un/un"),
            ("OP-002", 4, "Tarugo Aço Nodular GGG40 150x150mm", 1.05, 1.05, "metros", 1, 0, "Corpo do Bloco: 1x 205mm (+5mm corte) = 0,21 m/un"),
            ("OP-002", 5, "Kit Vedação Poliuretano Ø100mm", 5, 5, "jogos", 1, 0, "1 jogos/un"),
            ("OP-002", 9, 'Pórtico / Niple SAE 3/4" JIC', 20, 20, "un", 1, 0, "4 un/un"),
        ],
    )

    conn.executemany(
        "INSERT INTO ordens_servico (id, cliente, produto, produto_id, quantidade, data, valor, status, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            ("OS-001", "Hidráulica Industrial Sul", "Cilindro Hidráulico CH-100", 1, 10, today, 32500, "planejado", "Fornecimento vinculado à OP-001"),
            ("OS-002", "Agro Máquinas Ltda", "Bloco Hidráulico 4 Vias", 3, 5, today, 9800, "planejado", "Fornecimento vinculado à OP-002"),
        ],
    )

    conn.execute(
        "INSERT INTO inspecoes_qualidade (id, produto, num_op, tipo, resultado, observacoes, data, inspetor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            1,
            "OP-001 - Cilindro Hidráulico CH-100",
            "OP-001",
            "Dimensional",
            "pendente",
            "Aguardando conclusão da Etapa 10 e Etapa 20 para medição de camisa e haste.",
            today,
            "Carlos Silva",
        ),
    )

    conn.execute(
        "INSERT INTO logs_auditoria (usuario, acao, detalhes, data) VALUES (?, ?, ?, ?)",
        (
            "Administrador PCP",
            "Base SQLite On-Premise Inicializada",
            "Banco relacional inicializado com produtos, roteiros, BoM (mm -> m) e insumos.",
            utc_now_iso(),
        ),
    )


def build_full_snapshot(conn: sqlite3.Connection) -> Dict[str, Any]:
    produtos = [
        {
            "id": r["id"],
            "nome": r["nome"],
            "codigo": r["codigo"],
            "numeroDesenho": r["numero_desenho"],
            "categoria": r["categoria"],
            "spec": r["spec"],
            "ativo": bool(r["ativo"]),
        }
        for r in conn.execute("SELECT * FROM produtos ORDER BY id").fetchall()
    ]

    centros = [
        {
            "id": r["id"],
            "codigo": r["codigo"],
            "nome": r["nome"],
            "capacidade": r["capacidade"],
            "eficiencia": r["eficiencia"],
            "operador": r["operador_padrao"],
            "status": r["status"],
            "statusOperacional": r["status_operacional"],
        }
        for r in conn.execute("SELECT * FROM centros_trabalho ORDER BY id").fetchall()
    ]

    materiais = [
        {
            "id": r["id"],
            "nome": r["nome"],
            "categoria": r["categoria"],
            "quantidade": round3(r["quantidade"]),
            "minimo": round3(r["minimo"]),
            "localizacao": r["localizacao"],
            "unidade": r["unidade"],
            "reservado": round3(r["reservado"]),
            "comprimentoBarraPadrao": r["comprimento_barra_padrao"],
        }
        for r in conn.execute("SELECT * FROM materiais_estoque ORDER BY id").fetchall()
    ]

    boms: List[Dict[str, Any]] = []
    for br in conn.execute("SELECT * FROM boms ORDER BY id").fetchall():
        itens_rows = conn.execute(
            "SELECT * FROM bom_itens WHERE bom_id = ? ORDER BY id", (br["id"],)
        ).fetchall()
        boms.append(
            {
                "id": br["id"],
                "nome": br["nome"],
                "produtoId": br["produto_id"],
                "componentes": json.loads(br["componentes_json"] or "[]"),
                "itens": [
                    {
                        "materialId": ir["material_id"],
                        "materialNome": ir["material_nome"],
                        "tipoConsumo": ir["tipo_consumo"],
                        "nomePeca": ir["nome_peca"],
                        "medidaMm": ir["medida_mm"],
                        "perdaCorteMm": ir["perda_corte_mm"],
                        "qtdPecasPorProduto": ir["qtd_pecas_por_produto"],
                        "quantidadePorUnidade": round3(ir["quantidade_por_unidade"]),
                        "unidade": ir["unidade"],
                    }
                    for ir in itens_rows
                ],
            }
        )

    roteiros: List[Dict[str, Any]] = []
    for rr in conn.execute("SELECT * FROM roteiros ORDER BY id").fetchall():
        comps = []
        for cr in conn.execute(
            "SELECT * FROM roteiro_componentes WHERE roteiro_id = ? ORDER BY ordem, id",
            (rr["id"],),
        ).fetchall():
            ops = [
                {
                    "id": opr["id"],
                    "titulo": opr["titulo"],
                    "descricao": opr["descricao"],
                    "centro": opr["centro"],
                    "codigoMaquinaPadrao": opr["codigo_maquina_padrao"],
                    "tempo": opr["tempo"],
                    "concluida": bool(opr["concluida"]),
                }
                for opr in conn.execute(
                    "SELECT * FROM roteiro_operacoes WHERE componente_id = ? ORDER BY ordem, id",
                    (cr["id"],),
                ).fetchall()
            ]
            comps.append({"id": cr["id"], "nome": cr["nome"], "operacoes": ops})
        roteiros.append(
            {
                "id": rr["id"],
                "produtoId": rr["produto_id"],
                "produtoNome": rr["produto_nome"],
                "numeroDesenho": rr["numero_desenho"],
                "componentes": comps,
            }
        )

    ordens: List[Dict[str, Any]] = []
    for op in conn.execute("SELECT * FROM ordens_producao ORDER BY rowid DESC").fetchall():
        etapas = [
            {
                "id": er["id"],
                "numeroEtapa": er["numero_etapa"],
                "descricaoEtapa": er["descricao_etapa"],
                "codigoMaquinaPadrao": er["codigo_maquina_padrao"],
                "tempoCicloMinutos": er["tempo_ciclo_minutos"],
                "saldoResidual": er["saldo_residual"],
                "statusExecucao": er["status_execucao"],
            }
            for er in conn.execute(
                "SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa",
                (op["id"],),
            ).fetchall()
        ]
        reservas = [
            {
                "materialId": res["material_id"],
                "materialNome": res["material_nome"],
                "quantidadeNecessaria": round3(res["quantidade_necessaria"]),
                "quantidadeReservada": round3(res["quantidade_reservada"]),
                "unidade": res["unidade"],
                "atendido": bool(res["atendido"]),
                "faltante": round3(res["faltante"]),
                "detalheCalculo": res["detalhe_calculo"],
            }
            for res in conn.execute(
                "SELECT * FROM op_reservas_material WHERE op_id = ? ORDER BY id",
                (op["id"],),
            ).fetchall()
        ]
        ordens.append(
            {
                "id": op["id"],
                "produto": op["produto"],
                "produtoId": op["produto_id"],
                "numeroDesenho": op["numero_desenho"],
                "serie": op["serie"],
                "quantidade": op["quantidade"],
                "dataInicio": op["data_inicio"],
                "previsaoEntrega": op["previsao_entrega"],
                "status": op["status"],
                "progresso": op["progresso"],
                "operador": op["operador"],
                "prioridade": op["prioridade"],
                "observacoes": op["observacoes"],
                "etapaAtual": op["etapa_atual"],
                "statusEstoque": op["status_estoque"],
                "etapas": etapas,
                "reservasMaterial": reservas,
            }
        )

    ordens_servico = [
        {
            "id": r["id"],
            "cliente": r["cliente"],
            "produto": r["produto"],
            "produtoId": r["produto_id"],
            "quantidade": r["quantidade"],
            "data": r["data"],
            "valor": r["valor"],
            "status": r["status"],
            "observacoes": r["observacoes"],
        }
        for r in conn.execute("SELECT * FROM ordens_servico ORDER BY rowid DESC").fetchall()
    ]

    inspecoes = [
        {
            "id": r["id"],
            "produto": r["produto"],
            "numOp": r["num_op"],
            "tipo": r["tipo"],
            "resultado": r["resultado"],
            "pressaoEnsaioBar": r["pressao_ensaio_bar"],
            "tempoSustentacaoMin": r["tempo_sustentacao_min"],
            "estanqueidade": r["estanqueidade"],
            "observacoes": r["observacoes"],
            "data": r["data"],
            "inspetor": r["inspetor"],
        }
        for r in conn.execute("SELECT * FROM inspecoes_qualidade ORDER BY id DESC").fetchall()
    ]

    operadores = [
        {
            "matricula": r["matricula"],
            "nome": r["nome"],
            "turno": r["turno"],
            "ativo": bool(r["ativo"]),
            "avatar": r["avatar"],
        }
        for r in conn.execute("SELECT * FROM operadores_mes ORDER BY matricula").fetchall()
    ]

    apontamentos = [
        {
            "id": r["id"],
            "numOp": r["op_id"],
            "numeroEtapa": r["numero_etapa"],
            "descricaoEtapa": r["descricao_etapa"],
            "operadorMatricula": r["operador_matricula"],
            "operadorNome": r["operador_nome"],
            "codigoMaquina": r["codigo_maquina"],
            "qtdBoas": r["qtd_boas"],
            "refugo": r["refugo"],
            "motivoRefugo": r["motivo_refugo"],
            "dataHoraInicio": r["data_hora_inicio"],
            "dataHoraFim": r["data_hora_fim"],
            "status": r["status"],
        }
        for r in conn.execute("SELECT * FROM apontamentos_mes ORDER BY id DESC").fetchall()
    ]

    paradas = [
        {
            "id": r["id"],
            "codigoMaquina": r["codigo_maquina"],
            "operadorMatricula": r["operador_matricula"],
            "operadorNome": r["operador_nome"],
            "motivo": r["motivo"],
            "status": r["status"],
            "dataHoraInicio": r["data_hora_inicio"],
            "dataHoraFim": r["data_hora_fim"],
            "observacoes": r["observacoes"],
        }
        for r in conn.execute("SELECT * FROM paradas_maquina ORDER BY id DESC").fetchall()
    ]

    audit_log = [
        {
            "id": r["id"],
            "usuario": r["usuario"],
            "acao": r["acao"],
            "detalhes": r["detalhes"],
            "data": r["data"],
        }
        for r in conn.execute("SELECT * FROM logs_auditoria ORDER BY id DESC LIMIT 200").fetchall()
    ]

    return {
        "produtos": produtos,
        "ordens": ordens,
        "ordensServico": ordens_servico,
        "roteiros": roteiros,
        "boms": boms,
        "centros": centros,
        "inspecoes": inspecoes,
        "materiais": materiais,
        "auditLog": audit_log,
        "operadores": operadores,
        "apontamentos": apontamentos,
        "paradas": paradas,
    }


def append_audit(conn: sqlite3.Connection, usuario: str, acao: str, detalhes: str) -> None:
    conn.execute(
        "INSERT INTO logs_auditoria (usuario, acao, detalhes, data) VALUES (?, ?, ?, ?)",
        (usuario, acao, detalhes, utc_now_iso()),
    )
