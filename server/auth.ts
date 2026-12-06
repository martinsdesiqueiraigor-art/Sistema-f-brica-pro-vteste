import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export type UserRole = 'admin' | 'engenheiro' | 'producao' | 'operador';

export interface AuthClaims {
  sub: string;
  name: string;
  role: UserRole;
  matricula?: string | null;
  turno?: string | null;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: {
    username: string;
    name: string;
    role: UserRole;
    matricula?: string | null;
    turno?: string | null;
  };
}

const JWT_SECRET_ENV = (process.env.JWT_SECRET || '').trim();
if (!JWT_SECRET_ENV) {
  console.warn(
    '[auth] JWT_SECRET não definido no .env: será gerada uma chave temporária e todos ' +
      'os usuários terão que entrar de novo sempre que o servidor reiniciar.'
  );
}
const JWT_SECRET = JWT_SECRET_ENV || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_SEC = 12 * 60 * 60;

export const getEnvAdminPasscode = (): string =>
  (process.env.ADMIN_PASSCODE || '').trim();

export const sendApiError = (
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
) => {
  return res.status(status).json({
    error: details ? { code, message, details } : { code, message },
  });
};

export const hashPassword = (password: string): string => {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
};

export const verifyPassword = (password: string, storedHash: string): boolean => {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hexHash, 'hex');
  if (derivedBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, storedBuf);
};

export const constantTimeMatch = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const base64UrlEncode = (input: Buffer | string): string =>
  Buffer.from(input).toString('base64url');

export const issueJwt = (user: {
  username: string;
  name: string;
  role: UserRole;
  matricula?: string | null;
  turno?: string | null;
}): string => {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.username,
      name: user.name,
      role: user.role,
      matricula: user.matricula ?? null,
      turno: user.turno ?? null,
      iat: now,
      exp: now + TOKEN_TTL_SEC,
    })
  );
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
};

export const verifyJwtToken = (token: string): AuthClaims | null => {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AuthClaims;
    const now = Math.floor(Date.now() / 1000);
    if (!claims.sub || !claims.role || typeof claims.exp !== 'number' || claims.exp < now) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
};

export const extractBearerClaims = (req: Request): AuthClaims | null => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  return verifyJwtToken(token);
};

export const requireAuth =
  (allowedRoles?: UserRole[]) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const claims = extractBearerClaims(req);
    if (!claims) {
      return sendApiError(
        res,
        401,
        'AUTH_REQUIRED',
        'Sessão inválida ou expirada. Faça login novamente.'
      );
    }
    if (allowedRoles && !allowedRoles.includes(claims.role)) {
      return sendApiError(
        res,
        403,
        'FORBIDDEN_ROLE',
        'Seu perfil não possui permissão para executar esta operação.'
      );
    }
    req.user = {
      username: claims.sub,
      name: claims.name || claims.sub,
      role: claims.role,
      matricula: claims.matricula ?? null,
      turno: claims.turno ?? null,
    };
    return next();
  };
