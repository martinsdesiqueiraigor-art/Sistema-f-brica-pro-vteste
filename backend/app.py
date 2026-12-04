import json
import os
import queue
import threading
from pathlib import Path
from typing import Any, Dict, List

from flask import Flask, Response, g, jsonify, request, send_from_directory, stream_with_context

from auth import (
    authenticate_user,
    decode_bearer_token,
    error_response,
    get_auth_status,
    get_env_admin_passcode,
    hash_password,
    issue_jwt,
    require_auth,
)
from db import append_audit, build_full_snapshot, db_transaction, init_db_and_seed, round3, seed_initial_data, utc_now_iso
from domain_rules import (
    calcular_backflush_apontamento,
    get_limite_maximo_apontamento,
    now_date_str,
    registrar_etapas_roteiro_para_op,
)

DIST_DIR = Path(__file__).resolve().parent.parent / "dist"

app = Flask(__name__, static_folder=str(DIST_DIR), static_url_path="")
init_db_and_seed()

_sse_subscribers: List[queue.Queue] = []
_sse_lock = threading.Lock()


def publish_andon_event(event_name: str, payload: Dict[str, Any]) -> None:
    msg = json.dumps({"event": event_name, "payload": payload, "ts": utc_now_iso()})
    with _sse_lock:
        for q in list(_sse_subscribers):
            try:
                q.put_nowait(msg)
            except queue.Full:
                pass


@app.get("/api/v1/health")
def health():
    return jsonify({"ok": True, "engine": "flask-sqlite-wal", "ts": utc_now_iso()})


@app.get("/api/v1/auth/status")
def auth_status():
    return jsonify(get_auth_status())


@app.post("/api/v1/auth/bootstrap-admin")
def bootstrap_admin():
    if get_env_admin_passcode():
        return error_response(
            "ADMIN_ALREADY_CONFIGURED",
            "Passcode de administrador já configurado nas variáveis de ambiente.",
            status=409,
        )

    body = request.get_json(silent=True) or {}
    username = str(body.get("username") or "admin").strip()
    name = str(body.get("name") or "Administrador PCP").strip()
    password = str(body.get("password") or "")

    if not username or len(password) < 6:
        return error_response(
            "INVALID_BOOTSTRAP",
            "Informe usuário e senha com pelo menos 6 caracteres.",
            status=400,
        )

    with db_transaction(write=True) as conn:
        admin_count = conn.execute(
            "SELECT COUNT(*) FROM usuarios WHERE role = 'admin' AND ativo = 1"
        ).fetchone()[0]
        if admin_count > 0:
            return error_response(
                "ADMIN_ALREADY_CLAIMED",
                "Administrador inicial já foi configurado neste servidor.",
                status=409,
            )

        conn.execute(
            """
            INSERT INTO usuarios (username, name, matricula, role, turno, password_hash, ativo, created_at)
            VALUES (?, ?, NULL, 'admin', 'Turno A', ?, 1, ?)
            """,
            (username, name, hash_password(password), utc_now_iso()),
        )
        append_audit(conn, name, "Administrador Inicial Configurado", f"Conta '{username}' criada no SQLite.")

    user = {"username": username, "name": name, "role": "admin", "matricula": None, "turno": "Turno A"}
    return jsonify({"accessToken": issue_jwt(user), "user": user}), 201


@app.post("/api/v1/auth/login")
def login():
    body = request.get_json(silent=True) or {}
    username = str(body.get("username") or "").strip()
    password = str(body.get("password") or "")
    user = authenticate_user(username, password)
    if not user:
        return error_response(
            "INVALID_CREDENTIALS",
            "Usuário ou senha inválidos.",
            status=401,
        )
    return jsonify({"accessToken": issue_jwt(user), "user": user})


@app.get("/api/v1/auth/me")
@require_auth()
def auth_me():
    return jsonify({"user": g.user})


@app.post("/api/v1/auth/operador-badge")
@require_auth(["admin", "producao", "operador", "engenheiro"])
def operador_badge():
    body = request.get_json(silent=True) or {}
    matricula = str(body.get("matricula") or "").strip()
    with db_transaction(write=False) as conn:
        op = conn.execute(
            "SELECT matricula, nome, turno, ativo, avatar FROM operadores_mes WHERE matricula = ? AND ativo = 1",
            (matricula,),
        ).fetchone()
        if not op:
            return error_response("OPERADOR_NAO_ENCONTRADO", "Operador ativo não encontrado.", status=404)
    return jsonify(
        {
            "operador": {
                "matricula": op["matricula"],
                "nome": op["nome"],
                "turno": op["turno"],
                "ativo": bool(op["ativo"]),
                "avatar": op["avatar"],
            }
        }
    )


@app.get("/api/v1/usuarios")
@require_auth(["admin"])
def list_usuarios():
    with db_transaction(write=False) as conn:
        rows = conn.execute(
            "SELECT username, name, matricula, role, turno, ativo, created_at FROM usuarios ORDER BY created_at"
        ).fetchall()
    return jsonify(
        {
            "usuarios": [
                {
                    "username": r["username"],
                    "name": r["name"],
                    "matricula": r["matricula"],
                    "role": r["role"],
                    "turno": r["turno"],
                    "ativo": bool(r["ativo"]),
                }
                for r in rows
            ]
        }
    )


@app.post("/api/v1/usuarios")
@require_auth(["admin"])
def create_usuario():
    body = request.get_json(silent=True) or {}
    username = str(body.get("username") or "").strip()
    name = str(body.get("name") or "").strip()
    password = str(body.get("password") or "")
    role = str(body.get("role") or "operador")
    matricula = body.get("matricula")
    turno = body.get("turno")

    if not username or not name or len(password) < 6 or role not in {"admin", "engenheiro", "producao", "operador"}:
        return error_response("INVALID_USER_DATA", "Dados inválidos para criação de usuário.", status=400)

    with db_transaction(write=True) as conn:
        exists = conn.execute("SELECT 1 FROM usuarios WHERE username = ?", (username,)).fetchone()
        if exists:
            return error_response("USER_EXISTS", "Nome de usuário já existe.", status=409)
        conn.execute(
            """
            INSERT INTO usuarios (username, name, matricula, role, turno, password_hash, ativo, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (username, name, matricula, role, turno, hash_password(password), utc_now_iso()),
        )
        append_audit(conn, g.user["name"], "Usuário Criado", f"{username} ({role})")
    return jsonify({"ok": True}), 201


@app.get("/api/v1/snapshot")
@require_auth()
def get_snapshot():
    with db_transaction(write=False) as conn:
        return jsonify(build_full_snapshot(conn))


@app.post("/api/v1/apontamentos/iniciar")
@require_auth(["admin", "producao", "operador"])
def iniciar_apontamento():
    body = request.get_json(silent=True) or {}
    num_op = str(body.get("numOp") or "").strip()
    numero_etapa = int(body.get("numeroEtapa") or 0)
    codigo_maquina = str(body.get("codigoMaquina") or "").strip()
    op_mat = str(body.get("operadorMatricula") or g.user.get("matricula") or "1024")
    op_nome = str(body.get("operadorNome") or g.user["name"])

    with db_transaction(write=True) as conn:
        parada = conn.execute(
            "SELECT motivo FROM paradas_maquina WHERE codigo_maquina = ? AND status = 'Ativa' LIMIT 1",
            (codigo_maquina,),
        ).fetchone()
        if parada:
            return error_response(
                "MES_MAQUINA_PARADA",
                f"⛔ Máquina {codigo_maquina} está parada no momento por: {parada['motivo']}! Retome a máquina antes de apontar.",
                status=409,
            )

        ocupada = conn.execute(
            "SELECT op_id, numero_etapa, operador_nome FROM apontamentos_mes WHERE codigo_maquina = ? AND status = 'Ativo' LIMIT 1",
            (codigo_maquina,),
        ).fetchone()
        if ocupada:
            return error_response(
                "MES_MAQUINA_OCUPADA",
                f"⛔ Máquina {codigo_maquina} já está ocupada na OP {ocupada['op_id']} (Etapa {ocupada['numero_etapa']} - Operador: {ocupada['operador_nome']})!",
                status=409,
            )

        ativas_op = conn.execute(
            "SELECT COUNT(*) FROM apontamentos_mes WHERE operador_matricula = ? AND status = 'Ativo'",
            (op_mat,),
        ).fetchone()[0]

        op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (num_op,)).fetchone()
        if not op:
            return error_response("OP_NAO_ENCONTRADA", "Ordem de Produção não encontrada.", status=404)

        etapas = conn.execute(
            "SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (num_op,)
        ).fetchall()
        idx = next((i for i, e in enumerate(etapas) if e["numero_etapa"] == numero_etapa), -1)
        if idx == -1:
            return error_response("ETAPA_NAO_ENCONTRADA", f"Etapa {numero_etapa} não localizada na OP {num_op}.", status=404)

        etapa_atual = etapas[idx]
        if etapa_atual["status_execucao"] == "Concluída" or int(etapa_atual["saldo_residual"]) <= 0:
            return error_response(
                "MES_ETAPA_CONCLUIDA",
                f"⛔ A Etapa {numero_etapa} ({etapa_atual['descricao_etapa']}) já está 100% concluída com saldo residual zero!",
                status=409,
            )

        if idx > 0 and etapas[idx - 1]["status_execucao"] == "Pendente":
            ant = etapas[idx - 1]
            return error_response(
                "MES_FLUXO_BLOQUEADO",
                f"⛔ Etapa {numero_etapa} Bloqueada: A Etapa anterior {ant['numero_etapa']} ({ant['descricao_etapa']}) ainda está 'Pendente'. Inicie a etapa anterior antes de iniciar esta etapa!",
                status=409,
            )

        conn.execute(
            """
            INSERT INTO apontamentos_mes
              (op_id, numero_etapa, descricao_etapa, operador_matricula, operador_nome, codigo_maquina, qtd_boas, refugo, data_hora_inicio, status)
            VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?, 'Ativo')
            """,
            (num_op, numero_etapa, etapa_atual["descricao_etapa"], op_mat, op_nome, codigo_maquina, utc_now_iso()),
        )

        conn.execute(
            "UPDATE op_etapas SET status_execucao = 'Em Execução' WHERE op_id = ? AND numero_etapa = ?",
            (num_op, numero_etapa),
        )
        novo_status_op = "producao" if op["status"] in ("planejado", "pendente") else op["status"]
        conn.execute(
            "UPDATE ordens_producao SET status = ?, etapa_atual = ? WHERE id = ?",
            (novo_status_op, f"Etapa {numero_etapa} - {etapa_atual['descricao_etapa']}", num_op),
        )
        append_audit(
            conn,
            g.user["name"],
            "Apontamento Iniciado (MES)",
            f"OP {num_op} | Etapa {numero_etapa} ({etapa_atual['descricao_etapa']}) | Máq: {codigo_maquina} | Operador: {op_nome} (#{op_mat})",
        )
        snapshot = build_full_snapshot(conn)

    notifications = []
    if int(ativas_op) > 0:
        notifications.append(
            {
                "mensagem": f"ℹ️ Modo Multi-Máquina: Operador {op_nome} agora possui {int(ativas_op) + 1} atividades simultâneas ativas.",
                "tipo": "warning",
            }
        )
    notifications.append(
        {
            "mensagem": f"▶️ Operador {op_nome} iniciou Etapa {numero_etapa} da OP {num_op} em {codigo_maquina}",
            "tipo": "success",
        }
    )
    publish_andon_event("apontamento_iniciado", {"codigoMaquina": codigo_maquina, "numOp": num_op})
    return jsonify({"ok": True, "data": snapshot, "notifications": notifications})


@app.post("/api/v1/apontamentos/<int:apontamento_id>/fechar")
@require_auth(["admin", "producao", "operador"])
def fechar_apontamento(apontamento_id: int):
    body = request.get_json(silent=True) or {}
    qtd_boas = int(body.get("qtdBoas") or 0)
    refugo = int(body.get("refugo") or 0)
    motivo_refugo = str(body.get("motivoRefugo") or "").strip() or None
    op_nome = str(body.get("operadorNome") or g.user["name"])

    if qtd_boas < 0 or refugo < 0:
        return error_response("MES_QTD_NEGATIVA", "⛔ Quantidades de peças boas e refugos não podem ser negativas.", status=400)
    if qtd_boas == 0 and refugo == 0:
        return error_response("MES_QTD_ZERO", "⚠️ Informe ao menos 1 peça boa aprovada ou 1 refugo.", status=400)
    if refugo > 0 and not motivo_refugo:
        return error_response("MES_REFUGO_SEM_MOTIVO", "⚠️ Motivo do refugo é obrigatório.", status=422)

    with db_transaction(write=True) as conn:
        ap = conn.execute("SELECT * FROM apontamentos_mes WHERE id = ?", (apontamento_id,)).fetchone()
        if not ap:
            return error_response("APONTAMENTO_NAO_ENCONTRADO", "Apontamento não encontrado.", status=404)
        if ap["status"] != "Ativo":
            return error_response("APONTAMENTO_JA_CONCLUIDO", "Este apontamento já foi fechado.", status=409)

        maximo, origem = get_limite_maximo_apontamento(conn, ap["op_id"], ap["numero_etapa"], apontamento_id)
        total_agora = qtd_boas + refugo
        if total_agora > maximo:
            return error_response(
                "MES_TETO_EXCEDIDO",
                f"⛔ Apontamento Bloqueado: Quantidade informada ({total_agora}) excede o saldo disponível ({maximo} peças) — {origem}.",
                status=409,
                details={"maximo_permitido": maximo, "informado": total_agora},
            )

        op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (ap["op_id"],)).fetchone()
        etapas = conn.execute("SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (ap["op_id"],)).fetchall()
        etapa_idx = next((i for i, e in enumerate(etapas) if e["numero_etapa"] == ap["numero_etapa"]), 0)
        is_ultima = etapa_idx == len(etapas) - 1

        baixas = calcular_backflush_apontamento(conn, op, etapa_idx, len(etapas), qtd_boas, refugo)
        for bx in baixas:
            mat = conn.execute("SELECT * FROM materiais_estoque WHERE id = ?", (bx["materialId"],)).fetchone()
            if mat:
                nova_qtd = round3(max(0.0, float(mat["quantidade"]) - bx["qtd"]))
                novo_res = round3(max(0.0, float(mat["reservado"]) - bx["qtd"]))
                conn.execute(
                    "UPDATE materiais_estoque SET quantidade = ?, reservado = ? WHERE id = ?",
                    (nova_qtd, novo_res, mat["id"]),
                )
                conn.execute(
                    "UPDATE op_reservas_material SET quantidade_reservada = MAX(0, ROUND(quantidade_reservada - ?, 3)) WHERE op_id = ? AND material_id = ?",
                    (bx["qtd"], op["id"], mat["id"]),
                )

        if is_ultima and qtd_boas > 0:
            acabados = conn.execute(
                "SELECT * FROM materiais_estoque WHERE categoria = 'Produtos Acabados'"
            ).fetchall()
            for acab in acabados:
                if op["produto"].lower() in acab["nome"].lower() or acab["nome"].lower() in op["produto"].lower():
                    conn.execute(
                        "UPDATE materiais_estoque SET quantidade = ? WHERE id = ?",
                        (round3(float(acab["quantidade"]) + qtd_boas), acab["id"]),
                    )

        etapa_row = etapas[etapa_idx]
        novo_saldo = max(0, int(etapa_row["saldo_residual"]) - total_agora)
        novo_status_etapa = "Concluída" if novo_saldo == 0 else "Em Execução"
        conn.execute(
            "UPDATE op_etapas SET saldo_residual = ?, status_execucao = ? WHERE id = ?",
            (novo_saldo, novo_status_etapa, etapa_row["id"]),
        )

        etapas_pos = conn.execute("SELECT * FROM op_etapas WHERE op_id = ?", (op["id"],)).fetchall()
        concluidas = sum(1 for e in etapas_pos if e["status_execucao"] == "Concluída")
        total_et = len(etapas_pos)
        novo_prog = round((concluidas / total_et) * 100) if total_et > 0 else min(100, int(op["progresso"]) + 20)
        todas = total_et > 0 and concluidas == total_et
        novo_status_op = "concluido" if todas else op["status"]
        etapa_atual_txt = "Concluída e Liberada" if todas else op["etapa_atual"]
        conn.execute(
            "UPDATE ordens_producao SET progresso = ?, status = ?, etapa_atual = ? WHERE id = ?",
            (novo_prog, novo_status_op, etapa_atual_txt, op["id"]),
        )

        conn.execute(
            """
            UPDATE apontamentos_mes
            SET qtd_boas = ?, refugo = ?, motivo_refugo = ?, data_hora_fim = ?, status = 'Concluido'
            WHERE id = ?
            """,
            (qtd_boas, refugo, motivo_refugo, utc_now_iso(), apontamento_id),
        )

        append_audit(
            conn,
            g.user["name"],
            "Apontamento Finalizado (MES)",
            f"OP {ap['op_id']} | Etapa {ap['numero_etapa']} | Boas: {qtd_boas} | Refugo: {refugo} | Operador: {op_nome}",
        )
        notifications = [
            {
                "mensagem": f"✅ Apontamento concluído: {qtd_boas} peças boas e {refugo} refugo(s) apontados na OP {ap['op_id']}!",
                "tipo": "success",
            }
        ]
        if baixas:
            resumo = ", ".join(f"{b['qtd']} {b['unidade']} de {b['nome']}" for b in baixas)
            notifications.append(
                {
                    "mensagem": f"📦 Baixa Automática de Estoque (Backflush): {resumo} baixados do almoxarifado!",
                    "tipo": "success",
                }
            )
            append_audit(conn, g.user["name"], "Baixa Automática (Backflush)", f"OP {ap['op_id']} | Etapa {ap['numero_etapa']} | {resumo}")

        snapshot = build_full_snapshot(conn)

    publish_andon_event("apontamento_fechado", {"codigoMaquina": ap["codigo_maquina"], "numOp": ap["op_id"]})
    return jsonify({"ok": True, "data": snapshot, "notifications": notifications})


@app.post("/api/v1/paradas")
@require_auth(["admin", "producao", "operador"])
def registrar_parada():
    body = request.get_json(silent=True) or {}
    codigo_maquina = str(body.get("codigoMaquina") or "").strip()
    motivo = str(body.get("motivo") or "Outro").strip()
    observacoes = body.get("observacoes")
    op_mat = str(body.get("operadorMatricula") or g.user.get("matricula") or "1024")
    op_nome = str(body.get("operadorNome") or g.user["name"])

    with db_transaction(write=True) as conn:
        conn.execute(
            """
            INSERT INTO paradas_maquina (codigo_maquina, operador_matricula, operador_nome, motivo, status, data_hora_inicio, observacoes)
            VALUES (?, ?, ?, ?, 'Ativa', ?, ?)
            """,
            (codigo_maquina, op_mat, op_nome, motivo, utc_now_iso(), observacoes),
        )
        conn.execute(
            "UPDATE centros_trabalho SET status = 'parado', status_operacional = 'Parada' WHERE codigo = ?",
            (codigo_maquina,),
        )
        append_audit(conn, g.user["name"], "Parada de Máquina Registrada", f"Máquina: {codigo_maquina} | Motivo: {motivo}")
        snapshot = build_full_snapshot(conn)

    publish_andon_event("parada_registrada", {"codigoMaquina": codigo_maquina, "motivo": motivo})
    return jsonify(
        {
            "ok": True,
            "data": snapshot,
            "notifications": [{"mensagem": f"🚨 Parada acionada em {codigo_maquina}: {motivo}", "tipo": "error"}],
        }
    )


@app.post("/api/v1/paradas/<int:id_parada>/retomar")
@require_auth(["admin", "producao", "operador"])
def retomar_parada(id_parada: int):
    body = request.get_json(silent=True) or {}
    op_nome = str(body.get("operadorNome") or g.user["name"])
    with db_transaction(write=True) as conn:
        parada = conn.execute("SELECT * FROM paradas_maquina WHERE id = ?", (id_parada,)).fetchone()
        if not parada:
            return error_response("PARADA_NAO_ENCONTRADA", "Registro de parada não encontrado.", status=404)
        conn.execute(
            "UPDATE paradas_maquina SET status = 'Encerrada', data_hora_fim = ? WHERE id = ?",
            (utc_now_iso(), id_parada),
        )
        conn.execute(
            "UPDATE centros_trabalho SET status = 'ativo', status_operacional = 'Ativa' WHERE codigo = ?",
            (parada["codigo_maquina"],),
        )
        append_audit(conn, g.user["name"], "Parada Encerrada / Retomada", f"Máquina: {parada['codigo_maquina']} por {op_nome}")
        snapshot = build_full_snapshot(conn)

    publish_andon_event("parada_retomada", {"codigoMaquina": parada["codigo_maquina"]})
    return jsonify(
        {
            "ok": True,
            "data": snapshot,
            "notifications": [{"mensagem": f"🔧 Produção retomada na máquina {parada['codigo_maquina']}!", "tipo": "success"}],
        }
    )


@app.post("/api/v1/ordens")
@require_auth(["admin", "producao"])
def salvar_ordem():
    body = request.get_json(silent=True) or {}
    op_id = body.get("id")
    produto = str(body.get("produto") or "").strip()
    produto_id = body.get("produtoId")
    serie = str(body.get("serie") or "Série Padrão")
    quantidade = int(body.get("quantidade") or 1)
    data_inicio = str(body.get("dataInicio") or now_date_str())
    previsao_entrega = body.get("previsaoEntrega")
    status = str(body.get("status") or "planejado")
    operador = str(body.get("operador") or "Carlos Silva")
    prioridade = str(body.get("prioridade") or "media")
    observacoes = body.get("observacoes")
    reservas = body.get("reservasMaterial") or []
    status_estoque = str(body.get("statusEstoque") or "Liberado")

    with db_transaction(write=True) as conn:
        if op_id:
            ant = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (op_id,)).fetchone()
            if not ant:
                return error_response("OP_NAO_ENCONTRADA", f"OP {op_id} não encontrada.", status=404)

            if reservas:
                ant_res = {
                    r["material_id"]: float(r["quantidade_reservada"])
                    for r in conn.execute("SELECT material_id, quantidade_reservada FROM op_reservas_material WHERE op_id = ?", (op_id,)).fetchall()
                }
                for r in reservas:
                    delta = round3(float(r["quantidadeReservada"]) - ant_res.get(int(r["materialId"]), 0.0))
                    if delta != 0:
                        conn.execute(
                            "UPDATE materiais_estoque SET reservado = MAX(0, ROUND(reservado + ?, 3)) WHERE id = ?",
                            (delta, int(r["materialId"])),
                        )
                conn.execute("DELETE FROM op_reservas_material WHERE op_id = ?", (op_id,))
                for r in reservas:
                    conn.execute(
                        """
                        INSERT INTO op_reservas_material
                          (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            op_id,
                            int(r["materialId"]),
                            r["materialNome"],
                            round3(r["quantidadeNecessaria"]),
                            round3(r["quantidadeReservada"]),
                            r.get("unidade") or "un",
                            1 if r.get("atendido") else 0,
                            round3(r.get("faltante") or 0),
                            r.get("detalheCalculo"),
                        ),
                    )

            etapas = conn.execute("SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (op_id,)).fetchall()
            houve_reabertura = False
            tem_saldo = False
            for et in etapas:
                proc = conn.execute(
                    "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)+COALESCE(refugo,0)), 0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido'",
                    (op_id, et["numero_etapa"]),
                ).fetchone()[0]
                novo_saldo = max(0, quantidade - int(proc))
                if novo_saldo > 0:
                    tem_saldo = True
                ativo = conn.execute(
                    "SELECT 1 FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Ativo' LIMIT 1",
                    (op_id, et["numero_etapa"]),
                ).fetchone()
                st_exec = "Concluída" if novo_saldo == 0 else ("Em Execução" if ativo or int(proc) > 0 else "Pendente")
                conn.execute("UPDATE op_etapas SET saldo_residual = ?, status_execucao = ? WHERE id = ?", (novo_saldo, st_exec, et["id"]))

            etapas_pos = conn.execute("SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (op_id,)).fetchall()
            novo_prog = ant["progresso"]
            novo_status = status
            if etapas_pos:
                et_final = etapas_pos[-1]
                boas_fin = conn.execute(
                    "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)),0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido'",
                    (op_id, et_final["numero_etapa"]),
                ).fetchone()[0]
                novo_prog = min(100, max(0, round((int(boas_fin) / max(1, quantidade)) * 100)))
                if tem_saldo:
                    if ant["status"] == "concluido" or status == "concluido":
                        novo_status = "producao" if int(boas_fin) > 0 else "planejado"
                        houve_reabertura = True
                else:
                    novo_status = "concluido"
                    novo_prog = 100

            append_audit(
                conn,
                g.user["name"],
                "OP Reaberta por Alteração de Lote (PCP)" if houve_reabertura else "OP Atualizada",
                f"{op_id} - {produto} ({quantidade} un)",
            )
            conn.execute(
                """
                UPDATE ordens_producao
                SET produto=?, produto_id=?, serie=?, quantidade=?, data_inicio=?, previsao_entrega=?, status=?, progresso=?, operador=?, prioridade=?, observacoes=?, status_estoque=?
                WHERE id=?
                """,
                (produto, produto_id, serie, quantidade, data_inicio, previsao_entrega, novo_status, novo_prog, operador, prioridade, observacoes, status_estoque, op_id),
            )
            snapshot = build_full_snapshot(conn)
            return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"✏️ Ordem {op_id} atualizada!", "tipo": "warning" if houve_reabertura else "success"}]})

        ids = [r["id"] for r in conn.execute("SELECT id FROM ordens_producao").fetchall()]
        max_num = max([int("".join(c for c in i if c.isdigit()) or 0) for i in ids], default=0) + 1
        novo_id = f"OP-{max_num:03d}"
        conn.execute(
            """
            INSERT INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, status_estoque)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (novo_id, produto, produto_id, f"DES-{max_num:03d}", serie, quantidade, data_inicio, previsao_entrega, status, 100 if status == "concluido" else 0, operador, prioridade, observacoes, status_estoque),
        )
        etapa_inicial = registrar_etapas_roteiro_para_op(conn, novo_id, produto_id, produto, quantidade)
        conn.execute("UPDATE ordens_producao SET etapa_atual = ? WHERE id = ?", (etapa_inicial, novo_id))

        for r in reservas:
            qtd_res = round3(float(r.get("quantidadeReservada") or 0))
            if qtd_res > 0:
                conn.execute(
                    "UPDATE materiais_estoque SET reservado = ROUND(reservado + ?, 3) WHERE id = ?",
                    (qtd_res, int(r["materialId"])),
                )
            conn.execute(
                """
                INSERT INTO op_reservas_material
                  (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    novo_id,
                    int(r["materialId"]),
                    r["materialNome"],
                    round3(r["quantidadeNecessaria"]),
                    qtd_res,
                    r.get("unidade") or "un",
                    1 if r.get("atendido") else 0,
                    round3(r.get("faltante") or 0),
                    r.get("detalheCalculo"),
                ),
            )
        append_audit(conn, g.user["name"], "Nova OP Criada & Matéria-Prima Reservada", f"{novo_id} - {produto} ({quantidade} un)")
        snapshot = build_full_snapshot(conn)
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"✅ Nova OP {novo_id} criada!", "tipo": "success"}]}), 201


@app.delete("/api/v1/ordens/<op_id>")
@require_auth(["admin", "producao"])
def excluir_ordem(op_id: str):
    with db_transaction(write=True) as conn:
        op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (op_id,)).fetchone()
        if not op:
            return error_response("OP_NAO_ENCONTRADA", "Ordem não encontrada.", status=404)
        for res in conn.execute("SELECT material_id, quantidade_reservada FROM op_reservas_material WHERE op_id = ?", (op_id,)).fetchall():
            if float(res["quantidade_reservada"]) > 0:
                conn.execute(
                    "UPDATE materiais_estoque SET reservado = MAX(0, ROUND(reservado - ?, 3)) WHERE id = ?",
                    (float(res["quantidade_reservada"]), res["material_id"]),
                )
        conn.execute("DELETE FROM ordens_producao WHERE id = ?", (op_id,))
        append_audit(conn, g.user["name"], "OP Excluída", f"{op_id} - {op['produto']}")
        snapshot = build_full_snapshot(conn)
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"🗑️ Ordem {op_id} excluída e reservas liberadas!", "tipo": "warning"}]})


@app.get("/api/v1/stream/andon")
def stream_andon():
    claims = decode_bearer_token()
    if not claims:
        return error_response("AUTH_REQUIRED", "Token Bearer inválido para stream Andon.", status=401)

    q: queue.Queue = queue.Queue(maxsize=50)
    with _sse_lock:
        _sse_subscribers.append(q)

    def event_stream():
        try:
            yield f"data: {json.dumps({'event': 'connected', 'ts': utc_now_iso()})}\n\n"
            while True:
                try:
                    msg = q.get(timeout=20)
                    yield f"data: {msg}\n\n"
                except queue.Empty:
                    yield ": keep-alive\n\n"
        finally:
            with _sse_lock:
                if q in _sse_subscribers:
                    _sse_subscribers.remove(q)

    return Response(stream_with_context(event_stream()), mimetype="text/event-stream")


@app.post("/api/v1/sistema/reset")
@require_auth(["admin"])
def sistema_reset():
    with db_transaction(write=True) as conn:
        for tbl in [
            "logs_auditoria",
            "paradas_maquina",
            "apontamentos_mes",
            "op_reservas_material",
            "op_etapas",
            "ordens_producao",
            "ordens_servico",
            "inspecoes_qualidade",
            "bom_itens",
            "boms",
            "roteiro_operacoes",
            "roteiro_componentes",
            "roteiros",
            "materiais_estoque",
            "centros_trabalho",
            "produtos",
            "operadores_mes",
        ]:
            conn.execute(f"DELETE FROM {tbl}")
        seed_initial_data(conn)
        snapshot = build_full_snapshot(conn)
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": "🔄 Padrões de fábrica restaurados!", "tipo": "warning"}]})


@app.get("/", defaults={"path": ""})
@app.get("/<path:path>")
def serve_frontend(path: str):
    if DIST_DIR.exists():
        candidate = (DIST_DIR / path).resolve()
        if path and str(candidate).startswith(str(DIST_DIR.resolve())) and candidate.is_file():
            return send_from_directory(str(DIST_DIR), path)
        index_file = DIST_DIR / "index.html"
        if index_file.exists():
            return send_from_directory(str(DIST_DIR), "index.html")
    return jsonify({"service": "Fabrica PRO Flask On-Premise API", "status": "running"})


if __name__ == "__main__":
    host = os.environ.get("FLASK_HOST", "0.0.0.0")
    port = int(os.environ.get("FLASK_PORT", "5000"))
    app.run(host=host, port=port, threaded=True)
