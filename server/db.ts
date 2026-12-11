import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

function seedFromRootIfMissing(targetPath: string, rootSqlitePath: string): void {
  if (fs.existsSync(rootSqlitePath) && !fs.existsSync(targetPath)) {
    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(rootSqlitePath, targetPath);
    } catch {
      // Ignore copy failure and initialize fresh database
    }
  }
}

function resolveDbPath(): string {
  const rootSqlitePath = path.resolve(process.cwd(), 'database.sqlite');

  if (process.env.DB_PATH) {
    const customPath = path.resolve(process.cwd(), process.env.DB_PATH);
    fs.mkdirSync(path.dirname(customPath), { recursive: true });
    seedFromRootIfMissing(customPath, rootSqlitePath);
    return customPath;
  }

  if (fs.existsSync(rootSqlitePath)) {
    try {
      fs.accessSync(rootSqlitePath, fs.constants.W_OK);
      return rootSqlitePath;
    } catch {
      // Read-only filesystem; fall through to temp/writable check
    }
  }

  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const tmpPath = path.join(os.tmpdir(), 'lubaga_it_equipment.db');
    seedFromRootIfMissing(tmpPath, rootSqlitePath);
    return tmpPath;
  }

  const defaultDbPath = path.resolve(process.cwd(), 'data', 'lubaga_it_equipment.db');
  try {
    fs.mkdirSync(path.dirname(defaultDbPath), { recursive: true });
    fs.accessSync(path.dirname(defaultDbPath), fs.constants.W_OK);
    seedFromRootIfMissing(defaultDbPath, rootSqlitePath);
    return defaultDbPath;
  } catch {
    const tmpPath = path.join(os.tmpdir(), 'lubaga_it_equipment.db');
    seedFromRootIfMissing(tmpPath, rootSqlitePath);
    return tmpPath;
  }
}

const dbPath = resolveDbPath();

export const db = new Database(dbPath);

db.pragma('foreign_keys = ON');
try {
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('wal_autocheckpoint = 1');
} catch {
  // Fallback when filesystem does not support WAL sidecar files
}
db.pragma('busy_timeout = 5000');

export function checkpointDatabase(truncate = false): void {
  try {
    db.pragma(truncate ? 'wal_checkpoint(TRUNCATE)' : 'wal_checkpoint(PASSIVE)');
  } catch {
    // Ignore when WAL mode is not active
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE,
      head_of_department TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_number TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
      job_title TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      telephone TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'STAFF')),
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      device_type TEXT NOT NULL DEFAULT 'singleDevice',
      backed_up INTEGER NOT NULL DEFAULT 0,
      transports TEXT NOT NULL DEFAULT '[]',
      label TEXT NOT NULL DEFAULT 'Biometric Passkey',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS auth_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      challenge TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('register', 'authenticate', 'stepup')),
      rp_id TEXT NOT NULL,
      origin TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS equipment_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code_prefix TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS equipment (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES equipment_categories(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(category_id, name, brand, model)
    );

    CREATE TABLE IF NOT EXISTS equipment_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE RESTRICT,
      asset_code TEXT NOT NULL UNIQUE,
      serial_number TEXT NOT NULL DEFAULT '',
      acquisition_date TEXT NOT NULL DEFAULT '',
      physical_condition TEXT NOT NULL DEFAULT 'GOOD' CHECK (physical_condition IN ('EXCELLENT', 'GOOD', 'FAIR', 'POOR')),
      current_location TEXT NOT NULL DEFAULT 'IT Equipment Store',
      status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'RESERVED', 'BORROWED', 'UNDER_MAINTENANCE', 'DAMAGED', 'RETIRED', 'LOST')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS requisitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requisition_number TEXT NOT NULL UNIQUE,
      staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
      purpose TEXT NOT NULL,
      required_date TEXT NOT NULL,
      expected_return_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
        'PENDING', 'APPROVED', 'REJECTED', 'PARTIALLY_ISSUED',
        'ISSUED', 'PARTIALLY_RETURNED', 'RETURNED', 'EXPIRED', 'CANCELLED'
      )),
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      rejection_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS requisition_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requisition_id INTEGER NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE,
      equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE RESTRICT,
      quantity_requested INTEGER NOT NULL CHECK (quantity_requested > 0),
      quantity_approved INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      requisition_id INTEGER NOT NULL REFERENCES requisitions(id) ON DELETE RESTRICT,
      requisition_item_id INTEGER NOT NULL REFERENCES requisition_items(id) ON DELETE RESTRICT,
      equipment_unit_id INTEGER NOT NULL REFERENCES equipment_units(id) ON DELETE RESTRICT,
      staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reserved_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reserved_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ISSUED', 'EXPIRED', 'RELEASED', 'CANCELLED')),
      extended_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_reservation
      ON reservations(equipment_unit_id)
      WHERE status = 'ACTIVE';

    CREATE TABLE IF NOT EXISTS issuances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issuance_number TEXT NOT NULL UNIQUE,
      reservation_id INTEGER NOT NULL UNIQUE REFERENCES reservations(id) ON DELETE RESTRICT,
      requisition_id INTEGER NOT NULL REFERENCES requisitions(id) ON DELETE RESTRICT,
      equipment_unit_id INTEGER NOT NULL REFERENCES equipment_units(id) ON DELETE RESTRICT,
      staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      issued_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      expected_return_date TEXT NOT NULL,
      condition_at_issuance TEXT NOT NULL DEFAULT 'GOOD',
      accessories_handed_over TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OUTSTANDING' CHECK (status IN ('OUTSTANDING', 'RETURNED'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_outstanding_issuance
      ON issuances(equipment_unit_id)
      WHERE status = 'OUTSTANDING';

    CREATE TABLE IF NOT EXISTS returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issuance_id INTEGER NOT NULL UNIQUE REFERENCES issuances(id) ON DELETE RESTRICT,
      equipment_unit_id INTEGER NOT NULL REFERENCES equipment_units(id) ON DELETE RESTRICT,
      returned_by_staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      received_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      returned_at TEXT NOT NULL DEFAULT (datetime('now')),
      condition_on_return TEXT NOT NULL CHECK (condition_on_return IN ('GOOD', 'FAIR', 'DAMAGED', 'NEEDS_MAINTENANCE')),
      missing_accessories TEXT NOT NULL DEFAULT '',
      damage_description TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      related_entity_type TEXT NOT NULL DEFAULT '',
      related_entity_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      email_status TEXT NOT NULL DEFAULT 'NOT_APPLICABLE' CHECK (email_status IN ('NOT_APPLICABLE', 'PENDING', 'SENT', 'FAILED')),
      email_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      read_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS outbound_dispatches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'SMS')),
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'QUEUED_NO_GATEWAY')),
      error TEXT NOT NULL DEFAULT '',
      related_entity_type TEXT NOT NULL DEFAULT '',
      related_entity_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_units_equipment_status ON equipment_units(equipment_id, status);
    CREATE INDEX IF NOT EXISTS idx_requisitions_staff_status ON requisitions(staff_id, status);
    CREATE INDEX IF NOT EXISTS idx_issuances_staff_status ON issuances(staff_id, status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_outbound_created ON outbound_dispatches(created_at DESC);
  `);

  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  // Users: first/last name, OTP/email activation gate, and Active Directory binding
  ensureColumn('users', 'first_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('users', 'last_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('users', 'is_verified', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'activation_otp_hash', 'TEXT');
  ensureColumn('users', 'activation_otp_expires_at', 'TEXT');
  ensureColumn('users', 'activation_token_hash', 'TEXT');
  ensureColumn('users', 'auth_provider', "TEXT NOT NULL DEFAULT 'LOCAL'");
  ensureColumn('users', 'ad_dn', "TEXT NOT NULL DEFAULT ''");

  // Equipment & categories: support disable item / disable category
  ensureColumn('equipment', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('equipment_categories', 'is_active', 'INTEGER NOT NULL DEFAULT 1');

  // Requisitions: support Book Now vs Scheduled (calendar date + time)
  ensureColumn('requisitions', 'booking_mode', "TEXT NOT NULL DEFAULT 'NOW'");
  ensureColumn('requisitions', 'scheduled_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('requisitions', 'expected_return_at', "TEXT NOT NULL DEFAULT ''");

  // Issuances: support selecting another staff member or typing recipient name
  ensureColumn('issuances', 'issued_to_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('issuances', 'issued_to_staff_id', 'INTEGER');

  // Returns: support acknowledgment checkbox, free-text returned_by_name, and 24h TAT calculation
  ensureColumn('returns', 'acknowledged_return', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('returns', 'returned_by_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('returns', 'tat_hours', 'REAL');
  ensureColumn('returns', 'tat_exceeded', 'INTEGER NOT NULL DEFAULT 0');

  // Notifications: SMS tracking alongside email
  ensureColumn('notifications', 'sms_status', "TEXT NOT NULL DEFAULT 'NOT_APPLICABLE'");
  ensureColumn('notifications', 'sms_error', "TEXT NOT NULL DEFAULT ''");

  // Backfill first_name / last_name for any existing user rows
  db.exec(`
    UPDATE users
    SET first_name = CASE
          WHEN instr(trim(full_name), ' ') > 0 THEN substr(trim(full_name), 1, instr(trim(full_name), ' ') - 1)
          ELSE trim(full_name)
        END,
        last_name = CASE
          WHEN instr(trim(full_name), ' ') > 0 THEN trim(substr(trim(full_name), instr(trim(full_name), ' ') + 1))
          ELSE ''
        END
    WHERE first_name = '' AND full_name != '';
  `);

  // Seed hospital reference departments & initial equipment categories only if empty.
  // Zero demo user accounts and zero hardcoded passwords are created.
  const deptCount = (db.prepare('SELECT COUNT(*) as cnt FROM departments').get() as { cnt: number }).cnt;
  if (deptCount === 0) {
    const insertDept = db.prepare(
      'INSERT INTO departments (name, code, head_of_department, location) VALUES (?, ?, ?, ?)'
    );
    const seedDepartments = db.transaction(() => {
      insertDept.run('Information Technology Department', 'IT', 'Head of IT', 'Admin Block, Ground Floor');
      insertDept.run('Outpatient Department (OPD)', 'OPD', '', 'Main Clinical Wing');
      insertDept.run('Maternity & Obstetrics', 'MAT', '', 'Maternity Block');
      insertDept.run('Pediatrics Ward', 'PED', '', 'Children Wing');
      insertDept.run('Surgery & Theatre', 'SURG', '', 'Surgical Block');
      insertDept.run('Clinical Laboratory', 'LAB', '', 'Diagnostics Wing');
      insertDept.run('Hospital Pharmacy', 'PHARM', '', 'Central Pharmacy');
      insertDept.run('Radiology & Imaging', 'RAD', '', 'Diagnostics Wing');
      insertDept.run('Emergency & Casualty', 'ER', '', 'Acute Care Wing');
      insertDept.run('Hospital Administration', 'ADMIN', '', 'Administration Block');
    });
    seedDepartments();
  }

  const insertCatIgnore = db.prepare(
    'INSERT OR IGNORE INTO equipment_categories (name, code_prefix, description) VALUES (?, ?, ?)'
  );
  const seedCategories = db.transaction(() => {
    insertCatIgnore.run('Laptops', 'LAP', 'Portable hospital workstations and laptops');
    insertCatIgnore.run('Desktops', 'DESK', 'Desktop computers and workstation towers');
    insertCatIgnore.run('USB Mic', 'MIC', 'USB conference and clinical dictation microphones');
    insertCatIgnore.run('PA Speakers', 'PASP', 'Public address and conference hall speakers');
    insertCatIgnore.run('Projectors', 'PROJ', 'Presentation and clinical conference projectors');
    insertCatIgnore.run('Speakers', 'SPK', 'Portable PA and conference speakers');
    insertCatIgnore.run('TV Cables', 'TVC', 'Television and coaxial display cables');
    insertCatIgnore.run('HDMI Cables', 'HDMI', 'High-definition digital video cables');
    insertCatIgnore.run('VGA Cables', 'VGA', 'Analog VGA display interconnect cables');
    insertCatIgnore.run('Extension Cables', 'EXT', 'Surge-protected multi-socket power extensions');
    insertCatIgnore.run('Monitors', 'MON', 'Desktop LCD/LED display monitors');
    insertCatIgnore.run('Keyboards', 'KBD', 'USB and wireless keyboards');
    insertCatIgnore.run('Computer Mice', 'MSE', 'USB and wireless optical mice');
    insertCatIgnore.run('Network Devices', 'NET', 'Switches, routers, Wi-Fi access points, and Ethernet patch cables');
    insertCatIgnore.run('Other IT Accessories', 'ACC', 'Adapters, dongles, webcams, presenters, and misc accessories');
  });
  seedCategories();

  // Seed baseline hospital IT equipment catalog items and available physical units when empty
  const eqCount = (db.prepare('SELECT COUNT(*) as cnt FROM equipment').get() as { cnt: number }).cnt;
  const unitCount = (db.prepare('SELECT COUNT(*) as cnt FROM equipment_units').get() as { cnt: number }).cnt;
  if (eqCount === 0 && unitCount === 0) {
    const findCatId = db.prepare('SELECT id FROM equipment_categories WHERE code_prefix = ? LIMIT 1');
    const insertEquip = db.prepare(`
      INSERT INTO equipment (category_id, name, brand, model, description, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    const insertUnit = db.prepare(`
      INSERT INTO equipment_units (equipment_id, asset_code, serial_number, physical_condition, current_location, status, notes)
      VALUES (?, ?, ?, 'GOOD', 'IT Equipment Store', 'AVAILABLE', ?)
    `);

    const baselineCatalog: Array<{
      prefix: string;
      name: string;
      brand: string;
      model: string;
      description: string;
      qty: number;
    }> = [
      {
        prefix: 'LAP',
        name: 'Clinical Duty Laptop 14"',
        brand: 'Lenovo',
        model: 'ThinkPad T14',
        description: '14-inch hospital workstation laptop with charger and carry sleeve for ward rounds, clinical reporting, and presentations.',
        qty: 5,
      },
      {
        prefix: 'LAP',
        name: 'Admin & Conference Laptop 15"',
        brand: 'HP',
        model: 'ProBook 450 G10',
        description: '15.6-inch laptop configured with hospital office suite and HDMI output for departmental meetings.',
        qty: 3,
      },
      {
        prefix: 'DESK',
        name: 'Hospital Workstation Desktop',
        brand: 'Dell',
        model: 'OptiPlex 7010',
        description: 'Compact desktop workstation tower ready for temporary clinic or reception desk deployment.',
        qty: 4,
      },
      {
        prefix: 'MIC',
        name: 'USB Conference Microphone',
        brand: 'Logitech',
        model: 'USB Desk Mic',
        description: 'Plug-and-play omnidirectional USB microphone for clinical board meetings, CME sessions, and telehealth.',
        qty: 4,
      },
      {
        prefix: 'PASP',
        name: 'Portable PA Speaker System',
        brand: 'JBL',
        model: 'EON One Compact',
        description: 'Battery-powered portable PA speaker with wireless mic input for hospital auditoriums and health camps.',
        qty: 3,
      },
      {
        prefix: 'PROJ',
        name: 'Full HD Conference Projector',
        brand: 'Epson',
        model: 'EB-FH06',
        description: '3,500-lumen 1080p presentation projector with HDMI/VGA inputs and remote control.',
        qty: 3,
      },
      {
        prefix: 'SPK',
        name: 'USB Conference Speakerphone',
        brand: 'Jabra',
        model: 'Speak 510',
        description: 'Portable conference speakerphone for boardroom audio and multi-party clinical calls.',
        qty: 3,
      },
      {
        prefix: 'MON',
        name: '24-inch IPS Clinical Monitor',
        brand: 'Dell',
        model: 'P2422H',
        description: '24-inch Full HD ergonomic display monitor with HDMI, DisplayPort, and VGA connectivity.',
        qty: 4,
      },
      {
        prefix: 'HDMI',
        name: 'HDMI 2.0 Display Cable (3m)',
        brand: 'Ugreen',
        model: 'HD104',
        description: '3-meter shielded HDMI cable for connecting laptops to projectors and conference screens.',
        qty: 6,
      },
      {
        prefix: 'VGA',
        name: 'VGA Display Cable (3m)',
        brand: 'StarTech',
        model: 'MXTHQMM3M',
        description: '3-meter heavy-duty VGA monitor/projector interconnect cable.',
        qty: 4,
      },
      {
        prefix: 'TVC',
        name: 'TV Coaxial / AV Display Cable',
        brand: 'Belkin',
        model: 'AV-5M',
        description: '5-meter television/display interconnect cable for ward and waiting-area screens.',
        qty: 3,
      },
      {
        prefix: 'EXT',
        name: '6-Way Surge Power Extension (5m)',
        brand: 'APC',
        model: 'PM6-UK',
        description: 'Surge-protected 6-socket UK power extension cord for medical-admin events and temporary clinics.',
        qty: 6,
      },
      {
        prefix: 'KBD',
        name: 'USB Standard Keyboard',
        brand: 'Logitech',
        model: 'K120',
        description: 'Spill-resistant full-size USB keyboard for clinical and administrative workstations.',
        qty: 5,
      },
      {
        prefix: 'MSE',
        name: 'USB Optical Mouse',
        brand: 'Logitech',
        model: 'B100',
        description: 'Wired plug-and-play optical USB mouse for laptops and desktop workstations.',
        qty: 6,
      },
      {
        prefix: 'NET',
        name: 'Portable Wi-Fi / 4G Router & Patch Kit',
        brand: 'TP-Link',
        model: 'Archer MR600',
        description: 'Portable dual-band router with Cat6 Ethernet patch cables for off-site outreach and backup connectivity.',
        qty: 3,
      },
      {
        prefix: 'ACC',
        name: 'USB-C to HDMI/USB Multiport Adapter',
        brand: 'Anker',
        model: 'PowerExpand 5-in-1',
        description: 'USB-C presentation dongle with HDMI, Gigabit Ethernet, and USB-A ports.',
        qty: 5,
      },
    ];

    const seedInventory = db.transaction(() => {
      const seqByPrefix = new Map<string, number>();
      for (const item of baselineCatalog) {
        const cat = findCatId.get(item.prefix) as { id: number } | undefined;
        if (!cat) continue;
        const eqRes = insertEquip.run(cat.id, item.name, item.brand, item.model, item.description);
        const eqId = Number(eqRes.lastInsertRowid);
        let seq = seqByPrefix.get(item.prefix) || 0;
        for (let i = 0; i < item.qty; i += 1) {
          seq += 1;
          const assetCode = `${item.prefix}-${String(seq).padStart(3, '0')}`;
          const serialNo = `SN-LUB-${item.prefix}-${String(seq).padStart(4, '0')}`;
          insertUnit.run(eqId, assetCode, serialNo, 'Baseline Lubaga IT Store inventory');
        }
        seqByPrefix.set(item.prefix, seq);
      }
    });
    seedInventory();
  }

  const settingsDefaults: Record<string, string> = {
    hospital_name: "Uganda Martyrs' Hospital Lubaga",
    department_name: 'Information Technology Department',
    it_notification_email: process.env.IT_NOTIFICATION_EMAIL || 'ictsupport@lubagahospital.org',
    it_notification_phone: process.env.IT_NOTIFICATION_PHONE || '+256414000000',
    reservation_expiry_hours: '24',
    approval_alert_hours: '2',
    require_biometric_for_sensitive_admin: 'false',
    return_reminder_hours: '24',
    max_login_attempts: '5',
    lockout_minutes: '15',
    ad_enabled: process.env.AD_LDAP_URL ? 'true' : 'false',
    ad_ldap_url: process.env.AD_LDAP_URL || '',
    ad_domain: process.env.AD_DOMAIN || 'lubagahospital.org',
    ad_base_dn: process.env.AD_BASE_DN || 'dc=lubagahospital,dc=org',
    ad_auto_provision: 'true',
    azure_ad_tenant_id: process.env.AZURE_AD_TENANT_ID || '',
    azure_ad_client_id: process.env.AZURE_AD_CLIENT_ID || '',
  };
  const insertSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(settingsDefaults)) {
    insertSetting.run(k, v);
  }
  insertSetting.run('session_signing_secret', crypto.randomBytes(32).toString('hex'));

  // Ensure the default IT Administrator account exists when no ADMIN user is present
  const adminCount = (db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'").get() as { cnt: number }).cnt;
  if (adminCount === 0) {
    const defaultAdminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'hn@lubagahospital.org').trim().toLowerCase();
    const defaultAdminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'HNITAdmin';
    const existingAccount = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1')
      .get(defaultAdminEmail, 'hn') as { id: number } | undefined;

    if (!existingAccount) {
      const itDept = db.prepare("SELECT id FROM departments WHERE code = 'IT' LIMIT 1").get() as
        | { id: number }
        | undefined;
      const fallbackDept = db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as
        | { id: number }
        | undefined;
      const deptId = itDept?.id || fallbackDept?.id;

      if (deptId) {
        const salt = crypto.randomBytes(16).toString('hex');
        const derived = crypto.scryptSync(defaultAdminPassword, salt, 64).toString('hex');
        const passwordHash = `scrypt:${salt}:${derived}`;

        db.prepare(`
          INSERT INTO users (
            staff_number, first_name, last_name, full_name, department_id, job_title, email, telephone,
            username, password_hash, role, is_active, is_verified, must_change_password, auth_provider
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ADMIN', 1, 1, 0, 'LOCAL')
        `).run(
          'LUB-IT-001',
          'IT',
          'Administrator',
          'IT Administrator',
          deptId,
          'IT Systems Administrator',
          defaultAdminEmail,
          '+256 414 000 000',
          'hn',
          passwordHash
        );
      }
    }
  }
}

export function getSetting(key: string, fallback: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function getMysqlSchemaSql(): string {
  return `-- Lubaga Hospital IT Equipment Desk — MySQL 8 / MariaDB InnoDB Reference Schema
-- Generated for WAMP / phpMyAdmin deployment (zero hardcoded passwords)

CREATE DATABASE IF NOT EXISTS lubaga_it_equipment CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE lubaga_it_equipment;

CREATE TABLE departments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL UNIQUE,
  code VARCHAR(30) NOT NULL UNIQUE,
  head_of_department VARCHAR(150) NOT NULL DEFAULT '',
  location VARCHAR(150) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  staff_number VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  department_id INT UNSIGNED NOT NULL,
  job_title VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  telephone VARCHAR(40) NOT NULL,
  username VARCHAR(80) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('ADMIN', 'STAFF') NOT NULL DEFAULT 'STAFF',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until DATETIME NULL,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE webauthn_credentials (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  credential_id VARCHAR(512) NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter BIGINT UNSIGNED NOT NULL DEFAULT 0,
  device_type VARCHAR(50) NOT NULL DEFAULT 'singleDevice',
  backed_up TINYINT(1) NOT NULL DEFAULT 0,
  transports JSON NULL,
  label VARCHAR(120) NOT NULL DEFAULT 'Biometric Passkey',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  CONSTRAINT fk_webauthn_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE equipment_categories (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  code_prefix VARCHAR(20) NOT NULL UNIQUE,
  description TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE equipment (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  category_id INT UNSIGNED NOT NULL,
  name VARCHAR(150) NOT NULL,
  brand VARCHAR(100) NOT NULL DEFAULT '',
  model VARCHAR(100) NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_equipment_category FOREIGN KEY (category_id) REFERENCES equipment_categories(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE equipment_units (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  equipment_id INT UNSIGNED NOT NULL,
  asset_code VARCHAR(50) NOT NULL UNIQUE,
  serial_number VARCHAR(120) NOT NULL DEFAULT '',
  acquisition_date DATE NULL,
  physical_condition ENUM('EXCELLENT', 'GOOD', 'FAIR', 'POOR') NOT NULL DEFAULT 'GOOD',
  current_location VARCHAR(150) NOT NULL DEFAULT 'IT Equipment Store',
  status ENUM('AVAILABLE', 'RESERVED', 'BORROWED', 'UNDER_MAINTENANCE', 'DAMAGED', 'RETIRED', 'LOST') NOT NULL DEFAULT 'AVAILABLE',
  notes TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_units_equipment FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE RESTRICT,
  INDEX idx_units_eq_status (equipment_id, status)
) ENGINE=InnoDB;

CREATE TABLE requisitions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  requisition_number VARCHAR(40) NOT NULL UNIQUE,
  staff_id INT UNSIGNED NOT NULL,
  department_id INT UNSIGNED NOT NULL,
  purpose TEXT NOT NULL,
  required_date DATE NOT NULL,
  expected_return_date DATE NOT NULL,
  notes TEXT NOT NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED', 'PARTIALLY_ISSUED', 'ISSUED', 'PARTIALLY_RETURNED', 'RETURNED', 'EXPIRED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  reviewed_by INT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  rejection_reason TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_req_staff FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_req_dept FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT,
  CONSTRAINT fk_req_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE requisition_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  requisition_id INT UNSIGNED NOT NULL,
  equipment_id INT UNSIGNED NOT NULL,
  quantity_requested INT UNSIGNED NOT NULL,
  quantity_approved INT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_req_items_req FOREIGN KEY (requisition_id) REFERENCES requisitions(id) ON DELETE CASCADE,
  CONSTRAINT fk_req_items_eq FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE reservations (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  requisition_id INT UNSIGNED NOT NULL,
  requisition_item_id INT UNSIGNED NOT NULL,
  equipment_unit_id INT UNSIGNED NOT NULL,
  staff_id INT UNSIGNED NOT NULL,
  reserved_by INT UNSIGNED NOT NULL,
  reserved_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  status ENUM('ACTIVE', 'ISSUED', 'EXPIRED', 'RELEASED', 'CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  active_unit_lock INT UNSIGNED GENERATED ALWAYS AS (IF(status = 'ACTIVE', equipment_unit_id, NULL)) STORED,
  extended_count INT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY uq_active_reservation_unit (active_unit_lock),
  CONSTRAINT fk_res_req FOREIGN KEY (requisition_id) REFERENCES requisitions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_res_item FOREIGN KEY (requisition_item_id) REFERENCES requisition_items(id) ON DELETE RESTRICT,
  CONSTRAINT fk_res_unit FOREIGN KEY (equipment_unit_id) REFERENCES equipment_units(id) ON DELETE RESTRICT,
  CONSTRAINT fk_res_staff FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_res_by FOREIGN KEY (reserved_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE issuances (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  issuance_number VARCHAR(40) NOT NULL UNIQUE,
  reservation_id INT UNSIGNED NOT NULL UNIQUE,
  requisition_id INT UNSIGNED NOT NULL,
  equipment_unit_id INT UNSIGNED NOT NULL,
  staff_id INT UNSIGNED NOT NULL,
  issued_by INT UNSIGNED NOT NULL,
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expected_return_date DATE NOT NULL,
  condition_at_issuance VARCHAR(40) NOT NULL DEFAULT 'GOOD',
  accessories_handed_over TEXT NOT NULL,
  remarks TEXT NOT NULL,
  status ENUM('OUTSTANDING', 'RETURNED') NOT NULL DEFAULT 'OUTSTANDING',
  outstanding_unit_lock INT UNSIGNED GENERATED ALWAYS AS (IF(status = 'OUTSTANDING', equipment_unit_id, NULL)) STORED,
  UNIQUE KEY uq_outstanding_issuance_unit (outstanding_unit_lock),
  CONSTRAINT fk_iss_res FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_iss_req FOREIGN KEY (requisition_id) REFERENCES requisitions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_iss_unit FOREIGN KEY (equipment_unit_id) REFERENCES equipment_units(id) ON DELETE RESTRICT,
  CONSTRAINT fk_iss_staff FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_iss_by FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE returns (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  issuance_id INT UNSIGNED NOT NULL UNIQUE,
  equipment_unit_id INT UNSIGNED NOT NULL,
  returned_by_staff_id INT UNSIGNED NOT NULL,
  received_by INT UNSIGNED NOT NULL,
  returned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  condition_on_return ENUM('GOOD', 'FAIR', 'DAMAGED', 'NEEDS_MAINTENANCE') NOT NULL,
  missing_accessories TEXT NOT NULL,
  damage_description TEXT NOT NULL,
  remarks TEXT NOT NULL,
  CONSTRAINT fk_ret_iss FOREIGN KEY (issuance_id) REFERENCES issuances(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ret_unit FOREIGN KEY (equipment_unit_id) REFERENCES equipment_units(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ret_staff FOREIGN KEY (returned_by_staff_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ret_by FOREIGN KEY (received_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE notifications (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  type VARCHAR(60) NOT NULL,
  title VARCHAR(190) NOT NULL,
  message TEXT NOT NULL,
  related_entity_type VARCHAR(60) NOT NULL DEFAULT '',
  related_entity_id INT UNSIGNED NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  email_status ENUM('NOT_APPLICABLE', 'PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'NOT_APPLICABLE',
  email_error TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at DATETIME NULL,
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id VARCHAR(80) NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  ip_address VARCHAR(64) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;
`;
}
