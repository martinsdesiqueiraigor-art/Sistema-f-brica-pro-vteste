import base64
import json
import os
import queue
import re
import shutil
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List

from flask import Flask, Response, g, jsonify, make_response, request, send_from_directory, stream_with_context

from auth import (
    authenticate_user_detailed,
    decode_bearer_token,
    error_response,
    get_auth_status,
    get_env_admin_passcode,
    hash_password,
    issue_jwt,
    require_auth,
    verify_password,
)
from db import BACKUPS_DIR, DB_PATH, append_audit, build_full_snapshot, db_transaction, init_db_and_seed, round3, seed_initial_data, utc_now_iso
from domain_rules import (
    calcular_backflush_apontamento,
    calcular_reservas_para_produto_db,
    get_liberacao_montagem_status,
    get_limite_maximo_apontamento,
    now_date_str,
    registrar_etapas_roteiro_para_op,
)

DIST_DIR = Path(__file__).resolve().parent.parent / "dist"
UPLOADS_DESENHOS_DIR = (Path(__file__).resolve().parent.parent / "data" / "uploads" / "desenhos").resolve()
UPLOADS_DESENHOS_DIR.mkdir(parents=True, exist_ok=True)
MAX_DESENHO_BYTES = 10 * 1024 * 1024
ALLOWED_DESENHO_MIMES = {
    "application/pdf": ".pdf",
    "image/png": ".png",
    "image/jpeg": ".jpg",
}


def validate_magic_bytes(mime_type: str, data: bytes) -> bool:
    if len(data) < 4:
        return False
    if mime_type == "application/pdf":
        return data[:5] == b"%PDF-"
    if mime_type == "image/png":
        return len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n"
    if mime_type == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    return False


def sanitize_display_filename(raw: str, ext: str) -> str:
    base = Path(str(raw or "").replace("\0", "").replace("\r", "").replace("\n", "")).name.strip()
    clean = re.sub(r"[^a-zA-Z0-9._\-\s()]", "_", base)[:120]
    return clean or f"desenho{ext}"


app = Flask(__name__, static_folder=str(DIST_DIR), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 15 * 1024 * 1024
APP_START_TS = time.time()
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
    res = authenticate_user_detailed(username, password)
    if not res.get("ok"):
        return error_response(
            res.get("code", "INVALID_CREDENTIALS"),
            res.get("message", "Usuário ou senha inválidos."),
            status=int(res.get("status", 401)),
        )
    user = res["user"]
    return jsonify({"accessToken": issue_jwt(user), "user": user})


@app.post("/api/v1/auth/trocar-senha")
@require_auth()
def trocar_senha():
    body = request.get_json(silent=True) or {}
    senha_atual = str(body.get("senhaAtual") or "")
    nova_senha = str(body.get("novaSenha") or "")
    if len(nova_senha) < 6:
        return error_response("PASSWORD_TOO_SHORT", "A nova senha deve ter pelo menos 6 caracteres.", status=400)

    with db_transaction(write=True) as conn:
        row = conn.execute(
            "SELECT username, name, matricula, role, turno, password_hash, ativo FROM usuarios WHERE username = ?",
            (g.user["username"],),
        ).fetchone()
        if not row or not row["ativo"]:
            return error_response("ENV_PASSCODE_MANAGED", "Conta gerenciada por ADMIN_PASSCODE no servidor.", status=400)
        if not verify_password(senha_atual, row["password_hash"]):
            return error_response("INVALID_CURRENT_PASSWORD", "Senha atual incorreta.", status=401)
        conn.execute(
            "UPDATE usuarios SET password_hash = ?, trocar_senha_proximo_acesso = 0, tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?",
            (hash_password(nova_senha), row["username"]),
        )
        append_audit(conn, row["name"], "Senha Alterada pelo Usuário", f"Usuário '{row['username']}' atualizou sua senha.")
        user = {
            "username": row["username"],
            "name": row["name"],
            "role": row["role"],
            "matricula": row["matricula"],
            "turno": row["turno"],
            "trocarSenhaProximoAcesso": False,
        }
    return jsonify({"ok": True, "user": user})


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
            "SELECT username, name, matricula, role, turno, ativo, trocar_senha_proximo_acesso, tentativas_falhas, bloqueado_ate, created_at FROM usuarios ORDER BY created_at"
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
                    "trocarSenhaProximoAcesso": bool(r["trocar_senha_proximo_acesso"]),
                    "tentativasFalhas": int(r["tentativas_falhas"] or 0),
                    "bloqueadoAte": r["bloqueado_ate"],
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


@app.patch("/api/v1/usuarios/<username>")
@require_auth(["admin"])
def update_usuario(username: str):
    body = request.get_json(silent=True) or {}
    with db_transaction(write=True) as conn:
        target = conn.execute("SELECT username, role, ativo FROM usuarios WHERE username = ?", (username,)).fetchone()
        if not target:
            return error_response("USER_NOT_FOUND", "Usuário não encontrado.", status=404)
        next_ativo = int(bool(body["ativo"])) if "ativo" in body and isinstance(body["ativo"], bool) else int(target["ativo"])
        next_role = str(body.get("role") or target["role"])
        if next_role not in {"admin", "engenheiro", "producao", "operador"}:
            return error_response("INVALID_ROLE", "Perfil inválido.", status=400)
        if target["role"] == "admin" and (next_ativo == 0 or next_role != "admin"):
            others = conn.execute("SELECT COUNT(*) FROM usuarios WHERE role = 'admin' AND ativo = 1 AND username != ?", (username,)).fetchone()[0]
            if others == 0 and not get_env_admin_passcode():
                return error_response("LAST_ADMIN", "Não é possível desativar o último admin.", status=409)
        conn.execute("UPDATE usuarios SET ativo = ?, role = ? WHERE username = ?", (next_ativo, next_role, username))
        append_audit(conn, g.user["name"], "Usuário Atualizado", f"{username} | Perfil: {next_role} | Ativo: {bool(next_ativo)}")
    return jsonify({"ok": True})


@app.post("/api/v1/usuarios/<username>/reset-senha")
@require_auth(["admin"])
def reset_senha_usuario(username: str):
    body = request.get_json(silent=True) or {}
    nova_senha = str(body.get("novaSenha") or "")
    exigir_troca = body.get("trocarNoProximoAcesso", True) is not False
    if len(nova_senha) < 6:
        return error_response("PASSWORD_TOO_SHORT", "Senha temporária precisa ter ao menos 6 caracteres.", status=400)
    with db_transaction(write=True) as conn:
        if not conn.execute("SELECT 1 FROM usuarios WHERE username = ?", (username,)).fetchone():
            return error_response("USER_NOT_FOUND", "Usuário não encontrado.", status=404)
        conn.execute(
            "UPDATE usuarios SET password_hash = ?, trocar_senha_proximo_acesso = ?, tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?",
            (hash_password(nova_senha), 1 if exigir_troca else 0, username),
        )
        append_audit(conn, g.user["name"], "Senha Redefinida (Admin)", f"Usuário '{username}' teve a senha redefinida.")
    return jsonify({"ok": True})


@app.post("/api/v1/usuarios/<username>/desbloquear")
@require_auth(["admin"])
def desbloquear_usuario(username: str):
    with db_transaction(write=True) as conn:
        if not conn.execute("SELECT 1 FROM usuarios WHERE username = ?", (username,)).fetchone():
            return error_response("USER_NOT_FOUND", "Usuário não encontrado.", status=404)
        conn.execute("UPDATE usuarios SET tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?", (username,))
        append_audit(conn, g.user["name"], "Conta Desbloqueada (Admin)", f"Bloqueio removido para '{username}'.")
    return jsonify({"ok": True})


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

        if op["tipo_op"] == "pai_montagem":
            lib = get_liberacao_montagem_status(conn, op)
            if lib["eh_montagem_pai"]:
                if not lib["liberada"]:
                    return error_response(
                        "MES_MONTAGEM_BLOQUEADA_FILHAS",
                        f"⛔ {lib['motivo_bloqueio']}",
                        status=409,
                    )
                if lib["modo"] == "jogo_completo":
                    ja_apontado = int(
                        conn.execute(
                            "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'",
                            (num_op, numero_etapa),
                        ).fetchone()[0]
                    )
                    if int(lib["qtd_jogos_liberados"]) <= ja_apontado:
                        return error_response(
                            "MES_MONTAGEM_SEM_SALDO_FILHAS",
                            f"⛔ Montagem bloqueada: você já apontou {ja_apontado} cj nesta etapa e há {lib['qtd_jogos_liberados']} jogo(s) completo(s) liberado(s) pelas OPs filhas.",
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


def aplicar_efeitos_apontamento_db(
    conn,
    op_row,
    numero_etapa: int,
    qtd_boas: int,
    refugo: int,
    actor_name: str,
) -> List[Dict[str, Any]]:
    total_agora = qtd_boas + refugo
    if total_agora <= 0:
        return []

    etapas = conn.execute("SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (op_row["id"],)).fetchall()
    etapa_idx = next((i for i, e in enumerate(etapas) if e["numero_etapa"] == numero_etapa), 0)
    is_ultima = etapa_idx == len(etapas) - 1

    baixas = calcular_backflush_apontamento(conn, op_row, etapa_idx, len(etapas), qtd_boas, refugo)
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
                (bx["qtd"], op_row["id"], mat["id"]),
            )

    if is_ultima and qtd_boas > 0:
        acabados = conn.execute(
            "SELECT * FROM materiais_estoque WHERE categoria = 'Produtos Acabados'"
        ).fetchall()
        for acab in acabados:
            if op_row["produto"].lower() in acab["nome"].lower() or acab["nome"].lower() in op_row["produto"].lower():
                conn.execute(
                    "UPDATE materiais_estoque SET quantidade = ? WHERE id = ?",
                    (round3(float(acab["quantidade"]) + qtd_boas), acab["id"]),
                )

    if len(etapas) > 0:
        etapa_row = etapas[etapa_idx]
        novo_saldo = max(0, int(etapa_row["saldo_residual"]) - total_agora)
        novo_status_etapa = "Concluída" if novo_saldo == 0 else "Em Execução"
        conn.execute(
            "UPDATE op_etapas SET saldo_residual = ?, status_execucao = ? WHERE id = ?",
            (novo_saldo, novo_status_etapa, etapa_row["id"]),
        )

    etapas_pos = conn.execute("SELECT * FROM op_etapas WHERE op_id = ?", (op_row["id"],)).fetchall()
    concluidas = sum(1 for e in etapas_pos if e["status_execucao"] == "Concluída")
    total_et = len(etapas_pos)
    novo_prog = round((concluidas / total_et) * 100) if total_et > 0 else min(100, int(op_row["progresso"]) + 20)
    todas = total_et > 0 and concluidas == total_et
    novo_status_op = "concluido" if todas else op_row["status"]
    etapa_atual_txt = "Concluída e Liberada" if todas else op_row["etapa_atual"]
    conn.execute(
        "UPDATE ordens_producao SET progresso = ?, status = ?, etapa_atual = ? WHERE id = ?",
        (novo_prog, novo_status_op, etapa_atual_txt, op_row["id"]),
    )

    if baixas:
        resumo = ", ".join(f"{b['qtd']} {b['unidade']} de {b['nome']}" for b in baixas)
        append_audit(conn, actor_name, "Baixa Automática (Backflush)", f"OP {op_row['id']} | Etapa {numero_etapa} | {resumo}")

    return baixas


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
    if refugo > 0 and not motivo_refugo:
        return error_response("MES_REFUGO_SEM_MOTIVO", "⚠️ Motivo do refugo é obrigatório.", status=422)

    with db_transaction(write=True) as conn:
        ap = conn.execute("SELECT * FROM apontamentos_mes WHERE id = ?", (apontamento_id,)).fetchone()
        if not ap:
            return error_response("APONTAMENTO_NAO_ENCONTRADO", "Apontamento não encontrado.", status=404)
        if ap["status"] != "Ativo":
            return error_response("APONTAMENTO_JA_CONCLUIDO", "Este apontamento já foi fechado.", status=409)

        op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (ap["op_id"],)).fetchone()
        lib_fechamento = get_liberacao_montagem_status(conn, op)
        if lib_fechamento["eh_montagem_pai"] and not lib_fechamento["liberada"]:
            return error_response(
                "MES_MONTAGEM_BLOQUEADA_FILHAS",
                f"⛔ {lib_fechamento['motivo_bloqueio']}",
                status=409,
            )

        etapas_op = conn.execute("SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa", (ap["op_id"],)).fetchall()
        idx_etapa = next((i for i, e in enumerate(etapas_op) if e["numero_etapa"] == ap["numero_etapa"]), -1)
        maximo, origem = get_limite_maximo_apontamento(conn, ap["op_id"], ap["numero_etapa"], apontamento_id)

        if idx_etapa <= 0:
            boas_ja_concluidas = int(conn.execute(
                "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado' AND id != ?",
                (ap["op_id"], ap["numero_etapa"], apontamento_id)
            ).fetchone()[0])
            max_boas_permitidas = max(0, int(op["quantidade"]) - boas_ja_concluidas)
            if qtd_boas > max_boas_permitidas:
                return error_response(
                    "MES_TETO_EXCEDIDO",
                    f"⛔ Quantidade de peças boas ({qtd_boas}) excede o saldo restante da OP ({max_boas_permitidas}).",
                    status=409,
                )
        else:
            total_agora = qtd_boas + refugo
            if total_agora > maximo:
                return error_response(
                    "MES_TETO_EXCEDIDO",
                    f"⛔ Apontamento Bloqueado: Quantidade informada ({total_agora}) excede o saldo disponível ({maximo} peças) — {origem}.",
                    status=409,
                    details={"maximo_permitido": maximo, "informado": total_agora},
                )

        baixas = aplicar_efeitos_apontamento_db(conn, op, ap["numero_etapa"], qtd_boas, refugo, g.user["name"])

        conn.execute(
            """
            UPDATE apontamentos_mes
            SET qtd_boas = ?, refugo = ?, motivo_refugo = ?, data_hora_fim = ?, status = 'Concluido', validacao_status = 'Aprovado'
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

        snapshot = build_full_snapshot(conn)

    publish_andon_event("apontamento_fechado", {"codigoMaquina": ap["codigo_maquina"], "numOp": ap["op_id"]})
    return jsonify({"ok": True, "data": snapshot, "notifications": notifications})


@app.post("/api/v1/apontamentos/fechamento-turno")
@require_auth(["admin", "producao"])
def fechamento_turno():
    with db_transaction(write=True) as conn:
        ativos = conn.execute(
            "SELECT id, op_id, numero_etapa FROM apontamentos_mes WHERE status = 'Ativo'"
        ).fetchall()
        agora = utc_now_iso()
        for ap in ativos:
            conn.execute(
                """
                UPDATE apontamentos_mes
                SET qtd_boas = 0, refugo = 0, data_hora_fim = ?, status = 'Concluido', fechado_automaticamente = 1, validacao_status = 'Pendente'
                WHERE id = ?
                """,
                (agora, ap["id"]),
            )
        append_audit(
            conn,
            g.user["name"],
            "Fechamento de Fim de Turno",
            f"{len(ativos)} apontamento(s) em aberto encerrado(s) e enviado(s) para Fila de Validação.",
        )
        snapshot = build_full_snapshot(conn)

    publish_andon_event("fechamento_turno", {"qtdFechados": len(ativos)})
    msg = (
        f"🕒 Fim de turno aplicado: {len(ativos)} apontamento(s) em aberto enviado(s) para a Fila de Validação."
        if ativos
        else "🕒 Nenhum apontamento em aberto encontrado para fechamento de turno."
    )
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": msg, "tipo": "warning" if ativos else "success"}]})


@app.post("/api/v1/validacao/<int:apontamento_id>/aprovar")
@require_auth(["admin", "producao"])
def aprovar_validacao(apontamento_id: int):
    body = request.get_json(silent=True) or {}
    qtd_boas = int(body.get("qtdBoas") or 0)
    refugo = int(body.get("refugo") or 0)
    motivo_refugo = str(body.get("motivoRefugo") or "").strip() or None
    justificativa = str(body.get("justificativaSupervisor") or "").strip() or None

    if qtd_boas < 0 or refugo < 0:
        return error_response("MES_QTD_NEGATIVA", "⛔ Quantidades não podem ser negativas.", status=400)
    if refugo > 0 and not motivo_refugo:
        return error_response("MES_REFUGO_SEM_MOTIVO", "⚠️ Informe o motivo do refugo antes de aprovar.", status=422)

    with db_transaction(write=True) as conn:
        ap = conn.execute("SELECT * FROM apontamentos_mes WHERE id = ?", (apontamento_id,)).fetchone()
        if not ap:
            return error_response("APONTAMENTO_NAO_ENCONTRADO", "Apontamento não encontrado.", status=404)
        if ap["status"] == "Ativo":
            return error_response("APONTAMENTO_ATIVO", "Encerre o apontamento antes de validar.", status=409)
        if ap["validacao_status"] != "Pendente":
            return error_response("VALIDACAO_JA_PROCESSADA", f"Registro já está '{ap['validacao_status']}'.", status=409)

        op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (ap["op_id"],)).fetchone()
        total_agora = qtd_boas + refugo
        if total_agora > 0:
            lib = get_liberacao_montagem_status(conn, op)
            if lib["eh_montagem_pai"] and not lib["liberada"]:
                return error_response("MES_MONTAGEM_BLOQUEADA_FILHAS", f"⛔ {lib['motivo_bloqueio']}", status=409)
            maximo, origem = get_limite_maximo_apontamento(conn, ap["op_id"], ap["numero_etapa"], apontamento_id)
            if total_agora > maximo:
                return error_response("MES_TETO_EXCEDIDO", f"⛔ Quantidade ({total_agora}) excede saldo ({maximo}) — {origem}.", status=409)

        baixas = aplicar_efeitos_apontamento_db(conn, op, ap["numero_etapa"], qtd_boas, refugo, g.user["name"])
        conn.execute(
            """
            UPDATE apontamentos_mes
            SET qtd_boas = ?, refugo = ?, motivo_refugo = ?, validacao_status = 'Aprovado', validado_por = ?, validado_em = ?, justificativa_supervisor = ?
            WHERE id = ?
            """,
            (qtd_boas, refugo, motivo_refugo, g.user["name"], utc_now_iso(), justificativa, apontamento_id),
        )
        append_audit(conn, g.user["name"], "Apontamento Validado (Supervisor)", f"#{apontamento_id} (OP {ap['op_id']}) APROVADO: {qtd_boas} boas, {refugo} refugo(s).")
        notifications = [{"mensagem": f"✅ Apontamento #{apontamento_id} aprovado!", "tipo": "success"}]
        if baixas:
            resumo = ", ".join(f"{b['qtd']} {b['unidade']} de {b['nome']}" for b in baixas)
            notifications.append({"mensagem": f"📦 Backflush aplicado: {resumo}.", "tipo": "success"})
        snapshot = build_full_snapshot(conn)

    publish_andon_event("validacao_aprovada", {"id": apontamento_id})
    return jsonify({"ok": True, "data": snapshot, "notifications": notifications})


@app.post("/api/v1/validacao/<int:apontamento_id>/rejeitar")
@require_auth(["admin", "producao"])
def rejeitar_validacao(apontamento_id: int):
    body = request.get_json(silent=True) or {}
    justificativa = str(body.get("justificativaSupervisor") or "").strip()
    if not justificativa:
        return error_response("JUSTIFICATIVA_OBRIGATORIA", "⚠️ Informe a justificativa do supervisor para rejeitar.", status=422)

    with db_transaction(write=True) as conn:
        ap = conn.execute("SELECT * FROM apontamentos_mes WHERE id = ?", (apontamento_id,)).fetchone()
        if not ap:
            return error_response("APONTAMENTO_NAO_ENCONTRADO", "Apontamento não encontrado.", status=404)
        if ap["status"] == "Ativo":
            return error_response("APONTAMENTO_ATIVO", "Encerre o apontamento antes de validar.", status=409)
        if ap["validacao_status"] != "Pendente":
            return error_response("VALIDACAO_JA_PROCESSADA", f"Registro já está '{ap['validacao_status']}'.", status=409)

        conn.execute(
            """
            UPDATE apontamentos_mes
            SET qtd_boas = 0, refugo = 0, validacao_status = 'Rejeitado', validado_por = ?, validado_em = ?, justificativa_supervisor = ?
            WHERE id = ?
            """,
            (g.user["name"], utc_now_iso(), justificativa, apontamento_id),
        )
        proc = int(
            conn.execute(
                "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'",
                (ap["op_id"], ap["numero_etapa"]),
            ).fetchone()[0]
        )
        ativo = conn.execute(
            "SELECT 1 FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Ativo' LIMIT 1",
            (ap["op_id"], ap["numero_etapa"]),
        ).fetchone()
        if proc == 0 and not ativo:
            conn.execute(
                "UPDATE op_etapas SET status_execucao = 'Pendente' WHERE op_id = ? AND numero_etapa = ? AND status_execucao != 'Concluída'",
                (ap["op_id"], ap["numero_etapa"]),
            )
        append_audit(conn, g.user["name"], "Apontamento Rejeitado (Supervisor)", f"#{apontamento_id} (OP {ap['op_id']}) REJEITADO: {justificativa}")
        snapshot = build_full_snapshot(conn)

    publish_andon_event("validacao_rejeitada", {"id": apontamento_id})
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"❌ Apontamento #{apontamento_id} rejeitado.", "tipo": "warning"}]})


@app.post("/api/v1/paradas")
@require_auth(["admin", "producao", "operador"])
def registrar_parada():
    body = request.get_json(silent=True) or {}
    codigo_maquina = str(body.get("codigoMaquina") or "").strip()
    motivo = str(body.get("motivo") or "Outro").trim() if hasattr(str, "trim") else str(body.get("motivo") or "Outro").strip()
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
    comentario = str(body.get("comentarioRetomada") or "").strip() or None
    with db_transaction(write=True) as conn:
        parada = conn.execute("SELECT * FROM paradas_maquina WHERE id = ?", (id_parada,)).fetchone()
        if not parada:
            return error_response("PARADA_NAO_ENCONTRADA", "Registro de parada não encontrado.", status=404)

        param_row = conn.execute(
            "SELECT valor FROM parametros_sistema WHERE chave = 'comentario_parada_min'"
        ).fetchone()
        min_min = max(1, int(param_row["valor"]) if param_row else 15)
        try:
            inicio_dt = datetime.fromisoformat(parada["data_hora_inicio"].replace("Z", "+00:00"))
            elapsed_min = max(0, int((datetime.now(timezone.utc) - inicio_dt).total_seconds() // 60))
        except Exception:
            elapsed_min = 0

        if elapsed_min >= min_min and not comentario:
            return error_response(
                "PARADA_COMENTARIO_OBRIGATORIO",
                f"⚠️ Esta parada durou {elapsed_min} min (limite configurado: {min_min} min). Informe um comentário técnico antes de retomar.",
                status=422,
            )

        conn.execute(
            "UPDATE paradas_maquina SET status = 'Encerrada', data_hora_fim = ?, comentario_retomada = ? WHERE id = ?",
            (utc_now_iso(), comentario, id_parada),
        )
        conn.execute(
            "UPDATE centros_trabalho SET status = 'ativo', status_operacional = 'Ativa' WHERE codigo = ?",
            (parada["codigo_maquina"],),
        )
        append_audit(
            conn,
            g.user["name"],
            "Parada Encerrada / Retomada",
            f"Máquina: {parada['codigo_maquina']} por {op_nome}" + (f" | Comentário: {comentario}" if comentario else ""),
        )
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
    modo_liberacao = "estrito_100" if body.get("modoLiberacaoMontagem") == "estrito_100" else "jogo_completo"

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
                    "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)+COALESCE(refugo,0)), 0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'",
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
                    "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)),0) FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'",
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
                SET produto=?, produto_id=?, serie=?, quantidade=?, data_inicio=?, previsao_entrega=?, status=?, progresso=?, operador=?, prioridade=?, observacoes=?, status_estoque=?, modo_liberacao_montagem=?
                WHERE id=?
                """,
                (produto, produto_id, serie, quantidade, data_inicio, previsao_entrega, novo_status, novo_prog, operador, prioridade, observacoes, status_estoque, modo_liberacao, op_id),
            )
            snapshot = build_full_snapshot(conn)
            return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"✏️ Ordem {op_id} atualizada!", "tipo": "warning" if houve_reabertura else "success"}]})

        ids = [r["id"] for r in conn.execute("SELECT id FROM ordens_producao").fetchall()]
        max_num = max([int("".join(c for c in i if c.isdigit()) or 0) for i in ids], default=0)

        def next_op_id() -> tuple[str, str]:
            nonlocal max_num
            max_num += 1
            return f"OP-{max_num:03d}", f"DES-{max_num:03d}"

        prod_row = conn.execute("SELECT id, numero_desenho FROM produtos WHERE id = ?", (produto_id,)).fetchone() if produto_id else None
        reservas_auto, status_auto, sub_itens = calcular_reservas_para_produto_db(conn, produto_id, produto, quantidade)
        reservas_pai = reservas if reservas else reservas_auto
        status_pai = status_estoque if reservas else status_auto
        tipo_op_pai = "pai_montagem" if sub_itens else "padrao"

        novo_id, novo_des = next_op_id()
        conn.execute(
            """
            INSERT INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
            """,
            (novo_id, produto, produto_id, (prod_row["numero_desenho"] if prod_row else None) or novo_des, serie, quantidade, data_inicio, previsao_entrega, status, 100 if status == "concluido" else 0, operador, prioridade, observacoes, status_pai, tipo_op_pai, modo_liberacao),
        )
        etapa_inicial = registrar_etapas_roteiro_para_op(conn, novo_id, produto_id, produto, quantidade)
        conn.execute("UPDATE ordens_producao SET etapa_atual = ? WHERE id = ?", (etapa_inicial, novo_id))

        for r in reservas_pai:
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

        filhas_criadas: List[str] = []
        for sub in sub_itens:
            comp_id = int(sub["componente_produto_id"])
            comp_prod = conn.execute("SELECT id, nome, codigo, numero_desenho FROM produtos WHERE id = ?", (comp_id,)).fetchone()
            comp_nome = comp_prod["nome"] if comp_prod else (sub["componente_produto_nome"] or sub["material_nome"])
            fator = max(0.001, float(sub["qtd_pecas_por_produto"] or sub["quantidade_por_unidade"] or 1))
            qtd_filha = max(1, round(quantidade * fator))
            res_f, st_f, _ = calcular_reservas_para_produto_db(conn, comp_id, comp_nome, qtd_filha)

            filha_id, filha_des = next_op_id()
            filhas_criadas.append(filha_id)
            conn.execute(
                """
                INSERT INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planejado', 0, ?, ?, ?, ?, ?, 'filha_componente', ?)
                """,
                (filha_id, comp_nome, comp_id, (comp_prod["numero_desenho"] if comp_prod else None) or filha_des, comp_prod["codigo"] if comp_prod else serie, qtd_filha, data_inicio, previsao_entrega, operador, prioridade, f"OP Filha gerada automaticamente pela {novo_id} ({produto}).", st_f, novo_id, modo_liberacao),
            )
            et_f = registrar_etapas_roteiro_para_op(conn, filha_id, comp_id, comp_nome, qtd_filha)
            conn.execute("UPDATE ordens_producao SET etapa_atual = ? WHERE id = ?", (et_f, filha_id))
            for rf in res_f:
                qtd_res_f = round3(float(rf.get("quantidadeReservada") or 0))
                if qtd_res_f > 0:
                    conn.execute(
                        "UPDATE materiais_estoque SET reservado = ROUND(reservado + ?, 3) WHERE id = ?",
                        (qtd_res_f, int(rf["materialId"])),
                    )
                conn.execute(
                    """
                    INSERT INTO op_reservas_material
                      (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        filha_id,
                        int(rf["materialId"]),
                        rf["materialNome"],
                        round3(rf["quantidadeNecessaria"]),
                        qtd_res_f,
                        rf.get("unidade") or "un",
                        1 if rf.get("atendido") else 0,
                        round3(rf.get("faltante") or 0),
                        rf.get("detalheCalculo"),
                    ),
                )

        append_audit(
            conn,
            g.user["name"],
            "OP Pai + OPs Filhas Criadas (BOM Multinível)" if filhas_criadas else "Nova OP Criada & Matéria-Prima Reservada",
            f"{novo_id} - {produto} ({quantidade} un)" + (f" | Filhas: {', '.join(filhas_criadas)}" if filhas_criadas else ""),
        )
        snapshot = build_full_snapshot(conn)
    msg = (
        f"✅ OP Pai {novo_id} e {len(filhas_criadas)} OPs filhas ({', '.join(filhas_criadas)}) criadas!"
        if filhas_criadas
        else f"✅ Nova OP {novo_id} criada!"
    )
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": msg, "tipo": "success"}]}), 201


@app.delete("/api/v1/ordens/<op_id>")
@require_auth(["admin", "producao"])
def excluir_ordem(op_id: str):
    with db_transaction(write=True) as conn:
        op = conn.execute("SELECT * FROM ordens_producao WHERE id = ?", (op_id,)).fetchone()
        if not op:
            return error_response("OP_NAO_ENCONTRADA", "Ordem não encontrada.", status=404)
        filhas = [r["id"] for r in conn.execute("SELECT id FROM ordens_producao WHERE op_pai_id = ?", (op_id,)).fetchall()]
        for tid in filhas + [op_id]:
            for res in conn.execute("SELECT material_id, quantidade_reservada FROM op_reservas_material WHERE op_id = ?", (tid,)).fetchall():
                if float(res["quantidade_reservada"]) > 0:
                    conn.execute(
                        "UPDATE materiais_estoque SET reservado = MAX(0, ROUND(reservado - ?, 3)) WHERE id = ?",
                        (float(res["quantidade_reservada"]), res["material_id"]),
                    )
            conn.execute("DELETE FROM ordens_producao WHERE id = ?", (tid,))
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


@app.post("/api/v1/desenhos")
@require_auth(["admin", "engenheiro"])
def upload_desenho():
    body = request.get_json(silent=True) or {}
    produto_id = int(body.get("produtoId") or 0)
    op_id = str(body.get("opId") or "").strip() or None
    mime_type = str(body.get("mimeType") or "").strip().lower()
    raw_b64 = str(body.get("conteudoBase64") or "").strip()
    raw_name = str(body.get("nomeArquivo") or "").strip()

    ext = ALLOWED_DESENHO_MIMES.get(mime_type)
    if not ext:
        return error_response("MIME_NAO_PERMITIDO", "Formato não permitido. Envie PDF, PNG ou JPEG.", status=400)
    if not produto_id or not raw_b64:
        return error_response("DESENHO_DADOS_INCOMPLETOS", "Informe produto e arquivo.", status=400)

    clean_b64 = re.sub(r"^data:[^;]+;base64,", "", raw_b64, flags=re.IGNORECASE)
    try:
        raw_bytes = base64.b64decode(clean_b64, validate=True)
    except Exception:
        return error_response("ARQUIVO_INVALIDO", "Conteúdo base64 inválido.", status=400)

    if len(raw_bytes) == 0 or len(raw_bytes) > MAX_DESENHO_BYTES:
        return error_response("TAMANHO_EXCEDIDO", "Arquivo vazio ou excede 10 MB.", status=400)
    if not validate_magic_bytes(mime_type, raw_bytes):
        return error_response("ARQUIVO_CORROMPIDO", "Assinatura binária não corresponde ao tipo informado.", status=400)

    with db_transaction(write=False) as conn:
        prod = conn.execute("SELECT id, nome FROM produtos WHERE id = ?", (produto_id,)).fetchone()
        if not prod:
            return error_response("PRODUTO_NAO_ENCONTRADO", "Produto não encontrado.", status=404)
        if op_id:
            if not conn.execute("SELECT id FROM ordens_producao WHERE id = ?", (op_id,)).fetchone():
                return error_response("OP_NAO_ENCONTRADA", f"OP {op_id} não encontrada.", status=404)

    nome_arquivo = sanitize_display_filename(raw_name, ext)
    disk_name = f"{int(datetime.now(timezone.utc).timestamp() * 1000)}-{uuid.uuid4()}{ext}"
    disk_path = (UPLOADS_DESENHOS_DIR / disk_name).resolve()
    if not str(disk_path).startswith(str(UPLOADS_DESENHOS_DIR) + os.sep):
        return error_response("CAMINHO_INVALIDO", "Caminho de arquivo inválido.", status=400)

    disk_path.write_bytes(raw_bytes)
    try:
        with db_transaction(write=True) as conn:
            conn.execute(
                """
                INSERT INTO desenhos_anexos
                  (produto_id, op_id, nome_arquivo, mime_type, tamanho_bytes, caminho_disco, enviado_por, criado_em)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (produto_id, op_id, nome_arquivo, mime_type, len(raw_bytes), disk_name, g.user["name"], utc_now_iso()),
            )
            append_audit(conn, g.user["name"], "Desenho Técnico Anexado", f"Produto #{produto_id} | {nome_arquivo}")
            snapshot = build_full_snapshot(conn)
    except Exception:
        if disk_path.exists():
            disk_path.unlink(missing_ok=True)
        raise

    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"📐 Desenho '{nome_arquivo}' anexado!", "tipo": "success"}]}), 201


@app.get("/api/v1/desenhos/<int:id_desenho>/arquivo")
@require_auth()
def get_desenho_arquivo(id_desenho: int):
    with db_transaction(write=False) as conn:
        row = conn.execute("SELECT nome_arquivo, mime_type, caminho_disco FROM desenhos_anexos WHERE id = ?", (id_desenho,)).fetchone()
    if not row:
        return error_response("DESENHO_NAO_ENCONTRADO", "Desenho não encontrado.", status=404)
    resolved = (UPLOADS_DESENHOS_DIR / Path(row["caminho_disco"]).name).resolve()
    if not str(resolved).startswith(str(UPLOADS_DESENHOS_DIR) + os.sep) or not resolved.is_file():
        return error_response("ARQUIVO_DESENHO_AUSENTE", "Arquivo físico não encontrado.", status=404)
    resp = make_response(resolved.read_bytes())
    safe_disp = re.sub(r'["\\\r\n]', "_", row["nome_arquivo"] or "desenho")
    resp.headers["Content-Type"] = row["mime_type"]
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Cache-Control"] = "private, max-age=300"
    resp.headers["Content-Disposition"] = f'inline; filename="{safe_disp}"'
    return resp


@app.delete("/api/v1/desenhos/<int:id_desenho>")
@require_auth(["admin", "engenheiro"])
def delete_desenho(id_desenho: int):
    with db_transaction(write=True) as conn:
        row = conn.execute("SELECT nome_arquivo, caminho_disco FROM desenhos_anexos WHERE id = ?", (id_desenho,)).fetchone()
        if not row:
            return error_response("DESENHO_NAO_ENCONTRADO", "Desenho não encontrado.", status=404)
        conn.execute("DELETE FROM desenhos_anexos WHERE id = ?", (id_desenho,))
        append_audit(conn, g.user["name"], "Desenho Técnico Excluído", f"{row['nome_arquivo']} (#{id_desenho})")
        snapshot = build_full_snapshot(conn)
    resolved = (UPLOADS_DESENHOS_DIR / Path(row["caminho_disco"]).name).resolve()
    if str(resolved).startswith(str(UPLOADS_DESENHOS_DIR) + os.sep) and resolved.is_file():
        resolved.unlink(missing_ok=True)
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": f"🗑️ Desenho '{row['nome_arquivo']}' removido.", "tipo": "warning"}]})


@app.put("/api/v1/sistema/parametros")
@require_auth(["admin"])
def update_parametros():
    body = request.get_json(silent=True) or {}
    fim_turno = str(body.get("fimTurno") or "22:00").strip()
    comentario_min = int(body.get("comentarioParadaMin") or 15)
    oee_meta = int(body["oeeMetaPadrao"]) if "oeeMetaPadrao" in body and body["oeeMetaPadrao"] is not None else None
    retencao_dias = int(body["retencaoBackupDias"]) if "retencaoBackupDias" in body and body["retencaoBackupDias"] is not None else None

    if not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", fim_turno):
        return error_response("HORARIO_INVALIDO", "Informe horário no formato HH:MM.", status=400)
    if comentario_min < 1 or comentario_min > 1440:
        return error_response("MINUTOS_INVALIDOS", "Informe entre 1 e 1440 minutos.", status=400)
    if oee_meta is not None and (oee_meta < 1 or oee_meta > 100):
        return error_response("OEE_META_INVALIDA", "Meta OEE deve ficar entre 1 e 100%.", status=400)
    if retencao_dias is not None and (retencao_dias < 1 or retencao_dias > 365):
        return error_response("RETENCAO_INVALIDA", "Retenção deve ficar entre 1 e 365 dias.", status=400)

    with db_transaction(write=True) as conn:
        now = utc_now_iso()
        upsert_sql = "INSERT INTO parametros_sistema (chave, valor, atualizado_em) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em"
        conn.execute(upsert_sql, ("fim_turno", fim_turno, now))
        conn.execute(upsert_sql, ("comentario_parada_min", str(comentario_min), now))
        if oee_meta is not None:
            conn.execute(upsert_sql, ("oee_meta_padrao", str(oee_meta), now))
        if retencao_dias is not None:
            conn.execute(upsert_sql, ("retencao_backup_dias", str(retencao_dias), now))
        append_audit(conn, g.user["name"], "Parâmetros Operacionais Atualizados", f"Fim de Turno: {fim_turno} | Parada >= {comentario_min} min")
        snapshot = build_full_snapshot(conn)
    publish_andon_event("parametros_atualizados", {"fimTurno": fim_turno, "comentarioParadaMin": comentario_min})
    return jsonify({"ok": True, "data": snapshot, "notifications": [{"mensagem": "⚙️ Parâmetros operacionais atualizados!", "tipo": "success"}]})


def _diff_minutes(start_iso: str, end_iso: str | None) -> float:
    try:
        s_dt = datetime.fromisoformat(str(start_iso).replace("Z", "+00:00"))
        e_dt = datetime.fromisoformat(str(end_iso).replace("Z", "+00:00")) if end_iso else datetime.now(timezone.utc)
        return max(0.0, (e_dt - s_dt).total_seconds() / 60.0)
    except ValueError:
        return 0.0


def _in_date_range(iso_val: str | None, d_ini: str, d_fim: str) -> bool:
    if not iso_val:
        return not d_ini and not d_fim
    day = str(iso_val)[:10]
    if d_ini and day < d_ini:
        return False
    if d_fim and day > d_fim:
        return False
    return True


@app.get("/api/v1/apontamentos/historico")
@require_auth()
def apontamentos_historico():
    busca = str(request.args.get("busca") or "").strip().lower()
    operador = str(request.args.get("operador") or "").strip()
    maquina = str(request.args.get("maquina") or "").strip()
    status = str(request.args.get("status") or "").strip()
    d_ini = str(request.args.get("dataInicio") or "").strip()
    d_fim = str(request.args.get("dataFim") or "").strip()
    page = max(1, int(request.args.get("page") or 1))
    page_size = max(1, min(100, int(request.args.get("pageSize") or 20)))

    where = []
    params: List[Any] = []
    if busca:
        like = f"%{busca}%"
        where.append("(LOWER(op_id) LIKE ? OR LOWER(operador_nome) LIKE ? OR LOWER(operador_matricula) LIKE ? OR LOWER(codigo_maquina) LIKE ? OR LOWER(descricao_etapa) LIKE ?)")
        params.extend([like, like, like, like, like])
    if operador:
        where.append("operador_matricula = ?")
        params.append(operador)
    if maquina:
        where.append("codigo_maquina = ?")
        params.append(maquina)
    if status:
        if status in {"Pendente", "Rejeitado", "Aprovado"}:
            where.append("validacao_status = ?")
        else:
            where.append("status = ?")
        params.append(status)
    if re.match(r"^\d{4}-\d{2}-\d{2}$", d_ini):
        where.append("SUBSTR(data_hora_inicio, 1, 10) >= ?")
        params.append(d_ini)
    if re.match(r"^\d{4}-\d{2}-\d{2}$", d_fim):
        where.append("SUBSTR(data_hora_inicio, 1, 10) <= ?")
        params.append(d_fim)

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""
    with db_transaction(write=False) as conn:
        total = int(conn.execute(f"SELECT COUNT(*) FROM apontamentos_mes {where_sql}", params).fetchone()[0])
        total_pages = max(1, (total + page_size - 1) // page_size)
        safe_page = min(page, total_pages)
        offset = (safe_page - 1) * page_size
        rows = conn.execute(
            f"SELECT * FROM apontamentos_mes {where_sql} ORDER BY id DESC LIMIT ? OFFSET ?",
            [*params, page_size, offset],
        ).fetchall()

    items = [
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
            "validacaoStatus": r["validacao_status"] or "Aprovado",
            "fechadoAutomaticamente": bool(r["fechado_automaticamente"]),
            "validadoPor": r["validado_por"],
            "validadoEm": r["validado_em"],
            "justificativaSupervisor": r["justificativa_supervisor"],
        }
        for r in rows
    ]
    return jsonify({"items": items, "total": total, "page": safe_page, "pageSize": page_size, "totalPages": total_pages})


@app.get("/api/v1/relatorios/oee-maquinas")
@require_auth(["admin", "engenheiro", "producao"])
def relatorio_oee_maquinas():
    maquina = str(request.args.get("maquina") or "").strip()
    d_ini = str(request.args.get("dataInicio") or "").strip()
    d_fim = str(request.args.get("dataFim") or "").strip()
    with db_transaction(write=False) as conn:
        snap = build_full_snapshot(conn)
    meta_oee = snap["parametrosSistema"].get("oeeMetaPadrao", 85)
    etapa_tempo = {
        f"{op['id']}::{et['numeroEtapa']}": et.get("tempoCicloMinutos", 15)
        for op in snap["ordens"]
        for et in op.get("etapas", [])
    }
    items = []
    for c in snap["centros"]:
        if maquina and c["codigo"] != maquina:
            continue
        cap_h = max(1.0, float(c.get("capacidadeHorasDia") or 8))
        aps = [
            a for a in snap["apontamentos"]
            if a["codigoMaquina"] == c["codigo"]
            and a["status"] == "Concluido"
            and a.get("validacaoStatus") != "Rejeitado"
            and _in_date_range(a.get("dataHoraInicio"), d_ini, d_fim)
        ]
        pars = [
            p for p in snap["paradas"]
            if p["codigoMaquina"] == c["codigo"]
            and _in_date_range(p.get("dataHoraInicio"), d_ini, d_fim)
        ]
        boas = sum(int(a.get("qtdBoas") or 0) for a in aps)
        refugo = sum(int(a.get("refugo") or 0) for a in aps)
        min_trab = round(sum(_diff_minutes(a["dataHoraInicio"], a.get("dataHoraFim")) for a in aps))
        min_par = round(sum(_diff_minutes(p["dataHoraInicio"], p.get("dataHoraFim")) for p in pars))
        plan_min = max(cap_h * 60.0, float(min_trab + min_par))
        disp = max(0, min(100, round(((plan_min - min_par) / plan_min) * 100))) if plan_min > 0 else 100
        if any(p["status"] == "Ativa" for p in pars) and min_par == 0:
            disp = min(disp, 85)
        min_ideais = sum(((a.get("qtdBoas") or 0) + (a.get("refugo") or 0)) * etapa_tempo.get(f"{a['numOp']}::{a['numeroEtapa']}", 15) for a in aps)
        perf = max(1, min(100, round((min_ideais / min_trab) * 100))) if min_trab > 0 and min_ideais > 0 else max(1, min(100, round(c.get("eficiencia", 90))))
        total_p = boas + refugo
        qual = round((boas / total_p) * 100) if total_p > 0 else 100
        oee = round((disp * perf * qual) / 10000)
        items.append({
            "codigoMaquina": c["codigo"],
            "nomeMaquina": c["nome"],
            "capacidadeHorasDia": cap_h,
            "disponibilidade": disp,
            "performance": perf,
            "qualidade": qual,
            "oee": oee,
            "pecasBoas": boas,
            "refugo": refugo,
            "minutosTrabalhados": min_trab,
            "minutosParados": min_par,
            "metaOee": meta_oee,
        })
    return jsonify({"items": items})


@app.get("/api/v1/relatorios/pareto-paradas")
@require_auth(["admin", "engenheiro", "producao"])
def relatorio_pareto_paradas():
    maquina = str(request.args.get("maquina") or "").strip()
    d_ini = str(request.args.get("dataInicio") or "").strip()
    d_fim = str(request.args.get("dataFim") or "").strip()
    with db_transaction(write=False) as conn:
        snap = build_full_snapshot(conn)
    grouped: Dict[str, Dict[str, Any]] = {}
    for p in snap["paradas"]:
        if maquina and p["codigoMaquina"] != maquina:
            continue
        if not _in_date_range(p.get("dataHoraInicio"), d_ini, d_fim):
            continue
        m = p["motivo"]
        cur = grouped.setdefault(m, {"ocorrencias": 0, "minutos": 0.0})
        cur["ocorrencias"] += 1
        cur["minutos"] += _diff_minutes(p["dataHoraInicio"], p.get("dataHoraFim"))
    ordenados = sorted(
        [{"motivo": k, "ocorrencias": v["ocorrencias"], "minutosPerdidos": round(v["minutos"], 1)} for k, v in grouped.items()],
        key=lambda x: x["minutosPerdidos"],
        reverse=True,
    )
    total_min = sum(x["minutosPerdidos"] for x in ordenados)
    acum = 0.0
    for item in ordenados:
        pct = round((item["minutosPerdidos"] / total_min) * 100, 1) if total_min > 0 else 0.0
        acum = min(100.0, round(acum + pct, 1))
        item["percentualIsolado"] = pct
        item["percentualAcumulado"] = acum
    return jsonify({"items": ordenados})


@app.get("/api/v1/relatorios/aging-ops")
@require_auth(["admin", "engenheiro", "producao"])
def relatorio_aging_ops():
    apenas_abertas = request.args.get("apenasAbertas") == "true"
    with db_transaction(write=False) as conn:
        snap = build_full_snapshot(conn)
    now = datetime.now(timezone.utc)
    hoje_str = now.strftime("%Y-%m-%d")
    items = []
    for o in snap["ordens"]:
        if apenas_abertas and o["status"] == "concluido":
            continue
        try:
            ini_dt = datetime.fromisoformat(o["dataInicio"]).replace(tzinfo=timezone.utc)
            dias = max(0, (now - ini_dt).days)
        except ValueError:
            dias = 0
        etapas = o.get("etapas") or []
        boas_fin = (
            sum(
                int(a.get("qtdBoas") or 0)
                for a in snap["apontamentos"]
                if a["numOp"] == o["id"] and a["numeroEtapa"] == etapas[-1]["numeroEtapa"] and a["status"] == "Concluido" and a.get("validacaoStatus") != "Rejeitado"
            )
            if etapas
            else round((o["progresso"] / 100.0) * o["quantidade"])
        )
        produzidas = max(o["quantidade"], boas_fin) if o["status"] == "concluido" else boas_fin
        saldo = max(0, o["quantidade"] - produzidas)
        atrasada = o["status"] != "concluido" and bool(o.get("previsaoEntrega")) and str(o["previsaoEntrega"]) < hoje_str
        items.append({
            "opId": o["id"],
            "produto": o["produto"],
            "numeroDesenho": o.get("numeroDesenho") or "-",
            "status": o["status"],
            "dataInicio": o["dataInicio"],
            "previsaoEntrega": o.get("previsaoEntrega"),
            "diasAberta": dias,
            "atrasada": atrasada,
            "meta": o["quantidade"],
            "produzidas": produzidas,
            "saldo": saldo,
            "progresso": o["progresso"],
        })
    items.sort(key=lambda x: x["diasAberta"], reverse=True)
    return jsonify({"items": items})


@app.get("/api/v1/relatorios/produtividade")
@require_auth(["admin", "engenheiro", "producao"])
def relatorio_produtividade():
    f_op = str(request.args.get("operador") or "").strip()
    f_maq = str(request.args.get("maquina") or "").strip()
    d_ini = str(request.args.get("dataInicio") or "").strip()
    d_fim = str(request.args.get("dataFim") or "").strip()
    with db_transaction(write=False) as conn:
        snap = build_full_snapshot(conn)
    stats: Dict[str, Dict[str, Any]] = {}
    op_meta = {o["matricula"]: o for o in snap["operadores"]}
    for o in snap["operadores"]:
        if f_op and o["matricula"] != f_op:
            continue
        stats[o["matricula"]] = {"nome": o["nome"], "turno": o["turno"], "total": 0, "min": 0.0, "boas": 0, "refugo": 0}
    for a in snap["apontamentos"]:
        if a["status"] != "Concluido" or a.get("validacaoStatus") == "Rejeitado":
            continue
        if f_op and a["operadorMatricula"] != f_op:
            continue
        if f_maq and a["codigoMaquina"] != f_maq:
            continue
        if not _in_date_range(a.get("dataHoraInicio"), d_ini, d_fim):
            continue
        mat = a["operadorMatricula"]
        cur = stats.setdefault(mat, {"nome": op_meta.get(mat, {}).get("nome", a["operadorNome"]), "turno": op_meta.get(mat, {}).get("turno", "Turno A"), "total": 0, "min": 0.0, "boas": 0, "refugo": 0})
        cur["total"] += 1
        cur["min"] += _diff_minutes(a["dataHoraInicio"], a.get("dataHoraFim"))
        cur["boas"] += int(a.get("qtdBoas") or 0)
        cur["refugo"] += int(a.get("refugo") or 0)
    items = []
    for mat, s in stats.items():
        tot = s["boas"] + s["refugo"]
        qual = round((s["boas"] / tot) * 100, 1) if tot > 0 else 100.0
        hrs = s["min"] / 60.0
        pph = round(s["boas"] / hrs, 1) if hrs > 0 else float(s["boas"])
        items.append({
            "matricula": mat,
            "nome": s["nome"],
            "turno": s["turno"],
            "totalApontamentos": s["total"],
            "minutosTrabalhados": round(s["min"]),
            "pecasBoas": s["boas"],
            "refugo": s["refugo"],
            "taxaQualidade": qual,
            "pecasPorHora": pph,
        })
    items.sort(key=lambda x: x["pecasBoas"], reverse=True)
    return jsonify({"items": items})


@app.get("/api/v1/aps/carga-maquinas")
@require_auth(["admin", "engenheiro", "producao"])
def aps_carga_maquinas():
    from domain_rules import calcular_carga_maquinas_aps

    raw_base = str(request.args.get("dataBase") or "").strip()
    if raw_base and not re.match(r"^\d{4}-\d{2}-\d{2}$", raw_base):
        return error_response("DATA_INVALIDA", "Informe dataBase válida no formato YYYY-MM-DD.", status=400)
    try:
        horizonte = max(7, min(60, int(request.args.get("horizonteDias") or 14)))
    except ValueError:
        horizonte = 14
    modo = "finita" if request.args.get("modo") == "finita" else "infinita"
    incluir_fds = request.args.get("incluirFinsDeSemana") == "true"
    maquina = str(request.args.get("maquina") or "").strip() or None

    with db_transaction(write=False) as conn:
        snap = build_full_snapshot(conn)
    resultado = calcular_carga_maquinas_aps(
        ordens=snap["ordens"],
        centros=snap["centros"],
        data_base_iso=raw_base or None,
        horizonte_dias=horizonte,
        modo=modo,
        incluir_fins_de_semana=incluir_fds,
        filtro_maquina=maquina,
    )
    return jsonify(resultado)


@app.patch("/api/v1/aps/ordens/<op_id>/cronograma")
@require_auth(["admin", "producao"])
def aps_reagendar_ordem(op_id: str):
    body = request.get_json(silent=True) or {}
    d_ini = str(body.get("dataInicio") or "").strip() or None
    if "previsaoEntrega" in body:
        raw_prev = body.get("previsaoEntrega")
        prev_ent = None if raw_prev in (None, "") else str(raw_prev).strip()
        has_prev = True
    else:
        prev_ent = None
        has_prev = False
    prio = str(body.get("prioridade") or "").strip() or None

    if d_ini and not re.match(r"^\d{4}-\d{2}-\d{2}$", d_ini):
        return error_response("DATA_INVALIDA", "Data de início deve estar no formato YYYY-MM-DD.", status=400)
    if has_prev and prev_ent is not None and not re.match(r"^\d{4}-\d{2}-\d{2}$", prev_ent):
        return error_response("DATA_INVALIDA", "Previsão de entrega deve estar no formato YYYY-MM-DD.", status=400)
    if prio and prio not in {"baixa", "media", "alta", "urgente"}:
        return error_response("PRIORIDADE_INVALIDA", "Prioridade inválida.", status=400)

    with db_transaction(write=True) as conn:
        alvo = conn.execute(
            "SELECT id, produto, data_inicio, previsao_entrega, prioridade FROM ordens_producao WHERE id = ?",
            (op_id,),
        ).fetchone()
        if not alvo:
            return error_response("OP_NAO_ENCONTRADA", f"OP {op_id} não encontrada.", status=404)
        next_ini = d_ini or alvo["data_inicio"]
        next_prev = prev_ent if has_prev else alvo["previsao_entrega"]
        next_prio = prio or alvo["prioridade"] or "media"
        conn.execute(
            "UPDATE ordens_producao SET data_inicio = ?, previsao_entrega = ?, prioridade = ? WHERE id = ?",
            (next_ini, next_prev, next_prio, op_id),
        )
        append_audit(
            conn,
            g.user["name"],
            "OP Reagendada (APS)",
            f"{op_id} ({alvo['produto']}) | Início: {next_ini} | Entrega: {next_prev or '-'} | Prioridade: {next_prio}",
        )
        snapshot = build_full_snapshot(conn)

    publish_andon_event("ordem_atualizada", {"opId": op_id})
    return jsonify(
        {
            "ok": True,
            "data": snapshot,
            "notifications": [
                {"mensagem": f"📅 Cronograma da OP {op_id} atualizado ({next_ini} · {next_prio.upper()})!", "tipo": "success"}
            ],
        }
    )


def _build_saude_info(conn) -> Dict[str, Any]:
    db_size = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    wal_path = Path(str(DB_PATH) + "-wal")
    wal_size = wal_path.stat().st_size if wal_path.exists() else 0
    desenhos_bytes = int(conn.execute("SELECT COALESCE(SUM(tamanho_bytes), 0) FROM desenhos_anexos").fetchone()[0])
    backups_bytes = int(conn.execute("SELECT COALESCE(SUM(tamanho_bytes), 0) FROM backups_historico").fetchone()[0])
    total_ordens = int(conn.execute("SELECT COUNT(*) FROM ordens_producao").fetchone()[0])
    total_aps = int(conn.execute("SELECT COUNT(*) FROM apontamentos_mes").fetchone()[0])
    total_paradas = int(conn.execute("SELECT COUNT(*) FROM paradas_maquina").fetchone()[0])
    total_aud = int(conn.execute("SELECT COUNT(*) FROM logs_auditoria").fetchone()[0])
    p_rows = {r["chave"]: r["valor"] for r in conn.execute("SELECT chave, valor FROM parametros_sistema").fetchall()}
    retencao = max(1, min(365, int(p_rows.get("retencao_backup_dias", "30") or "30")))
    oee_meta = max(1, min(100, int(p_rows.get("oee_meta_padrao", "85") or "85")))
    b_rows = conn.execute("SELECT * FROM backups_historico ORDER BY id DESC LIMIT 50").fetchall()
    backups = [
        {
            "id": b["id"],
            "arquivoNome": b["arquivo_nome"],
            "tamanhoBytes": b["tamanho_bytes"],
            "tipo": b["tipo"],
            "criadoPor": b["criado_por"],
            "criadoEm": b["criado_em"],
        }
        for b in b_rows
    ]
    ultimo = backups[0]["criadoEm"] if backups else None
    horas_desde = None
    if ultimo:
        try:
            u_dt = datetime.fromisoformat(str(ultimo).replace("Z", "+00:00"))
            horas_desde = round((datetime.now(timezone.utc) - u_dt).total_seconds() / 3600.0, 1)
        except ValueError:
            horas_desde = None
    alerta_24h = ultimo is None or (horas_desde is not None and horas_desde >= 24.0)
    return {
        "dbSizeBytes": db_size,
        "walSizeBytes": wal_size,
        "desenhosBytes": desenhos_bytes,
        "backupsTotalBytes": backups_bytes,
        "totalOrdens": total_ordens,
        "totalApontamentos": total_aps,
        "totalParadas": total_paradas,
        "totalAuditoria": total_aud,
        "uptimeSeconds": int(time.time() - APP_START_TS),
        "ultimoBackupEm": ultimo,
        "horasDesdeUltimoBackup": horas_desde,
        "alertaSemBackup24h": alerta_24h,
        "retencaoBackupDias": retencao,
        "oeeMetaPadrao": oee_meta,
        "backups": backups,
    }


@app.get("/api/v1/sistema/saude")
@require_auth(["admin", "producao"])
def sistema_saude():
    with db_transaction(write=False) as conn:
        return jsonify(_build_saude_info(conn))


@app.post("/api/v1/sistema/backup-automatico")
@require_auth(["admin"])
def sistema_backup_automatico():
    body = request.get_json(silent=True) or {}
    tipo = "automatico" if body.get("tipo") == "automatico" else "manual"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    file_name = f"fabrica_pro_{stamp}_{uuid.uuid4().hex[:6]}.db"
    target = (BACKUPS_DIR / file_name).resolve()
    if not str(target).startswith(str(BACKUPS_DIR) + os.sep):
        return error_response("CAMINHO_INVALIDO", "Caminho de backup inválido.", status=400)

    with db_transaction(write=True) as conn:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        shutil.copy2(DB_PATH, target)
        size_b = target.stat().st_size
        ret_row = conn.execute("SELECT valor FROM parametros_sistema WHERE chave = 'retencao_backup_dias'").fetchone()
        ret_dias = max(1, min(365, int((ret_row["valor"] if ret_row else "30") or "30")))
        cutoff = (datetime.now(timezone.utc) - timedelta(days=ret_dias)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        olds = conn.execute("SELECT arquivo_nome FROM backups_historico WHERE criado_em < ?", (cutoff,)).fetchall()
        conn.execute(
            "INSERT INTO backups_historico (arquivo_nome, tamanho_bytes, tipo, criado_por, criado_em) VALUES (?, ?, ?, ?, ?)",
            (file_name, size_b, tipo, g.user["name"], utc_now_iso()),
        )
        if olds:
            conn.execute("DELETE FROM backups_historico WHERE criado_em < ?", (cutoff,))
        append_audit(conn, g.user["name"], "Backup Físico SQLite Gerado", f"{file_name} ({round(size_b / 1024)} KB)")
        saude = _build_saude_info(conn)

    for old in olds:
        old_p = (BACKUPS_DIR / Path(old["arquivo_nome"]).name).resolve()
        if str(old_p).startswith(str(BACKUPS_DIR) + os.sep) and old_p.is_file():
            old_p.unlink(missing_ok=True)
    return jsonify({"ok": True, "saude": saude, "notifications": [{"mensagem": f"💾 Backup '{file_name}' gerado no servidor!", "tipo": "success"}]}), 201


@app.get("/api/v1/sistema/backups/<int:backup_id>/download")
@require_auth(["admin"])
def download_backup(backup_id: int):
    with db_transaction(write=False) as conn:
        row = conn.execute("SELECT arquivo_nome FROM backups_historico WHERE id = ?", (backup_id,)).fetchone()
    if not row:
        return error_response("BACKUP_NAO_ENCONTRADO", "Backup não encontrado.", status=404)
    safe_name = Path(row["arquivo_nome"]).name
    resolved = (BACKUPS_DIR / safe_name).resolve()
    if not str(resolved).startswith(str(BACKUPS_DIR) + os.sep) or not resolved.is_file():
        return error_response("ARQUIVO_BACKUP_AUSENTE", "Arquivo físico ausente.", status=404)
    resp = make_response(resolved.read_bytes())
    resp.headers["Content-Type"] = "application/octet-stream"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    return resp


@app.post("/api/v1/sistema/reset")
@require_auth(["admin"])
def sistema_reset():
    with db_transaction(write=True) as conn:
        disk_files = [r["caminho_disco"] for r in conn.execute("SELECT caminho_disco FROM desenhos_anexos").fetchall()]
        for tbl in [
            "desenhos_anexos",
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
    for fn in disk_files:
        resolved = (UPLOADS_DESENHOS_DIR / Path(fn).name).resolve()
        if str(resolved).startswith(str(UPLOADS_DESENHOS_DIR) + os.sep):
            resolved.unlink(missing_ok=True)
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
