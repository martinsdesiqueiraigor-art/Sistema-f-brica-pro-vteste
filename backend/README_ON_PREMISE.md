# Backend On-Premise — Sistema Fábrica PRO (Flask + SQLite + JWT)

## Instalação em Servidor Local (Windows ou Linux)

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux:   source .venv/bin/activate
pip install -r backend/requirements.txt
```

## Variáveis de Ambiente Recomendadas

- `ADMIN_PASSCODE`: senha inicial/mestra do usuário `admin` (se omitida, a tela de login exibe a configuração inicial de primeiro acesso).
- `JWT_SECRET`: segredo de assinatura JWT HS256 (recomendado definir string aleatória longa em produção).
- `FLASK_PORT`: porta HTTP (padrão `5000`).

## Execução em Produção (LAN Fabril)

Primeiro gere o frontend com `npm run build` na raiz do projeto, depois suba o servidor:

- **Windows (Waitress)**:
  ```bash
  waitress-serve --host=0.0.0.0 --port=5000 backend.app:app
  ```
- **Linux (Gunicorn com workers compatíveis com SSE)**:
  ```bash
  gunicorn --bind 0.0.0.0:5000 --worker-class gthread --threads 8 backend.app:app
  ```

O banco SQLite é criado automaticamente em `data/fabrica_pro.db` com `PRAGMA journal_mode = WAL` e `PRAGMA foreign_keys = ON`.
