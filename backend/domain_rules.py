import sqlite3
from typing import Any, Dict, List, Optional, Tuple

from db import round3, utc_now_iso


def get_limite_maximo_apontamento(
    conn: sqlite3.Connection,
    num_op: str,
    numero_etapa: int,
    exclude_apontamento_id: Optional[int] = None,
) -> Tuple[int, str]:
    op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (num_op,)).fetchone()
    if not op:
        return 0, "OP não encontrada"

    etapas = conn.execute(
        "SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (num_op,)
    ).fetchall()
    idx = next((i for i, e in enumerate(etapas) if e["numero_etapa"] == numero_etapa), -1)

    excl_id = exclude_apontamento_id or -1
    ja_concluido = conn.execute(
        """
        SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0)
        FROM apontamentos_mes
        WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND id != ?
        """,
        (num_op, numero_etapa, excl_id),
    ).fetchone()[0]

    if idx <= 0:
        return max(0, int(op["quantidade"]) - int(ja_concluido)), f"Meta da OP ({op['quantidade']} peças)"

    etapa_anterior = etapas[idx - 1]
    boas_anterior = conn.execute(
        """
        SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0)
        FROM apontamentos_mes
        WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido'
        """,
        (num_op, etapa_anterior["numero_etapa"]),
    ).fetchone()[0]

    if etapa_anterior["status_execucao"] == "Concluída" or int(boas_anterior) > 0:
        maximo = max(0, int(boas_anterior) - int(ja_concluido))
        origem = f"Etapa {etapa_anterior['numero_etapa']} ({int(boas_anterior)} peças boas)"
    else:
        maximo = max(0, int(op["quantidade"]) - int(ja_concluido))
        origem = f"Lote da OP em Fluxo Contínuo ({op['quantidade']} peças)"
    return maximo, origem


def calcular_backflush_apontamento(
    conn: sqlite3.Connection,
    op_row: sqlite3.Row,
    etapa_index: int,
    total_etapas: int,
    qtd_boas: int,
    refugo: int,
) -> List[Dict[str, Any]]:
    reservas = conn.execute(
        "SELECT * FROM op_reservas_material WHERE op_id = ?", (op_row["id"],)
    ).fetchall()
    if not reservas:
        return []

    bom_row = None
    if op_row["produto_id"]:
        bom_row = conn.execute(
            "SELECT * FROM boms WHERE produto_id = ?", (op_row["produto_id"],)
        ).fetchone()
    if not bom_row:
        bom_row = conn.execute(
            "SELECT * FROM boms WHERE LOWER(nome) = LOWER(?)", (op_row["produto"],)
        ).fetchone()

    bom_itens = (
        conn.execute("SELECT * FROM bom_itens WHERE bom_id = ?", (bom_row["id"],)).fetchall()
        if bom_row
        else []
    )
    bom_por_material = {it["material_id"]: it for it in bom_itens if it["material_id"]}

    is_primeira = etapa_index == 0
    is_ultima = etapa_index == total_etapas - 1
    etapa_unica = total_etapas <= 1
    total_processado = qtd_boas + refugo

    baixas: List[Dict[str, Any]] = []
    for res in reservas:
        mat = conn.execute(
            "SELECT * FROM materiais_estoque WHERE id = ?", (res["material_id"],)
        ).fetchone()
        if not mat:
            continue

        deve_baixar = (
            etapa_unica
            or (is_primeira and mat["categoria"] == "Matéria-prima")
            or (is_ultima and mat["categoria"] != "Matéria-prima")
        )
        if not deve_baixar:
            continue

        item_bom = bom_por_material.get(mat["id"])
        fator = float(item_bom["quantidade_por_unidade"]) if item_bom else 1.0
        qtd_consumir = round3(total_processado * fator)
        if qtd_consumir > 0:
            baixas.append(
                {
                    "materialId": mat["id"],
                    "nome": mat["nome"],
                    "qtd": qtd_consumir,
                    "unidade": mat["unidade"] or "un",
                }
            )
    return baixas


def registrar_etapas_roteiro_para_op(
    conn: sqlite3.Connection,
    op_id: str,
    produto_id: Optional[int],
    produto_nome: str,
    quantidade: int,
) -> str:
    roteiro = None
    if produto_id:
        roteiro = conn.execute(
            "SELECT * FROM roteiros WHERE produto_id = ?", (produto_id,)
        ).fetchone()
    if not roteiro:
        roteiro = conn.execute(
            "SELECT * FROM roteiros WHERE LOWER(produto_nome) = LOWER(?)", (produto_nome,)
        ).fetchone()

    etapas_para_inserir: List[Tuple[str, int, str, str, int, int, str]] = []
    if roteiro:
        comps = conn.execute(
            "SELECT * FROM roteiro_componentes WHERE roteiro_id = ? ORDER BY ordem, id",
            (roteiro["id"],),
        ).fetchall()
        numero_etapa = 10
        for comp in comps:
            ops = conn.execute(
                "SELECT * FROM roteiro_operacoes WHERE componente_id = ? ORDER BY ordem, id",
                (comp["id"],),
            ).fetchall()
            for oper in ops:
                etapas_para_inserir.append(
                    (
                        op_id,
                        numero_etapa,
                        f"{comp['nome']}: {oper['titulo']}",
                        oper["codigo_maquina_padrao"] or "CNC-01",
                        int(oper["tempo"] or 20),
                        quantidade,
                        "Pendente",
                    )
                )
                numero_etapa += 10

    if not etapas_para_inserir:
        etapas_para_inserir = [
            (op_id, 10, "Corte e Preparação de Matéria-Prima", "SR-01", 15, quantidade, "Pendente"),
            (op_id, 20, "Torneamento e Mandrilamento de Precisão", "TR-01", 25, quantidade, "Pendente"),
            (op_id, 30, "Usinagem CNC de Canais e Roscas", "CNC-01", 20, quantidade, "Pendente"),
            (op_id, 40, "Montagem Hidráulica e Teste de Estanqueidade", "TST-01", 30, quantidade, "Pendente"),
        ]

    conn.executemany(
        """
        INSERT INTO op_etapas
          (op_id, numero_etapa, descricao_etapa, codigo_maquina_padrao, tempo_ciclo_minutos, saldo_residual, status_execucao)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        etapas_para_inserir,
    )
    return f"Etapa {etapas_para_inserir[0][1]} - {etapas_para_inserir[0][2]}"


def now_date_str() -> str:
    return utc_now_iso()[:10]
