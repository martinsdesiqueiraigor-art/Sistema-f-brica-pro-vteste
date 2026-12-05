import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from functools import wraps
from typing import Any, Callable, Dict, Iterable, Optional

import jwt
from flask import g, jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash

from db import db_transaction

JWT_SECRET = os.environ.get("JWT_SECRET") or secrets.token_hex(32)
JWT_ALGORITHM = "HS256"
TOKEN_TTL_HOURS = 12


def get_env_admin_passcode() -> str:
    return (os.environ.get("ADMIN_PASSCODE") or "").strip()


def error_response(code: str, message: str, status: int = 400, details: Optional[Dict[str, Any]] = None):
    payload: Dict[str, Any] = {"error": {"code": code, "message": message}}
    if details is not None:
        payload["error"]["details"] = details
    return jsonify(payload), status


def hash_password(password: str) -> str:
    return generate_password_hash(password, method="scrypt")


def verify_password(password: str, stored_hash: str) -> bool:
    return check_password_hash(stored_hash, password)


def issue_jwt(user: Dict[str, Any]) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user["username"],
        "name": user["name"],
        "role": user["role"],
        "matricula": user.get("matricula"),
        "turno": user.get("turno"),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=TOKEN_TTL_HOURS)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_bearer_token() -> Optional[Dict[str, Any]]:
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        return None


def require_auth(roles: Optional[Iterable[str]] = None):
    allowed = set(roles) if roles else None

    def decorator(fn: Callable):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            claims = decode_bearer_token()
            if not claims:
                return error_response(
                    "AUTH_REQUIRED",
                    "Sessão inválida ou expirada. Faça login novamente.",
                    status=401,
                )
            if allowed and claims.get("role") not in allowed:
                return error_response(
                    "FORBIDDEN_ROLE",
                    "Seu perfil não possui permissão para esta operação.",
                    status=403,
                )
            g.user = {
                "username": claims["sub"],
                "name": claims.get("name", claims["sub"]),
                "role": claims["role"],
                "matricula": claims.get("matricula"),
                "turno": claims.get("turno"),
            }
            return fn(*args, **kwargs)

        return wrapper

    return decorator


def get_auth_status() -> Dict[str, Any]:
    env_pass = get_env_admin_passcode()
    with db_transaction(write=False) as conn:
        admin_count = conn.execute(
            "SELECT COUNT(*) FROM usuarios WHERE role = 'admin' AND ativo = 1"
        ).fetchone()[0]
        user_count = conn.execute("SELECT COUNT(*) FROM usuarios WHERE ativo = 1").fetchone()[0]
    return {
        "adminConfigured": bool(env_pass) or admin_count > 0,
        "envPasscodeActive": bool(env_pass),
        "usuarioCount": int(user_count),
    }


def authenticate_user_detailed(username: str, password: str) -> Dict[str, Any]:
    username_clean = username.strip()
    if not username_clean or not password:
        return {"ok": False, "code": "MISSING_CREDENTIALS", "message": "Informe usuário e senha.", "status": 400}

    env_pass = get_env_admin_passcode()
    if env_pass and username_clean.lower() == "admin":
        if hmac.compare_digest(password.encode("utf-8"), env_pass.encode("utf-8")):
            return {
                "ok": True,
                "user": {
                    "username": "admin",
                    "name": "Administrador PCP",
                    "role": "admin",
                    "matricula": None,
                    "turno": "Turno A",
                    "trocarSenhaProximoAcesso": False,
                },
            }
        return {"ok": False, "code": "INVALID_CREDENTIALS", "message": "Usuário ou senha inválidos.", "status": 401}

    now = datetime.now(timezone.utc)
    with db_transaction(write=True) as conn:
        row = conn.execute(
            """
            SELECT username, name, matricula, role, turno, password_hash, ativo,
                   trocar_senha_proximo_acesso, tentativas_falhas, bloqueado_ate
            FROM usuarios WHERE username = ?
            """,
            (username_clean,),
        ).fetchone()
        if not row or not row["ativo"]:
            return {"ok": False, "code": "INVALID_CREDENTIALS", "message": "Usuário ou senha inválidos.", "status": 401}

        if row["bloqueado_ate"]:
            try:
                lock_dt = datetime.fromisoformat(str(row["bloqueado_ate"]).replace("Z", "+00:00"))
                if lock_dt > now:
                    mins = max(1, int((lock_dt - now).total_seconds() // 60) + 1)
                    return {
                        "ok": False,
                        "code": "ACCOUNT_LOCKED",
                        "message": f"Conta temporariamente bloqueada. Aguarde {mins} min ou solicite desbloqueio ao Admin.",
                        "status": 429,
                    }
            except ValueError:
                pass

        if not verify_password(password, row["password_hash"]):
            next_tries = int(row["tentativas_falhas"] or 0) + 1
            should_lock = next_tries >= 5
            lock_until = (now + timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%S.000Z") if should_lock else None
            conn.execute(
                "UPDATE usuarios SET tentativas_falhas = ?, bloqueado_ate = ? WHERE username = ?",
                (next_tries, lock_until, row["username"]),
            )
            if should_lock:
                conn.execute(
                    "INSERT INTO logs_auditoria (usuario, acao, detalhes, data) VALUES (?, ?, ?, ?)",
                    (
                        row["username"],
                        "Conta Bloqueada (Segurança)",
                        f"Bloqueio temporário de 15 minutos após {next_tries} falhas de login.",
                        now.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                    ),
                )
                return {
                    "ok": False,
                    "code": "ACCOUNT_LOCKED",
                    "message": "Conta bloqueada por 15 minutos após 5 tentativas inválidas.",
                    "status": 429,
                }
            return {"ok": False, "code": "INVALID_CREDENTIALS", "message": "Usuário ou senha inválidos.", "status": 401}

        if int(row["tentativas_falhas"] or 0) > 0 or row["bloqueado_ate"]:
            conn.execute(
                "UPDATE usuarios SET tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?",
                (row["username"],),
            )

        return {
            "ok": True,
            "user": {
                "username": row["username"],
                "name": row["name"],
                "role": row["role"],
                "matricula": row["matricula"],
                "turno": row["turno"],
                "trocarSenhaProximoAcesso": bool(row["trocar_senha_proximo_acesso"]),
            },
        }


def authenticate_user(username: str, password: str) -> Optional[Dict[str, Any]]:
    res = authenticate_user_detailed(username, password)
    return res["user"] if res.get("ok") else None
