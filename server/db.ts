import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'pos.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL UNIQUE REFERENCES branches(id) ON DELETE CASCADE,
      restaurant_name TEXT NOT NULL DEFAULT 'Aani Multi Cuisine',
      logo_url TEXT NOT NULL DEFAULT '/src/assets/images/aani_logo_1795958071956.jpg',
      address TEXT NOT NULL DEFAULT '42 MG Road, Indiranagar, Bengaluru 560038',
      phone TEXT NOT NULL DEFAULT '+91 98450 11223',
      gstin TEXT NOT NULL DEFAULT '29AABCK4421N1Z5',
      currency_symbol TEXT NOT NULL DEFAULT '₹',
      tax_mode TEXT NOT NULL DEFAULT 'exclusive',
      default_gst_rate REAL NOT NULL DEFAULT 5,
      interstate_igst INTEGER NOT NULL DEFAULT 0,
      bill_prefix TEXT NOT NULL DEFAULT 'AMC',
      bill_next_number INTEGER NOT NULL DEFAULT 1001,
      bill_footer TEXT NOT NULL DEFAULT 'Thank you for dining with us! Visit again.',
      printer_type TEXT NOT NULL DEFAULT '80mm',
      kitchen_printer TEXT NOT NULL DEFAULT 'Kitchen-Thermal-01',
      bar_printer TEXT NOT NULL DEFAULT 'Drinks-Counter-02',
      counter_printer TEXT NOT NULL DEFAULT 'Billing-80mm-Main',
      show_logo_on_bill INTEGER NOT NULL DEFAULT 1,
      show_gstin_on_bill INTEGER NOT NULL DEFAULT 1,
      show_address_on_bill INTEGER NOT NULL DEFAULT 1,
      show_payment_breakup INTEGER NOT NULL DEFAULT 1,
      theme TEXT NOT NULL DEFAULT 'light',
      language TEXT NOT NULL DEFAULT 'en',
      happy_hour_active INTEGER NOT NULL DEFAULT 0,
      happy_hour_discount_pct REAL NOT NULL DEFAULT 15
    );

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('Owner','Admin','Manager','Cashier','Waiter','Kitchen')),
      password_hash TEXT NOT NULL,
      can_discount INTEGER NOT NULL DEFAULT 1,
      can_cancel_bill INTEGER NOT NULL DEFAULT 0,
      can_edit_price INTEGER NOT NULL DEFAULT 0,
      can_view_reports INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS login_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      role TEXT NOT NULL,
      logged_in_at TEXT NOT NULL DEFAULT (datetime('now')),
      ip_address TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      printer_station TEXT NOT NULL DEFAULT 'Kitchen' CHECK(printer_station IN ('Kitchen','Drinks','Counter')),
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      item_code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL,
      half_price REAL,
      gst_rate REAL NOT NULL DEFAULT 5,
      veg_type TEXT NOT NULL DEFAULT 'Veg' CHECK(veg_type IN ('Veg','Non-Veg','Egg')),
      is_available INTEGER NOT NULL DEFAULT 1,
      is_combo INTEGER NOT NULL DEFAULT 0,
      combo_items_json TEXT NOT NULL DEFAULT '[]',
      variants_json TEXT NOT NULL DEFAULT '[]',
      addons_json TEXT NOT NULL DEFAULT '[]',
      happy_hour_price REAL,
      printer_station TEXT NOT NULL DEFAULT 'Kitchen' CHECK(printer_station IN ('Kitchen','Drinks','Counter'))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      total_purchased REAL NOT NULL DEFAULT 0,
      total_paid REAL NOT NULL DEFAULT 0,
      pending_balance REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL,
      reference_no TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      staff_id INTEGER REFERENCES staff(id),
      paid_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit TEXT NOT NULL CHECK(unit IN ('kg','gram','litre','ml','piece')),
      current_stock REAL NOT NULL DEFAULT 0,
      opening_stock REAL NOT NULL DEFAULT 0,
      min_stock_alert REAL NOT NULL DEFAULT 5,
      cost_per_unit REAL NOT NULL DEFAULT 0,
      expiry_date TEXT,
      supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
      portion TEXT NOT NULL DEFAULT 'Full' CHECK(portion IN ('Full','Half')),
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      quantity_required REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      invoice_no TEXT NOT NULL DEFAULT '',
      purchase_date TEXT NOT NULL,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL DEFAULT '[]',
      staff_id INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      movement_type TEXT NOT NULL CHECK(movement_type IN ('Purchase','Sale Deduction','Adjustment','Wastage','Opening')),
      quantity_delta REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      reference_id TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      staff_id INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      discount_pct REAL NOT NULL DEFAULT 0,
      credit_balance REAL NOT NULL DEFAULT 0,
      total_purchases REAL NOT NULL DEFAULT 0,
      visit_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      section TEXT NOT NULL DEFAULT 'Ground Floor',
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available','Occupied','Reserved','Billing')),
      merged_into_table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
      current_order_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      bill_number TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      order_type TEXT NOT NULL CHECK(order_type IN ('Dine-in','Takeaway','Parcel','Delivery')),
      table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Held','Completed','Cancelled')),
      payment_status TEXT NOT NULL DEFAULT 'Unpaid' CHECK(payment_status IN ('Unpaid','Partially Paid','Paid')),
      subtotal REAL NOT NULL DEFAULT 0,
      item_discount_total REAL NOT NULL DEFAULT 0,
      bill_discount_type TEXT NOT NULL DEFAULT 'amount' CHECK(bill_discount_type IN ('percent','amount')),
      bill_discount_value REAL NOT NULL DEFAULT 0,
      bill_discount_amount REAL NOT NULL DEFAULT 0,
      taxable_amount REAL NOT NULL DEFAULT 0,
      cgst_amount REAL NOT NULL DEFAULT 0,
      sgst_amount REAL NOT NULL DEFAULT 0,
      igst_amount REAL NOT NULL DEFAULT 0,
      tax_total REAL NOT NULL DEFAULT 0,
      round_off REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_amount REAL NOT NULL DEFAULT 0,
      delivery_address TEXT NOT NULL DEFAULT '',
      delivery_phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      cancel_reason TEXT NOT NULL DEFAULT '',
      cancelled_by_staff_id INTEGER REFERENCES staff(id),
      kot_counter INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
      item_name TEXT NOT NULL,
      category_name TEXT NOT NULL DEFAULT '',
      printer_station TEXT NOT NULL DEFAULT 'Kitchen' CHECK(printer_station IN ('Kitchen','Drinks','Counter')),
      portion TEXT NOT NULL DEFAULT 'Full',
      variant_name TEXT NOT NULL DEFAULT '',
      addons_json TEXT NOT NULL DEFAULT '[]',
      quantity REAL NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      discount_type TEXT NOT NULL DEFAULT 'amount' CHECK(discount_type IN ('percent','amount')),
      discount_value REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      gst_rate REAL NOT NULL DEFAULT 5,
      tax_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      kot_number INTEGER NOT NULL DEFAULT 1,
      kot_status TEXT NOT NULL DEFAULT 'Pending' CHECK(kot_status IN ('Pending','Preparing','Ready','Served','Cancelled')),
      is_custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      payment_mode TEXT NOT NULL,
      amount REAL NOT NULL,
      reference_no TEXT NOT NULL DEFAULT '',
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      paid_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT NOT NULL DEFAULT '',
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cash_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT,
      opening_cash REAL NOT NULL DEFAULT 0,
      cash_received REAL NOT NULL DEFAULT 0,
      cash_paid_out REAL NOT NULL DEFAULT 0,
      cash_expenses REAL NOT NULL DEFAULT 0,
      cash_refunds REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      actual_cash REAL,
      variance REAL,
      status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','Closed')),
      notes TEXT NOT NULL DEFAULT ''
    );
  `);

  seedInitialCatalog();
  // Ensure recovery_key_hash column exists for Owner/Admin password recovery
  const settingsCols = db.prepare(`PRAGMA table_info(settings)`).all() as { name: string }[];
  if (!settingsCols.some((c) => c.name === 'recovery_key_hash')) {
    db.exec(`ALTER TABLE settings ADD COLUMN recovery_key_hash TEXT NOT NULL DEFAULT ''`);
  }
  const staffCols = db.prepare(`PRAGMA table_info(staff)`).all() as { name: string }[];
  if (!staffCols.some((c) => c.name === 'is_deleted')) {
    db.exec(`ALTER TABLE staff ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0`);
  }
  // Sync default brand name/logo if still on initial default
  db.prepare(
    `UPDATE settings SET restaurant_name = 'Aani Multi Cuisine', logo_url = '/src/assets/images/aani_logo_1795958071956.jpg', bill_prefix = CASE WHEN bill_prefix = 'KLS' THEN 'AMC' ELSE bill_prefix END WHERE restaurant_name = 'Kailash Indian Cuisine'`
  ).run();
  db.prepare(
    `UPDATE branches SET name = 'Aani Multi Cuisine', code = CASE WHEN code = 'KLS-BLR-01' THEN 'AMC-BLR-01' ELSE code END WHERE name = 'Kailash Main Branch'`
  ).run();

  // Ensure settings.bill_next_number never collides with existing orders.bill_number
  const branchSettings = db.prepare('SELECT branch_id, bill_prefix, bill_next_number FROM settings').all() as {
    branch_id: number;
    bill_prefix: string;
    bill_next_number: number;
  }[];
  for (const s of branchSettings) {
    const prefix = (s.bill_prefix || 'AMC').trim() || 'AMC';
    const prefixDash = `${prefix}-`;
    const existingBills = db
      .prepare('SELECT bill_number FROM orders WHERE bill_number LIKE ?')
      .all(`${prefixDash}%`) as { bill_number: string }[];
    const used = new Set<number>();
    for (const row of existingBills) {
      if (row.bill_number.startsWith(prefixDash)) {
        const suffix = row.bill_number.slice(prefixDash.length);
        if (/^\d+$/.test(suffix)) used.add(Number(suffix));
      }
    }
    let nextNum = Math.max(1, Number(s.bill_next_number || 1001));
    while (used.has(nextNum)) nextNum += 1;
    if (nextNum !== s.bill_next_number) {
      db.prepare('UPDATE settings SET bill_next_number = ? WHERE branch_id = ?').run(nextNum, s.branch_id);
    }
  }
}

function seedInitialCatalog() {
  const existingBranch = db.prepare('SELECT id FROM branches LIMIT 1').get() as { id: number } | undefined;
  if (existingBranch) return;

  const seedTx = db.transaction(() => {
    const branchRes = db.prepare(
      `INSERT INTO branches (name, code, address, phone, gstin, is_default)
       VALUES (?, ?, ?, ?, ?, 1)`
    ).run(
      'Aani Multi Cuisine',
      'AMC-BLR-01',
      '42 MG Road, Indiranagar, Bengaluru 560038',
      '+91 98450 11223',
      '29AABCK4421N1Z5'
    );
    const branchId = Number(branchRes.lastInsertRowid);

    db.prepare(`INSERT INTO settings (branch_id) VALUES (?)`).run(branchId);

    // Seed Categories
    const categorySeed: [string, 'Kitchen' | 'Drinks' | 'Counter', number][] = [
      ['Breakfast', 'Kitchen', 1],
      ['Starters', 'Kitchen', 2],
      ['Biriyani', 'Kitchen', 3],
      ['Lunch', 'Kitchen', 4],
      ['Dinner', 'Kitchen', 5],
      ['Snacks', 'Kitchen', 6],
      ['Drinks', 'Drinks', 7],
      ['Juices', 'Drinks', 8],
      ['Tea & Coffee', 'Drinks', 9],
      ['Desserts', 'Counter', 10],
    ];
    const catIds: Record<string, number> = {};
    const insertCat = db.prepare(
      `INSERT INTO categories (branch_id, name, printer_station, sort_order) VALUES (?, ?, ?, ?)`
    );
    for (const [name, station, order] of categorySeed) {
      const res = insertCat.run(branchId, name, station, order);
      catIds[name] = Number(res.lastInsertRowid);
    }

    // Seed Suppliers
    const insertSup = db.prepare(
      `INSERT INTO suppliers (branch_id, name, phone, address, gstin) VALUES (?, ?, ?, ?, ?)`
    );
    const sup1 = Number(insertSup.run(branchId, 'Deccan Agro Grains & Spices', '9845122334', 'Yeshwanthpur APMC Yard, Bengaluru', '29AABCD1234E1Z2').lastInsertRowid);
    const sup2 = Number(insertSup.run(branchId, 'FreshFarm Poultry & Dairy', '9900188776', 'KR Market Cold Storage, Bengaluru', '29AABCF5678G1Z9').lastInsertRowid);
    const sup3 = Number(insertSup.run(branchId, 'Nilgiri Tea & Beverages Co.', '9886055443', 'Jayanagar 4th Block, Bengaluru', '29AABCN9012H1Z1').lastInsertRowid);

    // Seed Ingredients
    const insertIng = db.prepare(
      `INSERT INTO ingredients (branch_id, name, unit, current_stock, opening_stock, min_stock_alert, cost_per_unit, expiry_date, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const ingIds: Record<string, number> = {};
    const ingredientsSeed: [string, string, number, number, number, string | null, number][] = [
      ['Basmati Rice', 'kg', 45, 10, 110, '2027-06-30', sup1],
      ['Chicken Fresh Cut', 'kg', 24, 6, 260, '2026-12-02', sup2],
      ['Paneer Block', 'kg', 12, 4, 340, '2026-12-05', sup2],
      ['Cooking Oil', 'litre', 30, 8, 145, '2027-04-15', sup1],
      ['Biryani Spice Mix', 'gram', 3500, 800, 0.9, '2027-08-01', sup1],
      ['Wheat Flour / Atta', 'kg', 35, 10, 48, '2027-05-20', sup1],
      ['Fresh Cream & Butter', 'kg', 8, 3, 420, '2026-12-10', sup2],
      ['Dosa Batter', 'litre', 18, 5, 65, '2026-12-01', sup2],
      ['Mango Pulp', 'litre', 10, 3, 180, '2027-03-10', sup3],
      ['Milk Whole', 'litre', 22, 6, 58, '2026-12-01', sup2],
      ['Assam Tea Leaves', 'gram', 2000, 500, 0.55, '2027-09-01', sup3],
      ['Curd / Yogurt', 'kg', 14, 4, 75, '2026-12-02', sup2],
    ];
    for (const [name, unit, stock, minAlert, cost, expiry, supId] of ingredientsSeed) {
      const res = insertIng.run(branchId, name, unit, stock, stock, minAlert, cost, expiry, supId);
      ingIds[name] = Number(res.lastInsertRowid);
    }

    // Seed Menu Items
    const insertItem = db.prepare(`
      INSERT INTO menu_items (
        branch_id, category_id, item_code, name, description, image_url, price, half_price,
        gst_rate, veg_type, is_available, is_combo, combo_items_json, variants_json, addons_json, happy_hour_price, printer_station
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);

    const menuSeed: Array<{
      cat: string; code: string; name: string; desc: string; img: string;
      price: number; half: number | null; gst: number; veg: 'Veg' | 'Non-Veg' | 'Egg';
      combo?: number; comboJson?: string; variants: { name: string; price_delta: number }[];
      addons: { name: string; price: number }[]; hh: number | null; station: 'Kitchen' | 'Drinks' | 'Counter';
    }> = [
      {
        cat: 'Biriyani', code: 'BIR101', name: 'Hyderabadi Chicken Biryani',
        desc: 'Slow-cooked dum saffron basmati rice layered with marinated chicken, served with raita.',
        img: '/src/assets/images/dish_chicken_biryani_1795957019486.jpg',
        price: 320, half: 190, gst: 5, veg: 'Non-Veg',
        variants: [{ name: 'Medium Spice', price_delta: 0 }, { name: 'Extra Spicy', price_delta: 0 }, { name: 'Boneless Special', price_delta: 40 }],
        addons: [{ name: 'Extra Boiled Egg', price: 25 }, { name: 'Extra Raita', price: 30 }, { name: 'Double Chicken Piece', price: 90 }],
        hh: 280, station: 'Kitchen'
      },
      {
        cat: 'Biriyani', code: 'BIR102', name: 'Subz Dum Biryani',
        desc: 'Fragrant basmati rice cooked with seasonal vegetables, mint, and whole spices.',
        img: '/src/assets/images/dish_chicken_biryani_1795957019486.jpg',
        price: 250, half: 150, gst: 5, veg: 'Veg',
        variants: [{ name: 'Regular', price_delta: 0 }, { name: 'Jain (No Onion/Garlic)', price_delta: 0 }],
        addons: [{ name: 'Extra Paneer Cubes', price: 50 }, { name: 'Extra Raita', price: 30 }],
        hh: 220, station: 'Kitchen'
      },
      {
        cat: 'Lunch', code: 'CUR201', name: 'Paneer Butter Masala',
        desc: 'Charcoal-simmered cottage cheese in velvety tomato-cashew makhani gravy.',
        img: '/src/assets/images/dish_paneer_butter_1795957019758.jpg',
        price: 280, half: 170, gst: 5, veg: 'Veg',
        variants: [{ name: 'Regular', price_delta: 0 }, { name: 'Sweet & Mild', price_delta: 0 }],
        addons: [{ name: 'Extra Butter Topping', price: 30 }, { name: 'Extra Gravy', price: 45 }],
        hh: null, station: 'Kitchen'
      },
      {
        cat: 'Dinner', code: 'CUR202', name: 'Butter Chicken Masala',
        desc: 'Tandoori chicken tikka simmered in rich fenugreek-infused butter tomato sauce.',
        img: '/src/assets/images/dish_paneer_butter_1795957019758.jpg',
        price: 340, half: 200, gst: 5, veg: 'Non-Veg',
        variants: [{ name: 'Boneless', price_delta: 30 }, { name: 'With Bone', price_delta: 0 }],
        addons: [{ name: 'Extra Cream & Butter', price: 35 }, { name: 'Extra Gravy', price: 50 }],
        hh: null, station: 'Kitchen'
      },
      {
        cat: 'Dinner', code: 'BRD205', name: 'Garlic Butter Naan',
        desc: 'Tandoor-baked leavened flatbread brushed with roasted garlic butter.',
        img: '/src/assets/images/dish_paneer_butter_1795957019758.jpg',
        price: 65, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Butter', price_delta: 0 }, { name: 'Cheese Stuffed', price_delta: 35 }],
        addons: [{ name: 'Extra Cheese', price: 30 }],
        hh: null, station: 'Kitchen'
      },
      {
        cat: 'Breakfast', code: 'BRK301', name: 'Ghee Roast Masala Dosa',
        desc: 'Crisp fermented crepe roasted in pure ghee with spiced potato masala, sambar & chutneys.',
        img: '/src/assets/images/dish_masala_dosa_1795957020119.jpg',
        price: 130, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Crispy Paper', price_delta: 20 }, { name: 'Mysore Red Chutney', price_delta: 15 }],
        addons: [{ name: 'Extra Ghee', price: 25 }, { name: 'Extra Cheese', price: 30 }],
        hh: 110, station: 'Kitchen'
      },
      {
        cat: 'Breakfast', code: 'BRK302', name: 'Idli Vada Combo',
        desc: 'Two steamed rice cakes and one crisp medu vada with hot sambar and coconut chutney.',
        img: '/src/assets/images/dish_masala_dosa_1795957020119.jpg',
        price: 95, half: null, gst: 5, veg: 'Veg',
        combo: 1, comboJson: JSON.stringify(['2x Idli', '1x Medu Vada', 'Sambar']),
        variants: [],
        addons: [{ name: 'Extra Ghee Podi', price: 20 }],
        hh: null, station: 'Kitchen'
      },
      {
        cat: 'Starters', code: 'STR401', name: 'Paneer Tikka Angara',
        desc: 'Smoky tandoor-charred cottage cheese marinated in hung curd and Kashmiri chilli.',
        img: '', price: 260, half: 155, gst: 5, veg: 'Veg',
        variants: [{ name: 'Classic', price_delta: 0 }, { name: 'Malai', price_delta: 20 }],
        addons: [{ name: 'Extra Mint Chutney', price: 15 }],
        hh: 220, station: 'Kitchen'
      },
      {
        cat: 'Starters', code: 'STR402', name: 'Chicken 65 Hyderabadi',
        desc: 'Crispy curry-leaf tossed spicy chicken morsels tempered with green chillies.',
        img: '', price: 290, half: 170, gst: 5, veg: 'Non-Veg',
        variants: [{ name: 'Dry', price_delta: 0 }, { name: 'Semi-Gravy', price_delta: 20 }],
        addons: [{ name: 'Extra Cashew Roast', price: 40 }],
        hh: 250, station: 'Kitchen'
      },
      {
        cat: 'Snacks', code: 'SNK501', name: 'Punjabi Samosa Platter (2 pcs)',
        desc: 'Crisp flaky pastry stuffed with spiced potatoes & green peas, tamarind chutney.',
        img: '', price: 70, half: null, gst: 5, veg: 'Veg',
        variants: [], addons: [{ name: 'Chole Topping', price: 35 }],
        hh: null, station: 'Kitchen'
      },
      {
        cat: 'Lunch', code: 'CMB601', name: 'Executive Veg Thali',
        desc: 'Complete meal: Paneer Curry, Dal Tadka, Jeera Rice, 2 Roti, Raita & Sweet.',
        img: '', price: 240, half: null, gst: 5, veg: 'Veg',
        combo: 1, comboJson: JSON.stringify(['Paneer Curry', 'Dal Tadka', '2 Roti', 'Rice', 'Gulab Jamun']),
        variants: [], addons: [{ name: 'Extra Roti', price: 25 }],
        hh: null, station: 'Kitchen'
      },
      {
        cat: 'Tea & Coffee', code: 'BEV701', name: 'Kulhad Masala Chai',
        desc: 'Freshly brewed Assam tea simmered with crushed cardamom, ginger, and cloves.',
        img: '/src/assets/images/dish_masala_chai_1795957020851.jpg',
        price: 45, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Regular Sugar', price_delta: 0 }, { name: 'Less Sugar', price_delta: 0 }, { name: 'Sugar Free', price_delta: 5 }],
        addons: [{ name: 'Bun Maska', price: 35 }],
        hh: 35, station: 'Drinks'
      },
      {
        cat: 'Tea & Coffee', code: 'BEV702', name: 'South Indian Filter Coffee',
        desc: 'Traditional degree decoction coffee frothed in brass davara tumbler.',
        img: '/src/assets/images/dish_masala_chai_1795957020851.jpg',
        price: 55, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Strong', price_delta: 0 }, { name: 'Mild', price_delta: 0 }],
        addons: [], hh: null, station: 'Drinks'
      },
      {
        cat: 'Drinks', code: 'DRK801', name: 'Kesar Mango Lassi',
        desc: 'Thick churned yogurt smoothie blended with Alphonso mango pulp and pistachios.',
        img: '/src/assets/images/dish_masala_chai_1795957020851.jpg',
        price: 120, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'Chilled', price_delta: 0 }, { name: 'No Ice', price_delta: 0 }],
        addons: [{ name: 'Extra Dry Fruits', price: 30 }],
        hh: 95, station: 'Drinks'
      },
      {
        cat: 'Juices', code: 'JUC802', name: 'Fresh Watermelon Mint Cooler',
        desc: 'Cold-pressed seasonal watermelon juice with crushed mint and rock salt.',
        img: '', price: 110, half: null, gst: 5, veg: 'Veg',
        variants: [{ name: 'No Sugar', price_delta: 0 }, { name: 'Classic', price_delta: 0 }],
        addons: [{ name: 'Chia Seeds', price: 20 }],
        hh: 85, station: 'Drinks'
      },
      {
        cat: 'Desserts', code: 'DES901', name: 'Hot Gulab Jamun (2 pcs)',
        desc: 'Golden khoya dumplings steeped in warm saffron-cardamom sugar syrup.',
        img: '', price: 90, half: null, gst: 5, veg: 'Veg',
        variants: [], addons: [{ name: 'Vanilla Ice Cream Scoop', price: 45 }],
        hh: null, station: 'Counter'
      },
    ];

    const itemIds: Record<string, number> = {};
    for (const m of menuSeed) {
      const res = insertItem.run(
        branchId, catIds[m.cat], m.code, m.name, m.desc, m.img, m.price, m.half,
        m.gst, m.veg, m.combo ?? 0, m.comboJson ?? '[]', JSON.stringify(m.variants),
        JSON.stringify(m.addons), m.hh, m.station
      );
      itemIds[m.code] = Number(res.lastInsertRowid);
    }

    // Seed Recipes for automatic inventory deduction
    const insertRecipe = db.prepare(
      `INSERT INTO recipes (menu_item_id, portion, ingredient_id, quantity_required) VALUES (?, ?, ?, ?)`
    );
    const recipeSeed: [string, 'Full' | 'Half', string, number][] = [
      ['BIR101', 'Full', 'Basmati Rice', 0.25],
      ['BIR101', 'Full', 'Chicken Fresh Cut', 0.25],
      ['BIR101', 'Full', 'Cooking Oil', 0.04],
      ['BIR101', 'Full', 'Biryani Spice Mix', 20],
      ['BIR101', 'Half', 'Basmati Rice', 0.15],
      ['BIR101', 'Half', 'Chicken Fresh Cut', 0.14],
      ['BIR101', 'Half', 'Cooking Oil', 0.025],
      ['BIR101', 'Half', 'Biryani Spice Mix', 12],
      ['BIR102', 'Full', 'Basmati Rice', 0.25],
      ['BIR102', 'Full', 'Cooking Oil', 0.03],
      ['BIR102', 'Full', 'Biryani Spice Mix', 18],
      ['CUR201', 'Full', 'Paneer Block', 0.2],
      ['CUR201', 'Full', 'Fresh Cream & Butter', 0.05],
      ['CUR201', 'Half', 'Paneer Block', 0.12],
      ['CUR202', 'Full', 'Chicken Fresh Cut', 0.25],
      ['CUR202', 'Full', 'Fresh Cream & Butter', 0.06],
      ['BRD205', 'Full', 'Wheat Flour / Atta', 0.1],
      ['BRK301', 'Full', 'Dosa Batter', 0.2],
      ['BRK301', 'Full', 'Cooking Oil', 0.02],
      ['BEV701', 'Full', 'Milk Whole', 0.12],
      ['BEV701', 'Full', 'Assam Tea Leaves', 6],
      ['DRK801', 'Full', 'Mango Pulp', 0.12],
      ['DRK801', 'Full', 'Curd / Yogurt', 0.15],
    ];
    for (const [code, portion, ingName, qty] of recipeSeed) {
      if (itemIds[code] && ingIds[ingName]) {
        insertRecipe.run(itemIds[code], portion, ingIds[ingName], qty);
      }
    }

    // Seed Tables across Ground Floor, First Floor, AC Hall
    const insertTable = db.prepare(
      `INSERT INTO tables (branch_id, name, section, capacity, status) VALUES (?, ?, ?, ?, 'Available')`
    );
    const tablesSeed: [string, string, number][] = [
      ['G-01', 'Ground Floor', 4],
      ['G-02', 'Ground Floor', 4],
      ['G-03', 'Ground Floor', 2],
      ['G-04', 'Ground Floor', 6],
      ['F-01', 'First Floor', 4],
      ['F-02', 'First Floor', 4],
      ['F-03', 'First Floor', 6],
      ['F-04', 'First Floor', 8],
      ['AC-01', 'AC Hall', 4],
      ['AC-02', 'AC Hall', 4],
      ['AC-03', 'AC Hall', 6],
      ['AC-04', 'AC Hall', 2],
    ];
    for (const [name, section, cap] of tablesSeed) {
      insertTable.run(branchId, name, section, cap);
    }

    // Seed a couple of regular customer profiles (without fake transactions)
    const insertCust = db.prepare(
      `INSERT INTO customers (branch_id, name, phone, address, loyalty_points, discount_pct) VALUES (?, ?, ?, ?, 0, ?)`
    );
    insertCust.run(branchId, 'Walk-in Guest', '0000000000', '', 0);
    insertCust.run(branchId, 'Arjun Mehta', '9845099887', 'Indiranagar 100ft Rd, Bengaluru', 5);
    insertCust.run(branchId, 'Priya Nair', '9900244556', 'Koramangala 4th Block, Bengaluru', 0);
  });

  seedTx();
}
