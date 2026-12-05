import sqlite3
from typing import Any, Dict, List, Optional, Tuple

from db import round3, utc_now_iso


def get_liberacao_montagem_status(
    conn: sqlite3.Connection,
    op_row: sqlite3.Row,
) -> Dict[str, Any]:
    tipo_op = op_row["tipo_op"] if "tipo_op" in op_row.keys() else "padrao"
    modo = op_row["modo_liberacao_montagem"] if "modo_liberacao_montagem" in op_row.keys() and op_row["modo_liberacao_montagem"] else "jogo_completo"
    if tipo_op != "pai_montagem":
        return {
            "eh_montagem_pai": False,
            "modo": modo,
            "liberada": True,
            "qtd_jogos_liberados": int(op_row["quantidade"]),
            "total_filhas": 0,
            "filhas_concluidas": 0,
            "motivo_bloqueio": None,
        }

    filhas = conn.execute(
        "SELECT * FROM ordens_producao WHERE op_pai_id = ?", (op_row["id"],)
    ).fetchall()
    if not filhas:
        return {
            "eh_montagem_pai": False,
            "modo": modo,
            "liberada": True,
            "qtd_jogos_liberados": int(op_row["quantidade"]),
            "total_filhas": 0,
            "filhas_concluidas": 0,
            "motivo_bloqueio": None,
        }

    qtd_pai = max(1, int(op_row["quantidade"]))
    jogos_por_filha: List[int] = []
    gargalos: List[str] = []
    filhas_concluidas = 0

    for f in filhas:
        if f["status"] == "concluido":
            filhas_concluidas += 1
        fator = max(0.0001, float(f["quantidade"]) / float(qtd_pai))
        ultima_et = conn.execute(
            "SELECT numero_etapa FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa DESC LIMIT 1",
            (f["id"],),
        ).fetchone()
        boas_fin = 0
        if ultima_et:
            boas_fin = int(
                conn.execute(
                    """
                    SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0)
                    FROM apontamentos_mes
                    WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'
                    """,
                    (f["id"], ultima_et["numero_etapa"]),
                ).fetchone()[0]
            )
        if boas_fin == 0 and f["status"] == "concluido":
            boas_fin = int(f["quantidade"])

        jogos = int(boas_fin // fator)
        jogos_por_filha.append(jogos)
        if jogos == 0:
            gargalos.append(f"{f['id']} ({f['produto']})")

    qtd_jogos = min([int(op_row["quantidade"])] + jogos_por_filha)

    if modo == "estrito_100":
        liberada = filhas_concluidas == len(filhas)
        return {
            "eh_montagem_pai": True,
            "modo": modo,
            "liberada": liberada,
            "qtd_jogos_liberados": int(op_row["quantidade"]) if liberada else 0,
            "total_filhas": len(filhas),
            "filhas_concluidas": filhas_concluidas,
            "motivo_bloqueio": None
            if liberada
            else f"Montagem Final bloqueada (Modo Estrito 100%): {filhas_concluidas}/{len(filhas)} OPs filhas concluídas.",
        }

    liberada = qtd_jogos > 0
    return {
        "eh_montagem_pai": True,
        "modo": modo,
        "liberada": liberada,
        "qtd_jogos_liberados": qtd_jogos,
        "total_filhas": len(filhas),
        "filhas_concluidas": filhas_concluidas,
        "motivo_bloqueio": None
        if liberada
        else f"Aguardando 1º jogo completo das OPs filhas para liberar montagem ({', '.join(gargalos[:3])}).",
    }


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
    ja_concluido = int(
        conn.execute(
            """
            SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0)
            FROM apontamentos_mes
            WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado' AND id != ?
            """,
            (num_op, numero_etapa, excl_id),
        ).fetchone()[0]
    )

    liberacao = get_liberacao_montagem_status(conn, op)

    def aplicar_teto_pai(max_base: int, origem_base: str) -> Tuple[int, str]:
        if not liberacao["eh_montagem_pai"]:
            return max_base, origem_base
        saldo_filhos = max(0, int(liberacao["qtd_jogos_liberados"]) - ja_concluido)
        if saldo_filhos < max_base:
            return (
                saldo_filhos,
                f"Jogos completos concluídos nas OPs filhas ({liberacao['qtd_jogos_liberados']} cj)",
            )
        return max_base, origem_base

    if idx <= 0:
        return aplicar_teto_pai(
            max(0, int(op["quantidade"]) - ja_concluido),
            f"Meta da OP ({op['quantidade']} peças)",
        )

    etapa_anterior = etapas[idx - 1]
    boas_anterior = int(
        conn.execute(
            """
            SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0)
            FROM apontamentos_mes
            WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'
            """,
            (num_op, etapa_anterior["numero_etapa"]),
        ).fetchone()[0]
    )

    if etapa_anterior["status_execucao"] == "Concluída" or boas_anterior > 0:
        max_base = max(0, boas_anterior - ja_concluido)
        origem_base = f"Etapa {etapa_anterior['numero_etapa']} ({boas_anterior} peças boas)"
    else:
        max_base = max(0, int(op["quantidade"]) - ja_concluido)
        origem_base = f"Lote da OP em Fluxo Contínuo ({op['quantidade']} peças)"
    return aplicar_teto_pai(max_base, origem_base)


def calcular_reservas_para_produto_db(
    conn: sqlite3.Connection,
    produto_id: Optional[int],
    produto_nome: str,
    quantidade: int,
) -> Tuple[List[Dict[str, Any]], str, List[sqlite3.Row]]:
    bom_row = None
    if produto_id:
        bom_row = conn.execute(
            "SELECT * FROM boms WHERE produto_id = ? LIMIT 1", (produto_id,)
        ).fetchone()
    if not bom_row and produto_nome:
        bom_row = conn.execute(
            "SELECT * FROM boms WHERE LOWER(nome) = LOWER(?) LIMIT 1", (produto_nome,)
        ).fetchone()

    if not bom_row:
        return [], "Liberado", []

    itens = conn.execute(
        "SELECT * FROM bom_itens WHERE bom_id = ? ORDER BY id", (bom_row["id"],)
    ).fetchall()
    sub_itens = [it for it in itens if it["componente_produto_id"]]
    diretos = [it for it in itens if not it["componente_produto_id"]]

    reservas: List[Dict[str, Any]] = []
    for it in diretos:
        qtd_nec = round3(float(it["quantidade_por_unidade"]) * float(quantidade))
        mat = None
        if it["material_id"]:
            mat = conn.execute(
                "SELECT * FROM materiais_estoque WHERE id = ?", (it["material_id"],)
            ).fetchone()
        if not mat:
            mat = conn.execute(
                "SELECT * FROM materiais_estoque WHERE LOWER(nome) = LOWER(?) LIMIT 1",
                (it["material_nome"],),
            ).fetchone()
        disp = round3(max(0.0, float(mat["quantidade"]) - float(mat["reservado"] or 0))) if mat else 0.0
        atendido = disp >= qtd_nec
        qtd_res = round3(min(qtd_nec, disp))
        faltante = 0.0 if atendido else round3(qtd_nec - disp)
        if it["tipo_consumo"] == "linear_metros" and it["medida_mm"]:
            detalhe = f"{it['nome_peca'] + ': ' if it['nome_peca'] else ''}{it['qtd_pecas_por_produto'] or 1}x {int(it['medida_mm'])}mm (+{int(it['perda_corte_mm'] or 0)}mm corte)"
        else:
            detalhe = f"{float(it['quantidade_por_unidade'])} {it['unidade'] or 'un'}/un"

        reservas.append(
            {
                "materialId": int(it["material_id"] or (mat["id"] if mat else 0)),
                "materialNome": it["material_nome"],
                "quantidadeNecessaria": qtd_nec,
                "quantidadeReservada": qtd_res,
                "unidade": it["unidade"] or (mat["unidade"] if mat else "un") or "un",
                "atendido": atendido,
                "faltante": faltante,
                "detalheCalculo": detalhe,
            }
        )

    status_est = (
        "Liberado"
        if (not reservas or all(r["atendido"] for r in reservas))
        else "Pendente de Matéria-Prima"
    )
    return reservas, status_est, sub_itens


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


_DIAS_SEMANA_PT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]
_PRIORIDADE_RANK = {"urgente": 0, "alta": 1, "media": 2, "baixa": 3}


def _parse_iso_day(value: Optional[str]):
    from datetime import date

    if not value or len(value) < 10:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def calcular_carga_maquinas_aps(
    ordens: List[Dict[str, Any]],
    centros: List[Dict[str, Any]],
    data_base_iso: Optional[str] = None,
    horizonte_dias: int = 14,
    modo: str = "infinita",
    incluir_fins_de_semana: bool = False,
    filtro_maquina: Optional[str] = None,
) -> Dict[str, Any]:
    from datetime import date, timedelta

    today = date.today()
    parsed_base = _parse_iso_day(data_base_iso)
    base_date = parsed_base or today
    safe_base_iso = base_date.isoformat()
    safe_horizonte = max(7, min(60, int(horizonte_dias or 14)))
    max_schedule_days = max(120, safe_horizonte + 60)

    day_meta = []
    for i in range(max_schedule_days):
        d = base_date + timedelta(days=i)
        dow = d.weekday()  # 0=Mon..6=Sun
        is_fds = dow >= 5
        day_meta.append(
            {
                "idx": i,
                "dataIso": d.isoformat(),
                "labelDia": f"{_DIAS_SEMANA_PT[dow]} {d.day:02d}/{d.month:02d}",
                "isFimDeSemana": is_fds,
            }
        )

    def is_working_day(d_idx: int) -> bool:
        if d_idx < 0 or d_idx >= len(day_meta):
            return True
        return incluir_fins_de_semana or not day_meta[d_idx]["isFimDeSemana"]

    def next_working_day(start_idx: int) -> int:
        idx = max(0, start_idx)
        while idx < max_schedule_days - 1 and not is_working_day(idx):
            idx += 1
        return idx

    centros_by_cod = {c["codigo"]: c for c in centros}
    machine_map: Dict[str, Dict[str, Any]] = {}

    def ensure_machine(codigo_raw: Optional[str]) -> Dict[str, Any]:
        cod = (codigo_raw or "CNC-01").strip() or "CNC-01"
        if cod in machine_map:
            return machine_map[cod]
        c = centros_by_cod.get(cod)
        cap_h = max(1.0, float((c or {}).get("capacidadeHorasDia") or 8))
        eff = max(1.0, min(100.0, float((c or {}).get("eficiencia") or 90)))
        disp_dia = round(cap_h * (eff / 100.0), 2)
        st_op = (c or {}).get("statusOperacional") or (
            "Parada"
            if (c or {}).get("status") == "parado"
            else "Manutenção"
            if (c or {}).get("status") == "manutencao"
            else "Ativa"
        )
        bucket = {
            "codigoMaquina": cod,
            "nomeMaquina": (c or {}).get("nome") or f"Posto {cod}",
            "statusOperacional": st_op,
            "capacidadeHorasDia": cap_h,
            "eficiencia": eff,
            "horasDisponiveisDia": disp_dia,
            "usedByDay": {},
            "blocosByDay": {},
            "filaEtapas": [],
        }
        machine_map[cod] = bucket
        return bucket

    for c in centros:
        ensure_machine(c["codigo"])

    open_ops = [o for o in ordens if o.get("status") != "concluido"]

    def op_sort_key(o: Dict[str, Any]):
        return (
            _PRIORIDADE_RANK.get(o.get("prioridade") or "media", 2),
            o.get("previsaoEntrega") or "9999-12-31",
            o.get("dataInicio") or safe_base_iso,
            o.get("id") or "",
        )

    non_parents = sorted([o for o in open_ops if o.get("tipoOp") != "pai_montagem"], key=op_sort_key)
    parents = sorted([o for o in open_ops if o.get("tipoOp") == "pai_montagem"], key=op_sort_key)
    ordered_ops = non_parents + parents

    op_fim_day_idx: Dict[str, int] = {}
    op_first_day_idx: Dict[str, int] = {}
    cronograma_ops: List[Dict[str, Any]] = []

    for op in ordered_ops:
        op_ini_d = _parse_iso_day(op.get("dataInicio"))
        raw_diff = (op_ini_d - base_date).days if op_ini_d else 0
        cursor_idx = next_working_day(max(0, raw_diff))

        bloqueada_por_filhas = False
        if op.get("tipoOp") == "pai_montagem":
            filhas = [f for f in open_ops if f.get("opPaiId") == op["id"]]
            if filhas:
                if op.get("modoLiberacaoMontagem") == "estrito_100":
                    max_f = max([op_fim_day_idx.get(f["id"], cursor_idx) for f in filhas] + [cursor_idx])
                    cursor_idx = next_working_day(max(cursor_idx, max_f))
                    bloqueada_por_filhas = any(int(f.get("progresso") or 0) < 100 for f in filhas)
                else:
                    max_first = max([op_first_day_idx.get(f["id"], cursor_idx) for f in filhas] + [cursor_idx])
                    cursor_idx = next_working_day(max(cursor_idx, max_first))
                    bloqueada_por_filhas = all(int(f.get("progresso") or 0) == 0 for f in filhas)

        raw_etapas = sorted(op.get("etapas") or [], key=lambda e: int(e.get("numeroEtapa") or 0))
        etapas_pend = [
            e
            for e in raw_etapas
            if e.get("statusExecucao") != "Concluída" and int(e.get("saldoResidual") if e.get("saldoResidual") is not None else op["quantidade"]) > 0
        ]
        if not etapas_pend and not raw_etapas:
            etapas_pend = [
                {
                    "numeroEtapa": 10,
                    "descricaoEtapa": op.get("etapaAtual") or "Produção Geral",
                    "codigoMaquinaPadrao": centros[0]["codigo"] if centros else "CNC-01",
                    "tempoCicloMinutos": 20,
                    "saldoResidual": op["quantidade"],
                }
            ]

        etapas_alocadas: List[Dict[str, Any]] = []
        maquinas_set: List[str] = []
        op_start_idx: Optional[int] = None
        op_end_idx = cursor_idx
        horas_restantes_op = 0.0

        for e_idx, et in enumerate(etapas_pend):
            saldo_p = max(0, int(et.get("saldoResidual") if et.get("saldoResidual") is not None else op["quantidade"]))
            ciclo = max(1, int(et.get("tempoCicloMinutos") or 15))
            horas_nec = round((saldo_p * ciclo) / 60.0, 2)
            if horas_nec <= 0:
                continue

            machine = ensure_machine(et.get("codigoMaquinaPadrao"))
            cod_m = machine["codigoMaquina"]
            if cod_m not in maquinas_set:
                maquinas_set.append(cod_m)
            horas_restantes_op = round(horas_restantes_op + horas_nec, 2)

            remaining = horas_nec
            d_idx = next_working_day(cursor_idx)
            stage_start_idx: Optional[int] = None
            stage_end_idx = d_idx
            aloc_por_dia: Dict[str, float] = {}
            daily_limit_inf = max(0.5, machine["horasDisponiveisDia"])

            while remaining > 0.001 and d_idx < max_schedule_days:
                if not is_working_day(d_idx):
                    d_idx += 1
                    continue
                already_used = float(machine["usedByDay"].get(d_idx, 0.0))
                if modo == "finita":
                    free = round(max(0.0, machine["horasDisponiveisDia"] - already_used), 2)
                    if free <= 0.01:
                        d_idx += 1
                        continue
                    alloc = round(min(remaining, free), 2)
                else:
                    alloc = round(min(remaining, daily_limit_inf), 2)

                if alloc <= 0:
                    d_idx += 1
                    continue

                if stage_start_idx is None:
                    stage_start_idx = d_idx
                stage_end_idx = d_idx

                data_iso = day_meta[d_idx]["dataIso"]
                aloc_por_dia[data_iso] = round(aloc_por_dia.get(data_iso, 0.0) + alloc, 2)
                machine["usedByDay"][d_idx] = round(already_used + alloc, 2)

                atrasada_et = bool(op.get("previsaoEntrega") and data_iso > str(op["previsaoEntrega"]))
                machine["blocosByDay"].setdefault(d_idx, []).append(
                    {
                        "opId": op["id"],
                        "produto": op["produto"],
                        "numeroEtapa": int(et["numeroEtapa"]),
                        "descricaoEtapa": et["descricaoEtapa"],
                        "horasAlocadas": alloc,
                        "atrasada": atrasada_et,
                    }
                )
                remaining = round(remaining - alloc, 2)
                if remaining > 0.001:
                    d_idx += 1

            res_start = stage_start_idx if stage_start_idx is not None else cursor_idx
            res_end = stage_end_idx
            if op_start_idx is None:
                op_start_idx = res_start
            op_end_idx = max(op_end_idx, res_end)

            d_ini_prev = day_meta[res_start]["dataIso"]
            d_fim_prev = day_meta[res_end]["dataIso"]
            prev_ent = op.get("previsaoEntrega")
            atraso_et = 0
            if prev_ent:
                p_dt = _parse_iso_day(prev_ent)
                f_dt = _parse_iso_day(d_fim_prev)
                if p_dt and f_dt and f_dt > p_dt:
                    atraso_et = (f_dt - p_dt).days

            bloco = {
                "opId": op["id"],
                "opPaiId": op.get("opPaiId"),
                "tipoOp": op.get("tipoOp") or "padrao",
                "produto": op["produto"],
                "numeroEtapa": int(et["numeroEtapa"]),
                "descricaoEtapa": et["descricaoEtapa"],
                "codigoMaquina": cod_m,
                "prioridade": op.get("prioridade") or "media",
                "statusOp": op["status"],
                "saldoPecas": saldo_p,
                "horasNecessarias": horas_nec,
                "dataInicioPrevista": d_ini_prev,
                "dataFimPrevista": d_fim_prev,
                "previsaoEntrega": prev_ent,
                "atrasoEntregaDias": atraso_et,
                "bloqueadaPorFilhas": bloqueada_por_filhas if e_idx == 0 else False,
                "alocacaoPorDia": aloc_por_dia,
            }
            etapas_alocadas.append(bloco)
            machine["filaEtapas"].append(bloco)
            cursor_idx = res_end

        s_final = op_start_idx if op_start_idx is not None else cursor_idx
        e_final = op_end_idx
        op_fim_day_idx[op["id"]] = e_final
        op_first_day_idx[op["id"]] = s_final

        d_ini_pl = day_meta[s_final]["dataIso"]
        d_fim_pl = day_meta[e_final]["dataIso"]
        prev_ent = op.get("previsaoEntrega")
        atraso_op = 0
        if prev_ent:
            p_dt = _parse_iso_day(prev_ent)
            f_dt = _parse_iso_day(d_fim_pl)
            if p_dt and f_dt and f_dt > p_dt:
                atraso_op = (f_dt - p_dt).days

        cronograma_ops.append(
            {
                "opId": op["id"],
                "opPaiId": op.get("opPaiId"),
                "tipoOp": op.get("tipoOp") or "padrao",
                "produto": op["produto"],
                "prioridade": op.get("prioridade") or "media",
                "quantidade": int(op["quantidade"]),
                "status": op["status"],
                "dataInicioOriginal": op.get("dataInicio") or safe_base_iso,
                "dataInicioPlanejada": d_ini_pl,
                "dataFimPrevista": d_fim_pl,
                "previsaoEntrega": prev_ent,
                "atrasoDias": atraso_op,
                "horasRestantes": round(horas_restantes_op, 2),
                "maquinasEnvolvidas": maquinas_set,
                "etapasAlocadas": etapas_alocadas,
            }
        )

    visible_days = day_meta[:safe_horizonte]
    maquinas_res: List[Dict[str, Any]] = []
    for cod in sorted(machine_map.keys()):
        if filtro_maquina and cod != filtro_maquina:
            continue
        m = machine_map[cod]
        horas_tot_prog = 0.0
        horas_tot_cap = 0.0
        pico = 0
        dias_sob = 0
        dias_list = []

        for dm in visible_days:
            work_day = incluir_fins_de_semana or not dm["isFimDeSemana"]
            cap_d = m["horasDisponiveisDia"] if work_day else 0.0
            alloc_d = round(float(m["usedByDay"].get(dm["idx"], 0.0)), 2)
            ocup = int((alloc_d / cap_d) * 100 + 0.5) if cap_d > 0 else (999 if alloc_d > 0 else 0)
            sobre = alloc_d > cap_d + 0.01
            horas_tot_prog = round(horas_tot_prog + alloc_d, 2)
            horas_tot_cap = round(horas_tot_cap + cap_d, 2)
            if ocup > pico:
                pico = ocup
            if sobre:
                dias_sob += 1
            dias_list.append(
                {
                    "dataIso": dm["dataIso"],
                    "labelDia": dm["labelDia"],
                    "isFimDeSemana": dm["isFimDeSemana"],
                    "horasCapacidade": cap_d,
                    "horasAlocadas": alloc_d,
                    "ocupacaoPercent": ocup,
                    "sobrecarga": sobre,
                    "blocos": m["blocosByDay"].get(dm["idx"], []),
                }
            )

        ocup_media = int((horas_tot_prog / horas_tot_cap) * 100 + 0.5) if horas_tot_cap > 0 else 0
        maquinas_res.append(
            {
                "codigoMaquina": cod,
                "nomeMaquina": m["nomeMaquina"],
                "statusOperacional": m["statusOperacional"],
                "capacidadeHorasDia": m["capacidadeHorasDia"],
                "eficiencia": m["eficiencia"],
                "horasDisponiveisDia": m["horasDisponiveisDia"],
                "horasTotaisProgramadas": horas_tot_prog,
                "horasTotaisCapacidade": horas_tot_cap,
                "ocupacaoMediaPercent": ocup_media,
                "picoOcupacaoPercent": pico,
                "diasSobrecarga": dias_sob,
                "ehGargalo": dias_sob > 0 or pico > 100,
                "filaEtapas": m["filaEtapas"],
                "dias": dias_list,
            }
        )

    filtered_ops = (
        [op for op in cronograma_ops if filtro_maquina in op["maquinasEnvolvidas"]]
        if filtro_maquina
        else cronograma_ops
    )

    return {
        "dataBaseIso": safe_base_iso,
        "horizonteDias": safe_horizonte,
        "modo": "finita" if modo == "finita" else "infinita",
        "incluirFinsDeSemana": incluir_fins_de_semana,
        "totalOpsAbertas": len(filtered_ops),
        "totalHorasProgramadas": round(sum(m["horasTotaisProgramadas"] for m in maquinas_res), 2),
        "maquinasEmGargalo": sum(1 for m in maquinas_res if m["ehGargalo"]),
        "opsComAtraso": sum(1 for op in filtered_ops if op["atrasoDias"] > 0),
        "diasHorizon": [
            {"dataIso": d["dataIso"], "labelDia": d["labelDia"], "isFimDeSemana": d["isFimDeSemana"]}
            for d in visible_days
        ],
        "maquinas": maquinas_res,
        "cronogramaOps": filtered_ops,
    }


