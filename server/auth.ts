import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 1000 * 60 * 60 * 16; // 16 hours shift

export interface AuthStaff {
  id: number;
  branch_id: number;
  username: string;
  full_name: string;
  role: 'Owner' | 'Admin' | 'Manager' | 'Cashier' | 'Waiter' | 'Kitchen';
  can_discount: number;
  can_cancel_bill: number;
  can_edit_price: number;
  can_view_reports: number;
  is_active: number;
}

export interface AuthedRequest extends Request {
  staff?: AuthStaff;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function verifyEnvAdminPasscode(input: string): boolean {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured) return false;
  const a = Buffer.from(input);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signSessionToken(staffId: number, branchId: number): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: staffId,
      branchId,
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): { sub: number; branchId: number; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.sub !== 'number' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const decoded = verifySessionToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }
  const staff = db
    .prepare(
      `SELECT id, branch_id, username, full_name, role, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active
       FROM staff WHERE id = ? AND COALESCE(is_deleted, 0) = 0`
    )
    .get(decoded.sub) as AuthStaff | undefined;
  if (!staff || staff.is_active !== 1) {
    res.status(401).json({ error: 'Account inactive or not found' });
    return;
  }
  req.staff = staff;
  next();
}

export function requireRoles(roles: AuthStaff['role'][]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.staff) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.staff.role)) {
      res.status(403).json({ error: 'Insufficient role permissions' });
      return;
    }
    next();
  };
}
