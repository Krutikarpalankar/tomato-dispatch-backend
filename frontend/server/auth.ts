import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { CONFIG } from './config.ts';
import { AppError, type AuthClaims, type Role } from './types.ts';

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

export function signJwt(payload: { sub: string; role: Role; name?: string }, ttlSec = CONFIG.jwtTtlSec): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims: AuthClaims = {
    sub: payload.sub,
    role: payload.role,
    ...(payload.name ? { name: payload.name } : {}),
    iat: now,
    exp: now + ttlSec,
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const data = `${header}.${body}`;
  const signature = crypto
    .createHmac('sha256', CONFIG.jwtSecret)
    .update(data)
    .digest();
  return `${data}.${base64UrlEncode(signature)}`;
}

export function verifyJwt(token: string): AuthClaims {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'INVALID_TOKEN', 'Malformed JWT token.');
  }
  const [headerB64, bodyB64, sigB64] = parts;
  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(base64UrlDecode(headerB64));
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid JWT header.');
  }
  if (header.alg !== 'HS256') {
    throw new AppError(401, 'INVALID_TOKEN', 'Unsupported JWT algorithm.');
  }

  const expected = base64UrlEncode(
    crypto.createHmac('sha256', CONFIG.jwtSecret).update(`${headerB64}.${bodyB64}`).digest()
  );
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(sigB64, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid JWT signature.');
  }

  let claims: AuthClaims;
  try {
    claims = JSON.parse(base64UrlDecode(bodyB64)) as AuthClaims;
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid JWT payload.');
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= now) {
    throw new AppError(401, 'TOKEN_EXPIRED', 'JWT token has expired.');
  }
  if (!claims.sub || !claims.role) {
    throw new AppError(401, 'INVALID_TOKEN', 'JWT missing required sub or role claims.');
  }
  return claims;
}

export function verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined, secret = CONFIG.webhookSecret): {
  valid: boolean;
  reason?: 'missing_header' | 'malformed_header' | 'expired_timestamp' | 'signature_mismatch';
  timestamp?: number;
  preview: string;
} {
  if (!signatureHeader) {
    return { valid: false, reason: 'missing_header', preview: 'missing' };
  }
  const parts = signatureHeader.split(',').map((s) => s.trim());
  let timestampStr = '';
  const v1Sigs: string[] = [];
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't') timestampStr = v;
    if (k === 'v1' && v) v1Sigs.push(v);
  }
  const preview = v1Sigs[0] ? `${v1Sigs[0].slice(0, 12)}...` : 'none';
  if (!timestampStr || v1Sigs.length === 0 || !/^\d+$/.test(timestampStr)) {
    return { valid: false, reason: 'malformed_header', preview };
  }

  const timestamp = Number(timestampStr);
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > CONFIG.webhookToleranceSec) {
    return { valid: false, reason: 'expired_timestamp', timestamp, preview };
  }

  const signedPayload = `${timestampStr}.${rawBody.toString('utf8')}`;
  const expectedHex = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  const matched = v1Sigs.some((sig) => {
    if (!/^[0-9a-fA-F]+$/.test(sig) || sig.length !== expectedHex.length) {
      return false;
    }
    const providedBuf = Buffer.from(sig, 'hex');
    return providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);
  });

  if (!matched) {
    return { valid: false, reason: 'signature_mismatch', timestamp, preview };
  }
  return { valid: true, timestamp, preview };
}

export function signWebhookPayload(rawBody: string, timestampSec = Math.floor(Date.now() / 1000), secret = CONFIG.webhookSecret): string {
  const sig = crypto.createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

export interface AuthedRequest extends Request {
  auth?: AuthClaims;
  requestId?: string;
  rawBody?: Buffer;
}

export function extractBearerClaims(req: AuthedRequest): AuthClaims | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  return verifyJwt(match[1].trim());
}

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  try {
    const claims = extractBearerClaims(req);
    if (!claims) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization Bearer token.'));
    }
    req.auth = claims;
    return next();
  } catch (err) {
    return next(err);
  }
}

export function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (header) {
      req.auth = extractBearerClaims(req) ?? undefined;
    }
    return next();
  } catch {
    return next();
  }
}

export function requireRole(...roles: Role[]) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
    }
    if (req.auth.role === 'admin' || roles.includes(req.auth.role)) {
      return next();
    }
    return next(
      new AppError(403, 'FORBIDDEN', `Role '${req.auth.role}' is not permitted for this action. Required: ${roles.join(', ')}.`)
    );
  };
}
