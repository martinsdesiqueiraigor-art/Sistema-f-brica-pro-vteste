import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApiRouter } from './server/routes.ts';
import { getDb } from './server/sqliteDb.ts';

async function startServer() {
  getDb();

  const app = express();
  const PORT = Number(process.env.PORT || 3000);
  const DIST_DIR = path.resolve(process.cwd(), 'dist');

  app.use(express.json({ limit: '15mb' }));

  app.use('/api/v1', createApiRouter());

  const modoProducao = process.env.NODE_ENV === 'production' || process.argv.includes('--producao');

  if (!modoProducao) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    console.error('Pasta dist/ não encontrada. Rode "npm run build" antes de "npm run start".');
    process.exit(1);
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Erro interno no servidor:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Erro interno ao processar requisição.',
        },
      });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Casillas Fábrica rodando em http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Falha ao iniciar servidor Express + SQLite:', err);
  process.exit(1);
});
