import { Router } from 'express';
import {
  type AuthedRequest,
  hashPassword,
  requireAuth,
  requireRoles,
  signSessionToken,
  verifyEnvAdminPasscode,
  verifyPassword,
} from './auth.ts';
import { db } from './db.ts';

export const apiRouter = Router();

// Helper to get active branch_id from header/query or staff
function getBranchId(req: AuthedRequest): number {
  const qBranch = Number(req.query.branch_id || req.headers['x-branch-id']);
  if (Number.isInteger(qBranch) && qBranch > 0) {
    const exists = db.prepare('SELECT id FROM branches WHERE id = ?').get(qBranch);
    if (exists) return qBranch;
  }
  return req.staff?.branch_id || 1;
}

function getSafeNextBillNumber(prefix: string, requestedNext: number): number {
  let candidate = Math.max(1, Math.floor(Number(requestedNext) || 1001));
  const prefixDash = `${prefix}-`;
  const rows = db
    .prepare('SELECT bill_number FROM orders WHERE bill_number LIKE ?')
    .all(`${prefixDash}%`) as { bill_number: string }[];
  const usedNumbers = new Set<number>();
  for (const r of rows) {
    if (r.bill_number.startsWith(prefixDash)) {
      const suffix = r.bill_number.slice(prefixDash.length);
      if (/^\d+$/.test(suffix)) {
        usedNumbers.add(Number(suffix));
      }
    }
  }
  while (usedNumbers.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

function allocateNextBillNumber(branchId: number): string {
  const settings = db.prepare('SELECT bill_prefix, bill_next_number FROM settings WHERE branch_id = ?').get(branchId) as
    | { bill_prefix: string; bill_next_number: number }
    | undefined;
  const prefix = (settings?.bill_prefix || 'AMC').trim() || 'AMC';
  const nextNum = getSafeNextBillNumber(prefix, settings?.bill_next_number ?? 1001);
  db.prepare('UPDATE settings SET bill_next_number = ? WHERE branch_id = ?').run(nextNum + 1, branchId);
  return `${prefix}-${nextNum}`;
}

// ---------- AUTH ROUTES ----------

apiRouter.get('/auth/status', (_req, res) => {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM staff WHERE COALESCE(is_deleted, 0) = 0').get() as {
    count: number;
  };
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
  res.json({
    needsSetup: countRow.count === 0 && !hasEnvPasscode,
    hasEnvPasscode,
  });
});

apiRouter.post('/auth/setup', (req, res) => {
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
  if (hasEnvPasscode) {
    res.status(403).json({ error: 'Bootstrap disabled because ADMIN_PASSCODE is configured' });
    return;
  }
  const { username, full_name, password } = req.body || {};
  if (
    typeof username !== 'string' ||
    username.trim().length < 3 ||
    typeof full_name !== 'string' ||
    full_name.trim().length < 2 ||
    typeof password !== 'string' ||
    password.length < 6
  ) {
    res.status(400).json({ error: 'Username (3+ chars), full name, and password (6+ chars) are required' });
    return;
  }

  try {
    const result = db.transaction(() => {
      const countRow = db.prepare('SELECT COUNT(*) as count FROM staff').get() as { count: number };
      if (countRow.count > 0) {
        return { conflict: true as const };
      }
      const branch = db.prepare('SELECT id FROM branches WHERE is_default = 1 LIMIT 1').get() as { id: number };
      const branchId = branch ? branch.id : 1;
      const pwHash = hashPassword(password);
      const insert = db
        .prepare(
          `INSERT INTO staff (branch_id, username, full_name, role, password_hash, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active)
           VALUES (?, ?, ?, 'Owner', ?, 1, 1, 1, 1, 1)`
        )
        .run(branchId, username.trim().toLowerCase(), full_name.trim(), pwHash);
      const staffId = Number(insert.lastInsertRowid);
      const staff = db
        .prepare(
          `SELECT id, branch_id, username, full_name, role, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active, created_at
           FROM staff WHERE id = ?`
        )
        .get(staffId);
      db.prepare(`INSERT INTO login_history (staff_id, username, role, ip_address) VALUES (?, ?, 'Owner', ?)`).run(
        staffId,
        username.trim().toLowerCase(),
        req.ip || ''
      );
      return { conflict: false as const, staff, token: signSessionToken(staffId, branchId) };
    })();

    if (result.conflict) {
      res.status(409).json({ error: 'Owner account is already configured. Please sign in.' });
      return;
    }
    res.status(201).json({ user: result.staff, token: result.token });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

apiRouter.post('/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    res.status(400).json({ error: 'Username and password are required' });
    return;
  }

  const normalized = username.trim().toLowerCase();
  const userRow = db
    .prepare(
      `SELECT id, branch_id, username, full_name, role, password_hash, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active, created_at
       FROM staff WHERE LOWER(username) = ? AND COALESCE(is_deleted, 0) = 0`
    )
    .get(normalized) as (Record<string, unknown> & { id: number; branch_id: number; role: string; password_hash: string; is_active: number }) | undefined;

  // Allow ADMIN_PASSCODE override for Owner/Admin or initial env-configured login
  if (!userRow && verifyEnvAdminPasscode(password) && normalized === 'admin') {
    const branch = db.prepare('SELECT id FROM branches WHERE is_default = 1 LIMIT 1').get() as { id: number };
    const branchId = branch ? branch.id : 1;
    const pwHash = hashPassword(password);
    const ins = db
      .prepare(
        `INSERT INTO staff (branch_id, username, full_name, role, password_hash, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active)
         VALUES (?, 'admin', 'System Owner', 'Owner', ?, 1, 1, 1, 1, 1)`
      )
      .run(branchId, pwHash);
    const createdId = Number(ins.lastInsertRowid);
    const createdUser = db
      .prepare(
        `SELECT id, branch_id, username, full_name, role, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active, created_at
         FROM staff WHERE id = ?`
      )
      .get(createdId);
    db.prepare(`INSERT INTO login_history (staff_id, username, role, ip_address) VALUES (?, 'admin', 'Owner', ?)`).run(
      createdId,
      req.ip || ''
    );
    res.json({ user: createdUser, token: signSessionToken(createdId, branchId) });
    return;
  }

  if (!userRow || userRow.is_active !== 1) {
    res.status(401).json({ error: 'Invalid credentials or inactive account' });
    return;
  }

  const validEnv = (userRow.role === 'Owner' || userRow.role === 'Admin') && verifyEnvAdminPasscode(password);
  const validPw = verifyPassword(password, userRow.password_hash);

  if (!validEnv && !validPw) {
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }

  db.prepare(`INSERT INTO login_history (staff_id, username, role, ip_address) VALUES (?, ?, ?, ?)`).run(
    userRow.id,
    normalized,
    userRow.role,
    req.ip || ''
  );

  const { password_hash: _removed, ...safeUser } = userRow;
  res.json({ user: safeUser, token: signSessionToken(userRow.id, userRow.branch_id) });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.staff });
});

apiRouter.put('/auth/recovery-key', requireAuth, requireRoles(['Owner', 'Admin']), (req: AuthedRequest, res) => {
  const { recovery_key } = req.body || {};
  if (typeof recovery_key !== 'string' || recovery_key.trim().length < 4) {
    res.status(400).json({ error: 'Recovery key must be at least 4 characters' });
    return;
  }
  const hashed = hashPassword(recovery_key.trim());
  db.prepare('UPDATE settings SET recovery_key_hash = ? WHERE branch_id = ?').run(hashed, req.staff!.branch_id);
  res.json({ ok: true });
});

apiRouter.post('/auth/recover', (req, res) => {
  const { action, recovery_passcode, username, new_password } = req.body || {};
  if (typeof recovery_passcode !== 'string' || !recovery_passcode.trim()) {
    res.status(400).json({ error: 'Admin passcode or recovery key is required' });
    return;
  }

  const branch = db.prepare('SELECT id FROM branches WHERE is_default = 1 LIMIT 1').get() as { id: number } | undefined;
  const branchId = branch ? branch.id : 1;
  const settingsRow = db
    .prepare('SELECT recovery_key_hash FROM settings WHERE branch_id = ?')
    .get(branchId) as { recovery_key_hash?: string } | undefined;

  const hasEnv = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const hasKey = Boolean(settingsRow?.recovery_key_hash);

  if (!hasEnv && !hasKey) {
    res.status(403).json({
      error: 'No recovery key is configured yet. Set ADMIN_PASSCODE in Settings → Secrets to authorize recovery.',
    });
    return;
  }

  const validEnv = verifyEnvAdminPasscode(recovery_passcode.trim());
  const validKey = settingsRow?.recovery_key_hash
    ? verifyPassword(recovery_passcode.trim(), settingsRow.recovery_key_hash)
    : false;

  if (!validEnv && !validKey) {
    res.status(403).json({ error: 'Invalid admin passcode or recovery key' });
    return;
  }

  if (action === 'lookup') {
    const accounts = db
      .prepare('SELECT username, full_name, role FROM staff WHERE is_active = 1 AND COALESCE(is_deleted, 0) = 0 ORDER BY id ASC')
      .all();
    res.json({ accounts });
    return;
  }

  if (action === 'reset') {
    if (typeof username !== 'string' || !username.trim() || typeof new_password !== 'string' || new_password.length < 4) {
      res.status(400).json({ error: 'Valid username and new password (4+ chars) are required' });
      return;
    }
    const normalized = username.trim().toLowerCase();
    const userRow = db
      .prepare('SELECT id FROM staff WHERE LOWER(username) = ? AND COALESCE(is_deleted, 0) = 0')
      .get(normalized) as
      | { id: number }
      | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'Staff username not found' });
      return;
    }
    db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(hashPassword(new_password), userRow.id);
    res.json({ ok: true, username: normalized });
    return;
  }

  res.status(400).json({ error: 'Invalid recovery action' });
});

// ---------- BRANCHES & SETTINGS ----------

apiRouter.get('/branches', requireAuth, (_req, res) => {
  const branches = db.prepare('SELECT * FROM branches ORDER BY is_default DESC, id ASC').all();
  res.json(branches);
});

apiRouter.post('/branches', requireAuth, requireRoles(['Owner', 'Admin']), (req: AuthedRequest, res) => {
  const { name, code, address, phone, gstin } = req.body || {};
  if (!name || !code) {
    res.status(400).json({ error: 'Branch name and code are required' });
    return;
  }
  try {
    const branchId = db.transaction(() => {
      const ins = db
        .prepare('INSERT INTO branches (name, code, address, phone, gstin, is_default) VALUES (?, ?, ?, ?, ?, 0)')
        .run(String(name).trim(), String(code).trim().toUpperCase(), address || '', phone || '', gstin || '');
      const newId = Number(ins.lastInsertRowid);
      db.prepare('INSERT INTO settings (branch_id, restaurant_name, address, phone, gstin) VALUES (?, ?, ?, ?, ?)').run(
        newId,
        String(name).trim(),
        address || '',
        phone || '',
        gstin || ''
      );
      return newId;
    })();
    const branch = db.prepare('SELECT * FROM branches WHERE id = ?').get(branchId);
    res.status(201).json(branch);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.get('/settings', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const row = db.prepare('SELECT * FROM settings WHERE branch_id = ?').get(branchId) as Record<string, unknown> | undefined;
  if (row) {
    const { recovery_key_hash: _hash, ...safeSettings } = row;
    res.json(safeSettings);
    return;
  }
  res.json(row);
});

apiRouter.put('/settings', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const s = req.body || {};
  const currentRow = db
    .prepare('SELECT bill_prefix, bill_next_number FROM settings WHERE branch_id = ?')
    .get(branchId) as { bill_prefix: string; bill_next_number: number } | undefined;
  const effectivePrefix = (String(s.bill_prefix ?? currentRow?.bill_prefix ?? 'AMC').trim() || 'AMC');
  const safeNextBill = getSafeNextBillNumber(
    effectivePrefix,
    Number(s.bill_next_number ?? currentRow?.bill_next_number ?? 1001)
  );
  db.prepare(`
    UPDATE settings SET
      restaurant_name = COALESCE(?, restaurant_name),
      logo_url = COALESCE(?, logo_url),
      address = COALESCE(?, address),
      phone = COALESCE(?, phone),
      gstin = COALESCE(?, gstin),
      currency_symbol = COALESCE(?, currency_symbol),
      tax_mode = COALESCE(?, tax_mode),
      default_gst_rate = COALESCE(?, default_gst_rate),
      interstate_igst = COALESCE(?, interstate_igst),
      bill_prefix = ?,
      bill_next_number = ?,
      bill_footer = COALESCE(?, bill_footer),
      printer_type = COALESCE(?, printer_type),
      kitchen_printer = COALESCE(?, kitchen_printer),
      bar_printer = COALESCE(?, bar_printer),
      counter_printer = COALESCE(?, counter_printer),
      show_logo_on_bill = COALESCE(?, show_logo_on_bill),
      show_gstin_on_bill = COALESCE(?, show_gstin_on_bill),
      show_address_on_bill = COALESCE(?, show_address_on_bill),
      show_payment_breakup = COALESCE(?, show_payment_breakup),
      theme = COALESCE(?, theme),
      language = COALESCE(?, language),
      happy_hour_active = COALESCE(?, happy_hour_active),
      happy_hour_discount_pct = COALESCE(?, happy_hour_discount_pct)
    WHERE branch_id = ?
  `).run(
    s.restaurant_name ?? null,
    s.logo_url ?? null,
    s.address ?? null,
    s.phone ?? null,
    s.gstin ?? null,
    s.currency_symbol ?? null,
    s.tax_mode ?? null,
    s.default_gst_rate ?? null,
    s.interstate_igst ?? null,
    effectivePrefix,
    safeNextBill,
    s.bill_footer ?? null,
    s.printer_type ?? null,
    s.kitchen_printer ?? null,
    s.bar_printer ?? null,
    s.counter_printer ?? null,
    s.show_logo_on_bill ?? null,
    s.show_gstin_on_bill ?? null,
    s.show_address_on_bill ?? null,
    s.show_payment_breakup ?? null,
    s.theme ?? null,
    s.language ?? null,
    s.happy_hour_active ?? null,
    s.happy_hour_discount_pct ?? null,
    branchId
  );
  const row = db.prepare('SELECT * FROM settings WHERE branch_id = ?').get(branchId) as Record<string, unknown> | undefined;
  if (row) {
    const { recovery_key_hash: _hash, ...safeSettings } = row;
    res.json(safeSettings);
    return;
  }
  res.json(row);
});

// ---------- STAFF MANAGEMENT ----------

apiRouter.get('/staff', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT id, branch_id, username, full_name, role, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active, created_at
       FROM staff WHERE branch_id = ? AND COALESCE(is_deleted, 0) = 0 ORDER BY id ASC`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.get('/staff/login-history', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (_req, res) => {
  const rows = db.prepare('SELECT * FROM login_history ORDER BY id DESC LIMIT 100').all();
  res.json(rows);
});

apiRouter.post('/staff', requireAuth, requireRoles(['Owner', 'Admin']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { username, full_name, role, password, can_discount, can_cancel_bill, can_edit_price, can_view_reports } =
    req.body || {};
  if (!username || !full_name || !password || password.length < 4) {
    res.status(400).json({ error: 'Username, full name, and password (4+ chars) are required' });
    return;
  }
  const allowedRoles = ['Owner', 'Admin', 'Manager', 'Cashier', 'Waiter', 'Kitchen'];
  if (!allowedRoles.includes(role)) {
    res.status(400).json({ error: 'Invalid staff role' });
    return;
  }
  try {
    const pwHash = hashPassword(String(password));
    const ins = db
      .prepare(
        `INSERT INTO staff (branch_id, username, full_name, role, password_hash, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        branchId,
        String(username).trim().toLowerCase(),
        String(full_name).trim(),
        role,
        pwHash,
        can_discount ? 1 : 0,
        can_cancel_bill ? 1 : 0,
        can_edit_price ? 1 : 0,
        can_view_reports ? 1 : 0
      );
    const created = db
      .prepare(
        `SELECT id, branch_id, username, full_name, role, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active, created_at
         FROM staff WHERE id = ?`
      )
      .get(Number(ins.lastInsertRowid));
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.put('/staff/:id', requireAuth, requireRoles(['Owner', 'Admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { full_name, role, password, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active } =
    req.body || {};
  const existing = db.prepare('SELECT id FROM staff WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Staff member not found' });
    return;
  }
  db.prepare(`
    UPDATE staff SET
      full_name = COALESCE(?, full_name),
      role = COALESCE(?, role),
      can_discount = COALESCE(?, can_discount),
      can_cancel_bill = COALESCE(?, can_cancel_bill),
      can_edit_price = COALESCE(?, can_edit_price),
      can_view_reports = COALESCE(?, can_view_reports),
      is_active = COALESCE(?, is_active)
    WHERE id = ?
  `).run(
    full_name ?? null,
    role ?? null,
    can_discount !== undefined ? (can_discount ? 1 : 0) : null,
    can_cancel_bill !== undefined ? (can_cancel_bill ? 1 : 0) : null,
    can_edit_price !== undefined ? (can_edit_price ? 1 : 0) : null,
    can_view_reports !== undefined ? (can_view_reports ? 1 : 0) : null,
    is_active !== undefined ? (is_active ? 1 : 0) : null,
    id
  );
  if (typeof password === 'string' && password.length >= 4) {
    db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
  }
  const updated = db
    .prepare(
      `SELECT id, branch_id, username, full_name, role, can_discount, can_cancel_bill, can_edit_price, can_view_reports, is_active, created_at
       FROM staff WHERE id = ?`
    )
    .get(id);
  res.json(updated);
});

apiRouter.delete('/staff/:id', requireAuth, requireRoles(['Owner', 'Admin']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid staff id' });
    return;
  }
  if (id === req.staff!.id) {
    res.status(400).json({ error: 'You cannot remove your own currently signed-in account' });
    return;
  }
  const target = db
    .prepare('SELECT id, username, role FROM staff WHERE id = ? AND COALESCE(is_deleted, 0) = 0')
    .get(id) as { id: number; username: string; role: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'Staff member not found' });
    return;
  }
  if (target.role === 'Owner') {
    res.status(400).json({ error: 'Primary Owner account cannot be removed' });
    return;
  }

  const hasHistory =
    Boolean(db.prepare('SELECT 1 FROM orders WHERE staff_id = ? OR cancelled_by_staff_id = ? LIMIT 1').get(id, id)) ||
    Boolean(db.prepare('SELECT 1 FROM payments WHERE staff_id = ? LIMIT 1').get(id)) ||
    Boolean(db.prepare('SELECT 1 FROM expenses WHERE staff_id = ? LIMIT 1').get(id)) ||
    Boolean(db.prepare('SELECT 1 FROM cash_shifts WHERE staff_id = ? LIMIT 1').get(id)) ||
    Boolean(db.prepare('SELECT 1 FROM purchases WHERE staff_id = ? LIMIT 1').get(id)) ||
    Boolean(db.prepare('SELECT 1 FROM stock_movements WHERE staff_id = ? LIMIT 1').get(id)) ||
    Boolean(db.prepare('SELECT 1 FROM supplier_payments WHERE staff_id = ? LIMIT 1').get(id));

  if (hasHistory) {
    db.prepare('UPDATE staff SET is_active = 0, is_deleted = 1, username = ? WHERE id = ?').run(
      `${target.username}_removed_${id}`,
      id
    );
  } else {
    db.prepare('DELETE FROM staff WHERE id = ?').run(id);
  }
  res.json({ ok: true });
});

// ---------- CATEGORIES & MENU ----------

apiRouter.get('/categories', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db.prepare('SELECT * FROM categories WHERE branch_id = ? ORDER BY sort_order ASC, id ASC').all(branchId);
  res.json(rows);
});

apiRouter.post('/categories', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { name, printer_station, sort_order } = req.body || {};
  if (!name) {
    res.status(400).json({ error: 'Category name is required' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO categories (branch_id, name, printer_station, sort_order) VALUES (?, ?, ?, ?)')
    .run(branchId, String(name).trim(), printer_station || 'Kitchen', Number(sort_order || 99));
  res.status(201).json(db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(ins.lastInsertRowid)));
});

apiRouter.delete('/categories/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  db.prepare('DELETE FROM categories WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

apiRouter.get('/menu-items', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT m.*, c.name as category_name
       FROM menu_items m
       LEFT JOIN categories c ON c.id = m.category_id
       WHERE m.branch_id = ?
       ORDER BY c.sort_order ASC, m.name ASC`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.post('/menu-items', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const b = req.body || {};
  if (!b.name || !b.category_id || b.price === undefined) {
    res.status(400).json({ error: 'Name, category, and price are required' });
    return;
  }
  const ins = db
    .prepare(`
      INSERT INTO menu_items (
        branch_id, category_id, item_code, name, description, image_url, price, half_price,
        gst_rate, veg_type, is_available, is_combo, combo_items_json, variants_json, addons_json, happy_hour_price, printer_station
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      branchId,
      Number(b.category_id),
      String(b.item_code || `ITM${Date.now().toString().slice(-4)}`),
      String(b.name).trim(),
      String(b.description || ''),
      String(b.image_url || ''),
      Number(b.price),
      b.half_price !== undefined && b.half_price !== null && b.half_price !== '' ? Number(b.half_price) : null,
      Number(b.gst_rate ?? 5),
      b.veg_type || 'Veg',
      b.is_available !== undefined ? (b.is_available ? 1 : 0) : 1,
      b.is_combo ? 1 : 0,
      typeof b.combo_items_json === 'string' ? b.combo_items_json : JSON.stringify(b.combo_items || []),
      typeof b.variants_json === 'string' ? b.variants_json : JSON.stringify(b.variants || []),
      typeof b.addons_json === 'string' ? b.addons_json : JSON.stringify(b.addons || []),
      b.happy_hour_price !== undefined && b.happy_hour_price !== null && b.happy_hour_price !== ''
        ? Number(b.happy_hour_price)
        : null,
      b.printer_station || 'Kitchen'
    );
  const item = db
    .prepare('SELECT m.*, c.name as category_name FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id WHERE m.id = ?')
    .get(Number(ins.lastInsertRowid));
  res.status(201).json(item);
});

apiRouter.put('/menu-items/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  db.prepare(`
    UPDATE menu_items SET
      category_id = COALESCE(?, category_id),
      item_code = COALESCE(?, item_code),
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      image_url = COALESCE(?, image_url),
      price = COALESCE(?, price),
      half_price = ?,
      gst_rate = COALESCE(?, gst_rate),
      veg_type = COALESCE(?, veg_type),
      is_available = COALESCE(?, is_available),
      is_combo = COALESCE(?, is_combo),
      combo_items_json = COALESCE(?, combo_items_json),
      variants_json = COALESCE(?, variants_json),
      addons_json = COALESCE(?, addons_json),
      happy_hour_price = ?,
      printer_station = COALESCE(?, printer_station)
    WHERE id = ?
  `).run(
    b.category_id !== undefined ? Number(b.category_id) : null,
    b.item_code ?? null,
    b.name ?? null,
    b.description ?? null,
    b.image_url ?? null,
    b.price !== undefined ? Number(b.price) : null,
    b.half_price !== undefined && b.half_price !== null && b.half_price !== '' ? Number(b.half_price) : null,
    b.gst_rate !== undefined ? Number(b.gst_rate) : null,
    b.veg_type ?? null,
    b.is_available !== undefined ? (b.is_available ? 1 : 0) : null,
    b.is_combo !== undefined ? (b.is_combo ? 1 : 0) : null,
    b.combo_items_json ?? (b.combo_items ? JSON.stringify(b.combo_items) : null),
    b.variants_json ?? (b.variants ? JSON.stringify(b.variants) : null),
    b.addons_json ?? (b.addons ? JSON.stringify(b.addons) : null),
    b.happy_hour_price !== undefined && b.happy_hour_price !== null && b.happy_hour_price !== ''
      ? Number(b.happy_hour_price)
      : null,
    b.printer_station ?? null,
    id
  );
  const updated = db
    .prepare('SELECT m.*, c.name as category_name FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id WHERE m.id = ?')
    .get(id);
  res.json(updated);
});

apiRouter.delete('/menu-items/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- TABLES & FLOOR MANAGEMENT ----------

apiRouter.get('/tables', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const tables = db
    .prepare(
      `SELECT t.*, o.grand_total as running_total, o.bill_number as bill_number, o.kot_counter as kot_count
       FROM tables t
       LEFT JOIN orders o ON o.id = t.current_order_id AND o.status IN ('Active','Held')
       WHERE t.branch_id = ?
       ORDER BY t.section ASC, t.id ASC`
    )
    .all(branchId);
  res.json(tables);
});

apiRouter.post('/tables', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { name, section, capacity } = req.body || {};
  if (!name || !section) {
    res.status(400).json({ error: 'Table name and section are required' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO tables (branch_id, name, section, capacity, status) VALUES (?, ?, ?, ?, ?)')
    .run(branchId, String(name).trim(), String(section).trim(), Number(capacity || 4), 'Available');
  res.status(201).json(db.prepare('SELECT * FROM tables WHERE id = ?').get(Number(ins.lastInsertRowid)));
});

apiRouter.put('/tables/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const { name, section, capacity, status } = req.body || {};
  db.prepare(`
    UPDATE tables SET
      name = COALESCE(?, name),
      section = COALESCE(?, section),
      capacity = COALESCE(?, capacity),
      status = COALESCE(?, status)
    WHERE id = ?
  `).run(name ?? null, section ?? null, capacity !== undefined ? Number(capacity) : null, status ?? null, id);
  res.json(db.prepare('SELECT * FROM tables WHERE id = ?').get(id));
});

apiRouter.delete('/tables/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  const id = Number(req.params.id);
  const tbl = db.prepare('SELECT current_order_id FROM tables WHERE id = ?').get(id) as { current_order_id: number | null } | undefined;
  if (tbl?.current_order_id) {
    res.status(400).json({ error: 'Cannot delete a table with an active order' });
    return;
  }
  db.prepare('DELETE FROM tables WHERE id = ?').run(id);
  res.json({ ok: true });
});

apiRouter.post('/tables/transfer', requireAuth, (req, res) => {
  const { from_table_id, to_table_id } = req.body || {};
  const fromId = Number(from_table_id);
  const toId = Number(to_table_id);
  if (!fromId || !toId || fromId === toId) {
    res.status(400).json({ error: 'Select two different tables to transfer' });
    return;
  }
  try {
    db.transaction(() => {
      const fromTbl = db.prepare('SELECT * FROM tables WHERE id = ?').get(fromId) as { current_order_id: number | null } | undefined;
      const toTbl = db.prepare('SELECT * FROM tables WHERE id = ?').get(toId) as { current_order_id: number | null; status: string } | undefined;
      if (!fromTbl?.current_order_id) throw new Error('Source table has no active order');
      if (toTbl?.current_order_id) throw new Error('Destination table is already occupied');
      db.prepare('UPDATE orders SET table_id = ? WHERE id = ?').run(toId, fromTbl.current_order_id);
      db.prepare(`UPDATE tables SET status = 'Occupied', current_order_id = ? WHERE id = ?`).run(fromTbl.current_order_id, toId);
      db.prepare(`UPDATE tables SET status = 'Available', current_order_id = NULL WHERE id = ?`).run(fromId);
    })();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

apiRouter.post('/tables/merge', requireAuth, (req, res) => {
  const { primary_table_id, secondary_table_id } = req.body || {};
  const primaryId = Number(primary_table_id);
  const secondaryId = Number(secondary_table_id);
  if (!primaryId || !secondaryId || primaryId === secondaryId) {
    res.status(400).json({ error: 'Select two different tables to merge' });
    return;
  }
  try {
    db.transaction(() => {
      const pTbl = db.prepare('SELECT * FROM tables WHERE id = ?').get(primaryId) as { current_order_id: number | null } | undefined;
      const sTbl = db.prepare('SELECT * FROM tables WHERE id = ?').get(secondaryId) as { current_order_id: number | null } | undefined;
      if (!pTbl?.current_order_id || !sTbl?.current_order_id) {
        throw new Error('Both tables must have active orders to merge bills, or transfer to an empty table');
      }
      // Move secondary order items into primary order
      db.prepare('UPDATE order_items SET order_id = ? WHERE order_id = ?').run(pTbl.current_order_id, sTbl.current_order_id);
      db.prepare('UPDATE payments SET order_id = ? WHERE order_id = ?').run(pTbl.current_order_id, sTbl.current_order_id);
      db.prepare(`UPDATE orders SET status = 'Cancelled', cancel_reason = 'Merged into another table bill' WHERE id = ?`).run(
        sTbl.current_order_id
      );
      db.prepare(`UPDATE tables SET status = 'Available', current_order_id = NULL, merged_into_table_id = NULL WHERE id = ?`).run(
        secondaryId
      );
      recalculateOrderTotals(pTbl.current_order_id);
    })();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ---------- CUSTOMERS ----------

apiRouter.get('/customers', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q) {
    const like = `%${q}%`;
    const rows = db
      .prepare('SELECT * FROM customers WHERE branch_id = ? AND (name LIKE ? OR phone LIKE ?) ORDER BY id DESC')
      .all(branchId, like, like);
    res.json(rows);
    return;
  }
  res.json(db.prepare('SELECT * FROM customers WHERE branch_id = ? ORDER BY total_purchases DESC, id ASC').all(branchId));
});

apiRouter.post('/customers', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { name, phone, address, discount_pct } = req.body || {};
  if (!name || !phone) {
    res.status(400).json({ error: 'Customer name and phone are required' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO customers (branch_id, name, phone, address, discount_pct) VALUES (?, ?, ?, ?, ?)')
    .run(branchId, String(name).trim(), String(phone).trim(), String(address || ''), Number(discount_pct || 0));
  res.status(201).json(db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(ins.lastInsertRowid)));
});

apiRouter.put('/customers/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const { name, phone, address, discount_pct, loyalty_points, credit_balance } = req.body || {};
  db.prepare(`
    UPDATE customers SET
      name = COALESCE(?, name),
      phone = COALESCE(?, phone),
      address = COALESCE(?, address),
      discount_pct = COALESCE(?, discount_pct),
      loyalty_points = COALESCE(?, loyalty_points),
      credit_balance = COALESCE(?, credit_balance)
    WHERE id = ?
  `).run(
    name ?? null,
    phone ?? null,
    address ?? null,
    discount_pct !== undefined ? Number(discount_pct) : null,
    loyalty_points !== undefined ? Number(loyalty_points) : null,
    credit_balance !== undefined ? Number(credit_balance) : null,
    id
  );
  res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(id));
});

apiRouter.delete('/customers/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid customer id' });
    return;
  }
  const cust = db.prepare('SELECT id, name, credit_balance FROM customers WHERE id = ?').get(id) as
    | { id: number; name: string; credit_balance: number }
    | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  if (cust.id === 1 && cust.name === 'Walk-in Guest') {
    res.status(400).json({ error: 'Default Walk-in Guest profile cannot be removed' });
    return;
  }
  if (cust.credit_balance > 0) {
    res.status(400).json({ error: 'Cannot remove customer with pending credit due. Collect due first.' });
    return;
  }
  db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  res.json({ ok: true });
});

apiRouter.get('/customers/:id/orders', requireAuth, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 50')
    .all(Number(req.params.id));
  res.json(rows);
});

apiRouter.post('/customers/:id/settle-credit', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { amount, payment_mode } = req.body || {};
  const amt = Number(amount || 0);
  if (amt <= 0) {
    res.status(400).json({ error: 'Positive settlement amount required' });
    return;
  }
  db.transaction(() => {
    const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as { credit_balance: number; branch_id: number } | undefined;
    if (!cust) throw new Error('Customer not found');
    const newBal = Math.max(0, Number((cust.credit_balance - amt).toFixed(2)));
    db.prepare('UPDATE customers SET credit_balance = ? WHERE id = ?').run(newBal, id);

    // Also settle oldest unpaid/partially paid orders for this customer
    let remaining = amt;
    const dueOrders = db
      .prepare(`SELECT * FROM orders WHERE customer_id = ? AND due_amount > 0 AND status = 'Completed' ORDER BY id ASC`)
      .all(id) as { id: number; due_amount: number; paid_amount: number; grand_total: number }[];
    for (const ord of dueOrders) {
      if (remaining <= 0) break;
      const payHere = Math.min(remaining, ord.due_amount);
      db.prepare(
        `INSERT INTO payments (order_id, branch_id, payment_mode, amount, reference_no, staff_id) VALUES (?, ?, ?, ?, 'Credit Settlement', ?)`
      ).run(ord.id, cust.branch_id, payment_mode || 'Cash', payHere, req.staff!.id);
      const newPaid = Number((ord.paid_amount + payHere).toFixed(2));
      const newDue = Math.max(0, Number((ord.grand_total - newPaid).toFixed(2)));
      const pStatus = newDue <= 0.01 ? 'Paid' : 'Partially Paid';
      db.prepare('UPDATE orders SET paid_amount = ?, due_amount = ?, payment_status = ? WHERE id = ?').run(
        newPaid,
        newDue,
        pStatus,
        ord.id
      );
      remaining = Number((remaining - payHere).toFixed(2));
    }

    if ((payment_mode || 'Cash') === 'Cash') {
      const openShift = db
        .prepare(`SELECT id FROM cash_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1`)
        .get(cust.branch_id) as { id: number } | undefined;
      if (openShift) {
        db.prepare(`UPDATE cash_shifts SET cash_received = cash_received + ?, expected_cash = expected_cash + ? WHERE id = ?`).run(
          amt,
          amt,
          openShift.id
        );
      }
    }
  })();
  res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(id));
});

// ---------- SUPPLIERS, INVENTORY & RECIPES ----------

apiRouter.get('/suppliers', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  res.json(db.prepare('SELECT * FROM suppliers WHERE branch_id = ? ORDER BY name ASC').all(branchId));
});

apiRouter.post('/suppliers', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { name, phone, address, gstin } = req.body || {};
  if (!name) {
    res.status(400).json({ error: 'Supplier name is required' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO suppliers (branch_id, name, phone, address, gstin) VALUES (?, ?, ?, ?, ?)')
    .run(branchId, String(name).trim(), String(phone || ''), String(address || ''), String(gstin || ''));
  res.status(201).json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(ins.lastInsertRowid)));
});

apiRouter.post('/suppliers/:id/pay', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { amount, payment_mode, reference_no, notes } = req.body || {};
  const amt = Number(amount || 0);
  if (amt <= 0) {
    res.status(400).json({ error: 'Payment amount must be positive' });
    return;
  }
  db.transaction(() => {
    const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as { branch_id: number } | undefined;
    if (!sup) throw new Error('Supplier not found');
    db.prepare(
      `INSERT INTO supplier_payments (branch_id, supplier_id, amount, payment_mode, reference_no, notes, staff_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(sup.branch_id, id, amt, payment_mode || 'Bank Transfer', reference_no || '', notes || '', req.staff!.id);
    db.prepare(
      `UPDATE suppliers SET total_paid = total_paid + ?, pending_balance = MAX(0, pending_balance - ?) WHERE id = ?`
    ).run(amt, amt, id);
  })();
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id));
});

apiRouter.get('/suppliers/:id/ledger', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const purchases = db.prepare('SELECT * FROM purchases WHERE supplier_id = ? ORDER BY id DESC').all(id);
  const payments = db.prepare('SELECT * FROM supplier_payments WHERE supplier_id = ? ORDER BY id DESC').all(id);
  res.json({ purchases, payments });
});

apiRouter.get('/ingredients', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT i.*, s.name as supplier_name
       FROM ingredients i
       LEFT JOIN suppliers s ON s.id = i.supplier_id
       WHERE i.branch_id = ?
       ORDER BY (i.current_stock <= i.min_stock_alert) DESC, i.name ASC`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.post('/ingredients', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { name, unit, current_stock, min_stock_alert, cost_per_unit, expiry_date, supplier_id } = req.body || {};
  if (!name || !unit) {
    res.status(400).json({ error: 'Ingredient name and unit are required' });
    return;
  }
  const stock = Number(current_stock || 0);
  const ins = db
    .prepare(
      `INSERT INTO ingredients (branch_id, name, unit, current_stock, opening_stock, min_stock_alert, cost_per_unit, expiry_date, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      branchId,
      String(name).trim(),
      unit,
      stock,
      stock,
      Number(min_stock_alert || 5),
      Number(cost_per_unit || 0),
      expiry_date || null,
      supplier_id ? Number(supplier_id) : null
    );
  const ingId = Number(ins.lastInsertRowid);
  if (stock > 0) {
    db.prepare(
      `INSERT INTO stock_movements (branch_id, ingredient_id, movement_type, quantity_delta, unit_cost, reference_id, notes, staff_id)
       VALUES (?, ?, 'Opening', ?, ?, 'INIT', 'Opening Stock', ?)`
    ).run(branchId, ingId, stock, Number(cost_per_unit || 0), req.staff!.id);
  }
  res.status(201).json(db.prepare('SELECT * FROM ingredients WHERE id = ?').get(ingId));
});

apiRouter.post('/ingredients/:id/adjust', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { movement_type, quantity, notes } = req.body || {};
  const qty = Number(quantity || 0);
  if (qty === 0 || !['Adjustment', 'Wastage'].includes(movement_type)) {
    res.status(400).json({ error: 'Valid movement type (Adjustment/Wastage) and non-zero quantity required' });
    return;
  }
  db.transaction(() => {
    const ing = db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id) as
      | { id: number; branch_id: number; current_stock: number; cost_per_unit: number }
      | undefined;
    if (!ing) throw new Error('Ingredient not found');
    const delta = movement_type === 'Wastage' ? -Math.abs(qty) : qty;
    const nextStock = Math.max(0, Number((ing.current_stock + delta).toFixed(3)));
    db.prepare(`UPDATE ingredients SET current_stock = ?, updated_at = datetime('now') WHERE id = ?`).run(nextStock, id);
    db.prepare(
      `INSERT INTO stock_movements (branch_id, ingredient_id, movement_type, quantity_delta, unit_cost, reference_id, notes, staff_id)
       VALUES (?, ?, ?, ?, ?, 'ADJ', ?, ?)`
    ).run(ing.branch_id, id, movement_type, delta, ing.cost_per_unit, notes || movement_type, req.staff!.id);
  })();
  res.json(db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id));
});

apiRouter.get('/stock-movements', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT sm.*, i.name as ingredient_name, i.unit as ingredient_unit, st.full_name as staff_name
       FROM stock_movements sm
       LEFT JOIN ingredients i ON i.id = sm.ingredient_id
       LEFT JOIN staff st ON st.id = sm.staff_id
       WHERE sm.branch_id = ?
       ORDER BY sm.id DESC LIMIT 200`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.get('/purchases', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT p.*, s.name as supplier_name, st.full_name as staff_name
       FROM purchases p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN staff st ON st.id = p.staff_id
       WHERE p.branch_id = ?
       ORDER BY p.id DESC LIMIT 100`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.post('/purchases', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { supplier_id, invoice_no, purchase_date, paid_amount, payment_mode, notes, items } = req.body || {};
  if (!supplier_id || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Supplier and at least one purchase item are required' });
    return;
  }
  const purchaseId = db.transaction(() => {
    let totalAmount = 0;
    for (const item of items) {
      totalAmount += Number(item.quantity) * Number(item.unit_cost);
    }
    totalAmount = Number(totalAmount.toFixed(2));
    const paid = Math.min(totalAmount, Number(paid_amount || 0));
    const pending = Number((totalAmount - paid).toFixed(2));

    const ins = db
      .prepare(
        `INSERT INTO purchases (branch_id, supplier_id, invoice_no, purchase_date, total_amount, paid_amount, payment_mode, notes, items_json, staff_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        branchId,
        Number(supplier_id),
        invoice_no || `PUR-${Date.now().toString().slice(-5)}`,
        purchase_date || new Date().toISOString().slice(0, 10),
        totalAmount,
        paid,
        payment_mode || 'Cash',
        notes || '',
        JSON.stringify(items),
        req.staff!.id
      );

    for (const item of items) {
      const ingId = Number(item.ingredient_id);
      const qty = Number(item.quantity);
      const cost = Number(item.unit_cost);
      db.prepare(
        `UPDATE ingredients SET current_stock = current_stock + ?, cost_per_unit = ?, expiry_date = COALESCE(?, expiry_date), updated_at = datetime('now')
         WHERE id = ?`
      ).run(qty, cost, item.expiry_date || null, ingId);

      db.prepare(
        `INSERT INTO stock_movements (branch_id, ingredient_id, movement_type, quantity_delta, unit_cost, reference_id, notes, staff_id)
         VALUES (?, ?, 'Purchase', ?, ?, ?, ?, ?)`
      ).run(branchId, ingId, qty, cost, invoice_no || `PUR-${ins.lastInsertRowid}`, notes || 'Stock Purchase', req.staff!.id);
    }

    db.prepare(
      `UPDATE suppliers SET total_purchased = total_purchased + ?, total_paid = total_paid + ?, pending_balance = pending_balance + ?
       WHERE id = ?`
    ).run(totalAmount, paid, pending, Number(supplier_id));

    return Number(ins.lastInsertRowid);
  })();

  res.status(201).json(db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId));
});

// Recipes
apiRouter.get('/recipes', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT r.*, m.name as menu_item_name, i.name as ingredient_name, i.unit as ingredient_unit
       FROM recipes r
       JOIN menu_items m ON m.id = r.menu_item_id
       JOIN ingredients i ON i.id = r.ingredient_id
       WHERE m.branch_id = ?
       ORDER BY m.name ASC, r.portion ASC`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.post('/recipes', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  const { menu_item_id, portion, ingredient_id, quantity_required } = req.body || {};
  if (!menu_item_id || !ingredient_id || Number(quantity_required) <= 0) {
    res.status(400).json({ error: 'Menu item, ingredient, and positive quantity are required' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO recipes (menu_item_id, portion, ingredient_id, quantity_required) VALUES (?, ?, ?, ?)')
    .run(Number(menu_item_id), portion === 'Half' ? 'Half' : 'Full', Number(ingredient_id), Number(quantity_required));
  const row = db
    .prepare(
      `SELECT r.*, m.name as menu_item_name, i.name as ingredient_name, i.unit as ingredient_unit
       FROM recipes r JOIN menu_items m ON m.id = r.menu_item_id JOIN ingredients i ON i.id = r.ingredient_id WHERE r.id = ?`
    )
    .get(Number(ins.lastInsertRowid));
  res.status(201).json(row);
});

apiRouter.delete('/recipes/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  db.prepare('DELETE FROM recipes WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- BILLING, ORDERS, KOT & PAYMENTS ----------

function recalculateOrderTotals(orderId: number) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as {
    id: number;
    branch_id: number;
    bill_discount_type: 'percent' | 'amount';
    bill_discount_value: number;
    paid_amount: number;
  };
  if (!order) return;
  const settings = db.prepare('SELECT * FROM settings WHERE branch_id = ?').get(order.branch_id) as {
    tax_mode: 'exclusive' | 'inclusive';
    interstate_igst: number;
  };
  const items = db
    .prepare(`SELECT * FROM order_items WHERE order_id = ? AND kot_status != 'Cancelled'`)
    .all(orderId) as Array<{
      id: number;
      quantity: number;
      unit_price: number;
      discount_type: 'percent' | 'amount';
      discount_value: number;
      gst_rate: number;
    }>;

  let subtotal = 0;
  let itemDiscountTotal = 0;
  let rawLinesAfterItemDisc = 0;

  const lineComputed: Array<{ id: number; afterItemDisc: number; gstRate: number }> = [];

  for (const it of items) {
    const gross = Number((it.quantity * it.unit_price).toFixed(2));
    const itemDisc =
      it.discount_type === 'percent'
        ? Number(((gross * it.discount_value) / 100).toFixed(2))
        : Math.min(gross, Number(it.discount_value));
    const afterDisc = Math.max(0, Number((gross - itemDisc).toFixed(2)));
    subtotal += gross;
    itemDiscountTotal += itemDisc;
    rawLinesAfterItemDisc += afterDisc;
    lineComputed.push({ id: it.id, afterItemDisc: afterDisc, gstRate: it.gst_rate });
  }

  const billDiscAmt =
    order.bill_discount_type === 'percent'
      ? Number(((rawLinesAfterItemDisc * order.bill_discount_value) / 100).toFixed(2))
      : Math.min(rawLinesAfterItemDisc, Number(order.bill_discount_value));

  let taxableTotal = 0;
  let taxTotal = 0;

  for (const lc of lineComputed) {
    const share = rawLinesAfterItemDisc > 0 ? lc.afterItemDisc / rawLinesAfterItemDisc : 0;
    const allocatedBillDisc = billDiscAmt * share;
    const netLine = Math.max(0, lc.afterItemDisc - allocatedBillDisc);

    let lineTaxable = netLine;
    let lineTax = 0;
    if (settings.tax_mode === 'inclusive') {
      lineTaxable = Number((netLine / (1 + lc.gstRate / 100)).toFixed(2));
      lineTax = Number((netLine - lineTaxable).toFixed(2));
    } else {
      lineTax = Number(((netLine * lc.gstRate) / 100).toFixed(2));
    }

    taxableTotal += lineTaxable;
    taxTotal += lineTax;

    const lineTotal = settings.tax_mode === 'inclusive' ? Number(netLine.toFixed(2)) : Number((lineTaxable + lineTax).toFixed(2));
    db.prepare('UPDATE order_items SET discount_amount = ?, tax_amount = ?, line_total = ? WHERE id = ?').run(
      Number((lc.afterItemDisc > 0 ? 0 : 0).toFixed(2)),
      lineTax,
      lineTotal,
      lc.id
    );
  }

  // Re-persist exact per-item discount_amount cleanly
  for (const it of items) {
    const gross = Number((it.quantity * it.unit_price).toFixed(2));
    const itemDisc =
      it.discount_type === 'percent'
        ? Number(((gross * it.discount_value) / 100).toFixed(2))
        : Math.min(gross, Number(it.discount_value));
    db.prepare('UPDATE order_items SET discount_amount = ? WHERE id = ?').run(itemDisc, it.id);
  }

  const exactGrand = Number((taxableTotal + taxTotal).toFixed(2));
  const roundedGrand = Math.round(exactGrand);
  const roundOff = Number((roundedGrand - exactGrand).toFixed(2));
  const cgst = settings.interstate_igst ? 0 : Number((taxTotal / 2).toFixed(2));
  const sgst = settings.interstate_igst ? 0 : Number((taxTotal - cgst).toFixed(2));
  const igst = settings.interstate_igst ? Number(taxTotal.toFixed(2)) : 0;
  const due = Math.max(0, Number((roundedGrand - order.paid_amount).toFixed(2)));
  const payStatus =
    order.paid_amount <= 0 ? 'Unpaid' : due <= 0.01 ? 'Paid' : 'Partially Paid';

  db.prepare(`
    UPDATE orders SET
      subtotal = ?, item_discount_total = ?, bill_discount_amount = ?,
      taxable_amount = ?, cgst_amount = ?, sgst_amount = ?, igst_amount = ?,
      tax_total = ?, round_off = ?, grand_total = ?, due_amount = ?, payment_status = ?
    WHERE id = ?
  `).run(
    Number(subtotal.toFixed(2)),
    Number(itemDiscountTotal.toFixed(2)),
    Number(billDiscAmt.toFixed(2)),
    Number(taxableTotal.toFixed(2)),
    cgst,
    sgst,
    igst,
    Number(taxTotal.toFixed(2)),
    roundOff,
    roundedGrand,
    due,
    payStatus,
    orderId
  );
}

function hydrateOrder(orderId: number) {
  const order = db
    .prepare(
      `SELECT o.*, t.name as table_name, c.name as customer_name, c.phone as customer_phone, st.full_name as staff_name
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       LEFT JOIN customers c ON c.id = o.customer_id
       LEFT JOIN staff st ON st.id = o.staff_id
       WHERE o.id = ?`
    )
    .get(orderId) as Record<string, unknown> | undefined;
  if (!order) return null;
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(orderId);
  const payments = db
    .prepare(
      `SELECT p.*, st.full_name as staff_name FROM payments p LEFT JOIN staff st ON st.id = p.staff_id WHERE p.order_id = ? ORDER BY p.id ASC`
    )
    .all(orderId);
  return { ...order, items, payments };
}

function deductRecipeStockForOrder(orderId: number, branchId: number, billNumber: string, staffId: number) {
  const items = db
    .prepare(`SELECT menu_item_id, portion, quantity FROM order_items WHERE order_id = ? AND kot_status != 'Cancelled' AND menu_item_id IS NOT NULL`)
    .all(orderId) as { menu_item_id: number; portion: string; quantity: number }[];

  for (const item of items) {
    const portion = item.portion === 'Half' ? 'Half' : 'Full';
    let recipeRows = db
      .prepare('SELECT ingredient_id, quantity_required FROM recipes WHERE menu_item_id = ? AND portion = ?')
      .all(item.menu_item_id, portion) as { ingredient_id: number; quantity_required: number }[];
    if (recipeRows.length === 0 && portion === 'Half') {
      recipeRows = db
        .prepare('SELECT ingredient_id, quantity_required * 0.6 as quantity_required FROM recipes WHERE menu_item_id = ? AND portion = ?')
        .all(item.menu_item_id, 'Full') as { ingredient_id: number; quantity_required: number }[];
    }
    for (const r of recipeRows) {
      const deductQty = Number((r.quantity_required * item.quantity).toFixed(3));
      const ing = db.prepare('SELECT current_stock, cost_per_unit FROM ingredients WHERE id = ?').get(r.ingredient_id) as
        | { current_stock: number; cost_per_unit: number }
        | undefined;
      if (!ing) continue;
      const nextStock = Math.max(0, Number((ing.current_stock - deductQty).toFixed(3)));
      db.prepare(`UPDATE ingredients SET current_stock = ?, updated_at = datetime('now') WHERE id = ?`).run(nextStock, r.ingredient_id);
      db.prepare(
        `INSERT INTO stock_movements (branch_id, ingredient_id, movement_type, quantity_delta, unit_cost, reference_id, notes, staff_id)
         VALUES (?, ?, 'Sale Deduction', ?, ?, ?, ?, ?)`
      ).run(branchId, r.ingredient_id, -deductQty, ing.cost_per_unit, billNumber, `Auto deduction for ${billNumber}`, staffId);
    }
  }
}

apiRouter.get('/orders', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  let sql = `
    SELECT o.*, t.name as table_name, c.name as customer_name, c.phone as customer_phone, st.full_name as staff_name
    FROM orders o
    LEFT JOIN tables t ON t.id = o.table_id
    LEFT JOIN customers c ON c.id = o.customer_id
    LEFT JOIN staff st ON st.id = o.staff_id
    WHERE o.branch_id = ?
  `;
  const params: unknown[] = [branchId];
  if (status) {
    sql += ` AND o.status = ?`;
    params.push(status);
  }
  sql += ` ORDER BY o.id DESC LIMIT 150`;
  const rows = db.prepare(sql).all(...params) as Array<{ id: number }>;
  const hydrated = rows.map((r) => hydrateOrder(r.id));
  res.json(hydrated);
});

apiRouter.get('/orders/:id', requireAuth, (req, res) => {
  const order = hydrateOrder(Number(req.params.id));
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json(order);
});

// Create or update order (supports Hold, Send KOT, or Immediate Settlement)
apiRouter.post('/orders', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const b = req.body || {};
  const idempotencyKey = String(b.idempotency_key || `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  // Prevent duplicate bills via idempotency_key
  const existingByKey = db.prepare('SELECT id FROM orders WHERE idempotency_key = ?').get(idempotencyKey) as
    | { id: number }
    | undefined;
  if (existingByKey) {
    res.json(hydrateOrder(existingByKey.id));
    return;
  }

  if (!Array.isArray(b.items) || b.items.length === 0) {
    res.status(400).json({ error: 'At least one item is required in the order' });
    return;
  }

  // Enforce permission checks on discounts & price editing
  const hasItemDiscount = b.items.some((it: { discount_value?: number }) => Number(it.discount_value || 0) > 0);
  if ((Number(b.bill_discount_value || 0) > 0 || hasItemDiscount) && !req.staff!.can_discount) {
    res.status(403).json({ error: 'Your account does not have discount permission' });
    return;
  }

  try {
    const createdOrderId = db.transaction(() => {
      const billNumber = allocateNextBillNumber(branchId);

      const action = b.action === 'hold' ? 'Held' : b.action === 'complete' ? 'Completed' : 'Active';
      const kotCounter = action === 'Held' ? 0 : 1;

      const insOrder = db
        .prepare(`
          INSERT INTO orders (
            branch_id, bill_number, idempotency_key, order_type, table_id, customer_id, staff_id,
            status, bill_discount_type, bill_discount_value, delivery_address, delivery_phone, notes, kot_counter,
            completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          branchId,
          billNumber,
          idempotencyKey,
          b.order_type || 'Dine-in',
          b.table_id ? Number(b.table_id) : null,
          b.customer_id ? Number(b.customer_id) : null,
          req.staff!.id,
          action,
          b.bill_discount_type === 'percent' ? 'percent' : 'amount',
          Number(b.bill_discount_value || 0),
          String(b.delivery_address || ''),
          String(b.delivery_phone || ''),
          String(b.notes || ''),
          kotCounter,
          action === 'Completed' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null
        );
      const orderId = Number(insOrder.lastInsertRowid);

      const insertItem = db.prepare(`
        INSERT INTO order_items (
          order_id, menu_item_id, item_name, category_name, printer_station, portion, variant_name,
          addons_json, quantity, unit_price, discount_type, discount_value, gst_rate, notes, kot_number, kot_status, is_custom
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const it of b.items) {
        let unitPrice = Number(it.unit_price);
        if (it.menu_item_id && !it.is_custom && !req.staff!.can_edit_price) {
          // Verify price server-side unless staff has price edit permission
          const menuRow = db.prepare('SELECT price, half_price, happy_hour_price FROM menu_items WHERE id = ?').get(Number(it.menu_item_id)) as
            | { price: number; half_price: number | null; happy_hour_price: number | null }
            | undefined;
          if (menuRow) {
            const base = it.portion === 'Half' && menuRow.half_price ? menuRow.half_price : menuRow.price;
            // Allow variant/addon deltas computed from menu item
            if (unitPrice < base * 0.5) {
              unitPrice = base;
            }
          }
        }
        insertItem.run(
          orderId,
          it.menu_item_id ? Number(it.menu_item_id) : null,
          String(it.item_name),
          String(it.category_name || ''),
          it.printer_station || 'Kitchen',
          it.portion || 'Full',
          String(it.variant_name || ''),
          typeof it.addons_json === 'string' ? it.addons_json : JSON.stringify(it.addons || []),
          Number(it.quantity || 1),
          unitPrice,
          it.discount_type === 'percent' ? 'percent' : 'amount',
          Number(it.discount_value || 0),
          Number(it.gst_rate ?? 5),
          String(it.notes || ''),
          kotCounter || 1,
          action === 'Completed' ? 'Served' : 'Pending',
          it.is_custom ? 1 : 0
        );
      }

      recalculateOrderTotals(orderId);

      // Update table status if Dine-in
      if (b.order_type === 'Dine-in' && b.table_id) {
        if (action === 'Completed') {
          db.prepare(`UPDATE tables SET status = 'Available', current_order_id = NULL WHERE id = ?`).run(Number(b.table_id));
        } else if (action === 'Active') {
          db.prepare(`UPDATE tables SET status = 'Occupied', current_order_id = ? WHERE id = ?`).run(orderId, Number(b.table_id));
        }
      }

      // If immediate completion with payments
      if (action === 'Completed') {
        processPaymentsForOrder(orderId, branchId, b.payments || [], req.staff!.id);
        deductRecipeStockForOrder(orderId, branchId, billNumber, req.staff!.id);
      }

      return orderId;
    })();

    res.status(201).json(hydrateOrder(createdOrderId));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Add items to an existing active/held order (generates additional KOT!)
apiRouter.post('/orders/:id/items', requireAuth, (req: AuthedRequest, res) => {
  const orderId = Number(req.params.id);
  const { items, bill_discount_type, bill_discount_value, customer_id, notes } = req.body || {};
  if (!Array.isArray(items)) {
    res.status(400).json({ error: 'Items array required' });
    return;
  }
  try {
    db.transaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
        | { id: number; status: string; kot_counter: number; table_id: number | null }
        | undefined;
      if (!order) throw new Error('Order not found');
      if (order.status === 'Completed' || order.status === 'Cancelled') {
        throw new Error('Cannot modify a completed or cancelled bill');
      }
      const nextKot = order.kot_counter + 1;
      db.prepare(
        `UPDATE orders SET
          status = 'Active',
          kot_counter = ?,
          bill_discount_type = COALESCE(?, bill_discount_type),
          bill_discount_value = COALESCE(?, bill_discount_value),
          customer_id = COALESCE(?, customer_id),
          notes = COALESCE(?, notes)
         WHERE id = ?`
      ).run(
        nextKot,
        bill_discount_type ?? null,
        bill_discount_value !== undefined ? Number(bill_discount_value) : null,
        customer_id ? Number(customer_id) : null,
        notes ?? null,
        orderId
      );

      const ins = db.prepare(`
        INSERT INTO order_items (
          order_id, menu_item_id, item_name, category_name, printer_station, portion, variant_name,
          addons_json, quantity, unit_price, discount_type, discount_value, gst_rate, notes, kot_number, kot_status, is_custom
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)
      `);
      for (const it of items) {
        ins.run(
          orderId,
          it.menu_item_id ? Number(it.menu_item_id) : null,
          String(it.item_name),
          String(it.category_name || ''),
          it.printer_station || 'Kitchen',
          it.portion || 'Full',
          String(it.variant_name || ''),
          typeof it.addons_json === 'string' ? it.addons_json : JSON.stringify(it.addons || []),
          Number(it.quantity || 1),
          Number(it.unit_price),
          it.discount_type === 'percent' ? 'percent' : 'amount',
          Number(it.discount_value || 0),
          Number(it.gst_rate ?? 5),
          String(it.notes || ''),
          nextKot,
          it.is_custom ? 1 : 0
        );
      }

      recalculateOrderTotals(orderId);
      if (order.table_id) {
        db.prepare(`UPDATE tables SET status = 'Occupied', current_order_id = ? WHERE id = ?`).run(orderId, order.table_id);
      }
    })();
    res.json(hydrateOrder(orderId));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Resume held order or update order discount/customer/table status
apiRouter.put('/orders/:id', requireAuth, (req: AuthedRequest, res) => {
  const orderId = Number(req.params.id);
  const b = req.body || {};
  if (Number(b.bill_discount_value || 0) > 0 && !req.staff!.can_discount) {
    res.status(403).json({ error: 'Discount permission required' });
    return;
  }
  db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as { table_id: number | null } | undefined;
    if (!order) throw new Error('Order not found');
    db.prepare(`
      UPDATE orders SET
        status = COALESCE(?, status),
        customer_id = COALESCE(?, customer_id),
        bill_discount_type = COALESCE(?, bill_discount_type),
        bill_discount_value = COALESCE(?, bill_discount_value),
        notes = COALESCE(?, notes)
      WHERE id = ?
    `).run(
      b.status ?? null,
      b.customer_id !== undefined ? (b.customer_id ? Number(b.customer_id) : null) : null,
      b.bill_discount_type ?? null,
      b.bill_discount_value !== undefined ? Number(b.bill_discount_value) : null,
      b.notes ?? null,
      orderId
    );
    recalculateOrderTotals(orderId);
    if (b.status === 'Active' && order.table_id) {
      db.prepare(`UPDATE tables SET status = 'Occupied', current_order_id = ? WHERE id = ?`).run(orderId, order.table_id);
    }
  })();
  res.json(hydrateOrder(orderId));
});

// Split order: move selected order_items into a new order
apiRouter.post('/orders/:id/split', requireAuth, (req: AuthedRequest, res) => {
  const orderId = Number(req.params.id);
  const { item_ids } = req.body || {};
  if (!Array.isArray(item_ids) || item_ids.length === 0) {
    res.status(400).json({ error: 'Select at least one item to split into a separate bill' });
    return;
  }
  try {
    const newOrderId = db.transaction(() => {
      const orig = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as {
        branch_id: number;
        order_type: string;
        table_id: number | null;
        customer_id: number | null;
        kot_counter: number;
      };
      if (!orig) throw new Error('Order not found');
      const billNumber = allocateNextBillNumber(orig.branch_id);

      const ins = db
        .prepare(
          `INSERT INTO orders (branch_id, bill_number, idempotency_key, order_type, table_id, customer_id, staff_id, status, kot_counter, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, 'Split Bill')`
        )
        .run(
          orig.branch_id,
          billNumber,
          `split-${orderId}-${Date.now()}`,
          orig.order_type,
          orig.table_id,
          orig.customer_id,
          req.staff!.id,
          orig.kot_counter
        );
      const splitId = Number(ins.lastInsertRowid);
      const placeholders = item_ids.map(() => '?').join(',');
      db.prepare(`UPDATE order_items SET order_id = ? WHERE order_id = ? AND id IN (${placeholders})`).run(
        splitId,
        orderId,
        ...item_ids.map(Number)
      );
      recalculateOrderTotals(orderId);
      recalculateOrderTotals(splitId);
      return splitId;
    })();
    res.json({ original: hydrateOrder(orderId), split: hydrateOrder(newOrderId) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

function processPaymentsForOrder(
  orderId: number,
  branchId: number,
  payments: Array<{ payment_mode: string; amount: number; reference_no?: string }>,
  staffId: number
) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as {
    grand_total: number;
    paid_amount: number;
    customer_id: number | null;
  };
  let addedCash = 0;
  let addedPaid = 0;
  let addedCredit = 0;

  const insPay = db.prepare(
    `INSERT INTO payments (order_id, branch_id, payment_mode, amount, reference_no, staff_id) VALUES (?, ?, ?, ?, ?, ?)`
  );

  for (const p of payments) {
    const amt = Number(p.amount || 0);
    if (amt <= 0) continue;
    insPay.run(orderId, branchId, p.payment_mode, amt, p.reference_no || '', staffId);
    if (p.payment_mode === 'Credit/Due') {
      addedCredit += amt;
    } else {
      addedPaid += amt;
      if (p.payment_mode === 'Cash') addedCash += amt;
    }
  }

  const totalPaid = Number((order.paid_amount + addedPaid).toFixed(2));
  const due = Math.max(0, Number((order.grand_total - totalPaid).toFixed(2)));
  const payStatus = totalPaid <= 0 ? 'Unpaid' : due <= 0.01 ? 'Paid' : 'Partially Paid';

  db.prepare(`UPDATE orders SET paid_amount = ?, due_amount = ?, payment_status = ? WHERE id = ?`).run(
    totalPaid,
    due,
    payStatus,
    orderId
  );

  if (order.customer_id) {
    const pointsEarned = Math.floor(totalPaid / 100);
    db.prepare(
      `UPDATE customers SET total_purchases = total_purchases + ?, visit_count = visit_count + 1, loyalty_points = loyalty_points + ?, credit_balance = credit_balance + ?
       WHERE id = ?`
    ).run(order.grand_total, pointsEarned, addedCredit > 0 ? addedCredit : 0, order.customer_id);
  }

  if (addedCash > 0) {
    const openShift = db
      .prepare(`SELECT id FROM cash_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1`)
      .get(branchId) as { id: number } | undefined;
    if (openShift) {
      db.prepare(`UPDATE cash_shifts SET cash_received = cash_received + ?, expected_cash = expected_cash + ? WHERE id = ?`).run(
        addedCash,
        addedCash,
        openShift.id
      );
    }
  }
}

// Settle / Complete an active order (supports Split Payment, Credit/Due, Partial Payment)
apiRouter.post('/orders/:id/settle', requireAuth, (req: AuthedRequest, res) => {
  const orderId = Number(req.params.id);
  const { payments, redeem_points } = req.body || {};
  if (!Array.isArray(payments) || payments.length === 0) {
    res.status(400).json({ error: 'At least one payment entry is required' });
    return;
  }
  try {
    db.transaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
        | { id: number; branch_id: number; bill_number: string; status: string; table_id: number | null; customer_id: number | null }
        | undefined;
      if (!order) throw new Error('Order not found');
      if (order.status === 'Cancelled') throw new Error('Cannot settle a cancelled bill');

      // Optional loyalty point redemption (1 point = ₹1)
      if (redeem_points && order.customer_id && Number(redeem_points) > 0) {
        const cust = db.prepare('SELECT loyalty_points FROM customers WHERE id = ?').get(order.customer_id) as { loyalty_points: number };
        const pts = Math.min(cust.loyalty_points, Number(redeem_points));
        if (pts > 0) {
          db.prepare('UPDATE customers SET loyalty_points = loyalty_points - ? WHERE id = ?').run(pts, order.customer_id);
          db.prepare('UPDATE orders SET bill_discount_type = ?, bill_discount_value = bill_discount_value + ? WHERE id = ?').run(
            'amount',
            pts,
            orderId
          );
          recalculateOrderTotals(orderId);
        }
      }

      const alreadyCompleted = order.status === 'Completed';
      processPaymentsForOrder(orderId, order.branch_id, payments, req.staff!.id);

      db.prepare(
        `UPDATE orders SET status = 'Completed', completed_at = COALESCE(completed_at, datetime('now')) WHERE id = ?`
      ).run(orderId);

      if (!alreadyCompleted) {
        db.prepare(`UPDATE order_items SET kot_status = 'Served' WHERE order_id = ? AND kot_status != 'Cancelled'`).run(orderId);
        deductRecipeStockForOrder(orderId, order.branch_id, order.bill_number, req.staff!.id);
      }

      if (order.table_id) {
        db.prepare(`UPDATE tables SET status = 'Available', current_order_id = NULL WHERE id = ?`).run(order.table_id);
      }
    })();
    res.json(hydrateOrder(orderId));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// Cancel bill with admin approval
apiRouter.post('/orders/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
  const orderId = Number(req.params.id);
  const { reason, admin_username, admin_password } = req.body || {};
  if (!reason || String(reason).trim().length < 3) {
    res.status(400).json({ error: 'Cancellation reason is required' });
    return;
  }

  let approverId = req.staff!.id;
  if (!req.staff!.can_cancel_bill) {
    if (!admin_username || !admin_password) {
      res.status(403).json({ error: 'Admin/Manager approval credentials required to cancel bill' });
      return;
    }
    const adminRow = db
      .prepare('SELECT id, role, password_hash, can_cancel_bill, is_active FROM staff WHERE LOWER(username) = ?')
      .get(String(admin_username).trim().toLowerCase()) as
      | { id: number; role: string; password_hash: string; can_cancel_bill: number; is_active: number }
      | undefined;
    const validAdmin =
      adminRow &&
      adminRow.is_active === 1 &&
      (adminRow.can_cancel_bill === 1 || ['Owner', 'Admin', 'Manager'].includes(adminRow.role)) &&
      (verifyPassword(String(admin_password), adminRow.password_hash) ||
        (['Owner', 'Admin'].includes(adminRow.role) && verifyEnvAdminPasscode(String(admin_password))));
    if (!validAdmin) {
      res.status(403).json({ error: 'Invalid admin approval credentials' });
      return;
    }
    approverId = adminRow.id;
  }

  db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
      | { id: number; branch_id: number; table_id: number | null; paid_amount: number }
      | undefined;
    if (!order) throw new Error('Order not found');
    db.prepare(
      `UPDATE orders SET status = 'Cancelled', cancel_reason = ?, cancelled_by_staff_id = ? WHERE id = ?`
    ).run(String(reason).trim(), approverId, orderId);
    db.prepare(`UPDATE order_items SET kot_status = 'Cancelled' WHERE order_id = ?`).run(orderId);
    if (order.table_id) {
      db.prepare(`UPDATE tables SET status = 'Available', current_order_id = NULL WHERE id = ?`).run(order.table_id);
    }
    // Track cash refund if cash was collected
    const cashRow = db
      .prepare(`SELECT COALESCE(SUM(amount), 0) as cash_amt FROM payments WHERE order_id = ? AND payment_mode = 'Cash'`)
      .get(orderId) as { cash_amt: number };
    if (cashRow.cash_amt > 0) {
      const openShift = db
        .prepare(`SELECT id FROM cash_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1`)
        .get(order.branch_id) as { id: number } | undefined;
      if (openShift) {
        db.prepare(`UPDATE cash_shifts SET cash_refunds = cash_refunds + ?, expected_cash = expected_cash - ? WHERE id = ?`).run(
          cashRow.cash_amt,
          cashRow.cash_amt,
          openShift.id
        );
      }
    }
  })();

  res.json(hydrateOrder(orderId));
});

// ---------- KITCHEN DISPLAY (KOT) ----------

apiRouter.get('/kot', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const station = typeof req.query.station === 'string' ? req.query.station : '';
  let sql = `
    SELECT oi.*, o.bill_number, o.order_type, o.table_id, t.name as table_name, o.created_at as order_created_at
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN tables t ON t.id = o.table_id
    WHERE o.branch_id = ? AND o.status IN ('Active', 'Completed')
      AND oi.kot_status IN ('Pending', 'Preparing', 'Ready', 'Served', 'Cancelled')
      AND date(oi.created_at) >= date('now', '-1 day')
  `;
  const params: unknown[] = [branchId];
  if (station && station !== 'All') {
    sql += ` AND oi.printer_station = ?`;
    params.push(station);
  }
  sql += ` ORDER BY oi.id DESC LIMIT 200`;
  res.json(db.prepare(sql).all(...params));
});

apiRouter.put('/kot/item/:itemId/status', requireAuth, (req, res) => {
  const itemId = Number(req.params.itemId);
  const { kot_status } = req.body || {};
  if (!['Pending', 'Preparing', 'Ready', 'Served', 'Cancelled'].includes(kot_status)) {
    res.status(400).json({ error: 'Invalid KOT status' });
    return;
  }
  db.transaction(() => {
    const item = db.prepare('SELECT order_id FROM order_items WHERE id = ?').get(itemId) as { order_id: number } | undefined;
    if (!item) throw new Error('KOT item not found');
    db.prepare('UPDATE order_items SET kot_status = ? WHERE id = ?').run(kot_status, itemId);
    if (kot_status === 'Cancelled') {
      recalculateOrderTotals(item.order_id);
    }
  })();
  res.json(db.prepare('SELECT * FROM order_items WHERE id = ?').get(itemId));
});

// ---------- EXPENSES ----------

apiRouter.get('/expenses', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';
  let sql = `
    SELECT e.*, st.full_name as staff_name
    FROM expenses e
    LEFT JOIN staff st ON st.id = e.staff_id
    WHERE e.branch_id = ?
  `;
  const params: unknown[] = [branchId];
  if (from) {
    sql += ` AND e.expense_date >= ?`;
    params.push(from);
  }
  if (to) {
    sql += ` AND e.expense_date <= ?`;
    params.push(to);
  }
  sql += ` ORDER BY e.expense_date DESC, e.id DESC`;
  res.json(db.prepare(sql).all(...params));
});

apiRouter.post('/expenses', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { category, name, amount, expense_date, payment_mode, notes } = req.body || {};
  const amt = Number(amount || 0);
  if (!category || !name || amt <= 0) {
    res.status(400).json({ error: 'Category, expense name, and positive amount are required' });
    return;
  }
  const expId = db.transaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO expenses (branch_id, category, name, amount, expense_date, payment_mode, notes, staff_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        branchId,
        String(category),
        String(name).trim(),
        amt,
        expense_date || new Date().toISOString().slice(0, 10),
        payment_mode || 'Cash',
        notes || '',
        req.staff!.id
      );

    if ((payment_mode || 'Cash') === 'Cash') {
      const openShift = db
        .prepare(`SELECT id FROM cash_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1`)
        .get(branchId) as { id: number } | undefined;
      if (openShift) {
        db.prepare(`UPDATE cash_shifts SET cash_expenses = cash_expenses + ?, expected_cash = expected_cash - ? WHERE id = ?`).run(
          amt,
          amt,
          openShift.id
        );
      }
    }
    return Number(ins.lastInsertRowid);
  })();
  res.status(201).json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(expId));
});

apiRouter.delete('/expenses/:id', requireAuth, requireRoles(['Owner', 'Admin', 'Manager']), (req, res) => {
  db.prepare('DELETE FROM expenses WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- CASH COUNTER / DAY CLOSING ----------

apiRouter.get('/cash-shifts', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const rows = db
    .prepare(
      `SELECT cs.*, st.full_name as staff_name
       FROM cash_shifts cs
       LEFT JOIN staff st ON st.id = cs.staff_id
       WHERE cs.branch_id = ?
       ORDER BY cs.id DESC LIMIT 60`
    )
    .all(branchId);
  res.json(rows);
});

apiRouter.post('/cash-shifts/open', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const { opening_cash, notes } = req.body || {};
  const existingOpen = db.prepare(`SELECT id FROM cash_shifts WHERE branch_id = ? AND status = 'Open'`).get(branchId);
  if (existingOpen) {
    res.status(400).json({ error: 'A cash counter shift is already open' });
    return;
  }
  const openAmt = Number(opening_cash || 0);
  const ins = db
    .prepare(
      `INSERT INTO cash_shifts (branch_id, staff_id, opening_cash, expected_cash, notes)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(branchId, req.staff!.id, openAmt, openAmt, notes || '');
  res.status(201).json(db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(Number(ins.lastInsertRowid)));
});

apiRouter.post('/cash-shifts/:id/payout', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { amount, notes } = req.body || {};
  const amt = Number(amount || 0);
  if (amt <= 0) {
    res.status(400).json({ error: 'Positive payout amount required' });
    return;
  }
  db.prepare(
    `UPDATE cash_shifts SET cash_paid_out = cash_paid_out + ?, expected_cash = expected_cash - ?, notes = CASE WHEN notes = '' THEN ? ELSE notes || '; ' || ? END WHERE id = ? AND status = 'Open'`
  ).run(amt, amt, notes || 'Cash payout', notes || 'Cash payout', id);
  res.json(db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(id));
});

apiRouter.post('/cash-shifts/:id/close', requireAuth, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { actual_cash, notes } = req.body || {};
  const actual = Number(actual_cash ?? 0);
  const shift = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(id) as { expected_cash: number; status: string } | undefined;
  if (!shift || shift.status === 'Closed') {
    res.status(400).json({ error: 'Open cash shift not found' });
    return;
  }
  const variance = Number((actual - shift.expected_cash).toFixed(2));
  db.prepare(
    `UPDATE cash_shifts SET actual_cash = ?, variance = ?, status = 'Closed', closed_at = datetime('now'), notes = COALESCE(?, notes) WHERE id = ?`
  ).run(actual, variance, notes || null, id);
  res.json(db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(id));
});

// ---------- DASHBOARD & REPORTS ----------

apiRouter.get('/dashboard', requireAuth, (req: AuthedRequest, res) => {
  const branchId = getBranchId(req);
  const today = new Date().toISOString().slice(0, 10);

  const salesRow = db
    .prepare(
      `SELECT COALESCE(SUM(grand_total), 0) as total_sales, COUNT(*) as total_orders
       FROM orders WHERE branch_id = ? AND status = 'Completed' AND date(created_at, 'localtime') = date('now', 'localtime')`
    )
    .get(branchId) as { total_sales: number; total_orders: number };

  const payBreakdown = db
    .prepare(
      `SELECT p.payment_mode, COALESCE(SUM(p.amount), 0) as amt
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND date(p.paid_at, 'localtime') = date('now', 'localtime')
       GROUP BY p.payment_mode`
    )
    .all(branchId) as { payment_mode: string; amt: number }[];

  let cashSales = 0;
  let upiSales = 0;
  let cardSales = 0;
  let creditSales = 0;
  for (const row of payBreakdown) {
    if (row.payment_mode === 'Cash') cashSales += row.amt;
    else if (['UPI', 'Google Pay', 'PhonePe', 'Paytm'].includes(row.payment_mode)) upiSales += row.amt;
    else if (['Debit Card', 'Credit Card'].includes(row.payment_mode)) cardSales += row.amt;
    else if (row.payment_mode === 'Credit/Due') creditSales += row.amt;
  }

  const expRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) as total_exp FROM expenses WHERE branch_id = ? AND expense_date = ?`)
    .get(branchId, today) as { total_exp: number };

  const netRow = db
    .prepare(
      `SELECT COALESCE(SUM(taxable_amount), 0) as net_sales
       FROM orders WHERE branch_id = ? AND status = 'Completed' AND date(created_at, 'localtime') = date('now', 'localtime')`
    )
    .get(branchId) as { net_sales: number };

  const bestSellingItems = db
    .prepare(
      `SELECT oi.item_name, SUM(oi.quantity) as qty, SUM(oi.line_total) as revenue
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND oi.kot_status != 'Cancelled'
       GROUP BY oi.item_name
       ORDER BY qty DESC LIMIT 6`
    )
    .all(branchId);

  const lowStockItems = db
    .prepare(`SELECT * FROM ingredients WHERE branch_id = ? AND current_stock <= min_stock_alert ORDER BY current_stock ASC LIMIT 10`)
    .all(branchId);

  const recentBillsRows = db
    .prepare(`SELECT id FROM orders WHERE branch_id = ? ORDER BY id DESC LIMIT 8`)
    .all(branchId) as { id: number }[];
  const recentBills = recentBillsRows.map((r) => hydrateOrder(r.id));

  const activeTables = db
    .prepare(
      `SELECT t.*, o.grand_total as running_total, o.bill_number
       FROM tables t
       LEFT JOIN orders o ON o.id = t.current_order_id
       WHERE t.branch_id = ? AND t.status != 'Available'
       ORDER BY t.id ASC`
    )
    .all(branchId);

  // Daily chart (last 7 days)
  const dailyChart = db
    .prepare(
      `SELECT date(created_at, 'localtime') as label,
              COALESCE(SUM(CASE WHEN status = 'Completed' THEN grand_total ELSE 0 END), 0) as sales,
              COUNT(CASE WHEN status = 'Completed' THEN 1 END) as orders
       FROM orders
       WHERE branch_id = ? AND date(created_at, 'localtime') >= date('now', 'localtime', '-6 days')
       GROUP BY date(created_at, 'localtime')
       ORDER BY label ASC`
    )
    .all(branchId) as { label: string; sales: number; orders: number }[];

  // Weekly chart (last 4 weeks)
  const weeklyChart = db
    .prepare(
      `SELECT strftime('%Y-W%W', created_at, 'localtime') as label,
              COALESCE(SUM(CASE WHEN status = 'Completed' THEN grand_total ELSE 0 END), 0) as sales,
              COUNT(CASE WHEN status = 'Completed' THEN 1 END) as orders
       FROM orders
       WHERE branch_id = ? AND date(created_at, 'localtime') >= date('now', 'localtime', '-28 days')
       GROUP BY strftime('%Y-W%W', created_at, 'localtime')
       ORDER BY label ASC`
    )
    .all(branchId);

  // Monthly chart (last 6 months)
  const monthlyChart = db
    .prepare(
      `SELECT strftime('%Y-%m', created_at, 'localtime') as label,
              COALESCE(SUM(CASE WHEN status = 'Completed' THEN grand_total ELSE 0 END), 0) as sales,
              COUNT(CASE WHEN status = 'Completed' THEN 1 END) as orders
       FROM orders
       WHERE branch_id = ? AND date(created_at, 'localtime') >= date('now', 'localtime', '-6 months')
       GROUP BY strftime('%Y-%m', created_at, 'localtime')
       ORDER BY label ASC`
    )
    .all(branchId);

  const profitEstimate = Number((netRow.net_sales - expRow.total_exp).toFixed(2));

  res.json({
    todaySales: Number(salesRow.total_sales.toFixed(2)),
    todayOrders: salesRow.total_orders,
    cashSales: Number(cashSales.toFixed(2)),
    upiSales: Number(upiSales.toFixed(2)),
    cardSales: Number(cardSales.toFixed(2)),
    creditSales: Number(creditSales.toFixed(2)),
    totalExpenses: Number(expRow.total_exp.toFixed(2)),
    netSales: Number(netRow.net_sales.toFixed(2)),
    profitEstimate,
    activeTablesCount: activeTables.length,
    bestSellingItems,
    lowStockItems,
    recentBills,
    activeTables,
    dailyChart: dailyChart.map((d) => ({ ...d, expenses: 0 })),
    weeklyChart,
    monthlyChart,
  });
});

apiRouter.get('/reports', requireAuth, (req: AuthedRequest, res) => {
  if (!req.staff!.can_view_reports && !['Owner', 'Admin', 'Manager'].includes(req.staff!.role)) {
    res.status(403).json({ error: 'Report access permission required' });
    return;
  }
  const branchId = getBranchId(req);
  const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : '2020-01-01';
  const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : '2099-12-31';

  const completedOrders = db
    .prepare(
      `SELECT o.*, t.name as table_name, c.name as customer_name, st.full_name as staff_name
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       LEFT JOIN customers c ON c.id = o.customer_id
       LEFT JOIN staff st ON st.id = o.staff_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       ORDER BY o.id DESC`
    )
    .all(branchId, from, to);

  const cancelledOrders = db
    .prepare(
      `SELECT o.*, st.full_name as staff_name, cb.full_name as cancelled_by_name
       FROM orders o
       LEFT JOIN staff st ON st.id = o.staff_id
       LEFT JOIN staff cb ON cb.id = o.cancelled_by_staff_id
       WHERE o.branch_id = ? AND o.status = 'Cancelled' AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       ORDER BY o.id DESC`
    )
    .all(branchId, from, to);

  const itemWise = db
    .prepare(
      `SELECT oi.item_name, oi.category_name, SUM(oi.quantity) as qty, SUM(oi.line_total) as total, SUM(oi.tax_amount) as tax
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND oi.kot_status != 'Cancelled' AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY oi.item_name, oi.category_name
       ORDER BY total DESC`
    )
    .all(branchId, from, to);

  const categoryWise = db
    .prepare(
      `SELECT COALESCE(NULLIF(oi.category_name, ''), 'Custom') as category_name, SUM(oi.quantity) as qty, SUM(oi.line_total) as total
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND oi.kot_status != 'Cancelled' AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY category_name
       ORDER BY total DESC`
    )
    .all(branchId, from, to);

  const paymentWise = db
    .prepare(
      `SELECT p.payment_mode, COUNT(*) as tx_count, SUM(p.amount) as total
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND date(p.paid_at, 'localtime') BETWEEN ? AND ?
       GROUP BY p.payment_mode
       ORDER BY total DESC`
    )
    .all(branchId, from, to);

  const cashierWise = db
    .prepare(
      `SELECT st.full_name as cashier_name, COUNT(*) as bills, SUM(o.grand_total) as total_sales, SUM(o.bill_discount_amount + o.item_discount_total) as total_discount
       FROM orders o
       JOIN staff st ON st.id = o.staff_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY o.staff_id
       ORDER BY total_sales DESC`
    )
    .all(branchId, from, to);

  const orderTypeWise = db
    .prepare(
      `SELECT order_type, COUNT(*) as bills, SUM(grand_total) as total
       FROM orders
       WHERE branch_id = ? AND status = 'Completed' AND date(created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY order_type`
    )
    .all(branchId, from, to);

  const tableWise = db
    .prepare(
      `SELECT COALESCE(t.name, 'Non-Table') as table_name, t.section, COUNT(*) as bills, SUM(o.grand_total) as total
       FROM orders o
       LEFT JOIN tables t ON t.id = o.table_id
       WHERE o.branch_id = ? AND o.status = 'Completed' AND o.order_type = 'Dine-in' AND date(o.created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY o.table_id`
    )
    .all(branchId, from, to);

  const expenses = db
    .prepare(
      `SELECT e.*, st.full_name as staff_name
       FROM expenses e LEFT JOIN staff st ON st.id = e.staff_id
       WHERE e.branch_id = ? AND e.expense_date BETWEEN ? AND ?
       ORDER BY e.expense_date DESC`
    )
    .all(branchId, from, to);

  const wastage = db
    .prepare(
      `SELECT sm.*, i.name as ingredient_name, i.unit as ingredient_unit, st.full_name as staff_name
       FROM stock_movements sm
       JOIN ingredients i ON i.id = sm.ingredient_id
       LEFT JOIN staff st ON st.id = sm.staff_id
       WHERE sm.branch_id = ? AND sm.movement_type = 'Wastage' AND date(sm.created_at, 'localtime') BETWEEN ? AND ?
       ORDER BY sm.id DESC`
    )
    .all(branchId, from, to);

  const purchases = db
    .prepare(
      `SELECT p.*, s.name as supplier_name
       FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.branch_id = ? AND p.purchase_date BETWEEN ? AND ?
       ORDER BY p.purchase_date DESC`
    )
    .all(branchId, from, to);

  const stockSnapshot = db.prepare('SELECT * FROM ingredients WHERE branch_id = ? ORDER BY name ASC').all(branchId);

  const dailySales = db
    .prepare(
      `SELECT date(created_at, 'localtime') as period, COUNT(*) as bills, SUM(taxable_amount) as taxable,
              SUM(cgst_amount) as cgst, SUM(sgst_amount) as sgst, SUM(igst_amount) as igst, SUM(tax_total) as tax,
              SUM(bill_discount_amount + item_discount_total) as discount, SUM(grand_total) as grand_total
       FROM orders
       WHERE branch_id = ? AND status = 'Completed' AND date(created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY date(created_at, 'localtime')
       ORDER BY period DESC`
    )
    .all(branchId, from, to);

  const monthlySales = db
    .prepare(
      `SELECT strftime('%Y-%m', created_at, 'localtime') as period, COUNT(*) as bills, SUM(taxable_amount) as taxable,
              SUM(tax_total) as tax, SUM(grand_total) as grand_total
       FROM orders
       WHERE branch_id = ? AND status = 'Completed' AND date(created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY strftime('%Y-%m', created_at, 'localtime')
       ORDER BY period DESC`
    )
    .all(branchId, from, to);

  const yearlySales = db
    .prepare(
      `SELECT strftime('%Y', created_at, 'localtime') as period, COUNT(*) as bills, SUM(taxable_amount) as taxable,
              SUM(tax_total) as tax, SUM(grand_total) as grand_total
       FROM orders
       WHERE branch_id = ? AND status = 'Completed' AND date(created_at, 'localtime') BETWEEN ? AND ?
       GROUP BY strftime('%Y', created_at, 'localtime')
       ORDER BY period DESC`
    )
    .all(branchId, from, to);

  res.json({
    completedOrders,
    cancelledOrders,
    itemWise,
    categoryWise,
    paymentWise,
    cashierWise,
    orderTypeWise,
    tableWise,
    expenses,
    wastage,
    purchases,
    stockSnapshot,
    dailySales,
    monthlySales,
    yearlySales,
  });
});

// ---------- BACKUP & RESTORE ----------

apiRouter.get('/backup', requireAuth, requireRoles(['Owner', 'Admin']), (_req, res) => {
  const tables = [
    'branches',
    'settings',
    'staff',
    'categories',
    'menu_items',
    'suppliers',
    'supplier_payments',
    'ingredients',
    'recipes',
    'customers',
    'tables',
    'orders',
    'order_items',
    'payments',
    'expenses',
    'purchases',
    'stock_movements',
    'cash_shifts',
  ];
  const snapshot: Record<string, unknown[]> = {};
  for (const tbl of tables) {
    snapshot[tbl] = db.prepare(`SELECT * FROM ${tbl}`).all();
  }
  res.json({ exported_at: new Date().toISOString(), version: 2, snapshot });
});

apiRouter.post('/restore', requireAuth, requireRoles(['Owner', 'Admin']), (req, res) => {
  const { snapshot } = req.body || {};
  if (!snapshot || typeof snapshot !== 'object') {
    res.status(400).json({ error: 'Invalid backup snapshot payload' });
    return;
  }
  try {
    db.transaction(() => {
      db.pragma('foreign_keys = OFF');
      const orderedTables = [
        'cash_shifts',
        'stock_movements',
        'purchases',
        'supplier_payments',
        'expenses',
        'payments',
        'order_items',
        'orders',
        'tables',
        'customers',
        'recipes',
        'ingredients',
        'suppliers',
        'menu_items',
        'categories',
        'staff',
        'settings',
        'branches',
      ];
      for (const tbl of orderedTables) {
        if (Array.isArray(snapshot[tbl])) {
          db.prepare(`DELETE FROM ${tbl}`).run();
        }
      }
      for (const tbl of [...orderedTables].reverse()) {
        const rows = snapshot[tbl];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const validCols = new Set(
          (db.prepare(`PRAGMA table_info(${tbl})`).all() as { name: string }[]).map((c) => c.name)
        );
        const cols = Object.keys(rows[0]).filter((c) => validCols.has(c));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...cols.map((c) => (r as Record<string, unknown>)[c]));
        }
      }
      db.pragma('foreign_keys = ON');
    })();
    res.json({ ok: true });
  } catch (err) {
    db.pragma('foreign_keys = ON');
    res.status(400).json({ error: (err as Error).message });
  }
});
