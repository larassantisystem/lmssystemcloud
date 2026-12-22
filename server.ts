import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const isProduction = process.env.NODE_ENV === 'production';

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// CORS
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, x-lms-nik');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// 1. Initialize Cloudflare D1 Local SQLite Engine
const dataDir = path.resolve(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
const dbPath = path.resolve(dataDir, 'cloudflare_d1.sqlite');
const db = new DatabaseSync(dbPath);

// Enable WAL mode for high concurrency and immediate disk persistence
try {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
} catch (e) {
  console.warn('[Cloudflare D1 Engine] PRAGMA warning:', e);
}

// Execute D1 Schema
const schemaPath = path.resolve(__dirname, 'd1-schema.sql');
if (fs.existsSync(schemaPath)) {
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  try {
    db.exec(schemaSql);
    console.log('[Cloudflare D1 Engine] Schema executed successfully.');

    // Auto-migration: ensure all columns exist in case tables were previously created with older schema
    const tableColumnsToAdd: Record<string, { col: string; type: string }[]> = {
      raw_materials: [
        { col: 'spec_number', type: 'TEXT' },
        { col: 'chemical_name', type: 'TEXT' },
        { col: 'categories', type: "TEXT DEFAULT '[]'" },
        { col: 'other_category_specification', type: 'TEXT' },
        { col: 'sds_doc_number', type: 'TEXT' },
        { col: 'sds_file_url', type: 'TEXT' },
        { col: 'sds_file_name', type: 'TEXT' },
        { col: 'approved_substitutes', type: "TEXT DEFAULT '[]'" },
        { col: 'manufacturer', type: 'TEXT' },
        { col: 'qc_parameters', type: "TEXT DEFAULT '[]'" },
        { col: 'supplier_lead_time_days', type: 'INTEGER DEFAULT 14' },
        { col: 'reorder_point', type: 'REAL DEFAULT 50.0' },
        { col: 'last_modified_by', type: "TEXT DEFAULT 'Staff RnD'" },
        { col: 'last_modified_at', type: "TEXT DEFAULT (datetime('now'))" },
      ],
      packaging_materials: [
        { col: 'spec_number', type: 'TEXT' },
        { col: 'type', type: "TEXT DEFAULT 'primary'" },
        { col: 'unit', type: "TEXT DEFAULT 'Pcs'" },
        { col: 'unit_capacity_grams', type: 'REAL' },
        { col: 'manufacturer', type: 'TEXT' },
        { col: 'storage_location', type: 'TEXT' },
        { col: 'storage_conditions', type: 'TEXT' },
        { col: 'qc_parameters', type: "TEXT DEFAULT '[]'" },
        { col: 'reorder_point', type: 'REAL DEFAULT 100.0' },
        { col: 'last_modified_by', type: "TEXT DEFAULT 'Staff RnD'" },
        { col: 'last_modified_at', type: "TEXT DEFAULT (datetime('now'))" },
      ],
      products: [
        { col: 'product_code', type: 'TEXT' },
        { col: 'brand', type: "TEXT DEFAULT 'Larassanti'" },
        { col: 'exp_notification_date', type: 'TEXT' },
        { col: 'description', type: 'TEXT' },
        { col: 'storage_conditions', type: 'TEXT' },
        { col: 'bpom_notification_number', type: 'TEXT' },
        { col: 'qc_parameters', type: "TEXT DEFAULT '[]'" },
        { col: 'finished_parameters', type: "TEXT DEFAULT '[]'" },
      ],
      bulk_formulations: [
        { col: 'product_id', type: 'TEXT' },
        { col: 'product_code', type: "TEXT DEFAULT ''" },
        { col: 'product_name', type: "TEXT DEFAULT ''" },
        { col: 'bulk_quantity_kg', type: 'REAL DEFAULT 100' },
        { col: 'purpose_description', type: 'TEXT' },
        { col: 'ingredients', type: "TEXT DEFAULT '[]'" },
        { col: 'mixing_instructions', type: 'TEXT' },
        { col: 'created_by', type: 'TEXT' },
      ],
      deviations: [
        { col: 'target_departments', type: "TEXT DEFAULT '[]'" },
        { col: 'batch_number', type: 'TEXT' },
        { col: 'material_code', type: 'TEXT' },
        { col: 'material_name', type: 'TEXT' },
        { col: 'initiator_name', type: 'TEXT' },
        { col: 'initiator_nik', type: 'TEXT' },
        { col: 'impacts', type: 'TEXT' },
        { col: 'capa_actions', type: 'TEXT' },
        { col: 'schema_version', type: 'INTEGER DEFAULT 1' },
        { col: 'workflow_json', type: "TEXT DEFAULT '{}'" },
        { col: 'closed_at', type: 'TEXT' },
        { col: 'closed_by', type: 'TEXT' },
      ],
      stock_movements: [
        { col: 'timestamp', type: "TEXT DEFAULT (datetime('now'))" },
        { col: 'lot_internal_number', type: 'TEXT' },
        { col: 'qty_before', type: 'REAL DEFAULT 0' },
        { col: 'qty_change', type: 'REAL DEFAULT 0' },
        { col: 'qty_after', type: 'REAL DEFAULT 0' },
        { col: 'performer_name', type: 'TEXT' },
        { col: 'performer_role', type: 'TEXT' },
        { col: 'performer_department', type: 'TEXT' },
      ],
      profiles: [
        { col: 'position', type: 'TEXT' },
        { col: 'email', type: 'TEXT' },
        { col: 'password', type: 'TEXT' },
      ],
    };

    for (const [table, cols] of Object.entries(tableColumnsToAdd)) {
      try {
        const info = db.prepare(`PRAGMA table_info(${table})`).all() as any[];
        const existingNames = new Set(info.map((c) => c.name));
        for (const { col, type } of cols) {
          if (!existingNames.has(col)) {
            try {
              db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type};`);
              console.log(`[Cloudflare D1 Engine] Added missing column ${col} to ${table}`);
            } catch (alterErr) {
              // Ignore if already added
            }
          }
        }
      } catch (tableErr) {
        // Table might not exist yet
      }
    }

    // Sync product_code and code in products and ensure unique index
    try {
      db.exec("UPDATE products SET product_code = code WHERE (product_code IS NULL OR product_code = '') AND code IS NOT NULL;");
      db.exec("UPDATE products SET code = product_code WHERE (code IS NULL OR code = '') AND product_code IS NOT NULL;");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_products_code ON products(code);");
    } catch (e) {}

    // Clean up any empty grn_number in warehouse_grn
    try {
      db.exec("UPDATE warehouse_grn SET grn_number = 'GRN-' || upper(substr(hex(randomblob(4)), 1, 8)) WHERE (grn_number IS NULL OR grn_number = '');");
    } catch (e) {}

    // Seed initial warehouse GRN records including requested GRNs if empty
    try {
      const checkGrn = db.prepare('SELECT COUNT(*) as count FROM warehouse_grn').get() as any;
      if (!checkGrn || checkGrn.count === 0) {
        console.log('[Cloudflare D1 Engine] Seeding initial warehouse GRN records...');
        const seedGrns = [
          {
            id: 'grn-261009-05',
            grn_number: 'GRN-BB-261009-05',
            material_type: 'raw',
            material_code: 'RM-GLY-01',
            material_name: 'Glycerin / Gliserin (Vegetable Grade)',
            manufacturer: 'Dow Chemical / PT. Kimia Farma',
            distributor: 'PT. Multi Kimia Raya',
            delivery_note_number: 'SJ-MKR-2026-905',
            purchase_order_number: 'PO-2026-1009-01',
            po_number: 'PO-2026-1009-01',
            supplier_batch_number: 'GLY20261001',
            batch_number: 'GLY20261001',
            internal_lot_number: 'LBB2610001',
            received_date: '2026-10-09',
            expiration_date: '2028-10-09',
            quantity_received: 250.0,
            current_quantity: 250.0,
            unit: 'kg',
            container_count: 5,
            container_type: 'Drum',
            storage_location: 'Gudang Karantina',
            qc_status: 'QUARANTINE',
            received_by: 'Heni (Staf Gudang)',
            notes: 'Penerimaan bahan baku baru gel, segel drum utuh.'
          },
          {
            id: 'grn-261009-02',
            grn_number: 'GRN-BB-261009-02',
            material_type: 'raw',
            material_code: 'RM-NIA-02',
            material_name: 'Niacinamide (Vitamin B3 USP)',
            manufacturer: 'DSM Nutritional Products',
            distributor: 'PT. Indrasari Sumber Cemerlang',
            delivery_note_number: 'SJ-ISC-2026-022',
            purchase_order_number: 'PO-2026-1009-02',
            po_number: 'PO-2026-1009-02',
            supplier_batch_number: 'NIA202699',
            batch_number: 'NIA202699',
            internal_lot_number: 'LBB2610002',
            received_date: '2026-10-09',
            expiration_date: '2028-09-15',
            quantity_received: 100.0,
            current_quantity: 100.0,
            unit: 'kg',
            container_count: 2,
            container_type: 'Fiber Drum',
            storage_location: 'Gudang Karantina',
            qc_status: 'QUARANTINE',
            received_by: 'Heni (Staf Gudang)',
            notes: 'CoA lengkap, menunggu uji sampling QC Lab.'
          },
          {
            id: 'grn-261006-05',
            grn_number: 'GRN-BB-261006-05',
            material_type: 'raw',
            material_code: 'RM-HYA-03',
            material_name: 'Sodium Hyaluronate (High Molecular Weight)',
            manufacturer: 'Bloomage Biotech',
            distributor: 'PT. Era Cosmindo',
            delivery_note_number: 'SJ-EC-2026-605',
            purchase_order_number: 'PO-2026-1006-03',
            po_number: 'PO-2026-1006-03',
            supplier_batch_number: 'SH20261006',
            batch_number: 'SH20261006',
            internal_lot_number: 'LBB2610003',
            received_date: '2026-10-06',
            expiration_date: '2029-01-01',
            quantity_received: 50.0,
            current_quantity: 50.0,
            unit: 'kg',
            container_count: 1,
            container_type: 'Jerigen Plastik',
            storage_location: 'Gudang Karantina',
            qc_status: 'REVERTED_TO_WAREHOUSE',
            revert_reason: 'Dokumen CoA dari supplier tidak mencantumkan parameter loss on drying (LOD). Dikembalikan ke gudang untuk konfirmasi.',
            reverted_by: 'Ayu (Staf QC)',
            reverted_at: '2026-10-07 10:30:00',
            received_by: 'Heni (Staf Gudang)',
            notes: 'REVERTED_TO_WAREHOUSE: CoA kurang lengkap parameter LOD.'
          }
        ];

        const insertGrnStmt = db.prepare(`
          INSERT INTO warehouse_grn (
            id, grn_number, material_type, material_code, material_name,
            manufacturer, distributor, delivery_note_number, purchase_order_number, po_number,
            supplier_batch_number, batch_number, internal_lot_number, received_date,
            expiration_date, quantity_received, current_quantity, unit, container_count,
            container_type, storage_location, qc_status, received_by, notes,
            revert_reason, reverted_by, reverted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const g of seedGrns) {
          try {
            insertGrnStmt.run(
              g.id, g.grn_number, g.material_type, g.material_code, g.material_name,
              g.manufacturer, g.distributor, g.delivery_note_number, g.purchase_order_number, g.po_number,
              g.supplier_batch_number, g.batch_number, g.internal_lot_number, g.received_date,
              g.expiration_date, g.quantity_received, g.current_quantity, g.unit, g.container_count,
              g.container_type, g.storage_location, g.qc_status, g.received_by, g.notes,
              g.revert_reason || null, g.reverted_by || null, g.reverted_at || null
            );
          } catch (e) {
            console.warn('[Cloudflare D1 Engine] Failed to seed GRN:', g.grn_number, e);
          }
        }
        console.log(`[Cloudflare D1 Engine] Successfully seeded ${seedGrns.length} warehouse GRN records into D1.`);
      }
    } catch (e) {
      console.warn('[Cloudflare D1 Engine] GRN seeding error:', e);
    }

    // Ensure Lot LBB2610050 and Master Material RM-EXT-05 are seeded and recovered
    try {
      const aloeParams = [
        { name: 'Pemeriksaan Visual / Organoleptik (Warna & Kejernihan)', specification: 'Cairan jernih hingga kuning muda transparan' },
        { name: 'Bau / Aroma', specification: 'Khas lidah buaya alami, bebas bau asing' },
        { name: 'Identifikasi Ekstrak Aloe Vera', specification: 'Positif mengandung Polisakarida Aloe' },
        { name: 'Nilai pH (Larutan 10%, 25°C)', specification: '4.00 - 6.50' },
        { name: 'Bobot Jenis / Specific Gravity (20°C)', specification: '1.010 - 1.030 g/ml' },
        { name: 'Angka Lempeng Total (ALT)', specification: '< 100 CFU/g' },
        { name: 'Uji Ragi & Kapang', specification: '< 10 CFU/g' },
        { name: 'Patogen Spesifik (E. coli, P. aeruginosa, S. aureus)', specification: 'Negatif / 1g' }
      ];
      const aloeParamsJson = JSON.stringify(aloeParams);

      // Seed RM-EXT-05 in raw_materials only if missing (never overwrite Master edits)
      db.prepare(`
        INSERT INTO raw_materials (
          id, code, name, category, storage_conditions, manufacturer, qc_parameters, qc_parameters_json, reorder_point
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(code) DO NOTHING
      `).run(
        'raw-rm-ext-05', 'RM-EXT-05', 'Aloe Barbadensis Leaf Extract (Ekstrak Lidah Buaya 10:1)',
        'active', 'Simpan pada suhu 15-25°C terlindung dari cahaya', 'Naturex / Givaudan',
        aloeParamsJson, aloeParamsJson, 20.0
      );

      const checkLot50 = db.prepare('SELECT id FROM warehouse_grn WHERE internal_lot_number = ? OR grn_number = ? LIMIT 1').get('LBB2610050', 'GRN-BB-261005-01') as any;
      if (!checkLot50) {
        console.log('[Cloudflare D1 Engine] Recovering & registering Lot LBB2610050...');
        db.prepare(`
          INSERT INTO warehouse_grn (
            id, grn_number, material_type, material_code, material_name,
            manufacturer, distributor, delivery_note_number, purchase_order_number, po_number,
            supplier_batch_number, batch_number, internal_lot_number, received_date,
            expiration_date, retest_date, quantity_received, current_quantity, unit, container_count,
            container_type, storage_location, qc_status, received_by, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'grn-261005-01', 'GRN-BB-261005-01', 'raw', 'RM-EXT-05', 'Aloe Barbadensis Leaf Extract (Ekstrak Lidah Buaya 10:1)',
          'Naturex / Givaudan', 'PT. Kemiko Indonesia', 'SJ-KEM-2026-1005', 'PO-2026-1005-01', 'PO-2026-1005-01',
          'ALOE20261005', 'ALOE20261005', 'LBB2610050', '2026-10-05',
          '2028-10-05', '2028-07-05', 50.0, 50.0, 'kg', 2,
          'Jerigen HDPE', 'Gudang Karantina', 'QUALITY_CONTROL_PROCESS', 'Heni (Staf Gudang)',
          'Penerimaan bahan baku aktif ekstrak lidah buaya, lot LBB2610050 dalam proses pengujian laboratorium QC.'
        );
        console.log('[Cloudflare D1 Engine] Successfully recovered Lot LBB2610050 into warehouse_grn.');
      }

      // Ensure corresponding report in qc_inspection_reports
      const checkQc50 = db.prepare('SELECT id FROM qc_inspection_reports WHERE lot_internal_number = ? OR grn_number = ? LIMIT 1').get('LBB2610050', 'GRN-BB-261005-01') as any;
      if (!checkQc50) {
        const initParams = aloeParams.map((p, idx) => ({
          id: `param-lbb50-${idx}`,
          parameterName: p.name,
          specification: p.specification,
          resultValue: '',
          isCompliant: true,
          notes: ''
        }));
        db.prepare(`
          INSERT INTO qc_inspection_reports (
            id, grn_id, grn_number, report_number, lot_internal_number,
            material_code, material_name, material_type, batch_number,
            quantity_received, unit, container_count, container_type,
            manufacturer, distributor, received_date, expiry_date, retest_date,
            storage_conditions, status, parameters_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        `).run(
          'qc-rep-grn-261005-01', 'grn-261005-01', 'GRN-BB-261005-01', 'LBB2610050', 'LBB2610050',
          'RM-EXT-05', 'Aloe Barbadensis Leaf Extract (Ekstrak Lidah Buaya 10:1)', 'raw', 'ALOE20261005',
          50.0, 'kg', 2, 'Jerigen HDPE',
          'Naturex / Givaudan', 'PT. Kemiko Indonesia', '2026-10-05', '2028-10-05', '2028-07-05',
          'Simpan pada suhu 15-25°C terlindung dari cahaya', 'QUALITY_CONTROL_PROCESS', JSON.stringify(initParams)
        );
        console.log('[Cloudflare D1 Engine] Successfully initialized QC Report for Lot LBB2610050.');
      }
    } catch (e) {
      console.warn('[Cloudflare D1 Engine] Lot LBB2610050 registration notice:', e);
    }

    // Ensure B0345 raw material and GRN-BB-261024-02 initial seed exist without overwriting Master edits
    try {
      const b345Params = [
        { name: 'Bentuk', specification: 'Liquid' },
        { name: 'Warna', specification: 'Clear To Slightly Hazy Liquid' },
        { name: 'Bau', specification: 'Odourless' },
        { name: 'pH', specification: '4,00 - 4,40' },
        { name: 'Density', specification: '1.3300 - 1,3500' },
        { name: 'Solubility', specification: 'Larut Dalam Air' }
      ];
      const b345ParamsJson = JSON.stringify(b345Params);

      db.prepare(`
        INSERT INTO raw_materials (
          id, code, name, category, storage_conditions, manufacturer, qc_parameters, qc_parameters_json, reorder_point
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(code) DO NOTHING
      `).run(
        'raw-b0345', 'B0345', 'GC 850 Aluminium Chlorohidrate',
        'active', 'Simpan pada suhu ruang terlindung dari cahaya', 'General Chemical',
        b345ParamsJson, b345ParamsJson, 50.0
      );

      const checkGrn345 = db.prepare('SELECT id FROM warehouse_grn WHERE grn_number = ? LIMIT 1').get('GRN-BB-261024-02') as any;
      const b345Payload = {
        lotInternalNumber: 'LBB2610046',
        reportNumber: 'LBB2610046',
        status: 'QUALITY_CONTROL_PROCESS',
        parameters: b345Params.map((p, idx) => ({
          id: `param-b345-${idx}`,
          parameterName: p.name,
          specification: p.specification,
          resultValue: '',
          isCompliant: true,
          notes: ''
        }))
      };
      const b345Notes = `<!--QC_PAYLOAD_START-->${JSON.stringify(b345Payload)}<!--QC_PAYLOAD_END-->`;

      if (!checkGrn345) {
        db.prepare(`
          INSERT INTO warehouse_grn (
            id, grn_number, material_type, material_code, material_name,
            manufacturer, distributor, delivery_note_number, purchase_order_number, po_number,
            supplier_batch_number, batch_number, internal_lot_number, received_date,
            expiration_date, retest_date, quantity_received, current_quantity, unit, container_count,
            container_type, storage_location, qc_status, received_by, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'id-1793594530578-lug6wt0', 'GRN-BB-261024-02', 'raw', 'B0345', 'GC 850 Aluminium Chlorohidrate',
          'General Chemical', 'PT. Kimia Raya', 'SJ-GC-2026-024', 'PO-2026-1024-02', 'PO-2026-1024-02',
          'GC8502026', 'GC8502026', 'LBB2610046', '2026-10-24',
          '2031-03-20', '2031-03-20', 100.0, 100.0, 'kg', 4,
          'Drum', 'Gudang Karantina', 'QUALITY_CONTROL_PROCESS', 'Heni (Staf Gudang)',
          b345Notes
        );
      }

      const checkQc345 = db.prepare('SELECT id FROM qc_inspection_reports WHERE grn_number = ? LIMIT 1').get('GRN-BB-261024-02') as any;
      if (!checkQc345) {
        db.prepare(`
          INSERT INTO qc_inspection_reports (
            id, grn_id, grn_number, report_number, lot_internal_number,
            material_code, material_name, material_type, batch_number,
            quantity_received, unit, container_count, container_type,
            manufacturer, distributor, received_date, expiry_date, retest_date,
            storage_conditions, status, parameters_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        `).run(
          'qc-rep-grn-b0345', 'id-1793594530578-lug6wt0', 'GRN-BB-261024-02', 'LBB2610046', 'LBB2610046',
          'B0345', 'GC 850 Aluminium Chlorohidrate', 'raw', 'GC8502026',
          100.0, 'kg', 4, 'Drum',
          'General Chemical', 'PT. Kimia Raya', '2026-10-24', '2031-03-20', '2031-03-20',
          'Simpan pada suhu ruang terlindung dari cahaya', 'QUALITY_CONTROL_PROCESS', JSON.stringify(b345Payload.parameters)
        );
      }
      console.log('[Cloudflare D1 Engine] Verified B0345 and GRN-BB-261024-02 initial seed.');
    } catch (e) {
      console.warn('[Cloudflare D1 Engine] B0345 registration notice:', e);
    }

    // Seed initial users into Cloudflare D1 if empty
    const checkProfiles = db.prepare('SELECT COUNT(*) as count FROM profiles').get() as any;
    if (!checkProfiles || checkProfiles.count === 0) {
      console.log('[Cloudflare D1 Engine] Seeding initial profiles into Cloudflare D1 database...');
      const seedUsers = [
        { id: 'usr-admin', nik: 'admin', name: 'ADMIN', role: 'admin', department: 'admin', email: 'lms00000@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms10001', nik: 'LMS10001', name: 'Daffa', role: 'staff', department: 'rnd', email: 'lms10001@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms10002', nik: 'LMS10002', name: 'Tanzil', role: 'supervisor', department: 'rnd', email: 'lms10002@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms10003', nik: 'LMS10003', name: 'Lanny', role: 'manager', department: 'rnd', email: 'lms10003@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms20001', nik: 'LMS20001', name: 'Ayu', role: 'staff', department: 'quality', email: 'lms20001@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms20002', nik: 'LMS20002', name: 'Lala', role: 'supervisor', department: 'quality', email: 'lms20002@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms20003', nik: 'LMS20003', name: 'Michael', role: 'manager', department: 'quality', email: 'lms20003@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms30001', nik: 'LMS30001', name: 'Heni', role: 'staff', department: 'warehouse', email: 'lms30001@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms30002', nik: 'LMS30002', name: 'Maulana', role: 'supervisor', department: 'warehouse', email: 'lms30002@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms30003', nik: 'LMS30003', name: 'Haryani', role: 'manager', department: 'warehouse', email: 'lms30003@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms40001', nik: 'LMS40001', name: 'Lisa', role: 'staff', department: 'production', email: 'lms40001@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms40002', nik: 'LMS40002', name: 'Ilham', role: 'supervisor', department: 'production', email: 'lms40002@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms40003', nik: 'LMS40003', name: 'Ika Suci', role: 'manager', department: 'production', email: 'lms40003@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms50001', nik: 'LMS50001', name: 'Heri', role: 'staff', department: 'ppic', email: 'lms50001@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms50002', nik: 'LMS50002', name: 'Shinta', role: 'supervisor', department: 'ppic', email: 'lms50002@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms50003', nik: 'LMS50003', name: 'Adha Winatie', role: 'manager', department: 'ppic', email: 'lms50003@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms90001', nik: 'LMS90001', name: 'Hermansyah Rusli', role: 'manager', department: 'management', email: 'lms90001@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms90002', nik: 'LMS90002', name: 'Herlina', role: 'manager', department: 'management', email: 'lms90002@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms90003', nik: 'LMS90003', name: 'Dewi Sartika M', role: 'manager', department: 'management', email: 'lms90003@larassanti.co.id', pass: 'laras123' },
        { id: 'usr-lms90004', nik: 'LMS90004', name: 'Tita', role: 'supervisor', department: 'management', email: 'lms90004@larassanti.co.id', pass: 'laras123' },
      ];

      const insertStmt = db.prepare(`
        INSERT INTO profiles (id, nik, name, role, department, email, password, password_hash, permissions_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(nik) DO UPDATE SET
          name=excluded.name,
          role=excluded.role,
          department=excluded.department,
          email=excluded.email,
          password=excluded.password,
          password_hash=excluded.password_hash
      `);

      for (const u of seedUsers) {
        insertStmt.run(u.id, u.nik, u.name, u.role, u.department, u.email, u.pass, u.pass, JSON.stringify([]));
      }
      console.log(`[Cloudflare D1 Engine] Successfully seeded ${seedUsers.length} profiles into D1.`);
    }
  } catch (err) {
    console.error('[Cloudflare D1 Engine] Schema execution failed:', err);
  }
}

// -------------------------------------------------------------
// Dynamic Cloudflare D1 Remote & Local Engine Configuration
// -------------------------------------------------------------
const CONFIG_PATH = path.resolve(dataDir, 'cloudflare_config.json');

interface CloudflareConfig {
  accountId: string;
  databaseId: string;
  apiToken: string;
}

function loadCloudflareConfig(): CloudflareConfig {
  const config: CloudflareConfig = {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID || '',
    databaseId: process.env.CLOUDFLARE_DATABASE_ID || '',
    apiToken: process.env.CLOUDFLARE_API_TOKEN || '',
  };

  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      if (data.accountId) config.accountId = String(data.accountId).trim();
      if (data.databaseId) config.databaseId = String(data.databaseId).trim();
      if (data.apiToken) config.apiToken = String(data.apiToken).trim();
    }
  } catch (err) {
    console.warn('[Cloudflare D1] Error reading saved config:', err);
  }

  return config;
}

let activeCfConfig = loadCloudflareConfig();

// Table columns definitions to guarantee schema parity across both local SQLite and Cloudflare D1
const tableDefinitions: Record<string, { col: string; type: string }[]> = {
  raw_materials: [
    { col: 'spec_number', type: 'TEXT' },
    { col: 'chemical_name', type: 'TEXT' },
    { col: 'categories', type: "TEXT DEFAULT '[]'" },
    { col: 'other_category_specification', type: 'TEXT' },
    { col: 'sds_doc_number', type: 'TEXT' },
    { col: 'sds_file_url', type: 'TEXT' },
    { col: 'sds_file_name', type: 'TEXT' },
    { col: 'approved_substitutes', type: "TEXT DEFAULT '[]'" },
    { col: 'manufacturer', type: 'TEXT' },
    { col: 'qc_parameters', type: "TEXT DEFAULT '[]'" },
    { col: 'supplier_lead_time_days', type: 'INTEGER DEFAULT 14' },
    { col: 'reorder_point', type: 'REAL DEFAULT 50.0' },
    { col: 'last_modified_by', type: "TEXT DEFAULT 'Staff RnD'" },
    { col: 'last_modified_at', type: "TEXT DEFAULT (datetime('now'))" },
    { col: 'inci_name', type: 'TEXT' },
    { col: 'cas_number', type: 'TEXT' },
    { col: 'function', type: 'TEXT' },
    { col: 'standard_specs_json', type: 'TEXT' },
    { col: 'qc_parameters_json', type: 'TEXT' },
  ],
  packaging_materials: [
    { col: 'spec_number', type: 'TEXT' },
    { col: 'type', type: "TEXT DEFAULT 'primary'" },
    { col: 'unit', type: "TEXT DEFAULT 'Pcs'" },
    { col: 'unit_capacity_grams', type: 'REAL' },
    { col: 'supplier', type: 'TEXT' },
    { col: 'manufacturer', type: 'TEXT' },
    { col: 'storage_location', type: 'TEXT' },
    { col: 'storage_conditions', type: 'TEXT' },
    { col: 'qc_parameters', type: "TEXT DEFAULT '[]'" },
    { col: 'reorder_point', type: 'REAL DEFAULT 100.0' },
    { col: 'last_modified_by', type: "TEXT DEFAULT 'Staff RnD'" },
    { col: 'last_modified_at', type: "TEXT DEFAULT (datetime('now'))" },
    { col: 'category', type: "TEXT DEFAULT 'Primer'" },
    { col: 'container_type', type: 'TEXT' },
    { col: 'dimensions', type: 'TEXT' },
    { col: 'standard_specs_json', type: 'TEXT' },
    { col: 'qc_parameters_json', type: 'TEXT' },
  ],
  products: [
    { col: 'product_code', type: 'TEXT' },
    { col: 'code', type: 'TEXT' },
    { col: 'brand', type: "TEXT DEFAULT 'Larassanti'" },
    { col: 'exp_notification_date', type: 'TEXT' },
    { col: 'category', type: 'TEXT' },
    { col: 'description', type: 'TEXT' },
    { col: 'unit', type: "TEXT DEFAULT 'pcs (Pieces)'" },
    { col: 'storage_conditions', type: 'TEXT' },
    { col: 'bpom_notification_number', type: 'TEXT' },
    { col: 'bpom_na', type: 'TEXT' },
    { col: 'qc_parameters', type: "TEXT DEFAULT '[]'" },
    { col: 'finished_parameters', type: "TEXT DEFAULT '[]'" },
    { col: 'volume', type: 'REAL' },
    { col: 'variants_json', type: "TEXT DEFAULT '[]'" },
  ],
  product_variants: [
    { col: 'status', type: "TEXT DEFAULT 'active'" },
    { col: 'net_volume_grams', type: 'REAL DEFAULT 0' },
    { col: 'bulk_formula_code', type: 'TEXT' },
    { col: 'packaging_bom', type: "TEXT DEFAULT '[]'" },
    { col: 'bpom_number', type: 'TEXT' },
    { col: 'barcode', type: 'TEXT' },
    { col: 'description', type: 'TEXT' },
  ],
  bulk_formulations: [
    { col: 'product_id', type: 'TEXT' },
    { col: 'product_code', type: "TEXT DEFAULT ''" },
    { col: 'product_name', type: "TEXT DEFAULT ''" },
    { col: 'version', type: "TEXT DEFAULT 'v1.0'" },
    { col: 'status', type: "TEXT DEFAULT 'ACTIVE'" },
    { col: 'bulk_quantity_kg', type: 'REAL DEFAULT 100' },
    { col: 'purpose_description', type: 'TEXT' },
    { col: 'ingredients', type: "TEXT DEFAULT '[]'" },
    { col: 'ingredients_json', type: "TEXT DEFAULT '[]'" },
    { col: 'mixing_instructions', type: 'TEXT' },
    { col: 'dynamic_process_steps', type: 'TEXT' },
    { col: 'technical_notes', type: 'TEXT' },
    { col: 'manufacturing_procedure', type: 'TEXT' },
    { col: 'created_by', type: 'TEXT' },
  ],
  warehouse_grn: [
    { col: 'material_type', type: "TEXT DEFAULT 'raw'" },
    { col: 'material_id', type: 'TEXT' },
    { col: 'manufacturer', type: "TEXT DEFAULT '-'" },
    { col: 'distributor', type: "TEXT DEFAULT '-'" },
    { col: 'delivery_note_number', type: "TEXT DEFAULT '-'" },
    { col: 'purchase_order_number', type: "TEXT DEFAULT '-'" },
    { col: 'po_number', type: "TEXT DEFAULT '-'" },
    { col: 'supplier_batch_number', type: "TEXT DEFAULT '-'" },
    { col: 'batch_number', type: "TEXT DEFAULT '-'" },
    { col: 'internal_lot_number', type: 'TEXT' },
    { col: 'expiration_date', type: 'TEXT' },
    { col: 'expiry_date', type: 'TEXT' },
    { col: 'retest_date', type: 'TEXT' },
    { col: 'quantity_received', type: 'REAL DEFAULT 0' },
    { col: 'current_quantity', type: 'REAL DEFAULT 0' },
    { col: 'unit', type: "TEXT DEFAULT 'kg'" },
    { col: 'container_count', type: 'INTEGER DEFAULT 1' },
    { col: 'container_type', type: "TEXT DEFAULT 'Drum / Zak'" },
    { col: 'storage_location', type: "TEXT DEFAULT 'Gudang Karantina'" },
    { col: 'storage_conditions', type: 'TEXT' },
    { col: 'qc_status', type: "TEXT DEFAULT 'QUARANTINE'" },
    { col: 'qc_parameters_count', type: 'INTEGER DEFAULT 0' },
    { col: 'seal_condition', type: 'TEXT' },
    { col: 'packaging_condition', type: 'TEXT' },
    { col: 'coa_attachment', type: 'TEXT' },
    { col: 'coa_drive_file_id', type: 'TEXT' },
    { col: 'coa_drive_view_link', type: 'TEXT' },
    { col: 'msds_attachment', type: 'TEXT' },
    { col: 'halal_attachment', type: 'TEXT' },
    { col: 'received_by', type: "TEXT DEFAULT 'Staf Gudang'" },
    { col: 'received_by_nik', type: 'TEXT' },
    { col: 'notes', type: 'TEXT' },
    { col: 'revert_reason', type: 'TEXT' },
    { col: 'reverted_by', type: 'TEXT' },
    { col: 'reverted_at', type: 'TEXT' },
    { col: 'actual_sample_size', type: 'REAL' },
    { col: 'actual_sample_unit', type: 'TEXT' },
    { col: 'sampled_containers', type: 'TEXT' },
    { col: 'sampled_by', type: 'TEXT' },
    { col: 'sampling_date_time', type: 'TEXT' },
  ],
  qc_inspection_reports: [
    { col: 'grn_id', type: 'TEXT' },
    { col: 'report_number', type: 'TEXT' },
    { col: 'batch_number', type: 'TEXT' },
    { col: 'quantity_received', type: 'REAL DEFAULT 0' },
    { col: 'unit', type: "TEXT DEFAULT 'kg'" },
    { col: 'container_count', type: 'INTEGER DEFAULT 1' },
    { col: 'container_type', type: "TEXT DEFAULT 'Drum / Zak'" },
    { col: 'manufacturer', type: 'TEXT' },
    { col: 'distributor', type: 'TEXT' },
    { col: 'received_date', type: 'TEXT' },
    { col: 'expiry_date', type: 'TEXT' },
    { col: 'retest_date', type: 'TEXT' },
    { col: 'storage_conditions', type: 'TEXT' },
    { col: 'decision', type: 'TEXT' },
    { col: 'parameters_json', type: "TEXT DEFAULT '[]'" },
    { col: 'sampling_plan_json', type: "TEXT DEFAULT '{}'" },
    { col: 'sampled_containers', type: 'TEXT' },
    { col: 'sampled_by', type: 'TEXT' },
    { col: 'sampling_date_time', type: 'TEXT' },
    { col: 'actual_sample_size', type: 'REAL' },
    { col: 'actual_sample_unit', type: 'TEXT' },
    { col: 'staff_decision', type: 'TEXT' },
    { col: 'staff_notes', type: 'TEXT' },
    { col: 'staff_signature_json', type: "TEXT DEFAULT '{}'" },
    { col: 'qm_decision', type: 'TEXT' },
    { col: 'qm_notes', type: 'TEXT' },
    { col: 'qm_deviation_number', type: 'TEXT' },
    { col: 'qm_signature_json', type: "TEXT DEFAULT '{}'" },
    { col: 'ai_assessment', type: 'TEXT' },
    { col: 'revert_reason', type: 'TEXT' },
    { col: 'reverted_by', type: 'TEXT' },
    { col: 'reverted_at', type: 'TEXT' },
  ],
  deviations: [
    { col: 'target_departments', type: "TEXT DEFAULT '[]'" },
    { col: 'severity', type: "TEXT DEFAULT 'MINOR'" },
    { col: 'category', type: "TEXT DEFAULT 'PRODUCTION'" },
    { col: 'batch_number', type: 'TEXT' },
    { col: 'material_code', type: 'TEXT' },
    { col: 'material_name', type: 'TEXT' },
    { col: 'description', type: 'TEXT' },
    { col: 'initiator_name', type: 'TEXT' },
    { col: 'initiator_nik', type: 'TEXT' },
    { col: 'status', type: "TEXT DEFAULT 'OPEN'" },
    { col: 'impacts', type: 'TEXT' },
    { col: 'root_cause', type: 'TEXT' },
    { col: 'capa_actions', type: 'TEXT' },
    { col: 'schema_version', type: 'INTEGER DEFAULT 1' },
    { col: 'workflow_json', type: "TEXT DEFAULT '{}'" },
    { col: 'immediate_action', type: 'TEXT' },
    { col: 'corrective_action', type: 'TEXT' },
    { col: 'preventive_action', type: 'TEXT' },
    { col: 'reported_by', type: 'TEXT' },
    { col: 'assigned_to', type: 'TEXT' },
    { col: 'approved_by', type: 'TEXT' },
    { col: 'closed_at', type: 'TEXT' },
    { col: 'closed_by', type: 'TEXT' },
  ],
  stock_movements: [
    { col: 'timestamp', type: "TEXT DEFAULT (datetime('now'))" },
    { col: 'material_id', type: 'TEXT' },
    { col: 'material_type', type: "TEXT DEFAULT 'raw'" },
    { col: 'lot_internal_number', type: 'TEXT' },
    { col: 'movement_type', type: 'TEXT' },
    { col: 'reference_number', type: 'TEXT' },
    { col: 'qty_before', type: 'REAL DEFAULT 0' },
    { col: 'qty_change', type: 'REAL DEFAULT 0' },
    { col: 'qty_after', type: 'REAL DEFAULT 0' },
    { col: 'quantity', type: 'REAL DEFAULT 0' },
    { col: 'unit', type: "TEXT DEFAULT 'kg'" },
    { col: 'performer_name', type: 'TEXT' },
    { col: 'performer_role', type: 'TEXT' },
    { col: 'performer_department', type: 'TEXT' },
    { col: 'notes', type: 'TEXT' },
    { col: 'created_by', type: 'TEXT' },
  ],
  profiles: [
    { col: 'position', type: 'TEXT' },
    { col: 'email', type: 'TEXT' },
    { col: 'password', type: 'TEXT' },
    { col: 'password_hash', type: 'TEXT' },
    { col: 'permissions_json', type: "TEXT DEFAULT '[]'" },
  ],
  ipc_bulk_batches: [
    { col: 'batch_no', type: 'TEXT' },
    { col: 'product_code', type: 'TEXT' },
    { col: 'product_name', type: 'TEXT' },
    { col: 'mixing_qty_kg', type: 'REAL DEFAULT 100' },
    { col: 'mixing_date', type: 'TEXT' },
    { col: 'ph', type: 'REAL DEFAULT 6.00' },
    { col: 'viscosity', type: 'REAL DEFAULT 4000' },
    { col: 'appearance', type: 'TEXT' },
    { col: 'gravity', type: 'REAL DEFAULT 1.000' },
    { col: 'status', type: "TEXT DEFAULT 'TESTING'" },
    { col: 'analyst', type: 'TEXT' },
    { col: 'origin', type: 'TEXT' },
    { col: 'notes', type: 'TEXT' },
    { col: 'lab_parameters', type: "TEXT DEFAULT '[]'" },
  ],
  ipc_rework_batches: [
    { col: 'original_batch_no', type: 'TEXT' },
    { col: 'rework_batch_no', type: 'TEXT' },
    { col: 'product_name', type: 'TEXT' },
    { col: 'rework_reason', type: 'TEXT' },
    { col: 'rework_date', type: 'TEXT' },
    { col: 'ph_test', type: 'REAL' },
    { col: 'viscosity_test', type: 'REAL' },
    { col: 'microbiology', type: "TEXT DEFAULT 'PENDING'" },
    { col: 'status', type: "TEXT DEFAULT 'TESTING'" },
    { col: 'authorized_by', type: 'TEXT' },
  ],
  quality_complaints: [
    { col: 'complaint_number', type: 'TEXT' },
    { col: 'source_type', type: "TEXT DEFAULT 'CONSUMER_RETAIL'" },
    { col: 'severity', type: "TEXT DEFAULT 'MAJOR'" },
    { col: 'status', type: "TEXT DEFAULT 'OPEN'" },
    { col: 'reporter_name', type: 'TEXT' },
    { col: 'reporter_contact', type: 'TEXT' },
    { col: 'customer_company', type: 'TEXT' },
    { col: 'sales_channel', type: 'TEXT' },
    { col: 'product_id', type: 'TEXT' },
    { col: 'product_code', type: 'TEXT' },
    { col: 'product_name', type: 'TEXT' },
    { col: 'batch_number', type: 'TEXT' },
    { col: 'mfg_date', type: 'TEXT' },
    { col: 'exp_date', type: 'TEXT' },
    { col: 'affected_qty', type: 'REAL DEFAULT 1' },
    { col: 'affected_unit', type: "TEXT DEFAULT 'Pcs'" },
    { col: 'complaint_category', type: "TEXT DEFAULT 'Cacat Mutu Fisik'" },
    { col: 'complaint_description', type: 'TEXT' },
    { col: 'adverse_event_json', type: "TEXT DEFAULT '{}'" },
    { col: 'evidence_files_json', type: "TEXT DEFAULT '[]'" },
    { col: 'investigation_json', type: "TEXT DEFAULT '{}'" },
    { col: 'validity_decision', type: "TEXT DEFAULT 'PENDING'" },
    { col: 'customer_resolution', type: "TEXT DEFAULT 'PENDING'" },
    { col: 'resolution_notes', type: 'TEXT' },
    { col: 'batch_actions_json', type: "TEXT DEFAULT '{}'" },
    { col: 'linked_ipc_ref', type: 'TEXT' },
    { col: 'linked_retained_id', type: 'TEXT' },
    { col: 'linked_deviation_id', type: 'TEXT' },
    { col: 'linked_deviation_number', type: 'TEXT' },
    { col: 'pdf_drive_file_id', type: 'TEXT' },
    { col: 'pdf_drive_url', type: 'TEXT' },
    { col: 'sla_due_at', type: 'TEXT' },
    { col: 'timeline_json', type: "TEXT DEFAULT '[]'" },
    { col: 'created_by_nik', type: 'TEXT' },
    { col: 'created_by_name', type: 'TEXT' },
    { col: 'investigated_by_nik', type: 'TEXT' },
    { col: 'investigated_by_name', type: 'TEXT' },
    { col: 'approved_by_nik', type: 'TEXT' },
    { col: 'approved_by_name', type: 'TEXT' },
    { col: 'closed_at', type: 'TEXT' },
  ],
  capa_actions: [
    { col: 'capa_number', type: 'TEXT' },
    { col: 'source_type', type: "TEXT DEFAULT 'DIRECT'" },
    { col: 'source_id', type: 'TEXT' },
    { col: 'source_number', type: 'TEXT' },
    { col: 'source_title', type: 'TEXT' },
    { col: 'action_type', type: "TEXT DEFAULT 'CORRECTIVE'" },
    { col: 'severity', type: "TEXT DEFAULT 'MAJOR'" },
    { col: 'title', type: 'TEXT' },
    { col: 'description', type: 'TEXT' },
    { col: 'root_cause_summary', type: 'TEXT' },
    { col: 'department', type: "TEXT DEFAULT 'production'" },
    { col: 'assignee_nik', type: 'TEXT' },
    { col: 'assignee_name', type: 'TEXT' },
    { col: 'due_date', type: 'TEXT' },
    { col: 'status', type: "TEXT DEFAULT 'OPEN'" },
    { col: 'progress_notes', type: 'TEXT' },
    { col: 'completion_notes', type: 'TEXT' },
    { col: 'evidence_files_json', type: "TEXT DEFAULT '[]'" },
    { col: 'rejection_reason', type: 'TEXT' },
    { col: 'revision_count', type: 'INTEGER DEFAULT 0' },
    { col: 'effectiveness_notes', type: 'TEXT' },
    { col: 'verified_by_nik', type: 'TEXT' },
    { col: 'verified_by_name', type: 'TEXT' },
    { col: 'verified_at', type: 'TEXT' },
    { col: 'completed_at', type: 'TEXT' },
    { col: 'created_by_nik', type: 'TEXT' },
    { col: 'created_by_name', type: 'TEXT' },
  ],
  app_system_config: [
    { col: 'config_value', type: 'TEXT' },
    { col: 'env_fingerprint', type: 'TEXT' },
    { col: 'updated_at', type: "TEXT DEFAULT (datetime('now'))" },
  ],
  drive_archive_queue: [
    { col: 'doc_type', type: 'TEXT' },
    { col: 'source_id', type: 'TEXT' },
    { col: 'doc_number', type: 'TEXT' },
    { col: 'file_name', type: 'TEXT' },
    { col: 'folder_category', type: "TEXT DEFAULT 'regulatory'" },
    { col: 'parent_folder_id', type: 'TEXT' },
    { col: 'status', type: "TEXT DEFAULT 'QUEUED'" },
    { col: 'retry_count', type: 'INTEGER DEFAULT 0' },
    { col: 'last_error', type: 'TEXT' },
    { col: 'created_by', type: 'TEXT' },
    { col: 'archived_at', type: 'TEXT' },
  ],
  retained_samples: [
    { col: 'sample_code', type: 'TEXT' },
    { col: 'sample_name', type: 'TEXT' },
    { col: 'category', type: "TEXT DEFAULT 'finished_goods'" },
    { col: 'master_product_id', type: 'TEXT' },
    { col: 'master_variant_id', type: 'TEXT' },
    { col: 'master_packaging_id', type: 'TEXT' },
    { col: 'packaging_code', type: 'TEXT' },
    { col: 'packaging_name', type: 'TEXT' },
    { col: 'batch_number', type: 'TEXT' },
    { col: 'internal_lot_number', type: 'TEXT' },
    { col: 'quantity', type: 'REAL DEFAULT 0' },
    { col: 'unit', type: "TEXT DEFAULT 'pcs'" },
    { col: 'rack_location', type: 'TEXT' },
    { col: 'storage_condition', type: "TEXT DEFAULT 'Suhu Ruang (25°C)'" },
    { col: 'sampling_date', type: 'TEXT' },
    { col: 'expiration_date', type: 'TEXT' },
    { col: 'expiration_month', type: 'TEXT' },
    { col: 'retention_period_months', type: 'INTEGER DEFAULT 12' },
    { col: 'retention_deadline_date', type: 'TEXT' },
    { col: 'status', type: "TEXT DEFAULT 'ACTIVE'" },
    { col: 'stability_milestones_json', type: "TEXT DEFAULT '[]'" },
    { col: 'sampled_by', type: 'TEXT' },
    { col: 'sampled_by_nik', type: 'TEXT' },
    { col: 'notes', type: 'TEXT' },
    { col: 'disposal_date', type: 'TEXT' },
    { col: 'disposal_reason', type: 'TEXT' },
    { col: 'disposed_by', type: 'TEXT' },
  ],
  retained_cleanup_logs: [
    { col: 'sample_code', type: 'TEXT' },
    { col: 'sample_name', type: 'TEXT' },
    { col: 'batch_number', type: 'TEXT' },
    { col: 'rack_location', type: 'TEXT' },
    { col: 'retention_deadline_date', type: 'TEXT' },
    { col: 'cleaned_at', type: 'TEXT' },
    { col: 'reason', type: 'TEXT' },
  ],
};

function isRemoteCloudflareConfigured(): boolean {
  return Boolean(activeCfConfig.accountId && activeCfConfig.databaseId && activeCfConfig.apiToken);
}

// In-Memory Query Cache for Cloudflare D1 to eliminate redundant row reads
interface D1CacheEntry {
  timestamp: number;
  data: { results: any[]; changes?: number; lastInsertRowid?: number };
  tables: Set<string>;
}
const d1QueryCache = new Map<string, D1CacheEntry>();
const D1_CACHE_TTL_MS = 5 * 60 * 1000; // 5 menit TTL untuk cache pembacaan (SELECT)
const D1_CACHE_MAX_ENTRIES = 500;

function extractSqlTables(sql: string): Set<string> {
  const tables = new Set<string>();
  const cleaned = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const pattern = /\b(?:FROM|JOIN|INTO|UPDATE|DELETE\s+FROM|ALTER\s+TABLE|CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?|CREATE\s+(?:UNIQUE\s+)?INDEX(?:\s+IF\s+NOT\s+EXISTS)?\s+[`"'\[]?[a-zA-Z0-9_]+[`"'\]]?\s+ON|DROP\s+TABLE(?:\s+IF\s+EXISTS)?)\s+[`"'\[]?([a-zA-Z0-9_]+)[`"'\]]?/gi;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(cleaned)) !== null) {
    if (m[1]) tables.add(m[1].toLowerCase());
  }
  return tables;
}

function getCacheKey(sql: string, params: any[] = []): string {
  return `${sql.trim()}::${JSON.stringify(params)}`;
}

function invalidateD1Cache(tables?: Set<string> | string[]) {
  if (!tables) {
    d1QueryCache.clear();
    return;
  }
  const tableSet = tables instanceof Set ? tables : new Set(tables.map((t) => t.toLowerCase()));
  if (tableSet.size === 0) {
    d1QueryCache.clear();
    return;
  }
  for (const [key, entry] of d1QueryCache.entries()) {
    if (!entry.tables || entry.tables.size === 0) {
      d1QueryCache.delete(key);
      continue;
    }
    for (const t of tableSet) {
      if (entry.tables.has(t)) {
        d1QueryCache.delete(key);
        break;
      }
    }
  }
}

async function executeD1Query(
  sql: string, 
  params: any[] = [], 
  bypassCache = false
): Promise<{ results: any[]; changes?: number; lastInsertRowid?: number }> {
  const trimmed = sql.trim();
  const isSelect = /^SELECT/i.test(trimmed) || /^PRAGMA/i.test(trimmed);
  const canCache = isSelect && !bypassCache && !/RANDOM\s*\(/i.test(trimmed);

  // Invalidate only affected table(s) when a mutation occurs (plus table_row_counts if a tracked table changes)
  if (!isSelect) {
    const mutated = extractSqlTables(trimmed);
    if (mutated.size > 0) {
      mutated.add('table_row_counts');
    }
    invalidateD1Cache(mutated);
  } else if (canCache) {
    const key = getCacheKey(sql, params);
    const cached = d1QueryCache.get(key);
    if (cached && (Date.now() - cached.timestamp < D1_CACHE_TTL_MS)) {
      return cached.data;
    }
  }

  let queryResult: { results: any[]; changes?: number; lastInsertRowid?: number };

  if (isRemoteCloudflareConfigured()) {
    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${activeCfConfig.accountId}/d1/database/${activeCfConfig.databaseId}/query`;
    const bodyStr = JSON.stringify({ sql, params: params.map((p) => (p === undefined ? null : p)) });
    let lastNetworkErr: any = null;
    let res: globalThis.Response | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await fetch(cfUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${activeCfConfig.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: bodyStr,
          signal: AbortSignal.timeout(20000),
        });
        if (res.status >= 500 || res.status === 429) {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
            continue;
          }
        }
        lastNetworkErr = null;
        break;
      } catch (fetchErr: any) {
        lastNetworkErr = fetchErr;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }
      }
    }

    if (lastNetworkErr || !res) {
      const causeCode = lastNetworkErr?.cause?.code || lastNetworkErr?.code || '';
      const causeMsg = lastNetworkErr?.cause?.message || lastNetworkErr?.message || 'Unknown network error';
      throw new Error(
        `Cloudflare D1 connection failed (${causeCode ? `${causeCode}: ` : ''}${causeMsg})`
      );
    }

    const cfData: any = await res.json().catch(() => ({}));
    if (!res.ok || !cfData?.success) {
      throw new Error(cfData?.errors?.[0]?.message || `Cloudflare D1 API request failed (HTTP ${res.status})`);
    }
    const resultObj = cfData.result?.[0] || {};
    queryResult = {
      results: resultObj.results || [],
      changes: resultObj.meta?.changes,
      lastInsertRowid: resultObj.meta?.last_row_id,
    };
  } else {
    // Local SQLite D1 Engine
    const stmt = db.prepare(sql);

    if (isSelect) {
      const results = stmt.all(...params);
      queryResult = { results };
    } else {
      const info = stmt.run(...params);
      queryResult = {
        results: [],
        changes: Number(info.changes),
        lastInsertRowid: Number(info.lastInsertRowid),
      };
    }
  }

  // Save SELECT results into cache with referenced table tags
  if (canCache) {
    if (d1QueryCache.size >= D1_CACHE_MAX_ENTRIES) {
      const oldestKey = d1QueryCache.keys().next().value;
      if (oldestKey) d1QueryCache.delete(oldestKey);
    }
    const key = getCacheKey(sql, params);
    d1QueryCache.set(key, { timestamp: Date.now(), data: queryResult, tables: extractSqlTables(trimmed) });
  }

  return queryResult;
}

const SCHEMA_SYNC_VERSION = '2026_12_16_opt4';

async function autoMigrateDatabase() {
  try {
    const verRes = await executeD1Query(
      `SELECT config_value FROM app_system_config WHERE config_key = 'd1_schema_sync_version' LIMIT 1`,
      [],
      true
    );
    if (verRes.results?.[0]?.config_value === SCHEMA_SYNC_VERSION) {
      console.log(`[D1 Migration] Schema parity & indexes verified (${SCHEMA_SYNC_VERSION}). Skipping startup full-table scan.`);
      return;
    }
  } catch {
    // app_system_config may not exist yet on first run
  }
  console.log('[D1 Migration] Verifying schema parity across database...');
  // Ensure table existence
  const createStatements = [
    `CREATE TABLE IF NOT EXISTS product_variants (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      variant_name TEXT NOT NULL,
      sku TEXT UNIQUE NOT NULL,
      status TEXT DEFAULT 'active',
      net_volume_grams REAL DEFAULT 0,
      bulk_formula_code TEXT,
      packaging_bom TEXT DEFAULT '[]',
      bpom_number TEXT,
      barcode TEXT,
      description TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE IF NOT EXISTS ipc_bulk_batches (
      id TEXT PRIMARY KEY,
      batch_no TEXT NOT NULL UNIQUE,
      product_code TEXT,
      product_name TEXT NOT NULL,
      mixing_qty_kg REAL DEFAULT 100,
      mixing_date TEXT DEFAULT CURRENT_DATE,
      ph REAL DEFAULT 6.00,
      viscosity REAL DEFAULT 4000,
      appearance TEXT DEFAULT 'Homogen, Sesuai Spesifikasi Standard CPKB',
      gravity REAL DEFAULT 1.000,
      status TEXT NOT NULL DEFAULT 'TESTING',
      analyst TEXT DEFAULT 'Staf QC (IPC)',
      origin TEXT DEFAULT 'MANUAL_ENTRY',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE IF NOT EXISTS ipc_rework_batches (
      id TEXT PRIMARY KEY,
      original_batch_no TEXT NOT NULL,
      rework_batch_no TEXT NOT NULL UNIQUE,
      product_name TEXT NOT NULL,
      rework_reason TEXT,
      rework_date TEXT DEFAULT CURRENT_DATE,
      ph_test REAL,
      viscosity_test REAL,
      microbiology TEXT DEFAULT 'PENDING',
      status TEXT NOT NULL DEFAULT 'TESTING',
      authorized_by TEXT DEFAULT 'Diana Putri (QM)',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE IF NOT EXISTS quality_complaints (
      id TEXT PRIMARY KEY,
      complaint_number TEXT UNIQUE NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'CONSUMER_RETAIL',
      severity TEXT NOT NULL DEFAULT 'MAJOR',
      status TEXT NOT NULL DEFAULT 'OPEN',
      reporter_name TEXT NOT NULL,
      reporter_contact TEXT,
      customer_company TEXT,
      sales_channel TEXT,
      product_id TEXT,
      product_code TEXT,
      product_name TEXT NOT NULL,
      batch_number TEXT NOT NULL,
      mfg_date TEXT,
      exp_date TEXT,
      affected_qty REAL DEFAULT 1,
      affected_unit TEXT DEFAULT 'Pcs',
      complaint_category TEXT NOT NULL DEFAULT 'Cacat Mutu Fisik',
      complaint_description TEXT NOT NULL,
      adverse_event_json TEXT DEFAULT '{}',
      evidence_files_json TEXT DEFAULT '[]',
      investigation_json TEXT DEFAULT '{}',
      validity_decision TEXT DEFAULT 'PENDING',
      customer_resolution TEXT DEFAULT 'PENDING',
      resolution_notes TEXT,
      batch_actions_json TEXT DEFAULT '{}',
      linked_ipc_ref TEXT,
      linked_retained_id TEXT,
      linked_deviation_id TEXT,
      linked_deviation_number TEXT,
      pdf_drive_file_id TEXT,
      pdf_drive_url TEXT,
      sla_due_at TEXT,
      timeline_json TEXT DEFAULT '[]',
      created_by_nik TEXT,
      created_by_name TEXT,
      investigated_by_nik TEXT,
      investigated_by_name TEXT,
      approved_by_nik TEXT,
      approved_by_name TEXT,
      closed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE IF NOT EXISTS capa_actions (
      id TEXT PRIMARY KEY,
      capa_number TEXT UNIQUE NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'DIRECT',
      source_id TEXT,
      source_number TEXT,
      source_title TEXT,
      action_type TEXT NOT NULL DEFAULT 'CORRECTIVE',
      severity TEXT NOT NULL DEFAULT 'MAJOR',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      root_cause_summary TEXT,
      department TEXT NOT NULL DEFAULT 'production',
      assignee_nik TEXT NOT NULL,
      assignee_name TEXT NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      progress_notes TEXT,
      completion_notes TEXT,
      evidence_files_json TEXT DEFAULT '[]',
      rejection_reason TEXT,
      revision_count INTEGER DEFAULT 0,
      effectiveness_notes TEXT,
      verified_by_nik TEXT,
      verified_by_name TEXT,
      verified_at TEXT,
      completed_at TEXT,
      created_by_nik TEXT,
      created_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE INDEX IF NOT EXISTS idx_capa_number ON capa_actions(capa_number);`,
    `CREATE INDEX IF NOT EXISTS idx_capa_source ON capa_actions(source_type, source_id);`,
    `CREATE INDEX IF NOT EXISTS idx_capa_status ON capa_actions(status);`,
    `CREATE INDEX IF NOT EXISTS idx_capa_assignee_nik ON capa_actions(assignee_nik);`,
    `CREATE INDEX IF NOT EXISTS idx_capa_due_date ON capa_actions(due_date);`,
    `CREATE TABLE IF NOT EXISTS app_system_config (
      config_key TEXT PRIMARY KEY,
      config_value TEXT NOT NULL,
      env_fingerprint TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE IF NOT EXISTS drive_archive_queue (
      id TEXT PRIMARY KEY,
      doc_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      doc_number TEXT NOT NULL,
      file_name TEXT NOT NULL,
      folder_category TEXT NOT NULL DEFAULT 'regulatory',
      parent_folder_id TEXT,
      status TEXT NOT NULL DEFAULT 'QUEUED',
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      archived_at TEXT
    );`,
    `CREATE INDEX IF NOT EXISTS idx_drive_queue_status ON drive_archive_queue(status, created_at ASC);`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_drive_queue_doc ON drive_archive_queue(doc_type, source_id, file_name);`,
    `CREATE INDEX IF NOT EXISTS idx_qc_reports_created_at ON qc_inspection_reports(created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_qc_reports_status_created ON qc_inspection_reports(status, created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_raw_code_nocase ON raw_materials(code COLLATE NOCASE);`,
    `CREATE INDEX IF NOT EXISTS idx_raw_name_nocase ON raw_materials(name COLLATE NOCASE);`,
    `CREATE INDEX IF NOT EXISTS idx_packaging_code_nocase ON packaging_materials(code COLLATE NOCASE);`,
    `CREATE INDEX IF NOT EXISTS idx_packaging_name_nocase ON packaging_materials(name COLLATE NOCASE);`,
    `CREATE INDEX IF NOT EXISTS idx_packaging_type_code ON packaging_materials(type, code);`,
    `CREATE INDEX IF NOT EXISTS idx_grn_created_at ON warehouse_grn(created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_grn_type_status_created ON warehouse_grn(material_type, qc_status, created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_grn_qc_status ON warehouse_grn(qc_status, created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_grn_number ON warehouse_grn(grn_number);`,
    `CREATE TABLE IF NOT EXISTS table_row_counts (
      table_name TEXT PRIMARY KEY,
      total_rows INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE TABLE IF NOT EXISTS retained_samples (
      id TEXT PRIMARY KEY,
      sample_code TEXT NOT NULL,
      sample_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'finished_goods',
      master_product_id TEXT,
      master_variant_id TEXT,
      master_packaging_id TEXT,
      packaging_code TEXT,
      packaging_name TEXT,
      batch_number TEXT NOT NULL,
      internal_lot_number TEXT,
      quantity REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'pcs',
      rack_location TEXT NOT NULL,
      storage_condition TEXT NOT NULL DEFAULT 'Suhu Ruang (25°C)',
      sampling_date TEXT,
      expiration_date TEXT NOT NULL,
      expiration_month TEXT,
      retention_period_months INTEGER NOT NULL DEFAULT 12,
      retention_deadline_date TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      stability_milestones_json TEXT DEFAULT '[]',
      sampled_by TEXT NOT NULL,
      sampled_by_nik TEXT,
      notes TEXT,
      disposal_date TEXT,
      disposal_reason TEXT,
      disposed_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE INDEX IF NOT EXISTS idx_retained_category ON retained_samples(category);`,
    `CREATE INDEX IF NOT EXISTS idx_retained_status ON retained_samples(status);`,
    `CREATE INDEX IF NOT EXISTS idx_retained_batch ON retained_samples(batch_number);`,
    `CREATE INDEX IF NOT EXISTS idx_retained_deadline ON retained_samples(retention_deadline_date);`,
    `CREATE INDEX IF NOT EXISTS idx_retained_created ON retained_samples(created_at DESC);`,
    `CREATE TABLE IF NOT EXISTS retained_cleanup_logs (
      id TEXT PRIMARY KEY,
      sample_code TEXT NOT NULL,
      sample_name TEXT NOT NULL,
      batch_number TEXT NOT NULL,
      rack_location TEXT,
      retention_deadline_date TEXT,
      cleaned_at TEXT NOT NULL,
      reason TEXT
    );`,
    `CREATE INDEX IF NOT EXISTS idx_retained_cleanup_at ON retained_cleanup_logs(cleaned_at DESC);`,
  ];

  for (const sql of createStatements) {
    try {
      await executeD1Query(sql);
    } catch (e) {
      // Table might already exist
    }
  }

  // Ensure all columns exist in all tables
  for (const [table, cols] of Object.entries(tableDefinitions)) {
    try {
      const infoRes = await executeD1Query(`PRAGMA table_info(${table})`);
      const existingCols = new Set((infoRes.results || []).map((r: any) => r.name));
      for (const { col, type } of cols) {
        if (!existingCols.has(col)) {
          try {
            await executeD1Query(`ALTER TABLE ${table} ADD COLUMN ${col} ${type};`);
            console.log(`[D1 Migration] Added missing column ${col} to ${table}`);
          } catch (alterErr) {
            // Column may already exist
          }
        }
      }
    } catch (e) {
      // Table error
    }
  }

  // Sync products code <-> product_code
  try {
    await executeD1Query("UPDATE products SET product_code = code WHERE (product_code IS NULL OR product_code = '') AND code IS NOT NULL;");
    await executeD1Query("UPDATE products SET code = product_code WHERE (code IS NULL OR code = '') AND product_code IS NOT NULL;");
  } catch (e) {}

  // Global Master Parameter Synchronization for All Unfinished GRN & QC Inspection Reports (both Remote D1 and Local SQLite)
  try {
    const parseMasterParamList = (m: any): any[] => {
      const hasPrimaryValue =
        m?.qc_parameters !== null &&
        m?.qc_parameters !== undefined &&
        String(m.qc_parameters).trim() !== '';
      const candidates = hasPrimaryValue ? [m.qc_parameters] : [m?.qc_parameters_json];
      for (const rawVal of candidates) {
        if (Array.isArray(rawVal)) return rawVal;
        if (typeof rawVal === 'string' && rawVal.trim()) {
          try {
            const parsed = JSON.parse(rawVal);
            if (Array.isArray(parsed)) return parsed;
          } catch {}
        }
      }
      return [];
    };

    const rawRes = await executeD1Query('SELECT code, name, qc_parameters, qc_parameters_json FROM raw_materials', [], true);
    const rawMats = rawRes.results || [];
    const packRes = await executeD1Query('SELECT code, name, qc_parameters, qc_parameters_json FROM packaging_materials', [], true);
    const packMats = packRes.results || [];

    const masterByCode = new Map<string, any[]>();
    const masterByName = new Map<string, any[]>();
    [...rawMats, ...packMats].forEach((m: any) => {
      const params = parseMasterParamList(m);
      if (params.length > 0) {
        if (m.code) {
          const ck = String(m.code).trim().toLowerCase();
          if (ck) masterByCode.set(ck, params);
        }
        if (m.name) {
          const nk = String(m.name).trim().toLowerCase();
          if (nk && !masterByName.has(nk)) masterByName.set(nk, params);
        }
      }
    });

    const isSameParamName = (a: string, b: string, allowPhFallback: boolean) => {
      const nA = a.trim().toLowerCase();
      const nB = b.trim().toLowerCase();
      if (nA === nB) return true;
      if (allowPhFallback) {
        const isPhA = nA === 'ph' || nA.startsWith('ph ') || nA.startsWith('ph(');
        const isPhB = nB === 'ph' || nB.startsWith('ph ') || nB.startsWith('ph(');
        return isPhA && isPhB;
      }
      return false;
    };

    const syncParamsToMaster = (currentParams: any[], masterParams: any[]) => {
      const masterPhCount = masterParams.filter((mp: any) => {
        const tName = (mp.name || mp.parameterName || '').trim().toLowerCase();
        return tName === 'ph' || tName.startsWith('ph ') || tName.startsWith('ph(');
      }).length;
      const allowPhFallback = masterPhCount <= 1;

      const updatedParams = masterParams.map((mp: any, idx: number) => {
        const tName = (mp.name || mp.parameterName || '').trim();
        const matchedP =
          currentParams.find((p: any) => isSameParamName(p.parameterName || '', tName, false)) ||
          (allowPhFallback ? currentParams.find((p: any) => isSameParamName(p.parameterName || '', tName, true)) : undefined);
        const targetSpec = (mp.specification || mp.acceptanceCondition || 'Sesuai Standar').trim();
        return {
          id: matchedP?.id || `param-sync-${idx}`,
          parameterName: tName,
          specification: targetSpec,
          resultValue: matchedP?.resultValue || '',
          isCompliant: matchedP?.isCompliant ?? true,
          notes: matchedP?.notes || '',
        };
      });

      const extraFilled = currentParams.filter((p: any) => {
        const pName = (p.parameterName || '').trim();
        const matchesMaster = masterParams.some((mp: any) =>
          isSameParamName(pName, (mp.name || mp.parameterName || '').trim(), allowPhFallback)
        );
        if (matchesMaster) return false;
        return String(p?.resultValue ?? '').trim() !== '' || String(p?.notes ?? '').trim() !== '';
      });

      return [...updatedParams, ...extraFilled];
    };

    const grnRes = await executeD1Query('SELECT id, material_code, material_name, notes, qc_status FROM warehouse_grn', [], true);
    const grnRows = grnRes.results || [];

    for (const g of grnRows) {
      const codeKey = (g.material_code || '').trim().toLowerCase();
      const nameKey = (g.material_name || '').trim().toLowerCase();
      const masterParams = (codeKey ? masterByCode.get(codeKey) : undefined) || (!codeKey && nameKey ? masterByName.get(nameKey) : undefined);

      if (masterParams && masterParams.length > 0 && g.notes && g.notes.includes('<!--QC_PAYLOAD_START-->')) {
        try {
          const match = g.notes.match(/<!--QC_PAYLOAD_START-->([\s\S]*?)<!--QC_PAYLOAD_END-->/);
          if (match && match[1]) {
            const payload = JSON.parse(match[1]);
            if (payload && Array.isArray(payload.parameters)) {
              const currentParams = payload.parameters;
              const isDone = ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(payload.status) || Boolean(payload.qmSignature);
              if (!isDone) {
                const nextParams = syncParamsToMaster(currentParams, masterParams);
                const sig = (arr: any[]) => arr.map((x: any) => `${(x.parameterName || '').trim()}::${(x.specification || '').trim()}`).join('|');
                if (sig(nextParams) !== sig(currentParams)) {
                  payload.parameters = nextParams;
                  const newNotes = g.notes.replace(
                    /<!--QC_PAYLOAD_START-->[\s\S]*?<!--QC_PAYLOAD_END-->/,
                    `<!--QC_PAYLOAD_START-->${JSON.stringify(payload)}<!--QC_PAYLOAD_END-->`
                  );
                  await executeD1Query('UPDATE warehouse_grn SET notes = ? WHERE id = ?', [newNotes, g.id], true);
                  try { db.prepare('UPDATE warehouse_grn SET notes = ? WHERE id = ?').run(newNotes, g.id); } catch {}
                }
              }
            }
          }
        } catch (e) {}
      }
    }

    const qcRes = await executeD1Query('SELECT id, material_code, material_name, parameters_json, status, qm_decision FROM qc_inspection_reports', [], true);
    const qcRows = qcRes.results || [];

    for (const q of qcRows) {
      const codeKey = (q.material_code || '').trim().toLowerCase();
      const nameKey = (q.material_name || '').trim().toLowerCase();
      const masterParams = (codeKey ? masterByCode.get(codeKey) : undefined) || (!codeKey && nameKey ? masterByName.get(nameKey) : undefined);

      if (masterParams && masterParams.length > 0) {
        try {
          const currentParams = JSON.parse(q.parameters_json || '[]');
          const isDone = ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(q.status) || Boolean(q.qm_decision);
          if (!isDone) {
            const nextParams = syncParamsToMaster(currentParams, masterParams);
            const sig = (arr: any[]) => arr.map((x: any) => `${(x.parameterName || '').trim()}::${(x.specification || '').trim()}`).join('|');
            if (sig(nextParams) !== sig(currentParams)) {
              await executeD1Query('UPDATE qc_inspection_reports SET parameters_json = ? WHERE id = ?', [JSON.stringify(nextParams), q.id], true);
              try { db.prepare('UPDATE qc_inspection_reports SET parameters_json = ? WHERE id = ?').run(JSON.stringify(nextParams), q.id); } catch {}
            }
          }
        } catch (e) {}
      }
    }
    console.log('[D1 Migration] Global Master Parameter Synchronization completed successfully for all material codes across D1.');
  } catch (err) {
    console.warn('[D1 Migration] Global Master Parameter Sync notice:', err);
  }

  // Seed O(1) table_row_counts & auto-sync triggers so COUNT(*) reads 1 row instead of full-table scans
  const countedTables = [
    'raw_materials',
    'packaging_materials',
    'products',
    'product_variants',
    'bulk_formulations',
    'qc_inspection_reports',
    'stock_movements',
    'profiles',
  ];
  for (const tbl of countedTables) {
    try {
      await executeD1Query(
        `INSERT INTO table_row_counts (table_name, total_rows, updated_at)
         SELECT ?, COUNT(*), datetime('now') FROM ${tbl} WHERE 1=1
         ON CONFLICT(table_name) DO UPDATE SET total_rows = excluded.total_rows, updated_at = excluded.updated_at`,
        [tbl],
        true
      );
      await executeD1Query(
        `CREATE TRIGGER IF NOT EXISTS trg_count_ins_${tbl} AFTER INSERT ON ${tbl}
         BEGIN
           UPDATE table_row_counts SET total_rows = total_rows + 1, updated_at = datetime('now') WHERE table_name = '${tbl}';
         END`,
        [],
        true
      );
      await executeD1Query(
        `CREATE TRIGGER IF NOT EXISTS trg_count_del_${tbl} AFTER DELETE ON ${tbl}
         BEGIN
           UPDATE table_row_counts SET total_rows = MAX(0, total_rows - 1), updated_at = datetime('now') WHERE table_name = '${tbl}';
         END`,
        [],
        true
      );
    } catch (cntErr) {
      console.warn(`[D1 Migration] Counter trigger setup notice for ${tbl}:`, cntErr);
    }
  }
  try {
    await executeD1Query(
      `INSERT INTO table_row_counts (table_name, total_rows, updated_at)
       SELECT 'warehouse_grn', COUNT(*), datetime('now') FROM warehouse_grn WHERE grn_number != 'SYSTEM-STOCK-LEDGER'
       ON CONFLICT(table_name) DO UPDATE SET total_rows = excluded.total_rows, updated_at = excluded.updated_at`,
      [],
      true
    );
    await executeD1Query(
      `CREATE TRIGGER IF NOT EXISTS trg_count_ins_warehouse_grn AFTER INSERT ON warehouse_grn
       WHEN NEW.grn_number != 'SYSTEM-STOCK-LEDGER'
       BEGIN
         UPDATE table_row_counts SET total_rows = total_rows + 1, updated_at = datetime('now') WHERE table_name = 'warehouse_grn';
       END`,
      [],
      true
    );
    await executeD1Query(
      `CREATE TRIGGER IF NOT EXISTS trg_count_del_warehouse_grn AFTER DELETE ON warehouse_grn
       WHEN OLD.grn_number != 'SYSTEM-STOCK-LEDGER'
       BEGIN
         UPDATE table_row_counts SET total_rows = MAX(0, total_rows - 1), updated_at = datetime('now') WHERE table_name = 'warehouse_grn';
       END`,
      [],
      true
    );
  } catch (grnCntErr) {
    console.warn('[D1 Migration] Counter trigger setup notice for warehouse_grn:', grnCntErr);
  }

  try {
    await executeD1Query(
      `INSERT INTO app_system_config (config_key, config_value, updated_at)
       VALUES ('d1_schema_sync_version', ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET config_value = excluded.config_value, updated_at = excluded.updated_at`,
      [SCHEMA_SYNC_VERSION],
      true
    );
  } catch (flagErr) {
    console.warn('[D1 Migration] Failed to persist schema sync version flag:', flagErr);
  }

  console.log('[D1 Migration] Schema verification completed successfully.');
}

// Schema migration runs right after HTTP server binds port 3000 (see startServer)

// -------------------------------------------------------------
// API ROUTES (Zero localStorage - 100% Real Database Persistence)
// -------------------------------------------------------------

// Cloudflare Connection Management Endpoints
app.get('/api/cloudflare/status', async (req: Request, res: Response) => {
  const isRemote = isRemoteCloudflareConfigured();
  const includeCounts = req.query.includeCounts === '1' || req.query.includeCounts === 'true';
  let tableCounts: Record<string, number> = {};
  let pingLatencyMs: number | null = null;
  let connectionValid = false;

  const startTime = Date.now();
  try {
    const pingRes = await executeD1Query("SELECT datetime('now') as now, 1 as ping");
    pingLatencyMs = Date.now() - startTime;
    connectionValid = Boolean(pingRes.results?.[0]?.ping === 1);

    if (includeCounts) {
      const tablesToAudit = ['profiles', 'warehouse_grn', 'raw_materials', 'packaging_materials', 'products', 'bulk_formulations'];
      try {
        const fastRes = await executeD1Query('SELECT table_name, total_rows FROM table_row_counts');
        for (const r of fastRes.results || []) {
          if (r.table_name && tablesToAudit.includes(r.table_name)) {
            tableCounts[r.table_name] = Number(r.total_rows ?? 0);
          }
        }
      } catch {
        // Fallback if table_row_counts does not exist yet
      }

      for (const tbl of tablesToAudit) {
        if (typeof tableCounts[tbl] === 'number') continue;
        try {
          const countRes = await executeD1Query(`SELECT COUNT(*) as count FROM ${tbl}`);
          tableCounts[tbl] = Number(countRes.results?.[0]?.count ?? 0);
        } catch (e) {
          tableCounts[tbl] = -1; // table might not exist yet
        }
      }
    }
  } catch (e) {
    connectionValid = false;
  }

  res.json({
    isRemote,
    configured: isRemote,
    engine: isRemote ? 'Cloudflare D1 Cloud Network' : 'Cloudflare D1 SQLite Engine (Local)',
    accountId: activeCfConfig.accountId ? `${activeCfConfig.accountId.slice(0, 4)}...${activeCfConfig.accountId.slice(-4)}` : '',
    rawAccountId: activeCfConfig.accountId,
    databaseId: activeCfConfig.databaseId,
    hasToken: Boolean(activeCfConfig.apiToken),
    connectionValid,
    pingLatencyMs,
    tableCounts,
  });
});

app.post('/api/cloudflare/test', async (req: Request, res: Response) => {
  const { accountId, databaseId, apiToken } = req.body;
  const targetAcc = accountId || activeCfConfig.accountId;
  const targetDb = databaseId || activeCfConfig.databaseId;
  const targetToken = apiToken || activeCfConfig.apiToken;

  if (!targetAcc || !targetDb || !targetToken) {
    return res.status(400).json({
      success: false,
      error: 'Account ID, Database ID, dan API Token wajib diisi.',
    });
  }

  const startTime = Date.now();
  try {
    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${targetAcc}/d1/database/${targetDb}/query`;
    const cfRes = await fetch(cfUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${targetToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql: "SELECT datetime('now') as server_time, 1 as ping" }),
    });

    const cfData: any = await cfRes.json();
    const latencyMs = Date.now() - startTime;

    if (!cfData.success) {
      const errorMsg = cfData.errors?.[0]?.message || 'Gagal menghubungi Cloudflare D1 API';
      return res.status(400).json({
        success: false,
        error: errorMsg,
        latencyMs,
      });
    }

    res.json({
      success: true,
      message: 'Koneksi ke Cloudflare D1 berhasil!',
      latencyMs,
      serverTime: cfData.result?.[0]?.results?.[0]?.server_time,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err.message || 'Gagal melakukan koneksi HTTP ke Cloudflare',
    });
  }
});

app.post('/api/cloudflare/save', async (req: Request, res: Response) => {
  const { accountId, databaseId, apiToken } = req.body;

  if (!accountId || !databaseId || !apiToken) {
    return res.status(400).json({
      success: false,
      error: 'Account ID, Database ID, dan API Token wajib diisi.',
    });
  }

  // 1. Live test credentials first
  try {
    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
    const cfRes = await fetch(cfUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql: "SELECT 1 as ping" }),
    });
    const cfData: any = await cfRes.json();
    if (!cfData.success) {
      return res.status(400).json({
        success: false,
        error: `Kredensial tidak valid: ${cfData.errors?.[0]?.message || 'Cloudflare D1 menolak akses.'}`,
      });
    }
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: `Gagal verifikasi kredensial: ${err.message}`,
    });
  }

  // 2. Persist to disk configuration
  try {
    const configToSave: CloudflareConfig = {
      accountId: accountId.trim(),
      databaseId: databaseId.trim(),
      apiToken: apiToken.trim(),
    };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(configToSave, null, 2), 'utf-8');
    activeCfConfig = configToSave;

    process.env.CLOUDFLARE_ACCOUNT_ID = configToSave.accountId;
    process.env.CLOUDFLARE_DATABASE_ID = configToSave.databaseId;
    process.env.CLOUDFLARE_API_TOKEN = configToSave.apiToken;

    console.log('[Cloudflare D1] Remote credentials successfully updated and active!');
    await autoMigrateDatabase();

    res.json({
      success: true,
      message: 'Kredensial Cloudflare D1 berhasil disimpan dan diaktifkan. Skema berhasil diverifikasi dan dimigrasikan!',
      engine: 'Cloudflare D1 Cloud Network',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: `Gagal menyimpan konfigurasi: ${err.message}` });
  }
});

app.post('/api/cloudflare/sync-schema', async (req: Request, res: Response) => {
  if (!isRemoteCloudflareConfigured()) {
    return res.status(400).json({
      success: false,
      error: 'Kredensial Cloudflare D1 belum aktif. Simpan kredensial terlebih dahulu.',
    });
  }

  try {
    const schemaFile = path.resolve(__dirname, 'd1-schema.sql');
    if (!fs.existsSync(schemaFile)) {
      return res.status(404).json({ success: false, error: 'File d1-schema.sql tidak ditemukan' });
    }

    const schemaSql = fs.readFileSync(schemaFile, 'utf-8');
    // Split statements safely
    const statements = schemaSql
      .split(';')
      .map(s => s.trim())
      .filter(s => s.length > 0 && !s.startsWith('--'));

    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${activeCfConfig.accountId}/d1/database/${activeCfConfig.databaseId}/query`;
    let executedCount = 0;

    for (const stmt of statements) {
      try {
        const resStmt = await fetch(cfUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${activeCfConfig.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ sql: stmt }),
        });
        const d: any = await resStmt.json();
        if (d.success) executedCount++;
      } catch (e) {
        // Continue for remaining statements
      }
    }

    // Also seed default profiles if remote profiles is empty
    const seedUsers = [
      { id: 'usr-admin', nik: 'admin', name: 'ADMIN', role: 'admin', department: 'admin', email: 'lms00000@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms10001', nik: 'LMS10001', name: 'Daffa', role: 'staff', department: 'rnd', email: 'lms10001@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms10002', nik: 'LMS10002', name: 'Tanzil', role: 'supervisor', department: 'rnd', email: 'lms10002@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms10003', nik: 'LMS10003', name: 'Lanny', role: 'manager', department: 'rnd', email: 'lms10003@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms20001', nik: 'LMS20001', name: 'Ayu', role: 'staff', department: 'quality', email: 'lms20001@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms20002', nik: 'LMS20002', name: 'Lala', role: 'supervisor', department: 'quality', email: 'lms20002@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms20003', nik: 'LMS20003', name: 'Michael', role: 'manager', department: 'quality', email: 'lms20003@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms30001', nik: 'LMS30001', name: 'Heni', role: 'staff', department: 'warehouse', email: 'lms30001@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms30002', nik: 'LMS30002', name: 'Maulana', role: 'supervisor', department: 'warehouse', email: 'lms30002@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms30003', nik: 'LMS30003', name: 'Haryani', role: 'manager', department: 'warehouse', email: 'lms30003@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms40001', nik: 'LMS40001', name: 'Lisa', role: 'staff', department: 'production', email: 'lms40001@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms40002', nik: 'LMS40002', name: 'Ilham', role: 'supervisor', department: 'production', email: 'lms40002@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms40003', nik: 'LMS40003', name: 'Ika Suci', role: 'manager', department: 'production', email: 'lms40003@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms50001', nik: 'LMS50001', name: 'Heri', role: 'staff', department: 'ppic', email: 'lms50001@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms50002', nik: 'LMS50002', name: 'Shinta', role: 'supervisor', department: 'ppic', email: 'lms50002@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms50003', nik: 'LMS50003', name: 'Adha Winatie', role: 'manager', department: 'ppic', email: 'lms50003@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms90001', nik: 'LMS90001', name: 'Hermansyah Rusli', role: 'manager', department: 'management', email: 'lms90001@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms90002', nik: 'LMS90002', name: 'Herlina', role: 'manager', department: 'management', email: 'lms90002@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms90003', nik: 'LMS90003', name: 'Dewi Sartika M', role: 'manager', department: 'management', email: 'lms90003@larassanti.co.id', pass: 'laras123' },
      { id: 'usr-lms90004', nik: 'LMS90004', name: 'Tita', role: 'supervisor', department: 'management', email: 'lms90004@larassanti.co.id', pass: 'laras123' },
    ];

    for (const u of seedUsers) {
      await fetch(cfUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeCfConfig.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sql: `INSERT INTO profiles (id, nik, name, role, department, email, password, password_hash, permissions_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(nik) DO UPDATE SET name=excluded.name, role=excluded.role, department=excluded.department, email=excluded.email, password=excluded.password;`,
          params: [u.id, u.nik, u.name, u.role, u.department, u.email, u.pass, u.pass, JSON.stringify([])],
        }),
      });
    }

    // Auto-migrate to guarantee all columns and extra tables exist
    await autoMigrateDatabase();

    res.json({
      success: true,
      statementsRun: executedCount,
      message: `Berhasil sinkronisasi skema ke Cloudflare D1 (${executedCount} perintah SQL dan akun master berhasil disiapkan).`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cloudflare/disconnect', (req: Request, res: Response) => {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      fs.unlinkSync(CONFIG_PATH);
    }
    activeCfConfig = { accountId: '', databaseId: '', apiToken: '' };
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_DATABASE_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;

    res.json({
      success: true,
      message: 'Koneksi Cloudflare D1 diputuskan. Kembali menggunakan engine lokal SQLite.',
      engine: 'Cloudflare D1 SQLite Engine (Local)',
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// DIRECT SUPABASE BACKUP & MIGRATION ENGINE (ENHANCED)
// -------------------------------------------------------------
const KNOWN_SUPABASE_TABLES = [
  'profiles',
  'raw_materials',
  'packaging_materials',
  'products',
  'product_variants',
  'bulk_formulations',
  'warehouse_grn',
  'qc_inspection_reports',
  'deviations',
  'quality_complaints',
  'capa_actions',
  'stock_movements',
];

// Map of canonical D1 tables to potential Supabase table names/aliases
const TABLE_ALIASES: Record<string, string[]> = {
  warehouse_grn: [
    'warehouse_grn',
    'grn',
    'goods_receipt',
    'goods_received_note',
    'incoming_goods',
    'penerimaan_barang',
    'kedatangan_barang',
    'kedatangan',
    'warehouse_incoming',
    'warehouse_receipts',
  ],
  profiles: [
    'profiles',
    'user_profiles',
    'users',
    'employees',
    'karyawan',
    'auth_users',
    'profile',
    'accounts',
  ],
  raw_materials: [
    'raw_materials',
    'materials',
    'bahan_baku',
    'raw_material',
    'material_master',
    'items',
  ],
  packaging_materials: [
    'packaging_materials',
    'packaging',
    'bahan_kemas',
    'kemasan',
    'packaging_material',
  ],
  products: [
    'products',
    'finished_goods',
    'produk',
    'produk_jadi',
    'product',
  ],
  product_variants: [
    'product_variants',
    'variants',
    'sku',
    'varian_produk',
  ],
  bulk_formulations: [
    'bulk_formulations',
    'formulations',
    'formulas',
    'formula',
    'formula_ruahan',
    'recipes',
  ],
  qc_inspection_reports: [
    'qc_inspection_reports',
    'qc_inspections',
    'qc_reports',
    'qc_results',
    'inspections',
    'pemeriksaan_qc',
  ],
  deviations: [
    'deviations',
    'penyimpangan',
    'deviation_reports',
  ],
  quality_complaints: [
    'quality_complaints',
    'complaints',
    'keluhan',
  ],
  capa_actions: [
    'capa_actions',
    'capa',
    'corrective_preventive_actions',
  ],
  stock_movements: [
    'stock_movements',
    'stock',
    'inventory',
    'kartu_stok',
    'mutasi_stok',
    'stock_ledger',
  ],
};

// Build reverse lookup: supabase table alias -> canonical D1 table
const REVERSE_ALIAS_MAP: Record<string, string> = {};
for (const [canonical, aliases] of Object.entries(TABLE_ALIASES)) {
  for (const alias of aliases) {
    REVERSE_ALIAS_MAP[alias.toLowerCase()] = canonical;
  }
}

// Helper: Safely insert batch of normalized records into D1 with automatic schema extension
async function insertRecordsIntoD1Table(tableName: string, rows: any[]): Promise<number> {
  if (!rows || rows.length === 0) return 0;
  let inserted = 0;

  // 1. Get existing column set in D1 SQLite table to avoid "no such column" errors
  let existingColumns = new Set<string>();
  try {
    const colInfo = await executeD1Query(`PRAGMA table_info(${tableName})`);
    if (Array.isArray(colInfo.results)) {
      colInfo.results.forEach((c: any) => existingColumns.add(String(c.name).toLowerCase()));
    }
  } catch (pragmaErr) {
    // Table might be custom or dynamic
  }

  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const row = { ...rawRow };

    // Standardize & Guarantee Warehouse GRN fields
    if (tableName === 'warehouse_grn') {
      const candidateGrn =
        row.grn_number ||
        row.grnNumber ||
        row.no_grn ||
        row.grn_no ||
        row.nomor_grn ||
        row.grn ||
        row.incoming_number ||
        row.no_kedatangan ||
        row.penerimaan_no ||
        row.doc_no ||
        row.no_dokumen ||
        row.reference_no ||
        row.batch_number ||
        row.batchNo ||
        row.no_batch ||
        row.code;

      if (candidateGrn && String(candidateGrn).trim() !== '' && candidateGrn !== 'null' && candidateGrn !== 'undefined') {
        row.grn_number = String(candidateGrn).trim();
      } else {
        const yr = new Date().getFullYear();
        const mo = String(new Date().getMonth() + 1).padStart(2, '0');
        const suffix = row.id
          ? String(row.id).replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()
          : Math.random().toString(36).substring(2, 8).toUpperCase();
        row.grn_number = `GRN-${yr}${mo}-${suffix}`;
      }

      // Material fields
      if (row.materialType && !row.material_type) row.material_type = row.materialType;
      if (row.materialId && !row.material_id) row.material_id = row.materialId;
      if (row.materialCode && !row.material_code) row.material_code = row.materialCode;
      if (row.kode_material && !row.material_code) row.material_code = row.kode_material;
      if (row.kode_bahan && !row.material_code) row.material_code = row.kode_bahan;
      if (row.materialName && !row.material_name) row.material_name = row.materialName;
      if (row.nama_material && !row.material_name) row.material_name = row.nama_material;
      if (row.nama_bahan && !row.material_name) row.material_name = row.nama_bahan;

      if (!row.material_code || String(row.material_code).trim() === '' || row.material_code === 'null') {
        row.material_code = row.code || row.item_code || 'RM-UNKNOWN';
      }
      if (!row.material_name || String(row.material_name).trim() === '' || row.material_name === 'null') {
        row.material_name = row.name || row.item_name || row.material_code || 'Material Tanpa Nama';
      }

      // Warehouse receipt fields
      if (row.poNumber && !row.po_number) row.po_number = row.poNumber;
      if (row.purchase_order_number && !row.po_number) row.po_number = row.purchase_order_number;
      if (row.no_po && !row.po_number) row.po_number = row.no_po;
      if (row.batchNumber && !row.batch_number) row.batch_number = row.batchNumber;
      if (row.no_batch && !row.batch_number) row.batch_number = row.no_batch;
      if (row.receivedDate && !row.received_date) row.received_date = row.receivedDate;
      if (row.tgl_terima && !row.received_date) row.received_date = row.tgl_terima;
      if (row.tanggal_terima && !row.received_date) row.received_date = row.tanggal_terima;

      if (!row.received_date || String(row.received_date).trim() === '' || row.received_date === 'null') {
        row.received_date = row.date || (row.created_at ? String(row.created_at).substring(0, 10) : new Date().toISOString().substring(0, 10));
      }

      if (row.quantityReceived !== undefined && row.quantity_received === undefined) row.quantity_received = row.quantityReceived;
      if (row.qty && row.quantity_received === undefined) row.quantity_received = row.qty;
      if (row.quantity_received === undefined || row.quantity_received === null || isNaN(Number(row.quantity_received))) {
        row.quantity_received = Number(row.qty || row.quantity || 0);
      }

      if (row.currentQuantity !== undefined && row.current_quantity === undefined) row.current_quantity = row.currentQuantity;
      if (row.containerCount !== undefined && row.container_count === undefined) row.container_count = row.containerCount;
      if (row.containerType && !row.container_type) row.container_type = row.containerType;
      if (row.storageLocation && !row.storage_location) row.storage_location = row.storageLocation;
      if (row.lokasi && !row.storage_location) row.storage_location = row.lokasi;
      if (row.qcStatus && !row.qc_status) row.qc_status = row.qcStatus;
      if (row.status && !row.qc_status) row.qc_status = row.status;
      if (!row.qc_status || String(row.qc_status).trim() === '') row.qc_status = 'QUARANTINE';
      if (row.receivedBy && !row.received_by) row.received_by = row.receivedBy;
      if (!row.unit || String(row.unit).trim() === '' || row.unit === 'null') row.unit = row.satuan || 'kg';
      if (!row.material_type || String(row.material_type).trim() === '') {
        row.material_type = row.type || (row.material_code?.startsWith('PM-') ? 'packaging' : 'raw');
      }
    }

    // Standardize User Profile fields
    if (tableName === 'profiles') {
      if (row.full_name && !row.name) row.name = row.full_name;
      if (row.nama && !row.name) row.name = row.nama;
      if (row.nama_lengkap && !row.name) row.name = row.nama_lengkap;
      if (!row.name || String(row.name).trim() === '' || row.name === 'null') {
        row.name = row.email ? row.email.split('@')[0] : 'Karyawan';
      }
      if (row.departemen && !row.department) row.department = row.departemen;
      if (!row.department) row.department = 'rnd';
      if (row.jabatan && !row.position) row.position = row.jabatan;
      if (row.peran && !row.role) row.role = row.peran;
      if (!row.role) row.role = 'staff';
      if (!row.password) row.password = 'laras123';
      if (!row.nik || String(row.nik).trim() === '' || row.nik === 'null') {
        row.nik = row.employee_id || row.no_induk || (row.email ? row.email.split('@')[0] : `USR${Math.random().toString(36).substring(2, 7).toUpperCase()}`);
      }
    }

    // Standardize Raw Materials
    if (tableName === 'raw_materials') {
      if (!row.code || String(row.code).trim() === '' || row.code === 'null') {
        row.code = row.kode_material || row.kode_bahan || row.material_code || `RM-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      }
      if (!row.name || String(row.name).trim() === '' || row.name === 'null') {
        row.name = row.nama_material || row.nama_bahan || row.material_name || row.code;
      }
    }

    // Standardize Packaging Materials
    if (tableName === 'packaging_materials') {
      if (!row.code || String(row.code).trim() === '' || row.code === 'null') {
        row.code = row.kode_kemas || row.material_code || `PM-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      }
      if (!row.name || String(row.name).trim() === '' || row.name === 'null') {
        row.name = row.nama_kemas || row.material_name || row.code;
      }
    }

    // Standardize Products
    if (tableName === 'products') {
      if (!row.code || String(row.code).trim() === '' || row.code === 'null') {
        row.code = row.product_code || row.kode_produk || `PROD-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      }
      if (!row.name || String(row.name).trim() === '' || row.name === 'null') {
        row.name = row.product_name || row.nama_produk || row.code;
      }
      if (!row.product_code) row.product_code = row.code;
    }

    // Standardize Bulk Formulations
    if (tableName === 'bulk_formulations') {
      if (!row.formula_code || String(row.formula_code).trim() === '' || row.formula_code === 'null') {
        row.formula_code = row.code || row.kode_formula || `FORM-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      }
      if (!row.formula_name || String(row.formula_name).trim() === '' || row.formula_name === 'null') {
        row.formula_name = row.name || row.nama_formula || row.formula_code;
      }
    }

    // Standardize QC Reports
    if (tableName === 'qc_inspection_reports') {
      if (!row.report_number || String(row.report_number).trim() === '' || row.report_number === 'null') {
        row.report_number = row.no_laporan || row.report_no || `QC-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      }
    }

    // Standardize Deviations
    if (tableName === 'deviations') {
      if (!row.deviation_number || String(row.deviation_number).trim() === '' || row.deviation_number === 'null') {
        row.deviation_number = row.no_penyimpangan || `DEV-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      }
    }

    // Default ID if missing
    if (!row.id) {
      row.id = `${tableName}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    }

    // 2. Ensure all columns in this row exist in D1 SQLite table
    for (const key of Object.keys(row)) {
      const lowerKey = key.toLowerCase();
      if (!existingColumns.has(lowerKey)) {
        try {
          await executeD1Query(`ALTER TABLE ${tableName} ADD COLUMN "${key}" TEXT;`);
          existingColumns.add(lowerKey);
        } catch (addErr) {
          // column may already exist or cannot be added
        }
      }
    }

    if (tableName === 'warehouse_grn' && (!row.grn_number || String(row.grn_number).trim() === '' || row.grn_number === 'null')) {
      const yr = new Date().getFullYear();
      const mo = String(new Date().getMonth() + 1).padStart(2, '0');
      const suffix = row.id
        ? String(row.id).replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()
        : Math.random().toString(36).substring(2, 8).toUpperCase();
      row.grn_number = `GRN-${yr}${mo}-${suffix}`;
    }

    const keys = Object.keys(row).filter((k) => row[k] !== undefined && row[k] !== null);
    const placeholders = keys.map(() => '?').join(', ');
    const params = keys.map((k) => {
      const val = row[k];
      if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
        return JSON.stringify(val);
      }
      return val;
    });

    const conflictCol = tableName === 'profiles' ? 'nik' : tableName === 'warehouse_grn' ? 'grn_number' : (row.code ? 'code' : 'id');
    const updateSets = keys
      .filter((k) => k !== conflictCol)
      .map((k) => `"${k}" = excluded."${k}"`)
      .join(', ');

    const sql = `
      INSERT INTO ${tableName} (${keys.map((k) => `"${k}"`).join(', ')})
      VALUES (${placeholders})
      ON CONFLICT(${conflictCol}) DO UPDATE SET ${updateSets || `"${conflictCol}" = excluded."${conflictCol}"`}
    `;

    try {
      await executeD1Query(sql, params);
      inserted++;
    } catch (e: any) {
      // Fallback: try simple INSERT OR REPLACE INTO without ON CONFLICT clause
      try {
        const simpleSql = `INSERT OR REPLACE INTO ${tableName} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${placeholders})`;
        await executeD1Query(simpleSql, params);
        inserted++;
      } catch (e2: any) {
        console.warn(`[Migrate D1] Failed row in ${tableName}:`, e.message, e2.message);
      }
    }
  }

  return inserted;
}

// 1. Test connection & count records in remote Supabase (with OpenAPI schema discovery, alias search & RLS detection)
app.post('/api/supabase/test', async (req: Request, res: Response) => {
  const { supabaseUrl, supabaseKey } = req.body;
  if (!supabaseUrl || !supabaseKey) {
    return res.status(400).json({
      success: false,
      error: 'Supabase URL dan API Key wajib diisi.',
    });
  }

  const cleanUrl = String(supabaseUrl).trim().replace(/\/+$/, '');
  const cleanKey = String(supabaseKey).trim();
  const startTime = Date.now();

  // Inspect JWT to check if it's 'anon', 'service_role', or new key format
  let keyRole = 'unknown';
  try {
    const parts = cleanKey.split('.');
    if (parts.length >= 2) {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
      keyRole = payload.role || 'unknown';
    } else if (cleanKey.startsWith('sb_publishable_') || cleanKey.startsWith('anon_')) {
      keyRole = 'anon';
    } else if (cleanKey.startsWith('sb_secret_') || cleanKey.startsWith('service_role_')) {
      keyRole = 'service_role';
    }
  } catch (jwtErr) {
    // ignore
  }

  try {
    // 1. Try to fetch OpenAPI specification from PostgREST to discover all actual tables in their Supabase
    let openApiTables: string[] = [];
    try {
      const openApiRes = await fetch(`${cleanUrl}/rest/v1/`, {
        method: 'GET',
        headers: {
          apikey: cleanKey,
          Authorization: `Bearer ${cleanKey}`,
          Accept: 'application/openapi+json, application/json',
        },
      });

      if (openApiRes.ok) {
        const spec: any = await openApiRes.json();
        if (spec.paths) {
          openApiTables = Object.keys(spec.paths)
            .map((p) => p.replace(/^\//, ''))
            .filter((p) => p.length > 0 && !p.startsWith('rpc/'));
        } else if (spec.definitions) {
          openApiTables = Object.keys(spec.definitions);
        }
      }
    } catch (e) {
      // Continue with candidate tables
    }

    // 2. Check Supabase Auth Users directly (using Admin API)
    let authUsersCount = 0;
    let authUsersSupported = false;
    try {
      const authRes = await fetch(`${cleanUrl}/auth/v1/admin/users?per_page=1000`, {
        method: 'GET',
        headers: {
          apikey: cleanKey,
          Authorization: `Bearer ${cleanKey}`,
        },
      });
      if (authRes.ok) {
        const authData: any = await authRes.json();
        if (authData && Array.isArray(authData.users)) {
          authUsersCount = authData.users.length;
          authUsersSupported = true;
        }
      }
    } catch (authErr) {
      // Ignored if anon key doesn't have admin access
    }

    // 3. Compile tables to probe (Known canonicals + discovered + common Indonesian/English aliases)
    const candidateAliases = [
      'grn', 'goods_receipt', 'incoming_goods', 'kedatangan_barang', 'penerimaan_barang', 'kedatangan',
      'materials', 'bahan_baku', 'raw_material',
      'packaging', 'bahan_kemas', 'kemasan',
      'users', 'user_profiles', 'karyawan', 'employees',
      'formulas', 'formula',
      'produk', 'finished_goods',
      'mutasi_stok', 'inventory',
    ];

    const tablesToProbe = Array.from(new Set([...KNOWN_SUPABASE_TABLES, ...openApiTables, ...candidateAliases]));

    const tableCounts: Record<string, number> = {};
    const tableMapping: Record<string, string> = {}; // Supabase table -> Target D1 table
    let totalRecords = 0;
    const errors: Record<string, string> = {};
    const debugInfo: Record<string, any> = {};

    let isQuotaExceeded = false;
    let quotaErrorDetails = '';

    for (const tbl of tablesToProbe) {
      try {
        const fetchUrl = `${cleanUrl}/rest/v1/${tbl}?select=*&limit=1`;
        const cfRes = await fetch(fetchUrl, {
          method: 'GET',
          headers: {
            apikey: cleanKey,
            Authorization: `Bearer ${cleanKey}`,
            Prefer: 'count=exact',
            'Range-Unit': 'items',
          },
        });

        const status = cfRes.status;
        const contentRange = cfRes.headers.get('content-range') || cfRes.headers.get('Content-Range') || '';
        debugInfo[tbl] = { status, contentRange };

        if (status === 200 || status === 206) {
          let count = 0;
          const match = contentRange.match(/\/(\d+)/);

          if (match && match[1]) {
            count = parseInt(match[1], 10);
          } else {
            // Fallback: try fetching up to 100 rows to count
            try {
              const probeRes = await fetch(`${cleanUrl}/rest/v1/${tbl}?select=*&limit=100`, {
                method: 'GET',
                headers: {
                  apikey: cleanKey,
                  Authorization: `Bearer ${cleanKey}`,
                },
              });
              if (probeRes.ok) {
                const body: any = await probeRes.json();
                if (Array.isArray(body)) {
                  count = body.length;
                }
              }
            } catch (pErr) {}
          }

          tableCounts[tbl] = count;
          totalRecords += count;

          // Determine target D1 table
          const targetD1 = REVERSE_ALIAS_MAP[tbl.toLowerCase()] || (KNOWN_SUPABASE_TABLES.includes(tbl) ? tbl : tbl);
          tableMapping[tbl] = targetD1;
        } else if (status === 402) {
          isQuotaExceeded = true;
          try {
            const body402: any = await cfRes.json();
            quotaErrorDetails = body402?.message || 'exceed_egress_quota';
          } catch (e) {}
          tableCounts[tbl] = -3; // Restricted due to quota
          debugInfo[tbl].status = 'exceed_egress_quota';
        } else if (status === 404) {
          // Table doesn't exist in Supabase
          if (KNOWN_SUPABASE_TABLES.includes(tbl)) {
            tableCounts[tbl] = -1; // Not found
          }
          debugInfo[tbl].status = 'not_found';
        } else if (status === 401 || status === 403) {
          tableCounts[tbl] = -2; // Forbidden / RLS Blocked
          errors[tbl] = `Akses ditolak (${status}): Diblokir oleh RLS atau Key tidak memiliki izin.`;
          debugInfo[tbl].status = 'forbidden_rls';
        }
      } catch (tblErr: any) {
        errors[tbl] = tblErr.message;
        debugInfo[tbl] = { error: tblErr.message };
      }
    }

    // If Supabase Auth users were found, include them
    if (authUsersSupported && authUsersCount > 0) {
      tableCounts['auth.users'] = authUsersCount;
      tableMapping['auth.users'] = 'profiles';
      totalRecords += authUsersCount;
    }

    const latencyMs = Date.now() - startTime;
    const isAnonKey = keyRole === 'anon';
    const isRlsSuspected = (isAnonKey && totalRecords === 0) || (keyRole !== 'service_role' && totalRecords === 0);

    let warningMessage = undefined;
    if (isQuotaExceeded) {
      warningMessage =
        `⚠️ PROYEK DIBATASI OLEH SUPABASE (HTTP 402: EXCEED EGRESS QUOTA):\n` +
        `Supabase memblokir akses API publik untuk proyek ini karena penggunaan bandwidth transfer data (egress quota) telah melampaui batas kuota gratis.\n` +
        `Data Anda TIDAK hilang dan masih aman 100% di database PostgreSQL!\n` +
        `Cara Mengambil Data Tanpa Biaya:\n` +
        `1. Buka dashboard web Supabase (supabase.com) > buka proyek Anda > klik menu "SQL Editor".\n` +
        `2. Jalankan query: SELECT json_agg(t) FROM (SELECT * FROM warehouse_grn) t; (atau tabel profiles / master lainnya).\n` +
        `3. Salin hasil JSON tersebut, lalu tempelkan ke tab "Upload / Tempel SQL & JSON" di aplikasi ini. Data akan langsung terimpor ke Cloudflare D1 dalam hitungan detik!\n` +
        `Atau opsi lain: Buka Project Settings > Billing di dashboard Supabase untuk menaikkan spend cap agar API langsung aktif kembali.`;
    } else if (isRlsSuspected) {
      warningMessage =
        'PERHATIAN (RLS AKTIF): Anda terdeteksi menggunakan "anon key" (kunci publik) dan seluruh tabel mengembalikan 0 baris. Supabase mengaktifkan Row Level Security (RLS) secara otomatis yang menyembunyikan semua baris data untuk anon key. Mohon gunakan "service_role" (secret) key dari Dashboard Supabase > Project Settings > API > Project API keys > service_role (klik Reveal), atau nonaktifkan RLS sementara di SQL Editor.';
    } else if (totalRecords === 0) {
      const activeTables = Object.keys(tableCounts).filter((t) => tableCounts[t] >= 0);
      warningMessage = `Terhubung (kunci: ${keyRole}), namun tabel yang diperiksa mengembalikan 0 baris (${activeTables.join(', ') || 'tidak ada tabel'}). Pastikan nama tabel di Supabase Anda sesuai, atau gunakan tab "Upload / Tempel SQL / JSON" atau fitur "Uji Tabel Kustom" di bawah.`;
    }

    // Filter discoveredTables to only tables that actually exist (count >= 0)
    const existingDiscovered = Object.keys(tableCounts).filter((t) => tableCounts[t] > 0 || tableCounts[t] === 0);

    res.json({
      success: true,
      isQuotaExceeded,
      message: isQuotaExceeded
        ? 'Terhubung ke Supabase, namun API dibatasi oleh Supabase (HTTP 402: exceed_egress_quota).'
        : totalRecords > 0
        ? `Terhubung ke Supabase! Ditemukan total ${totalRecords} baris data.`
        : isRlsSuspected
        ? 'Terhubung ke Supabase, namun terdeteksi 0 baris data karena pembatasan RLS (Row Level Security).'
        : 'Terhubung ke Supabase, namun tidak ditemukan baris data di tabel yang diperiksa.',
      latencyMs,
      totalRecords,
      tableCounts,
      tableMapping,
      keyRole,
      warningMessage,
      discoveredTables: existingDiscovered,
      debugInfo,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: `Gagal menghubungi Supabase: ${err.message}`,
    });
  }
});

// 2. Inspect a specific custom table name in Supabase (with column names and sample row preview)
app.post('/api/supabase/inspect-table', async (req: Request, res: Response) => {
  const { supabaseUrl, supabaseKey, tableName } = req.body;
  if (!supabaseUrl || !supabaseKey || !tableName) {
    return res.status(400).json({ success: false, error: 'supabaseUrl, supabaseKey, dan tableName wajib diisi.' });
  }

  const cleanUrl = String(supabaseUrl).trim().replace(/\/+$/, '');
  const cleanKey = String(supabaseKey).trim();
  const cleanTable = String(tableName).trim();

  try {
    const fetchUrl = `${cleanUrl}/rest/v1/${cleanTable}?select=*&limit=5`;
    const resRemote = await fetch(fetchUrl, {
      method: 'GET',
      headers: {
        apikey: cleanKey,
        Authorization: `Bearer ${cleanKey}`,
        Prefer: 'count=exact',
        'Range-Unit': 'items',
      },
    });

    const status = resRemote.status;
    const contentRange = resRemote.headers.get('content-range') || resRemote.headers.get('Content-Range') || '';

    if (status === 402) {
      let bodyMsg = 'exceed_egress_quota';
      try {
        const body402 = await resRemote.json();
        bodyMsg = body402.message || bodyMsg;
      } catch (e) {}

      return res.json({
        success: false,
        status,
        isQuotaExceeded: true,
        message: `Proyek Supabase Anda sedang DIBATASI (HTTP 402: ${bodyMsg}). Kuota transfer data gratis telah melampaui batas paket. Data Anda di database tetap aman 100%. Salin data langsung via Supabase SQL Editor ke tab Upload/Tempel.`,
        count: 0,
      });
    }

    if (status === 404) {
      return res.json({
        success: false,
        status,
        message: `Tabel "${cleanTable}" tidak ditemukan di Supabase (HTTP 404). Periksa kembali ejaan nama tabel.`,
        count: 0,
      });
    }

    if (status === 401 || status === 403) {
      return res.json({
        success: false,
        status,
        message: `Akses ke tabel "${cleanTable}" ditolak (HTTP ${status}). RLS aktif atau API key tidak memiliki izin. Gunakan service_role key.`,
        count: 0,
      });
    }

    const rows: any = await resRemote.json();
    let count = 0;
    const match = contentRange.match(/\/(\d+)/);
    if (match && match[1]) {
      count = parseInt(match[1], 10);
    } else if (Array.isArray(rows)) {
      count = rows.length;
    }

    const columns = Array.isArray(rows) && rows.length > 0 ? Object.keys(rows[0]) : [];
    const targetD1Table = REVERSE_ALIAS_MAP[cleanTable.toLowerCase()] || cleanTable;

    res.json({
      success: true,
      status,
      tableName: cleanTable,
      count,
      columns,
      sampleRows: Array.isArray(rows) ? rows.slice(0, 3) : [],
      targetD1Table,
      message: count > 0
        ? `Tabel "${cleanTable}" ditemukan! Berisi ${count} baris data.`
        : `Tabel "${cleanTable}" terhubung tetapi berisi 0 baris (mungkin kosong atau dibatasi RLS).`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Direct migration: Fetch all records from Supabase and insert into D1
app.post('/api/supabase/migrate-all', async (req: Request, res: Response) => {
  const {
    supabaseUrl,
    supabaseKey,
    wipeExisting = false,
    tables = KNOWN_SUPABASE_TABLES,
    tableMapping: customMapping = {},
  } = req.body;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(400).json({
      success: false,
      error: 'Supabase URL dan API Key wajib diisi.',
    });
  }

  const cleanUrl = String(supabaseUrl).trim().replace(/\/+$/, '');
  const cleanKey = String(supabaseKey).trim();
  const summary: Record<string, { targetTable: string; fetched: number; inserted: number; status: string; error?: string }> = {};

  try {
    for (const sourceTable of tables) {
      // Determine canonical target D1 table
      const targetTable =
        customMapping[sourceTable] ||
        REVERSE_ALIAS_MAP[sourceTable.toLowerCase()] ||
        (KNOWN_SUPABASE_TABLES.includes(sourceTable) ? sourceTable : sourceTable);

      summary[sourceTable] = { targetTable, fetched: 0, inserted: 0, status: 'pending' };

      // Optional wipe existing data first (Clean Overwrite)
      if (wipeExisting) {
        try {
          await executeD1Query(`DELETE FROM ${targetTable}`);
        } catch (wipeErr: any) {
          console.warn(`[Migrate D1] Failed to clean ${targetTable}:`, wipeErr.message);
        }
      }

      let allRows: any[] = [];

      // SPECIAL CASE: Supabase Auth Users Migration
      if (sourceTable === 'auth.users') {
        try {
          const authRes = await fetch(`${cleanUrl}/auth/v1/admin/users?per_page=1000`, {
            method: 'GET',
            headers: {
              apikey: cleanKey,
              Authorization: `Bearer ${cleanKey}`,
            },
          });
          if (authRes.ok) {
            const authData: any = await authRes.json();
            if (authData && Array.isArray(authData.users)) {
              allRows = authData.users.map((u: any) => ({
                id: u.id,
                nik: u.user_metadata?.nik || u.email?.split('@')[0] || `USR${u.id.substring(0, 5).toUpperCase()}`,
                name: u.user_metadata?.full_name || u.user_metadata?.name || u.email?.split('@')[0] || 'User',
                email: u.email,
                department: u.user_metadata?.department || 'rnd',
                role: u.user_metadata?.role || 'staff',
                position: u.user_metadata?.position || '',
                password: u.user_metadata?.password || 'laras123',
                created_at: u.created_at,
              }));
            }
          }
        } catch (authErr: any) {
          summary[sourceTable].status = 'error';
          summary[sourceTable].error = authErr.message;
        }
      } else {
        // STANDARD TABLE: Fetch all rows from Supabase with pagination
        let offset = 0;
        const batchSize = 1000;
        let hasMore = true;

        while (hasMore) {
          try {
            const fetchUrl = `${cleanUrl}/rest/v1/${sourceTable}?select=*`;
            const cfRes = await fetch(fetchUrl, {
              method: 'GET',
              headers: {
                apikey: cleanKey,
                Authorization: `Bearer ${cleanKey}`,
                Range: `${offset}-${offset + batchSize - 1}`,
              },
            });

            if (!cfRes.ok) {
              summary[sourceTable].status = cfRes.status === 404 ? 'skipped_not_found' : 'error';
              summary[sourceTable].error = `HTTP ${cfRes.status}: ${cfRes.statusText}`;
              hasMore = false;
              break;
            }

            const rows: any = await cfRes.json();
            if (Array.isArray(rows) && rows.length > 0) {
              allRows = allRows.concat(rows);
              offset += rows.length;
              if (rows.length < batchSize) {
                hasMore = false;
              }
            } else {
              hasMore = false;
            }
          } catch (fetchErr: any) {
            summary[sourceTable].status = 'error';
            summary[sourceTable].error = fetchErr.message;
            hasMore = false;
            break;
          }
        }
      }

      summary[sourceTable].fetched = allRows.length;

      if (allRows.length > 0) {
        const insertedCount = await insertRecordsIntoD1Table(targetTable, allRows);
        summary[sourceTable].inserted = insertedCount;
        summary[sourceTable].status = 'success';
      } else if (summary[sourceTable].status === 'pending') {
        summary[sourceTable].status = 'empty';
      }
    }

    const totalInserted = Object.values(summary).reduce((acc, curr) => acc + curr.inserted, 0);

    res.json({
      success: true,
      message: `Migrasi selesai! Total ${totalInserted} baris data berhasil ditransfer ke database Cloudflare D1.`,
      totalInserted,
      summary,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: `Kegagalan selama proses migrasi: ${err.message}`,
      summary,
    });
  }
});

// 4. Import from exported JSON file
app.post('/api/supabase/import-json', async (req: Request, res: Response) => {
  const { tableName, rows, wipeExisting = false } = req.body;

  if (!tableName || !Array.isArray(rows)) {
    return res.status(400).json({
      success: false,
      error: 'Nama tabel dan array data rows wajib disertakan.',
    });
  }

  const targetTable = REVERSE_ALIAS_MAP[tableName.toLowerCase()] || tableName;

  try {
    if (wipeExisting) {
      await executeD1Query(`DELETE FROM ${targetTable}`);
    }

    const inserted = await insertRecordsIntoD1Table(targetTable, rows);
    res.json({
      success: true,
      message: `Berhasil mengimpor ${inserted} baris data ke tabel ${targetTable}.`,
      inserted,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Import from raw SQL dump (with smart PostgreSQL COPY block parser and SQLite compatibility)
app.post('/api/supabase/import-sql', async (req: Request, res: Response) => {
  const { sqlContent, wipeExisting = false } = req.body;
  if (!sqlContent || typeof sqlContent !== 'string') {
    return res.status(400).json({ success: false, error: 'SQL content string wajib diisi.' });
  }

  const trimmed = sqlContent.trim();

  // Auto-detect JSON pasted in SQL tab
  if (trimmed.startsWith('[') || (trimmed.startsWith('{') && trimmed.includes('"data"'))) {
    try {
      const parsed = JSON.parse(trimmed);
      const rows = Array.isArray(parsed) ? parsed : parsed.data || parsed.results || [];
      if (Array.isArray(rows) && rows.length > 0) {
        // Guess table from fields
        let detectedTable = 'warehouse_grn';
        if (rows[0].nik || rows[0].role) detectedTable = 'profiles';
        else if (rows[0].product_name || rows[0].bpom_notification_number) detectedTable = 'products';
        else if (rows[0].material_type === 'raw' || rows[0].cas_number) detectedTable = 'raw_materials';

        const inserted = await insertRecordsIntoD1Table(detectedTable, rows);
        return res.json({
          success: true,
          message: `Terdeteksi format JSON! Berhasil mengimpor ${inserted} baris data ke tabel ${detectedTable}.`,
          executed: inserted,
          errors: 0,
        });
      }
    } catch (jsonErr) {
      // Continue with SQL parsing
    }
  }

  try {
    let executed = 0;
    let ignored = 0;
    let errors = 0;
    const errorDetails: string[] = [];

    // 1. Parse PostgreSQL COPY ... FROM stdin blocks
    // Format: COPY [public.]<table_name> (col1, col2, ...) FROM stdin;\n<row1>\n<row2>\n\.
    const copyRegex = /COPY\s+(?:["']?public["']?\.)?["']?([a-zA-Z0-9_]+)["']?\s*\(([^)]+)\)\s+FROM\s+stdin;([\s\S]*?)(?:\\\.|\n\s*\n)/gi;
    let matchCopy: RegExpExecArray | null;

    while ((matchCopy = copyRegex.exec(sqlContent)) !== null) {
      const rawTable = matchCopy[1].trim();
      const rawCols = matchCopy[2].split(',').map((c) => c.trim().replace(/["']/g, ''));
      const dataBlock = matchCopy[3];

      const targetTable = REVERSE_ALIAS_MAP[rawTable.toLowerCase()] || rawTable;
      const lines = dataBlock.split('\n').map((l) => l.trim()).filter((l) => l.length > 0 && l !== '\\.');

      const parsedRows: any[] = [];
      for (const line of lines) {
        const values = line.split('\t');
        const rowObj: Record<string, any> = {};
        rawCols.forEach((col, idx) => {
          let val = values[idx];
          if (val === undefined || val === '\\N') {
            rowObj[col] = null;
          } else {
            // Unescape common pg escapes
            rowObj[col] = val.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\\\/g, '\\');
          }
        });
        parsedRows.push(rowObj);
      }

      if (parsedRows.length > 0) {
        try {
          const inserted = await insertRecordsIntoD1Table(targetTable, parsedRows);
          executed += inserted;
        } catch (copyErr: any) {
          errors++;
          errorDetails.push(`[Gagal COPY ${targetTable}]: ${copyErr.message}`);
        }
      }
    }

    // 2. Remove the COPY blocks from the SQL string so they don't break statement splitting
    let cleanedSql = sqlContent.replace(copyRegex, '');

    // Clean schema prefixes and double quotes
    cleanedSql = cleanedSql
      .replace(/["']?public["']?\./gi, '')
      .replace(/::[a-zA-Z0-9_]+/g, ''); // strip ::uuid, ::text, etc.

    // Directives to safely ignore (PostgreSQL-specific)
    const pgIgnoredPatterns = [
      /^SET\s+/i,
      /^SELECT\s+pg_catalog\./i,
      /^CREATE\s+EXTENSION/i,
      /^ALTER\s+TABLE\s+.*?\s+OWNER\s+TO/i,
      /^ALTER\s+SEQUENCE/i,
      /^CREATE\s+SEQUENCE/i,
      /^GRANT\s+/i,
      /^REVOKE\s+/i,
      /^COMMENT\s+ON/i,
      /^CREATE\s+POLICY/i,
      /^ALTER\s+TABLE\s+.*?\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i,
      /^BEGIN/i,
      /^COMMIT/i,
    ];

    // Split statements safely by semicolon
    const rawStatements = cleanedSql
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('--') && !s.startsWith('/*'));

    for (const rawStmt of rawStatements) {
      const isIgnored = pgIgnoredPatterns.some((pat) => pat.test(rawStmt));
      if (isIgnored) {
        ignored++;
        continue;
      }

      // Convert common PostgreSQL constructs to SQLite
      let stmt = rawStmt
        .replace(/DEFAULT\s+gen_random_uuid\(\)/gi, "DEFAULT (lower(hex(randomblob(16))))")
        .replace(/DEFAULT\s+uuid_generate_v4\(\)/gi, "DEFAULT (lower(hex(randomblob(16))))")
        .replace(/DEFAULT\s+now\(\)/gi, "DEFAULT (datetime('now'))")
        .replace(/timestamp\s+with\s+time\s+zone/gi, 'TEXT')
        .replace(/timestamptz/gi, 'TEXT')
        .replace(/uuid/gi, 'TEXT');

      try {
        await executeD1Query(stmt);
        executed++;
      } catch (e: any) {
        // If it's an INSERT into a known alias, rewrite table name and retry
        let retried = false;
        for (const [alias, canonical] of Object.entries(REVERSE_ALIAS_MAP)) {
          if (stmt.toLowerCase().includes(`insert into ${alias}`)) {
            try {
              const rewritten = stmt.replace(new RegExp(`insert into ${alias}`, 'i'), `INSERT INTO ${canonical}`);
              await executeD1Query(rewritten);
              executed++;
              retried = true;
              break;
            } catch (rErr) {}
          }
        }

        if (!retried) {
          errors++;
          const snippet = stmt.replace(/\s+/g, ' ').substring(0, 90);
          errorDetails.push(`[${e.message}]: "${snippet}..."`);
        }
      }
    }

    const message = executed > 0
      ? `Eksekusi SQL/COPY selesai: ${executed} perintah/baris data berhasil diimpor (${ignored} konfigurasi Postgres dilewati, ${errors} error).`
      : `Tidak ada data yang berhasil dieksekusi (${errors} error, ${ignored} konfigurasi Postgres dilewati). Silakan gunakan tab Koneksi Langsung atau periksa error di bawah.`;

    res.json({
      success: executed > 0 || (errors === 0 && ignored > 0),
      message,
      executed,
      ignored,
      errors,
      errorDetails: errorDetails.slice(0, 10),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Health Check
app.get('/api/health', async (req: Request, res: Response) => {
  try {
    const row = await executeD1Query("SELECT datetime('now') as now");
    res.json({
      status: 'ok',
      engine: isRemoteCloudflareConfigured() ? 'Cloudflare D1 Cloud Network' : 'Cloudflare D1 SQLite Engine',
      serverTime: row.results[0]?.now,
      persistentStorage: true,
      localStorageUsed: false,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Universal D1 SQL Execution Endpoint with Query Cache
app.post('/api/d1/query', async (req: Request, res: Response) => {
  try {
    const { sql, params = [], bypassCache = false, forceFresh = false } = req.body;
    if (!sql || typeof sql !== 'string') {
      return res.status(400).json({ error: 'SQL query string is required' });
    }
    const result = await executeD1Query(sql, params, bypassCache || forceFresh);
    res.json({
      success: true,
      results: result.results,
      meta: {
        changes: result.changes,
        last_row_id: result.lastInsertRowid,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Batch Transaction Execution (Table-scoped cache invalidation per statement)
app.post('/api/d1/batch', async (req: Request, res: Response) => {
  try {
    const { statements } = req.body;
    if (!Array.isArray(statements)) {
      return res.status(400).json({ error: 'Array of statements is required' });
    }
    const batchResults = [];
    for (const stmt of statements) {
      const resStmt = await executeD1Query(stmt.sql, stmt.params || [], true);
      batchResults.push(resStmt);
    }
    res.json({ success: true, results: batchResults });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Optimized Aggregate Dashboard Counts (reads O(1) table_row_counts when available)
app.get('/api/dashboard/counts', async (_req: Request, res: Response) => {
  try {
    try {
      const fastRes = await executeD1Query('SELECT table_name, total_rows FROM table_row_counts');
      if (fastRes.results && fastRes.results.length >= 6) {
        const map = new Map<string, number>();
        for (const r of fastRes.results) {
          map.set(String(r.table_name), Number(r.total_rows ?? 0));
        }
        return res.json({
          success: true,
          counts: {
            rawMaterialsCount: map.get('raw_materials') ?? 0,
            packagingCount: map.get('packaging_materials') ?? 0,
            productsCount: map.get('products') ?? 0,
            formulasCount: map.get('bulk_formulations') ?? 0,
            grnCount: map.get('warehouse_grn') ?? 0,
            qcCount: map.get('qc_inspection_reports') ?? 0,
            stockMovementsCount: map.get('stock_movements') ?? 0,
          },
        });
      }
    } catch {
      // Fallback if table_row_counts not yet initialized
    }

    const statsSql = `
      SELECT
        (SELECT COUNT(*) FROM raw_materials) as rawMaterialsCount,
        (SELECT COUNT(*) FROM packaging_materials) as packagingCount,
        (SELECT COUNT(*) FROM products) as productsCount,
        (SELECT COUNT(*) FROM bulk_formulations) as formulasCount,
        (SELECT COUNT(*) FROM warehouse_grn WHERE grn_number != 'SYSTEM-STOCK-LEDGER') as grnCount,
        (SELECT COUNT(*) FROM qc_inspection_reports) as qcCount,
        (SELECT COUNT(*) FROM stock_movements) as stockMovementsCount
    `;
    const resStats = await executeD1Query(statsSql);
    res.json({ success: true, counts: resStats.results[0] || {} });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Optimized Lightweight Notification Summary (ZERO master catalog reads)
app.get('/api/notifications/summary', async (_req: Request, res: Response) => {
  try {
    const [
      activeQcRes,
      grnAggRes,
      shelveRes,
      formulaAggRes,
      complaintsRes,
      capaRes,
      deviationsRes,
    ] = await Promise.all([
      executeD1Query(
        `SELECT id, grn_id, grn_number, lot_internal_number, material_name, status, revert_reason, reverted_at, updated_at
         FROM qc_inspection_reports
         WHERE status IN ('QUARANTINE', 'QUALITY_CONTROL_PROCESS', 'AWAITING_QM_AUTHORIZATION')
         ORDER BY created_at DESC LIMIT 200`
      ).catch(() => ({ results: [] })),
      executeD1Query(
        `SELECT
           SUM(CASE WHEN qc_status = 'QUARANTINE' THEN 1 ELSE 0 END) as quarantineCount,
           SUM(CASE WHEN qc_status = 'QUALITY_CONTROL_PROCESS' THEN 1 ELSE 0 END) as underTestingCount,
           SUM(CASE WHEN qc_status = 'AWAITING_QM_AUTHORIZATION' THEN 1 ELSE 0 END) as awaitingAuthCount,
           SUM(CASE WHEN qc_status IN ('REVERTED_TO_WAREHOUSE', 'DIKEMBALIKAN KE GUDANG') THEN 1 ELSE 0 END) as revertedCount,
           SUM(CASE WHEN qc_status = 'REJECTED' THEN 1 ELSE 0 END) as rejectedCount,
           SUM(CASE WHEN qc_status IN ('RELEASED', 'PASSED', 'RELEASE_DEVIATION', 'PASSED_WITH_DEVIATION') THEN 1 ELSE 0 END) as releasedCount
         FROM warehouse_grn
         WHERE grn_number != 'SYSTEM-STOCK-LEDGER'`
      ).catch(() => ({ results: [{}] })),
      executeD1Query(
        `SELECT COUNT(*) as count
         FROM warehouse_grn
         WHERE grn_number != 'SYSTEM-STOCK-LEDGER'
           AND qc_status IN ('RELEASED', 'PASSED', 'RELEASE_DEVIATION', 'PASSED_WITH_DEVIATION')
           AND storage_location LIKE '%Karantina%'`
      ).catch(() => ({ results: [{ count: 0 }] })),
      executeD1Query(
        `SELECT
           SUM(CASE WHEN status = 'ACTIVE' OR status IS NULL THEN 1 ELSE 0 END) as activeCount,
           SUM(CASE WHEN status IN ('DRAFT', 'IN_DEVELOPMENT') THEN 1 ELSE 0 END) as draftCount
         FROM bulk_formulations`
      ).catch(() => ({ results: [{}] })),
      executeD1Query(
        `SELECT id, complaint_number, product_name, batch_number, severity, source_type, status, sla_due_at, reporter_name, customer_company, investigation_json, created_at, updated_at
         FROM quality_complaints
         WHERE status NOT IN ('CLOSED', 'REJECTED')
         ORDER BY created_at DESC LIMIT 200`
      ).catch(() => ({ results: [] })),
      executeD1Query(
        `SELECT id, capa_number, title, department, assignee_name, due_date, status, rejection_reason, completed_at, created_at, updated_at
         FROM capa_actions
         WHERE status != 'VERIFIED'
         ORDER BY due_date ASC LIMIT 200`
      ).catch(() => ({ results: [] })),
      executeD1Query(
        `SELECT id, deviation_number, title, severity, status, initiator_name, schema_version, workflow_json, created_at, updated_at
         FROM deviations
         WHERE status != 'CLOSED'
         ORDER BY created_at DESC LIMIT 200`
      ).catch(() => ({ results: [] })),
    ]);

    const grnAgg = grnAggRes.results?.[0] || {};
    const formulaAgg = formulaAggRes.results?.[0] || {};

    res.json({
      success: true,
      activeQcReports: activeQcRes.results || [],
      grnCounts: {
        quarantine: Number(grnAgg.quarantineCount || 0),
        underTesting: Number(grnAgg.underTestingCount || 0),
        awaitingAuth: Number(grnAgg.awaitingAuthCount || 0),
        reverted: Number(grnAgg.revertedCount || 0),
        rejected: Number(grnAgg.rejectedCount || 0),
        released: Number(grnAgg.releasedCount || 0),
        shelvingNeeded: Number(shelveRes.results?.[0]?.count || 0),
      },
      formulaCounts: {
        active: Number(formulaAgg.activeCount || 0),
        draft: Number(formulaAgg.draftCount || 0),
      },
      activeComplaints: complaintsRes.results || [],
      activeCapas: capaRes.results || [],
      activeDeviations: deviationsRes.results || [],
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Targeted QC Spec & Material Name Resolution (avoids scanning full 5000+ material tables)
app.post('/api/materials/qc-specs', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const normalizeUnique = (arr: any): string[] => {
      if (!Array.isArray(arr)) return [];
      const byLower = new Map<string, string>();
      for (const raw of arr) {
        const clean = String(raw || '').trim();
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (!byLower.has(lower)) byLower.set(lower, clean);
      }
      return Array.from(byLower.values()).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    };

    const rawCodes = normalizeUnique(body.rawCodes);
    const rawNames = normalizeUnique(body.rawNames);
    const packagingCodes = normalizeUnique(body.packagingCodes);
    const packagingNames = normalizeUnique(body.packagingNames);
    const bypassCache = Boolean(body.bypassCache);

    const queryByFieldChunks = async (table: 'raw_materials' | 'packaging_materials', col: 'code' | 'name', values: string[]) => {
      const rows: any[] = [];
      const CHUNK = 30;
      for (let i = 0; i < values.length; i += CHUNK) {
        const slice = values.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '?').join(', ');
        const { results } = await executeD1Query(
          `SELECT id, code, name, qc_parameters, qc_parameters_json FROM ${table} WHERE ${col} COLLATE NOCASE IN (${placeholders})`,
          slice,
          bypassCache
        );
        if (Array.isArray(results)) rows.push(...results);
      }
      return rows;
    };

    const parseParams = (row: any) => {
      const hasPrimaryValue =
        row?.qc_parameters !== null &&
        row?.qc_parameters !== undefined &&
        String(row.qc_parameters).trim() !== '';
      const candidates = hasPrimaryValue ? [row.qc_parameters] : [row?.qc_parameters_json];
      for (const rawVal of candidates) {
        if (Array.isArray(rawVal)) return rawVal;
        if (typeof rawVal === 'string' && rawVal.trim()) {
          try {
            const parsed = JSON.parse(rawVal);
            if (Array.isArray(parsed)) return parsed;
          } catch {}
        }
      }
      return [];
    };

    const dedupeMap = (rows: any[]) => {
      const byId = new Map<string, any>();
      for (const r of rows) {
        const key = String(r.id || r.code || r.name);
        if (!byId.has(key)) {
          byId.set(key, {
            id: r.id,
            code: r.code,
            name: r.name,
            qcParameters: parseParams(r),
          });
        }
      }
      return Array.from(byId.values());
    };

    const [rawByCode, rawByName, packByCode, packByName] = await Promise.all([
      rawCodes.length ? queryByFieldChunks('raw_materials', 'code', rawCodes) : Promise.resolve([]),
      rawNames.length ? queryByFieldChunks('raw_materials', 'name', rawNames) : Promise.resolve([]),
      packagingCodes.length ? queryByFieldChunks('packaging_materials', 'code', packagingCodes) : Promise.resolve([]),
      packagingNames.length ? queryByFieldChunks('packaging_materials', 'name', packagingNames) : Promise.resolve([]),
    ]);

    res.json({
      success: true,
      raw: dedupeMap([...rawByCode, ...rawByName]),
      packaging: dedupeMap([...packByCode, ...packByName]),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

let lastRevertReconcileAt = 0;
let cachedUnmatchedReverted: any[] = [];
let hasRunNotesPayloadHeal = false;
const REVERT_RECONCILE_TTL_MS = 60000;

async function reconcileRevertedQcToGrn(force = false): Promise<any[]> {
  if (!force && lastRevertReconcileAt > 0 && Date.now() - lastRevertReconcileAt < REVERT_RECONCILE_TTL_MS) {
    return cachedUnmatchedReverted;
  }

  try {
    // Uses idx_qc_reports_status_created — reads only rows with status = REVERTED_TO_WAREHOUSE
    const { results: qcRevertedRows } = await executeD1Query(
      `SELECT id, grn_id, grn_number, lot_internal_number, material_code, material_name, material_type,
              batch_number, quantity_received, unit, container_count, container_type, manufacturer, distributor,
              received_date, expiry_date, retest_date, storage_conditions, revert_reason, reverted_by, reverted_at,
              sampled_containers, sampled_by, sampling_date_time, actual_sample_size, actual_sample_unit, created_at
       FROM qc_inspection_reports
       WHERE status IN ('REVERTED_TO_WAREHOUSE', 'reverted_to_warehouse')`,
      []
    );

    if (!hasRunNotesPayloadHeal || force) {
      hasRunNotesPayloadHeal = true;
      await executeD1Query(
        `UPDATE warehouse_grn
         SET qc_status = 'REVERTED_TO_WAREHOUSE', updated_at = datetime('now')
         WHERE qc_status != 'REVERTED_TO_WAREHOUSE'
           AND notes LIKE '%"status":"REVERTED_TO_WAREHOUSE"%'`,
        []
      ).catch(() => {});
    }

    const reps = qcRevertedRows || [];
    if (reps.length === 0) {
      cachedUnmatchedReverted = [];
      lastRevertReconcileAt = Date.now();
      return [];
    }

    // Batch-collect all candidate identifiers to resolve against warehouse_grn in 1 query (avoids N+1 scans)
    const idCandidates = new Set<string>();
    const grnCandidates = new Set<string>();
    const lotCandidates = new Set<string>();

    for (const rep of reps) {
      const repId = String(rep.id || '').trim();
      const cleanId = repId.startsWith('qc-rep-') ? repId.replace(/^qc-rep-/, '') : repId;
      const grnId = String(rep.grn_id || '').trim();
      const grnNum = String(rep.grn_number || '').trim();
      const lotNo = String(rep.lot_internal_number || '').trim();
      if (repId) idCandidates.add(repId);
      if (cleanId) idCandidates.add(cleanId);
      if (grnId) idCandidates.add(grnId);
      if (grnNum) grnCandidates.add(grnNum);
      if (lotNo) lotCandidates.add(lotNo);
    }

    const whereParts: string[] = [];
    const bindParams: any[] = [];
    if (idCandidates.size > 0) {
      const arr = Array.from(idCandidates);
      whereParts.push(`id IN (${arr.map(() => '?').join(',')})`);
      bindParams.push(...arr);
    }
    if (grnCandidates.size > 0) {
      const arr = Array.from(grnCandidates);
      whereParts.push(`grn_number IN (${arr.map(() => '?').join(',')})`);
      bindParams.push(...arr);
    }
    if (lotCandidates.size > 0) {
      const arr = Array.from(lotCandidates);
      whereParts.push(`internal_lot_number IN (${arr.map(() => '?').join(',')})`);
      bindParams.push(...arr);
    }

    let matchedList: any[] = [];
    if (whereParts.length > 0) {
      const { results: grnRows } = await executeD1Query(
        `SELECT id, grn_number, internal_lot_number, qc_status
         FROM warehouse_grn
         WHERE ${whereParts.join(' OR ')}`,
        bindParams
      );
      matchedList = grnRows || [];
    }

    const unmatched: any[] = [];
    for (const rep of reps) {
      const repId = String(rep.id || '');
      const cleanId = repId.startsWith('qc-rep-') ? repId.replace(/^qc-rep-/, '') : repId;
      const grnId = String(rep.grn_id || cleanId || '');
      const grnNumber = String(rep.grn_number || '');
      const lotNo = String(rep.lot_internal_number || '');

      const matchedGrn = matchedList.find(
        (g) =>
          (grnId && g.id === grnId) ||
          (cleanId && g.id === cleanId) ||
          (repId && g.id === repId) ||
          (grnNumber && g.grn_number === grnNumber) ||
          (lotNo && g.internal_lot_number === lotNo)
      );

      if (!matchedGrn) {
        unmatched.push({
          id: rep.grn_id || rep.id,
          grn_number: rep.grn_number || rep.lot_internal_number || rep.id,
          material_type: rep.material_type || 'raw',
          material_code: rep.material_code || '',
          material_name: rep.material_name || '',
          manufacturer: rep.manufacturer || '-',
          distributor: rep.distributor || '-',
          delivery_note_number: '-',
          purchase_order_number: '-',
          supplier_batch_number: rep.batch_number || '-',
          batch_number: rep.batch_number || '-',
          internal_lot_number: rep.lot_internal_number || null,
          received_date: rep.received_date || '',
          expiration_date: rep.expiry_date || null,
          quantity_received: Number(rep.quantity_received || 0),
          unit: rep.unit || 'kg',
          container_count: Number(rep.container_count || 1),
          container_type: rep.container_type || 'Drum / Zak',
          qc_status: 'REVERTED_TO_WAREHOUSE',
          qc_report_status: 'REVERTED_TO_WAREHOUSE',
          revert_reason: rep.revert_reason || null,
          reverted_by: rep.reverted_by || null,
          reverted_at: rep.reverted_at || null,
          notes: '',
          created_at: rep.created_at || rep.reverted_at || new Date().toISOString(),
        });
      } else {
        const grnStatus = String(matchedGrn.qc_status || '').toUpperCase();
        if (grnStatus !== 'REVERTED_TO_WAREHOUSE' && grnStatus !== 'DIKEMBALIKAN KE GUDANG') {
          await executeD1Query(
            `UPDATE warehouse_grn
             SET qc_status = 'REVERTED_TO_WAREHOUSE',
                 revert_reason = COALESCE(NULLIF(revert_reason, ''), ?),
                 reverted_by = COALESCE(NULLIF(reverted_by, ''), ?),
                 reverted_at = COALESCE(NULLIF(reverted_at, ''), ?),
                 updated_at = datetime('now')
             WHERE id = ?`,
            [rep.revert_reason || null, rep.reverted_by || null, rep.reverted_at || null, matchedGrn.id]
          ).catch(() => {});
        }
      }
    }

    cachedUnmatchedReverted = unmatched;
    lastRevertReconcileAt = Date.now();
    return unmatched;
  } catch (err) {
    console.warn('[reconcileRevertedQcToGrn] Warning:', err);
    return cachedUnmatchedReverted;
  }
}

const PKG_MATERIAL_TYPE_SQL =
  "(LOWER(TRIM(COALESCE(material_type, ''))) IN ('packaging', 'pm', 'bk', 'bahan kemas', 'packaging_material') OR LOWER(COALESCE(material_type, '')) LIKE '%kemas%' OR LOWER(COALESCE(material_type, '')) LIKE '%pack%')";

// WAREHOUSE GRN AGGREGATE STATS (Zero row payload, single SQL GROUP BY + cached QC revert sync)
app.get('/api/grn/stats', async (_req: Request, res: Response) => {
  try {
    const unmatchedReverted = await reconcileRevertedQcToGrn(false);

    const { results } = await executeD1Query(
      `SELECT material_type, qc_status, COUNT(*) as cnt
       FROM warehouse_grn
       WHERE grn_number != 'SYSTEM-STOCK-LEDGER'
       GROUP BY material_type, qc_status`,
      []
    );

    const RELEASED_STATUSES = new Set(['PASSED', 'RELEASED', 'PASSED_WITH_DEVIATION', 'RELEASE_DEVIATION']);
    let totalIncoming = 0;
    let inQuarantine = 0;
    let underTesting = 0;
    let awaitingAuth = 0;
    let passedQC = 0;
    let rejected = 0;
    let revertedToWarehouse = 0;
    let rawCount = 0;
    let packagingCount = 0;
    let rawUnreleased = 0;
    let rawReleased = 0;
    let packagingUnreleased = 0;
    let packagingReleased = 0;

    for (const row of results || []) {
      const cnt = Number(row.cnt || 0);
      const normType = String(row.material_type || '').toLowerCase().trim();
      const isPkg =
        normType === 'packaging' ||
        normType === 'pm' ||
        normType === 'bk' ||
        normType === 'bahan kemas' ||
        normType === 'packaging_material' ||
        normType.includes('kemas') ||
        normType.includes('pack');
      const status = String(row.qc_status || '').trim().toUpperCase();

      totalIncoming += cnt;
      if (isPkg) packagingCount += cnt;
      else rawCount += cnt;

      if (status === 'QUARANTINE') inQuarantine += cnt;
      else if (status === 'QUALITY_CONTROL_PROCESS') underTesting += cnt;
      else if (status === 'AWAITING_QM_AUTHORIZATION') awaitingAuth += cnt;
      else if (status === 'REJECTED') rejected += cnt;
      else if (status === 'REVERTED_TO_WAREHOUSE' || status === 'DIKEMBALIKAN KE GUDANG') revertedToWarehouse += cnt;

      const isReleased = RELEASED_STATUSES.has(status);
      if (isReleased) {
        passedQC += cnt;
        if (isPkg) packagingReleased += cnt;
        else rawReleased += cnt;
      } else {
        if (isPkg) packagingUnreleased += cnt;
        else rawUnreleased += cnt;
      }
    }

    if (unmatchedReverted.length > 0) {
      revertedToWarehouse += unmatchedReverted.length;
    }

    res.json({
      success: true,
      stats: {
        totalIncoming,
        inQuarantine,
        underTesting,
        awaitingAuth,
        passedQC,
        rejected,
        rejectedQC: rejected,
        revertedToWarehouse,
        rawMaterialsCount: rawCount,
        packagingCount,
      },
      counts: {
        rawCount,
        packagingCount,
        revertedCount: revertedToWarehouse,
        raw: { unreleasedCount: rawUnreleased, releasedCount: rawReleased },
        packaging: { unreleasedCount: packagingUnreleased, releasedCount: packagingReleased },
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// WAREHOUSE GRN ENDPOINTS
app.get('/api/grn', async (req: Request, res: Response) => {
  try {
    const { page = '1', pageSize = '50', materialType, status, search, id, releaseGroup } = req.query;

    if (id) {
      const { results } = await executeD1Query(
        'SELECT * FROM warehouse_grn WHERE id = ? OR grn_number = ? LIMIT 1',
        [id, id]
      );
      if (!results.length) return res.status(404).json({ error: 'GRN not found' });
      return res.json({ data: results[0] });
    }

    const unmatchedReverted =
      status === 'REVERTED_TO_WAREHOUSE' || releaseGroup === 'unreleased' || status === 'ALL' || !status
        ? await reconcileRevertedQcToGrn(false)
        : [];

    const p = parseInt(page as string, 10);
    const ps = parseInt(pageSize as string, 10);
    const where: string[] = ["grn_number != 'SYSTEM-STOCK-LEDGER'"];
    const params: any[] = [];

    if (materialType && materialType !== 'all') {
      const normMt = String(materialType).trim().toLowerCase();
      if (normMt === 'packaging' || normMt === 'pm' || normMt === 'bk' || normMt.includes('kemas') || normMt.includes('pack')) {
        where.push(PKG_MATERIAL_TYPE_SQL);
      } else {
        where.push(`NOT ${PKG_MATERIAL_TYPE_SQL}`);
      }
    }
    if (status && status !== 'ALL') {
      if (status === 'PASSED' || status === 'RELEASED') {
        where.push("qc_status IN ('PASSED', 'RELEASED', 'PASSED_WITH_DEVIATION', 'RELEASE_DEVIATION')");
      } else if (status === 'REVERTED_TO_WAREHOUSE') {
        where.push("qc_status IN ('REVERTED_TO_WAREHOUSE', 'DIKEMBALIKAN KE GUDANG')");
      } else if (status === 'QUARANTINE') {
        where.push("qc_status = 'QUARANTINE'");
      } else {
        where.push('qc_status = ?');
        params.push(status);
      }
    } else if (releaseGroup && releaseGroup !== 'all') {
      if (releaseGroup === 'unreleased') {
        where.push("qc_status NOT IN ('PASSED', 'RELEASED', 'PASSED_WITH_DEVIATION', 'RELEASE_DEVIATION')");
      } else if (releaseGroup === 'released') {
        where.push("qc_status IN ('PASSED', 'RELEASED', 'PASSED_WITH_DEVIATION', 'RELEASE_DEVIATION')");
      }
    }
    if (search) {
      where.push('(LOWER(grn_number) LIKE ? OR LOWER(material_code) LIKE ? OR LOWER(material_name) LIKE ? OR LOWER(distributor) LIKE ? OR LOWER(manufacturer) LIKE ? OR LOWER(batch_number) LIKE ? OR LOWER(supplier_batch_number) LIKE ? OR LOWER(internal_lot_number) LIKE ?)');
      const s = `%${(search as string).trim().toLowerCase()}%`;
      params.push(s, s, s, s, s, s, s, s);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await executeD1Query(`SELECT COUNT(*) as count FROM warehouse_grn ${whereSql}`, params);
    let totalItems = Number(countRes.results[0]?.count || 0);
    const offset = (p - 1) * ps;
    const summaryColumns = [
      'id',
      'grn_number',
      'material_type',
      'material_code',
      'material_name',
      'manufacturer',
      'distributor',
      'delivery_note_number',
      'purchase_order_number',
      'supplier_batch_number',
      'batch_number',
      'internal_lot_number',
      'received_date',
      'expiration_date',
      'quantity_received',
      'unit',
      'container_count',
      'container_type',
      'qc_status',
      'coa_attachment',
      'coa_drive_file_id',
      'coa_drive_view_link',
      'revert_reason',
      'reverted_by',
      'reverted_at',
      'notes',
      'created_at',
    ].join(', ');

    const dataRes = await executeD1Query(
      `SELECT ${summaryColumns} FROM warehouse_grn ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, ps, offset]
    );

    let records = dataRes.results || [];

    // Include any standalone REVERTED_TO_WAREHOUSE reports from qc_inspection_reports that lack a warehouse_grn row
    if (status === 'REVERTED_TO_WAREHOUSE' && unmatchedReverted.length > 0) {
      const sQuery = search ? String(search).trim().toLowerCase() : '';
      const filteredUnmatched = unmatchedReverted.filter((u) => {
        if (materialType && materialType !== 'all') {
          const mt = String(u.material_type || '').toLowerCase();
          const uIsPkg = mt === 'packaging' || mt === 'pm' || mt === 'bk' || mt.includes('kemas') || mt.includes('pack');
          const reqIsPkg = String(materialType).toLowerCase() === 'packaging';
          if (reqIsPkg !== uIsPkg) return false;
        }
        if (sQuery) {
          return (
            String(u.grn_number || '').toLowerCase().includes(sQuery) ||
            String(u.material_code || '').toLowerCase().includes(sQuery) ||
            String(u.material_name || '').toLowerCase().includes(sQuery) ||
            String(u.batch_number || '').toLowerCase().includes(sQuery)
          );
        }
        return true;
      });
      totalItems += filteredUnmatched.length;
      if (records.length < ps) {
        const remainingSlots = ps - records.length;
        const extraOffset = Math.max(0, offset - (totalItems - filteredUnmatched.length));
        records = [...records, ...filteredUnmatched.slice(extraOffset, extraOffset + remainingSlots)];
      }
    }

    const totalPages = Math.ceil(totalItems / ps) || 1;

    res.json({
      records,
      totalItems,
      totalPages,
      page: p,
      pageSize: ps,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/grn', async (req: Request, res: Response) => {
  try {
    const b = req.body;
    const newId = b.id || `grn-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
    const sql = `
      INSERT INTO warehouse_grn (
        id, grn_number, material_type, material_id, material_code, material_name,
        manufacturer, distributor, delivery_note_number, purchase_order_number, po_number,
        supplier_batch_number, batch_number, internal_lot_number, received_date,
        expiration_date, expiry_date, retest_date, quantity_received, current_quantity,
        unit, container_count, container_type, storage_location, storage_conditions,
        qc_status, qc_parameters_count, seal_condition, packaging_condition,
        coa_attachment, coa_drive_file_id, coa_drive_view_link,
        received_by, notes, revert_reason, reverted_by, reverted_at,
        actual_sample_size, actual_sample_unit, sampled_containers, sampled_by, sampling_date_time
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `;
    const yr = new Date().getFullYear();
    const mo = String(new Date().getMonth() + 1).padStart(2, '0');
    const genGrn = `GRN-${yr}${mo}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const finalGrnNumber = b.grn_number || b.grnNumber || genGrn;
    await executeD1Query(sql, [
      newId, finalGrnNumber, b.material_type || b.materialType || 'raw',
      b.material_id || b.materialId || null, b.material_code || b.materialCode,
      b.material_name || b.materialName, b.manufacturer || '-', b.distributor || '-',
      b.delivery_note_number || b.deliveryNoteNumber || '-', b.purchase_order_number || b.po_number || b.poNumber || '-',
      b.po_number || b.poNumber || '-', b.supplier_batch_number || b.batch_number || b.batchNumber || '-',
      b.batch_number || b.batchNumber || '-', b.internal_lot_number || b.internalLotNumber || null,
      b.received_date || b.receivedDate || new Date().toISOString().slice(0, 10),
      b.expiration_date || b.expiry_date || b.expiryDate || null,
      b.expiry_date || b.expiryDate || null, b.retest_date || b.retestDate || null,
      Number(b.quantity_received ?? b.quantityReceived ?? 0),
      Number(b.current_quantity ?? b.currentQuantity ?? b.quantity_received ?? b.quantityReceived ?? 0),
      b.unit || 'kg', Number(b.container_count ?? b.containerCount ?? 1),
      b.container_type || b.containerType || 'Drum / Zak', b.storage_location || b.storageLocation || 'Gudang Karantina',
      b.storage_conditions || b.storageConditions || null, b.qc_status || b.qcStatus || 'QUARANTINE',
      Number(b.qc_parameters_count ?? b.qcParametersCount ?? 0), b.seal_condition || b.sealCondition || null,
      b.packaging_condition || b.packagingCondition || null, b.coa_attachment || b.coaAttachment || null,
      b.coa_drive_file_id || b.coaDriveFileId || null, b.coa_drive_view_link || b.coaDriveViewLink || null,
      b.received_by || b.receivedBy || 'Staf Gudang', b.notes || null, b.revert_reason || b.revertReason || null,
      b.reverted_by || b.revertedBy || null, b.reverted_at || b.revertedAt || null,
      b.actual_sample_size || b.actualSampleSize || null, b.actual_sample_unit || b.actualSampleUnit || null,
      b.sampled_containers || b.sampledContainers || null, b.sampled_by || b.sampledBy || null,
      b.sampling_date_time || b.samplingDateTime || null
    ]);
    res.status(201).json({ success: true, id: newId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/grn', async (req: Request, res: Response) => {
  try {
    const { id, ...fields } = req.body;
    const targetId = id || req.query.id;
    if (!targetId) return res.status(400).json({ error: 'Missing GRN id' });

    const updates: string[] = ["updated_at = datetime('now')"];
    const params: any[] = [];

    const fieldMap: Record<string, string> = {
      qcStatus: 'qc_status',
      qc_status: 'qc_status',
      notes: 'notes',
      manufacturer: 'manufacturer',
      distributor: 'distributor',
      batchNumber: 'batch_number',
      deliveryNoteNumber: 'delivery_note_number',
      poNumber: 'purchase_order_number',
      quantityReceived: 'quantity_received',
      unit: 'unit',
      containerCount: 'container_count',
      containerType: 'container_type',
      receivedDate: 'received_date',
      expiryDate: 'expiration_date',
      storageLocation: 'storage_location',
      storageConditions: 'storage_conditions',
      currentQuantity: 'current_quantity',
      current_quantity: 'current_quantity',
      revertReason: 'revert_reason',
      revert_reason: 'revert_reason',
      revertedBy: 'reverted_by',
      reverted_by: 'reverted_by',
      revertedAt: 'reverted_at',
      reverted_at: 'reverted_at',
      sampledContainers: 'sampled_containers',
      sampled_containers: 'sampled_containers',
      sampledBy: 'sampled_by',
      sampled_by: 'sampled_by',
      samplingDateTime: 'sampling_date_time',
      sampling_date_time: 'sampling_date_time',
      coaAttachment: 'coa_attachment',
      coa_attachment: 'coa_attachment',
      coaDriveFileId: 'coa_drive_file_id',
      coa_drive_file_id: 'coa_drive_file_id',
      coaDriveViewLink: 'coa_drive_view_link',
      coa_drive_view_link: 'coa_drive_view_link',
    };

    for (const [key, val] of Object.entries(fields)) {
      const col = fieldMap[key];
      if (col) {
        updates.push(`${col} = ?`);
        params.push(val);
      }
    }

    params.push(targetId, targetId);
    await executeD1Query(
      `UPDATE warehouse_grn SET ${updates.join(', ')} WHERE id = ? OR grn_number = ?`,
      params
    );
    lastRevertReconcileAt = 0;
    res.json({ success: true, id: targetId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete(['/api/grn', '/api/grn/:id'], async (req: Request, res: Response) => {
  try {
    const targetId = req.params.id || req.body?.id || req.query?.id;
    if (!targetId) return res.status(400).json({ error: 'Missing GRN identifier for deletion' });

    await executeD1Query('DELETE FROM warehouse_grn WHERE id = ? OR grn_number = ?', [targetId, targetId]);
    lastRevertReconcileAt = 0;
    res.json({ success: true, message: `GRN ${targetId} successfully removed.` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// QC INSPECTION REPORTS
app.get('/api/qc', async (req: Request, res: Response) => {
  try {
    const { id } = req.query;
    if (id) {
      const idStr = String(id);
      const { results } = await executeD1Query(
        `SELECT * FROM qc_inspection_reports
         WHERE id = ? OR grn_id = ? OR grn_number = ? OR lot_internal_number = ?
         ORDER BY CASE WHEN id = ? THEN 0 WHEN grn_id = ? THEN 1 WHEN grn_number = ? THEN 2 ELSE 3 END, updated_at DESC
         LIMIT 1`,
        [idStr, idStr, idStr, idStr, idStr, idStr, idStr],
        true
      );
      if (!results.length) return res.status(404).json({ error: 'QC Report not found' });
      return res.json({ data: results[0] });
    }
    const { results } = await executeD1Query('SELECT * FROM qc_inspection_reports ORDER BY updated_at DESC, created_at DESC LIMIT 500', [], true);
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/qc', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const grnRef = b.grnId || b.grn_id;
    const newId = b.id || (grnRef ? (String(grnRef).startsWith('qc-rep-') ? String(grnRef) : `qc-rep-${grnRef}`) : `qc-rep-${Date.now()}`);
    const sql = `
      INSERT INTO qc_inspection_reports (
        id, grn_id, grn_number, report_number, lot_internal_number, material_code,
        material_name, material_type, batch_number, quantity_received, unit,
        container_count, container_type, manufacturer, distributor, received_date,
        expiry_date, retest_date, storage_conditions, status, decision, parameters_json,
        sampling_plan_json, sampled_containers, sampled_by, sampling_date_time,
        actual_sample_size, actual_sample_unit, staff_decision, staff_notes,
        staff_signature_json, qm_decision, qm_notes, qm_deviation_number, qm_signature_json,
        ai_assessment, revert_reason, reverted_by, reverted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        grn_id = COALESCE(excluded.grn_id, qc_inspection_reports.grn_id),
        grn_number = COALESCE(excluded.grn_number, qc_inspection_reports.grn_number),
        report_number = COALESCE(excluded.report_number, qc_inspection_reports.report_number),
        lot_internal_number = COALESCE(excluded.lot_internal_number, qc_inspection_reports.lot_internal_number),
        material_code = COALESCE(excluded.material_code, qc_inspection_reports.material_code),
        material_name = COALESCE(excluded.material_name, qc_inspection_reports.material_name),
        material_type = COALESCE(excluded.material_type, qc_inspection_reports.material_type),
        batch_number = COALESCE(excluded.batch_number, qc_inspection_reports.batch_number),
        quantity_received = COALESCE(excluded.quantity_received, qc_inspection_reports.quantity_received),
        unit = COALESCE(excluded.unit, qc_inspection_reports.unit),
        container_count = COALESCE(excluded.container_count, qc_inspection_reports.container_count),
        container_type = COALESCE(excluded.container_type, qc_inspection_reports.container_type),
        manufacturer = COALESCE(excluded.manufacturer, qc_inspection_reports.manufacturer),
        distributor = COALESCE(excluded.distributor, qc_inspection_reports.distributor),
        received_date = COALESCE(excluded.received_date, qc_inspection_reports.received_date),
        expiry_date = COALESCE(excluded.expiry_date, qc_inspection_reports.expiry_date),
        retest_date = COALESCE(excluded.retest_date, qc_inspection_reports.retest_date),
        storage_conditions = COALESCE(excluded.storage_conditions, qc_inspection_reports.storage_conditions),
        status = COALESCE(excluded.status, qc_inspection_reports.status),
        decision = COALESCE(excluded.decision, qc_inspection_reports.decision),
        parameters_json = COALESCE(excluded.parameters_json, qc_inspection_reports.parameters_json),
        sampling_plan_json = COALESCE(excluded.sampling_plan_json, qc_inspection_reports.sampling_plan_json),
        sampled_containers = COALESCE(excluded.sampled_containers, qc_inspection_reports.sampled_containers),
        sampled_by = COALESCE(excluded.sampled_by, qc_inspection_reports.sampled_by),
        sampling_date_time = COALESCE(excluded.sampling_date_time, qc_inspection_reports.sampling_date_time),
        actual_sample_size = COALESCE(excluded.actual_sample_size, qc_inspection_reports.actual_sample_size),
        actual_sample_unit = COALESCE(excluded.actual_sample_unit, qc_inspection_reports.actual_sample_unit),
        staff_decision = COALESCE(excluded.staff_decision, qc_inspection_reports.staff_decision),
        staff_notes = COALESCE(excluded.staff_notes, qc_inspection_reports.staff_notes),
        staff_signature_json = COALESCE(excluded.staff_signature_json, qc_inspection_reports.staff_signature_json),
        qm_decision = COALESCE(excluded.qm_decision, qc_inspection_reports.qm_decision),
        qm_notes = COALESCE(excluded.qm_notes, qc_inspection_reports.qm_notes),
        qm_deviation_number = COALESCE(excluded.qm_deviation_number, qc_inspection_reports.qm_deviation_number),
        qm_signature_json = COALESCE(excluded.qm_signature_json, qc_inspection_reports.qm_signature_json),
        ai_assessment = COALESCE(excluded.ai_assessment, qc_inspection_reports.ai_assessment),
        revert_reason = COALESCE(excluded.revert_reason, qc_inspection_reports.revert_reason),
        reverted_by = COALESCE(excluded.reverted_by, qc_inspection_reports.reverted_by),
        reverted_at = COALESCE(excluded.reverted_at, qc_inspection_reports.reverted_at),
        updated_at = datetime('now')
    `;
    const paramsJson = typeof b.parameters === 'string' ? b.parameters : JSON.stringify(b.parameters || []);
    const samplingJson = typeof b.samplingPlan === 'string' ? b.samplingPlan : JSON.stringify(b.samplingPlan || b.samplingInfo || {});
    const staffSigJson = typeof b.staffSignature === 'string' ? b.staffSignature : JSON.stringify(b.staffSignature || {});
    const qmSigJson = typeof b.qmSignature === 'string' ? b.qmSignature : JSON.stringify(b.qmSignature || {});
    const aiJson = typeof b.aiAssessment === 'string' ? b.aiAssessment : (b.aiAssessment ? JSON.stringify(b.aiAssessment) : null);

    const rawRevertReason = typeof (b.revertReason ?? b.revert_reason) === 'string'
      ? String(b.revertReason ?? b.revert_reason).trim()
      : '';
    const sanitizedRevertReason =
      rawRevertReason && !/^[\s\-–—_.*]+$/.test(rawRevertReason) && !['n/a', 'na', 'null', 'none', 'kosong'].includes(rawRevertReason.toLowerCase())
        ? rawRevertReason
        : null;

    await executeD1Query(sql, [
      newId, b.grnId || b.grn_id || null, b.grnNumber || b.grn_number || null, b.reportNumber || b.report_number || b.lotInternalNumber || b.lot_internal_number || null,
      b.lotInternalNumber || b.lot_internal_number || null, b.materialCode || b.material_code || null, b.materialName || b.material_name || null,
      b.materialType || b.material_type || 'raw', b.batchNumber || b.batch_number || null, Number(b.quantityReceived || b.quantity_received || 0),
      b.unit || 'kg', Number(b.containerCount || b.container_count || 1), b.containerType || b.container_type || 'Drum / Zak',
      b.manufacturer || null, b.distributor || null, b.receivedDate || b.received_date || null,
      b.expiryDate || b.expiry_date || null, b.retestDate || b.retest_date || null, b.storageConditions || b.storage_conditions || null,
      b.status || 'QUARANTINE', b.decision || null, paramsJson, samplingJson,
      b.sampledContainers || b.sampled_containers || null, b.sampledBy || b.sampled_by || null, b.samplingDateTime || b.sampling_date_time || null,
      Number(b.actualSampleSize || b.actual_sample_size || 0) || null, b.actualSampleUnit || b.actual_sample_unit || null,
      b.staffDecision || b.staff_decision || null, b.staffNotes || b.staff_notes || null,
      staffSigJson, b.qmDecision || b.qm_decision || null, b.qmNotes || b.qm_notes || null,
      b.qmDeviationNumber || b.qm_deviation_number || null, qmSigJson,
      aiJson, sanitizedRevertReason, b.revertedBy || b.reverted_by || null, b.revertedAt || b.reverted_at || null
    ]);
    lastRevertReconcileAt = 0;
    res.status(201).json({ success: true, id: newId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Sync QC report status and metadata from Warehouse edits (e.g., REVERTED_TO_WAREHOUSE -> QUARANTINE)
app.patch('/api/qc/status', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const targetId = String(b.id || b.grnId || '');
    const prefixedId = targetId && !targetId.startsWith('qc-rep-') ? `qc-rep-${targetId}` : targetId;
    const grnNumber = String(b.grnNumber || b.grn_number || '');
    const status = String(b.status || '').trim();
    if (!status || (!targetId && !grnNumber)) {
      return res.status(400).json({ error: 'Missing QC status or identifier' });
    }

    const updates: string[] = ['status = ?', "updated_at = datetime('now')"];
    const params: any[] = [status];

    if (b.batchNumber !== undefined) {
      updates.push('batch_number = ?');
      params.push(b.batchNumber);
    }
    if (b.manufacturer !== undefined) {
      updates.push('manufacturer = ?');
      params.push(b.manufacturer);
    }
    if (b.distributor !== undefined) {
      updates.push('distributor = ?');
      params.push(b.distributor);
    }
    if (b.quantityReceived !== undefined) {
      updates.push('quantity_received = ?');
      params.push(Number(b.quantityReceived));
    }
    if (b.unit !== undefined) {
      updates.push('unit = ?');
      params.push(b.unit);
    }
    if (b.containerCount !== undefined) {
      updates.push('container_count = ?');
      params.push(Number(b.containerCount));
    }
    if (b.containerType !== undefined) {
      updates.push('container_type = ?');
      params.push(b.containerType);
    }
    if (b.expiryDate !== undefined) {
      updates.push('expiry_date = ?');
      params.push(b.expiryDate);
    }

    params.push(targetId, prefixedId, targetId, grnNumber);
    await executeD1Query(
      `UPDATE qc_inspection_reports
       SET ${updates.join(', ')}
       WHERE id = ? OR id = ? OR grn_id = ? OR (grn_number != '' AND grn_number = ?)`,
      params
    );
    lastRevertReconcileAt = 0;
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete(['/api/qc', '/api/qc/:id'], async (req: Request, res: Response) => {
  try {
    const targetId = String(req.params.id || req.query.id || req.body?.id || '');
    if (!targetId) return res.status(400).json({ error: 'Missing QC report identifier' });
    const prefixedId = targetId.startsWith('qc-rep-') ? targetId : `qc-rep-${targetId}`;
    await executeD1Query(
      'DELETE FROM qc_inspection_reports WHERE id = ? OR id = ? OR grn_id = ? OR grn_number = ?',
      [targetId, prefixedId, targetId, targetId]
    );
    lastRevertReconcileAt = 0;
    res.json({ success: true, deleted: targetId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// QC DRAFT AUTO-SAVE ENDPOINT
app.post('/api/qc/draft', async (req: Request, res: Response) => {
  try {
    const b = req.body;
    const targetId = b.id || (b.grnId ? (b.grnId.startsWith('qc-rep-') ? b.grnId : `qc-rep-${b.grnId}`) : null);
    const grnNumber = b.grnNumber || b.grn_number;
    const lotNumber = b.lotInternalNumber || b.lot_internal_number;

    if (!targetId && !grnNumber && !lotNumber) {
      return res.status(400).json({ error: 'Missing report identifier for draft saving' });
    }

    const { results } = await executeD1Query(
      `SELECT * FROM qc_inspection_reports
       WHERE id = ? OR grn_number = ? OR lot_internal_number = ?
       ORDER BY CASE WHEN id = ? THEN 0 WHEN grn_number = ? THEN 1 ELSE 2 END, updated_at DESC
       LIMIT 1`,
      [targetId || '', grnNumber || '', lotNumber || '', targetId || '', grnNumber || ''],
      true
    );

    const existing = results[0];
    const finalId = existing?.id || targetId || `qc-rep-${Date.now()}`;
    let incomingParams = Array.isArray(b.parameters) ? b.parameters : (typeof b.parameters === 'string' ? JSON.parse(b.parameters || '[]') : []);

    // Check if report is authorized by QM
    const isAuthorized = existing && (['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(existing.status) || Boolean(existing.qm_decision));
    if (!isAuthorized) {
      // Look up latest Master parameters (Code-first priority, bypassing cache)
      const matCode = (b.materialCode || b.material_code || existing?.material_code || '').trim();
      const matName = (b.materialName || b.material_name || existing?.material_name || '').trim();
      const matType = String(b.materialType || b.material_type || existing?.material_type || '').trim().toLowerCase();
      const isPackType = ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes(matType) ||
        matType.includes('kemas') || matType.includes('pack');
      if (matCode || matName) {
        try {
          const primaryTable = isPackType ? 'packaging_materials' : 'raw_materials';
          const secondaryTable = isPackType ? 'raw_materials' : 'packaging_materials';
          let matRows: any[] = [];
          if (matCode) {
            const byCodeRes = await executeD1Query(
              `SELECT qc_parameters, qc_parameters_json FROM ${primaryTable} WHERE code = ? COLLATE NOCASE UNION ALL SELECT qc_parameters, qc_parameters_json FROM ${secondaryTable} WHERE code = ? COLLATE NOCASE LIMIT 1`,
              [matCode, matCode],
              true
            );
            matRows = byCodeRes.results || [];
          }
          if ((!matRows || matRows.length === 0) && matName) {
            const byNameRes = await executeD1Query(
              `SELECT qc_parameters, qc_parameters_json FROM ${primaryTable} WHERE name = ? COLLATE NOCASE UNION ALL SELECT qc_parameters, qc_parameters_json FROM ${secondaryTable} WHERE name = ? COLLATE NOCASE LIMIT 1`,
              [matName, matName],
              true
            );
            matRows = byNameRes.results || [];
          }
          const row = matRows?.[0];
          const hasPrimaryValue =
            row?.qc_parameters !== null &&
            row?.qc_parameters !== undefined &&
            String(row.qc_parameters).trim() !== '';
          const candidates = hasPrimaryValue ? [row.qc_parameters] : [row?.qc_parameters_json];
          let masterList: any[] = [];
          for (const rawVal of candidates) {
            if (Array.isArray(rawVal)) {
              masterList = rawVal;
              break;
            }
            if (typeof rawVal === 'string' && rawVal.trim()) {
              try {
                const parsed = JSON.parse(rawVal);
                if (Array.isArray(parsed)) {
                  masterList = parsed;
                  break;
                }
              } catch {}
            }
          }
          if (Array.isArray(masterList) && masterList.length > 0) {
            const masterPhCount = masterList.filter((mp: any) => {
              const tName = (mp.name || mp.parameterName || '').trim().toLowerCase();
              return tName === 'ph' || tName.startsWith('ph ') || tName.startsWith('ph(');
            }).length;
            const allowPhFallback = masterPhCount <= 1;

            const isMatch = (a: string, bName: string, allowPh: boolean) => {
              const nA = a.trim().toLowerCase();
              const nB = bName.trim().toLowerCase();
              if (nA === nB) return true;
              if (allowPh) {
                const isPhA = nA === 'ph' || nA.startsWith('ph ') || nA.startsWith('ph(');
                const isPhB = nB === 'ph' || nB.startsWith('ph ') || nB.startsWith('ph(');
                return isPhA && isPhB;
              }
              return false;
            };

            const aligned = masterList.map((mp: any, idx: number) => {
              const tName = (mp.name || mp.parameterName || '').trim();
              const matched =
                incomingParams.find((p: any) => isMatch(p.parameterName || '', tName, false)) ||
                (allowPhFallback ? incomingParams.find((p: any) => isMatch(p.parameterName || '', tName, true)) : undefined);
              return {
                id: matched?.id || `param-draft-${Date.now()}-${idx}`,
                parameterName: tName,
                specification: mp.specification || mp.acceptanceCondition || matched?.specification || 'Sesuai Standar',
                resultValue: matched?.resultValue ?? '',
                isCompliant: matched?.isCompliant ?? true,
                notes: matched?.notes || '',
              };
            });

            const extraFilled = incomingParams.filter((p: any) => {
              const pName = (p.parameterName || '').trim();
              const inMaster = masterList.some((mp: any) =>
                isMatch(pName, (mp.name || mp.parameterName || '').trim(), allowPhFallback)
              );
              if (inMaster) return false;
              return String(p?.resultValue ?? '').trim() !== '' || String(p?.notes ?? '').trim() !== '';
            });

            incomingParams = [...aligned, ...extraFilled];
          }
        } catch {}
      }
    }
    const paramsJson = JSON.stringify(incomingParams);

    if (existing) {
      await executeD1Query(
        `UPDATE qc_inspection_reports SET
          parameters_json = ?,
          staff_notes = COALESCE(?, staff_notes),
          staff_decision = COALESCE(?, staff_decision),
          actual_sample_size = COALESCE(?, actual_sample_size),
          actual_sample_unit = COALESCE(?, actual_sample_unit),
          retest_date = COALESCE(?, retest_date),
          sampled_containers = COALESCE(?, sampled_containers),
          sampling_date_time = COALESCE(?, sampling_date_time),
          updated_at = datetime('now')
        WHERE id = ?`,
        [
          paramsJson,
          b.staffNotes !== undefined ? b.staffNotes : null,
          b.staffDecision || null,
          b.actualSampleSize !== undefined && b.actualSampleSize !== null && !isNaN(Number(b.actualSampleSize)) ? Number(b.actualSampleSize) : null,
          b.actualSampleUnit || null,
          b.retestDate || null,
          b.sampledContainers || null,
          b.samplingDateTime || null,
          finalId,
        ]
      );
    } else {
      await executeD1Query(
        `INSERT INTO qc_inspection_reports (
          id, grn_id, grn_number, lot_internal_number, report_number, material_code, material_name,
          material_type, status, parameters_json, staff_notes, staff_decision,
          actual_sample_size, actual_sample_unit, retest_date, sampled_containers,
          sampling_date_time, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
        [
          finalId,
          b.grnId || null,
          grnNumber || 'UNKNOWN',
          lotNumber || 'UNKNOWN',
          lotNumber || 'UNKNOWN',
          b.materialCode || 'UNKNOWN',
          b.materialName || 'UNKNOWN',
          b.materialType || 'raw',
          'QUALITY_CONTROL_PROCESS',
          paramsJson,
          b.staffNotes || null,
          b.staffDecision || 'RELEASE',
          b.actualSampleSize !== undefined && b.actualSampleSize !== null && !isNaN(Number(b.actualSampleSize)) ? Number(b.actualSampleSize) : null,
          b.actualSampleUnit || 'gram',
          b.retestDate || null,
          b.sampledContainers || null,
          b.samplingDateTime || null,
        ]
      );
    }

    res.json({ success: true, id: finalId, savedAt: new Date().toISOString() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// RAW MATERIALS
app.get('/api/raw-materials', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM raw_materials ORDER BY code ASC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PACKAGING MATERIALS
app.get('/api/packaging-materials', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM packaging_materials ORDER BY code ASC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PRODUCTS
app.get('/api/products', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM products ORDER BY code ASC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// BULK FORMULATIONS
app.get('/api/bulk-formulations', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM bulk_formulations ORDER BY code ASC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DEVIATIONS
app.get('/api/deviations', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM deviations ORDER BY created_at DESC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// COMPLAINT HANDLING
app.get('/api/complaints', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM quality_complaints ORDER BY created_at DESC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// CENTRALIZED CAPA CONTROL CENTER
app.get('/api/capa', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT * FROM capa_actions ORDER BY due_date ASC, created_at DESC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PROFILES & AUTH
app.get('/api/profiles', async (req: Request, res: Response) => {
  try {
    const { results } = await executeD1Query('SELECT id, nik, name, role, department, permissions_json, created_at, updated_at FROM profiles ORDER BY name ASC');
    res.json({ data: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// SERVER-SIDE GOOGLE DRIVE OAUTH PROXY (larassantisystem@gmail.com)
// -------------------------------------------------------------
const DRIVE_CPKB_ROOT_FOLDER_NAME = 'Sistem CPKB PT Larassanti Makmur Sejahtera';
const DRIVE_CPKB_FOLDERS = [
  {
    key: 'coa',
    name: '01 - Dokumen CoA Bahan Baku & Kemas',
    description: 'Arsip Sertifikat Analisis (CoA) Produsen & Internal',
  },
  {
    key: 'qc',
    name: '02 - Arsip Laporan Uji QC & Sertifikasi Mutu',
    description: 'Laporan pengujian lab, sampling, dan otorisasi rilis',
  },
  {
    key: 'grn',
    name: '03 - Laporan Penerimaan Gudang (GRN)',
    description: 'Bukti penerimaan barang gudang dan surat jalan',
  },
  {
    key: 'production',
    name: '04 - Catatan Bets Produksi (BMR/BPR)',
    description: 'Master formula, peracikan batch, dan filling packing',
  },
  {
    key: 'regulatory',
    name: '05 - Dokumen Regulasi & SOP CPKB',
    description: 'SOP mutu, MSDS bahan, Sertifikasi Halal & Izin Edar BPOM',
  },
] as const;

type ServerCpkbFolderKey = (typeof DRIVE_CPKB_FOLDERS)[number]['key'];
const VALID_DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{5,128}$/;
const VALID_MIME_TYPE_REGEX = /^[a-zA-Z0-9.+\-]+\/[a-zA-Z0-9.+\-]+$/;

type ServerDriveAuthMode = 'service_account' | 'oauth_refresh_token' | 'unconfigured';

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

class ServerDriveError extends Error {
  code: 'DRIVE_NOT_CONFIGURED' | 'REFRESH_TOKEN_INVALID' | 'DRIVE_API_ERROR' | 'VALIDATION_ERROR';
  statusCode: number;
  errorReason?: string;
  diagnosticHint?: string;

  constructor(
    message: string,
    code: 'DRIVE_NOT_CONFIGURED' | 'REFRESH_TOKEN_INVALID' | 'DRIVE_API_ERROR' | 'VALIDATION_ERROR',
    statusCode = 500,
    errorReason?: string,
    diagnosticHint?: string
  ) {
    super(message);
    this.name = 'ServerDriveError';
    this.code = code;
    this.statusCode = statusCode;
    this.errorReason = errorReason;
    this.diagnosticHint = diagnosticHint;
  }
}

let cachedDriveAccessToken: string | null = null;
let cachedDriveTokenExpiresAt = 0;
let cachedDriveCredFingerprint: string | null = null;
let pendingDriveRefreshPromise: Promise<string> | null = null;
let cachedServerFolderMap: { rootId: string; subfolders: Record<string, string> } | null = null;
let lastDriveRefreshAttemptAt: string | null = null;
let lastDriveRefreshSuccessAt: string | null = null;
let lastDriveKeepAliveTimer: ReturnType<typeof setInterval> | null = null;

function isNonPlaceholderEnvValue(val?: string): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (/^(YOUR_|MY_|REPLACE_|PLACEHOLDER)/i.test(trimmed)) return false;
  return true;
}

function parseServiceAccountCredentials(): ServiceAccountCredentials | null {
  const raw = (process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!isNonPlaceholderEnvValue(raw)) return null;

  const tryParse = (str: string): ServiceAccountCredentials | null => {
    try {
      const parsed = JSON.parse(str);
      if (
        parsed &&
        typeof parsed.client_email === 'string' &&
        typeof parsed.private_key === 'string' &&
        parsed.private_key.includes('PRIVATE KEY')
      ) {
        return {
          client_email: parsed.client_email.trim(),
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
          token_uri: typeof parsed.token_uri === 'string' ? parsed.token_uri.trim() : 'https://oauth2.googleapis.com/token',
        };
      }
    } catch {
      return null;
    }
    return null;
  };

  const direct = tryParse(raw);
  if (direct) return direct;

  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    return tryParse(decoded);
  } catch {
    return null;
  }
}

function computeEnvFingerprint(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function getServerDriveOAuthConfig() {
  const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  const accountEmail = (process.env.GOOGLE_DRIVE_ACCOUNT_EMAIL || 'larassantisystem@gmail.com').trim();
  const impersonateEmail = (process.env.GOOGLE_DRIVE_IMPERSONATE_EMAIL || '').trim();
  const serviceAccount = parseServiceAccountCredentials();

  const oauthConfigured =
    isNonPlaceholderEnvValue(clientId) &&
    isNonPlaceholderEnvValue(clientSecret) &&
    isNonPlaceholderEnvValue(refreshToken);

  const authMode: ServerDriveAuthMode = serviceAccount
    ? 'service_account'
    : oauthConfigured
    ? 'oauth_refresh_token'
    : 'unconfigured';

  const envFingerprint = serviceAccount
    ? computeEnvFingerprint(`${serviceAccount.client_email}:${impersonateEmail}`)
    : oauthConfigured
    ? computeEnvFingerprint(`${clientId}:${refreshToken}`)
    : '';

  return {
    clientId,
    clientSecret,
    refreshToken,
    accountEmail,
    impersonateEmail,
    serviceAccount,
    oauthConfigured,
    authMode,
    envFingerprint,
    configured: Boolean(serviceAccount || oauthConfigured),
  };
}

async function resolveActiveRefreshToken(
  envRefreshToken: string,
  envFingerprint: string
): Promise<string> {
  try {
    const { results } = await executeD1Query(
      "SELECT config_value, env_fingerprint FROM app_system_config WHERE config_key = 'google_drive_oauth' LIMIT 1",
      [],
      true
    );
    const row = results?.[0];
    if (row && row.env_fingerprint === envFingerprint && isNonPlaceholderEnvValue(row.config_value)) {
      return String(row.config_value).trim();
    }

    // Env var changed or not stored yet: prioritize env var and persist baseline into D1
    await executeD1Query(
      `INSERT INTO app_system_config (config_key, config_value, env_fingerprint, updated_at)
       VALUES ('google_drive_oauth', ?, ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET
         config_value = excluded.config_value,
         env_fingerprint = excluded.env_fingerprint,
         updated_at = datetime('now')`,
      [envRefreshToken, envFingerprint]
    );
  } catch (err) {
    console.warn('[GoogleDrive Server] D1 token config read/write notice:', err);
  }
  return envRefreshToken;
}

async function persistRotatedRefreshToken(
  rotatedToken: string,
  envFingerprint: string
): Promise<void> {
  if (!isNonPlaceholderEnvValue(rotatedToken)) return;
  try {
    await executeD1Query(
      `INSERT INTO app_system_config (config_key, config_value, env_fingerprint, updated_at)
       VALUES ('google_drive_oauth', ?, ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET
         config_value = excluded.config_value,
         env_fingerprint = excluded.env_fingerprint,
         updated_at = datetime('now')`,
      [rotatedToken.trim(), envFingerprint]
    );
    console.info('[GoogleDrive Server] Rotated Google Drive refresh token persisted to Cloudflare D1.');
  } catch (err) {
    console.warn('[GoogleDrive Server] Failed persisting rotated refresh token:', err);
  }
}

function buildDiagnosticFromGoogleTokenError(
  errCode: string,
  errDesc: string,
  accountEmail: string
): { message: string; errorReason: string; diagnosticHint: string } {
  const normalizedCode = String(errCode || '').toLowerCase();
  const normalizedDesc = String(errDesc || '').toLowerCase();

  if (normalizedCode === 'invalid_grant' || normalizedDesc.includes('expired or revoked')) {
    return {
      errorReason: 'OAUTH_TESTING_EXPIRED_OR_REVOKED',
      message: `Autentikasi server Google Drive (${accountEmail}) gagal (${errCode}): ${errDesc}. Token telah kedaluwarsa atau dicabut oleh Google (umum terjadi tiap 7 hari jika OAuth Consent Screen masih berstatus "Testing").`,
      diagnosticHint:
        'Ubah Publishing Status OAuth Consent Screen di Google Cloud Console dari "Testing" menjadi "In Production" lalu perbarui GOOGLE_DRIVE_REFRESH_TOKEN satu kali di Secrets server agar berlaku permanen (atau gunakan GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON untuk Shared Drive).',
    };
  }

  if (normalizedCode === 'invalid_client' || normalizedCode === 'unauthorized_client') {
    return {
      errorReason: 'OAUTH_CLIENT_MISMATCH',
      message: `Autentikasi server Google Drive (${accountEmail}) gagal (${errCode}): ${errDesc}. Client ID/Secret tidak cocok dengan Refresh Token.`,
      diagnosticHint:
        'Pastikan GOOGLE_DRIVE_CLIENT_ID dan GOOGLE_DRIVE_CLIENT_SECRET di Secrets server berasal dari OAuth Client yang sama saat Refresh Token dibuat.',
    };
  }

  return {
    errorReason: 'TOKEN_EXCHANGE_FAILED',
    message: `Autentikasi server Google Drive (${accountEmail}) gagal (${errCode}): ${errDesc}`,
    diagnosticHint:
      'Periksa kembali kredensial OAuth / Service Account Google Drive pada Secrets server.',
  };
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function exchangeServiceAccountAccessToken(
  sa: ServiceAccountCredentials,
  impersonateEmail?: string
): Promise<{ accessToken: string; expiresInSec: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet: Record<string, any> = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/drive',
    aud: tokenUri,
    exp: nowSec + 3600,
    iat: nowSec,
  };
  if (impersonateEmail) {
    claimSet.sub = impersonateEmail;
  }

  const payload = base64UrlEncode(JSON.stringify(claimSet));
  const unsigned = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${unsigned}.${signature}`;

  const params = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const tokenRes = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  const tokenJson: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    const errCode = tokenJson?.error || `HTTP ${tokenRes.status}`;
    const errDesc = tokenJson?.error_description || 'Service Account JWT assertion ditolak Google.';
    throw new ServerDriveError(
      `Autentikasi Service Account Google Drive (${sa.client_email}) gagal (${errCode}): ${errDesc}`,
      'REFRESH_TOKEN_INVALID',
      502,
      'SERVICE_ACCOUNT_REJECTED',
      'Pastikan format GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON valid, Google Drive API aktif di GCP, dan folder/Shared Drive telah dibagikan ke email Service Account.'
    );
  }

  return {
    accessToken: String(tokenJson.access_token),
    expiresInSec: Number(tokenJson.expires_in) || 3500,
  };
}

async function getServerDriveAccessToken(forceRefresh = false): Promise<string> {
  const cfg = getServerDriveOAuthConfig();
  if (!cfg.configured) {
    throw new ServerDriveError(
      `Kredensial Google Drive server untuk ${cfg.accountEmail} belum dikonfigurasi. Atur GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, dan GOOGLE_DRIVE_REFRESH_TOKEN (atau GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON) pada environment server.`,
      'DRIVE_NOT_CONFIGURED',
      503,
      'CREDENTIALS_MISSING',
      'Lengkapi Secrets environment server lalu tunggu sinkronisasi otomatis.'
    );
  }

  // If env credentials changed, immediately discard old in-memory access token
  if (cachedDriveCredFingerprint && cachedDriveCredFingerprint !== cfg.envFingerprint) {
    cachedDriveAccessToken = null;
    cachedDriveTokenExpiresAt = 0;
    cachedServerFolderMap = null;
  }

  if (!forceRefresh && cachedDriveAccessToken && Date.now() < cachedDriveTokenExpiresAt - 60_000) {
    return cachedDriveAccessToken;
  }

  if (pendingDriveRefreshPromise) {
    return pendingDriveRefreshPromise;
  }

  pendingDriveRefreshPromise = (async () => {
    lastDriveRefreshAttemptAt = new Date().toISOString();
    try {
      if (cfg.serviceAccount) {
        const { accessToken, expiresInSec } = await exchangeServiceAccountAccessToken(
          cfg.serviceAccount,
          cfg.impersonateEmail || undefined
        );
        cachedDriveAccessToken = accessToken;
        cachedDriveTokenExpiresAt = Date.now() + expiresInSec * 1000;
        cachedDriveCredFingerprint = cfg.envFingerprint;
        lastDriveRefreshSuccessAt = new Date().toISOString();
        return cachedDriveAccessToken;
      }

      const activeRefreshToken = await resolveActiveRefreshToken(cfg.refreshToken, cfg.envFingerprint);
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: activeRefreshToken,
        grant_type: 'refresh_token',
      });

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });

      const tokenJson: any = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        cachedDriveAccessToken = null;
        cachedDriveTokenExpiresAt = 0;
        const errCode = tokenJson?.error || `HTTP ${tokenRes.status}`;
        const errDesc = tokenJson?.error_description || 'Refresh token ditolak atau kedaluwarsa.';
        const diag = buildDiagnosticFromGoogleTokenError(errCode, errDesc, cfg.accountEmail);
        throw new ServerDriveError(
          diag.message,
          'REFRESH_TOKEN_INVALID',
          502,
          diag.errorReason,
          diag.diagnosticHint
        );
      }

      // Persist rotated refresh token if Google issues a new one
      if (typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token.trim() && tokenJson.refresh_token.trim() !== activeRefreshToken) {
        await persistRotatedRefreshToken(tokenJson.refresh_token.trim(), cfg.envFingerprint);
      }

      const expiresInSec = Number(tokenJson.expires_in) || 3500;
      cachedDriveAccessToken = String(tokenJson.access_token);
      cachedDriveTokenExpiresAt = Date.now() + expiresInSec * 1000;
      cachedDriveCredFingerprint = cfg.envFingerprint;
      lastDriveRefreshSuccessAt = new Date().toISOString();
      return cachedDriveAccessToken;
    } finally {
      pendingDriveRefreshPromise = null;
    }
  })();

  return pendingDriveRefreshPromise;
}

function startDriveTokenKeepAlive() {
  if (lastDriveKeepAliveTimer) return;
  const runPreRefresh = async () => {
    const cfg = getServerDriveOAuthConfig();
    if (!cfg.configured) return;
    try {
      await getServerDriveAccessToken(true);
    } catch (err: any) {
      // Silent background warning only; error details are exposed via /api/drive/status
      console.warn('[GoogleDrive Keep-Alive] Pre-refresh notice:', err?.message || err);
    }
  };

  setTimeout(() => {
    void runPreRefresh();
  }, 5000);

  lastDriveKeepAliveTimer = setInterval(() => {
    void runPreRefresh();
  }, 45 * 60 * 1000);
}

async function driveAuthorizedServerFetch(url: string, init: RequestInit = {}): Promise<globalThis.Response> {
  let token = await getServerDriveAccessToken(false);

  const runFetch = (accessToken: string) => {
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${accessToken}`);
    return fetch(url, { ...init, headers });
  };

  let res = await runFetch(token);
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    cachedDriveTokenExpiresAt = 0;
    token = await getServerDriveAccessToken(true);
    res = await runFetch(token);
  }
  return res;
}

async function requireAuthenticatedAppUser(req: Request, res: Response): Promise<{ id: string; nik: string; name: string; role: string; department: string } | null> {
  const rawNik = String(req.headers['x-lms-nik'] || req.query.nik || '').trim();
  if (!rawNik || rawNik.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(rawNik)) {
    res.status(401).json({
      success: false,
      code: 'APP_AUTH_REQUIRED',
      error: 'Sesi pengguna aplikasi wajib aktif untuk mengakses Google Drive.',
    });
    return null;
  }

  try {
    const { results } = await executeD1Query(
      'SELECT id, nik, name, role, department FROM profiles WHERE lower(nik) = lower(?) LIMIT 1',
      [rawNik]
    );
    if (!results || results.length === 0) {
      res.status(401).json({
        success: false,
        code: 'APP_AUTH_INVALID',
        error: 'Identitas pengguna tidak ditemukan di sistem.',
      });
      return null;
    }
    return results[0];
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Gagal memverifikasi sesi pengguna.' });
    return null;
  }
}

function sanitizeDriveFileName(rawName: string): string {
  const cleaned = String(rawName || '')
    .replace(/[\x00-\x1f<>:"/\\|?*]/g, '-')
    .trim()
    .slice(0, 240);
  return cleaned || `Dokumen_CPKB_${Date.now()}.pdf`;
}

async function ensureCpkbFoldersServer(): Promise<{ rootId: string; subfolders: Record<string, string> }> {
  if (
    cachedServerFolderMap?.rootId &&
    Object.keys(cachedServerFolderMap.subfolders).length === DRIVE_CPKB_FOLDERS.length
  ) {
    return cachedServerFolderMap;
  }

  let rootId: string | null = null;
  const rootQuery = encodeURIComponent(
    `name = '${DRIVE_CPKB_ROOT_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const rootSearchRes = await driveAuthorizedServerFetch(
    `https://www.googleapis.com/drive/v3/files?q=${rootQuery}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`
  );
  if (!rootSearchRes.ok) {
    const errJson: any = await rootSearchRes.json().catch(() => ({}));
    throw new ServerDriveError(
      errJson?.error?.message || `Gagal mengakses folder Google Drive (HTTP ${rootSearchRes.status}).`,
      'DRIVE_API_ERROR',
      rootSearchRes.status
    );
  }
  const rootSearchData: any = await rootSearchRes.json();
  if (Array.isArray(rootSearchData.files) && rootSearchData.files.length > 0) {
    rootId = rootSearchData.files[0].id;
  }

  if (!rootId) {
    const createRootRes = await driveAuthorizedServerFetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DRIVE_CPKB_ROOT_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        description: 'Folder Induk Sistem Manajemen CPKB PT Larassanti Makmur Sejahtera',
      }),
    });
    if (!createRootRes.ok) {
      const errJson: any = await createRootRes.json().catch(() => ({}));
      throw new ServerDriveError(
        errJson?.error?.message || 'Gagal membuat Folder Induk CPKB di Google Drive.',
        'DRIVE_API_ERROR',
        createRootRes.status
      );
    }
    const createdRoot: any = await createRootRes.json();
    rootId = createdRoot.id;
  }

  const subfolders: Record<string, string> = {};
  for (const folderConfig of DRIVE_CPKB_FOLDERS) {
    const subQuery = encodeURIComponent(
      `name = '${folderConfig.name}' and '${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const subSearchRes = await driveAuthorizedServerFetch(
      `https://www.googleapis.com/drive/v3/files?q=${subQuery}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`
    );
    let subId: string | null = null;
    if (subSearchRes.ok) {
      const subData: any = await subSearchRes.json();
      if (Array.isArray(subData.files) && subData.files.length > 0) {
        subId = subData.files[0].id;
      }
    }
    if (!subId) {
      const createSubRes = await driveAuthorizedServerFetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: folderConfig.name,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [rootId],
          description: folderConfig.description,
        }),
      });
      if (createSubRes.ok) {
        const createdSub: any = await createSubRes.json();
        subId = createdSub.id;
      }
    }
    if (subId) {
      subfolders[folderConfig.key] = subId;
    }
  }

  cachedServerFolderMap = { rootId: rootId!, subfolders };
  return cachedServerFolderMap;
}

function handleServerDriveError(res: Response, err: any, fallbackMessage: string) {
  if (err instanceof ServerDriveError) {
    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      error: err.message,
      errorReason: err.errorReason,
      diagnosticHint: err.diagnosticHint,
    });
  }
  return res.status(500).json({
    success: false,
    code: 'DRIVE_API_ERROR',
    error: err?.message || fallbackMessage,
  });
}

async function getPendingArchiveQueueCount(): Promise<number> {
  try {
    const { results } = await executeD1Query(
      "SELECT COUNT(*) as total FROM drive_archive_queue WHERE status IN ('QUEUED', 'FAILED')",
      [],
      true
    );
    return Number(results?.[0]?.total || 0);
  } catch {
    return 0;
  }
}

// 1. Check server-side Google Drive connection status (zero popup)
app.get('/api/drive/status', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  const cfg = getServerDriveOAuthConfig();
  const queuedCount = await getPendingArchiveQueueCount();

  if (!cfg.configured) {
    return res.json({
      configured: false,
      connected: false,
      authMode: cfg.authMode,
      accountEmail: cfg.accountEmail,
      errorCode: 'DRIVE_NOT_CONFIGURED',
      errorReason: 'CREDENTIALS_MISSING',
      diagnosticHint:
        'Atur GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, dan GOOGLE_DRIVE_REFRESH_TOKEN (dengan OAuth Consent Screen status "In Production") atau GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON di Secrets server.',
      message: `Kredensial Google Drive server untuk ${cfg.accountEmail} belum dikonfigurasi di environment server.`,
      queuedCount,
      lastRefreshAt: lastDriveRefreshAttemptAt,
    });
  }

  try {
    const aboutRes = await driveAuthorizedServerFetch(
      'https://www.googleapis.com/drive/v3/about?fields=user,storageQuota'
    );
    if (!aboutRes.ok) {
      const errJson: any = await aboutRes.json().catch(() => ({}));
      return res.json({
        configured: true,
        connected: false,
        authMode: cfg.authMode,
        accountEmail: cfg.accountEmail,
        errorCode: aboutRes.status === 401 ? 'REFRESH_TOKEN_INVALID' : 'DRIVE_API_ERROR',
        errorReason: aboutRes.status === 401 ? 'OAUTH_TESTING_EXPIRED_OR_REVOKED' : 'DRIVE_API_ERROR',
        diagnosticHint:
          aboutRes.status === 401
            ? 'Pastikan OAuth Consent Screen berstatus "In Production" dan perbarui GOOGLE_DRIVE_REFRESH_TOKEN sekali di Secrets server.'
            : undefined,
        message: errJson?.error?.message || `Gagal menghubungi Google Drive (HTTP ${aboutRes.status}).`,
        queuedCount,
        lastRefreshAt: lastDriveRefreshAttemptAt,
      });
    }
    const about: any = await aboutRes.json();
    const activeEmail = about?.user?.emailAddress || cfg.accountEmail;
    return res.json({
      configured: true,
      connected: true,
      authMode: cfg.authMode,
      accountEmail: activeEmail,
      user: {
        displayName: about?.user?.displayName || 'Larassanti System Drive',
        email: activeEmail,
        emailAddress: activeEmail,
        photoLink: about?.user?.photoLink || null,
        photoURL: about?.user?.photoLink || null,
      },
      storageQuota: about?.storageQuota || null,
      queuedCount,
      lastRefreshAt: lastDriveRefreshSuccessAt || lastDriveRefreshAttemptAt,
    });
  } catch (err: any) {
    return res.json({
      configured: true,
      connected: false,
      authMode: cfg.authMode,
      accountEmail: cfg.accountEmail,
      errorCode: err instanceof ServerDriveError ? err.code : 'DRIVE_API_ERROR',
      errorReason: err instanceof ServerDriveError ? err.errorReason : 'DRIVE_API_ERROR',
      diagnosticHint: err instanceof ServerDriveError ? err.diagnosticHint : undefined,
      message: err?.message || 'Koneksi server ke Google Drive gagal.',
      queuedCount,
      lastRefreshAt: lastDriveRefreshAttemptAt,
    });
  }
});

// 2. Ensure CPKB 5-folder structure
app.post('/api/drive/folders/ensure', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const structure = await ensureCpkbFoldersServer();
    res.json({ success: true, ...structure });
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal menyiapkan struktur folder CPKB di Google Drive.');
  }
});

// 3. List files & folders
app.get('/api/drive/files', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const folderId = req.query.folderId ? String(req.query.folderId).trim() : '';
    const query = req.query.query ? String(req.query.query).trim() : '';
    const rawPageSize = Number(req.query.pageSize) || 40;
    const pageSize = Math.max(1, Math.min(1000, Math.floor(rawPageSize)));

    if (folderId && !VALID_DRIVE_ID_REGEX.test(folderId)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format folderId tidak valid.' });
    }

    const queries: string[] = ['trashed = false'];
    if (folderId) {
      queries.push(`'${folderId}' in parents`);
    }
    if (query) {
      const cleanQ = query.replace(/['\\]/g, '').slice(0, 120);
      if (cleanQ) queries.push(`name contains '${cleanQ}'`);
    }

    const q = encodeURIComponent(queries.join(' and '));
    const fields = encodeURIComponent(
      'files(id, name, mimeType, size, createdTime, modifiedTime, webViewLink, iconLink, parents)'
    );
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${pageSize}&fields=${fields}&orderBy=folder,modifiedTime desc`;

    const driveRes = await driveAuthorizedServerFetch(url);
    if (!driveRes.ok) {
      const errJson: any = await driveRes.json().catch(() => ({}));
      throw new ServerDriveError(
        errJson?.error?.message || `Gagal mengambil daftar file Google Drive (HTTP ${driveRes.status}).`,
        'DRIVE_API_ERROR',
        driveRes.status
      );
    }

    const data: any = await driveRes.json();
    res.json({ success: true, files: data.files || [] });
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal memuat daftar berkas Google Drive.');
  }
});

// 4. List all file names in a folder (paginated for 235+ archive deduplication)
app.get('/api/drive/folders/:folderId/names', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const folderId = String(req.params.folderId || '').trim();
    if (!VALID_DRIVE_ID_REGEX.test(folderId)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format folderId tidak valid.' });
    }

    const names: string[] = [];
    let pageToken: string | undefined = undefined;
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent('nextPageToken,files(id,name)');

    do {
      const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1000&fields=${fields}${tokenParam}`;
      const driveRes = await driveAuthorizedServerFetch(url);
      if (!driveRes.ok) {
        const errJson: any = await driveRes.json().catch(() => ({}));
        throw new ServerDriveError(
          errJson?.error?.message || `Gagal memindai isi folder Google Drive (HTTP ${driveRes.status}).`,
          'DRIVE_API_ERROR',
          driveRes.status
        );
      }
      const data: any = await driveRes.json();
      if (Array.isArray(data.files)) {
        for (const f of data.files) {
          if (f?.name) names.push(String(f.name));
        }
      }
      pageToken = data.nextPageToken || undefined;
    } while (pageToken);

    res.json({ success: true, names });
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal memindai nama berkas di Google Drive.');
  }
});

// 5. Create folder
app.post('/api/drive/folders', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const folderName = String(req.body?.folderName || '').trim().slice(0, 200);
    const parentFolderId = req.body?.parentFolderId ? String(req.body.parentFolderId).trim() : '';

    if (!folderName) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Nama folder wajib diisi.' });
    }
    if (parentFolderId && !VALID_DRIVE_ID_REGEX.test(parentFolderId)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format parentFolderId tidak valid.' });
    }

    const metadata: Record<string, any> = {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (parentFolderId) {
      metadata.parents = [parentFolderId];
    }

    const driveRes = await driveAuthorizedServerFetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });
    if (!driveRes.ok) {
      const errJson: any = await driveRes.json().catch(() => ({}));
      throw new ServerDriveError(
        errJson?.error?.message || 'Gagal membuat folder di Google Drive.',
        'DRIVE_API_ERROR',
        driveRes.status
      );
    }

    const created: any = await driveRes.json();
    res.status(201).json(created);
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal membuat folder di Google Drive.');
  }
});

// 6. Upload file (PDF/CoA/Image) to Google Drive via multipart/related
app.post('/api/drive/upload', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const {
      fileName: rawFileName,
      mimeType: rawMimeType,
      contentBase64,
      contentText,
      parentFolderId,
      folderCategory,
      description,
    } = req.body || {};

    if (!rawFileName || typeof rawFileName !== 'string') {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Nama file wajib diisi.' });
    }

    const fileName = sanitizeDriveFileName(rawFileName);
    const mimeType = String(rawMimeType || 'application/octet-stream').trim();
    if (!VALID_MIME_TYPE_REGEX.test(mimeType)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'MIME type file tidak valid.' });
    }

    let fileBuffer: Buffer;
    if (typeof contentBase64 === 'string' && contentBase64.length > 0) {
      fileBuffer = Buffer.from(contentBase64, 'base64');
    } else if (typeof contentText === 'string') {
      fileBuffer = Buffer.from(contentText, 'utf8');
    } else {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Isi file wajib disertakan.' });
    }

    let targetFolderId = parentFolderId ? String(parentFolderId).trim() : '';
    if (targetFolderId && !VALID_DRIVE_ID_REGEX.test(targetFolderId)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format parentFolderId tidak valid.' });
    }

    if (!targetFolderId && folderCategory) {
      const validKey = DRIVE_CPKB_FOLDERS.some((f) => f.key === folderCategory);
      if (!validKey) {
        return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Kategori folder CPKB tidak valid.' });
      }
      const structure = await ensureCpkbFoldersServer();
      targetFolderId = structure.subfolders[folderCategory as ServerCpkbFolderKey] || structure.rootId;
    }

    const metadata: Record<string, any> = {
      name: fileName,
      mimeType,
    };
    if (description && typeof description === 'string') {
      metadata.description = description.slice(0, 1000);
    }
    if (targetFolderId) {
      metadata.parents = [targetFolderId];
    }

    const boundary = '-------314159265358979323846';
    const headerStr =
      `\r\n--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}` +
      `\r\n--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`;
    const footerStr = `\r\n--${boundary}--`;

    const bodyBuffer = Buffer.concat([
      Buffer.from(headerStr, 'utf8'),
      fileBuffer,
      Buffer.from(footerStr, 'utf8'),
    ]);

    let driveRes = await driveAuthorizedServerFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,webContentLink,size,createdTime',
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: bodyBuffer,
      }
    );

    // If cached target folder ID no longer exists (e.g. deleted manually in Drive), invalidate folder cache once and retry
    if (driveRes.status === 404 && folderCategory && !parentFolderId) {
      cachedServerFolderMap = null;
      const freshStructure = await ensureCpkbFoldersServer();
      const freshFolderId = freshStructure.subfolders[folderCategory as ServerCpkbFolderKey] || freshStructure.rootId;
      metadata.parents = [freshFolderId];
      const retryHeaderStr =
        `\r\n--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}` +
        `\r\n--${boundary}\r\n` +
        `Content-Type: ${mimeType}\r\n\r\n`;
      const retryBuffer = Buffer.concat([
        Buffer.from(retryHeaderStr, 'utf8'),
        fileBuffer,
        Buffer.from(footerStr, 'utf8'),
      ]);
      driveRes = await driveAuthorizedServerFetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,webContentLink,size,createdTime',
        {
          method: 'POST',
          headers: {
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: retryBuffer,
        }
      );
    }

    if (!driveRes.ok) {
      const errJson: any = await driveRes.json().catch(() => ({}));
      throw new ServerDriveError(
        errJson?.error?.message || `Gagal mengunggah file ke Google Drive (HTTP ${driveRes.status}).`,
        'DRIVE_API_ERROR',
        driveRes.status
      );
    }

    const uploaded: any = await driveRes.json();
    res.status(201).json(uploaded);
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal mengunggah berkas ke Google Drive.');
  }
});

// 7. Search CoA or archive file by name
app.get('/api/drive/search', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const cleanName = String(req.query.q || '').replace(/['\\]/g, '').trim().slice(0, 120);
    if (!cleanName) {
      return res.json({ success: true, file: null });
    }

    const q = encodeURIComponent(`name contains '${cleanName}' and trashed = false`);
    const driveRes = await driveAuthorizedServerFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,webViewLink)&pageSize=5`
    );
    if (!driveRes.ok) {
      const errJson: any = await driveRes.json().catch(() => ({}));
      throw new ServerDriveError(
        errJson?.error?.message || `Gagal mencari dokumen di Google Drive (HTTP ${driveRes.status}).`,
        'DRIVE_API_ERROR',
        driveRes.status
      );
    }

    const data: any = await driveRes.json();
    if (Array.isArray(data.files) && data.files.length > 0) {
      const f = data.files[0];
      return res.json({
        success: true,
        file: {
          fileId: f.id,
          fileName: f.name,
          webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        },
      });
    }

    res.json({ success: true, file: null });
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal mencari berkas di Google Drive.');
  }
});

// 8. Stream file content from Drive cleanly for in-app CoA & PDF preview without requiring browser Google login
app.get('/api/drive/files/:fileId/content', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const fileId = String(req.params.fileId || '').trim();
    if (!VALID_DRIVE_ID_REGEX.test(fileId)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format fileId tidak valid.' });
    }

    const metaRes = await driveAuthorizedServerFetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,mimeType`
    );
    if (!metaRes.ok) {
      return res.status(metaRes.status).json({ success: false, error: 'Dokumen tidak ditemukan di Google Drive.' });
    }
    const meta: any = await metaRes.json();

    const mediaRes = await driveAuthorizedServerFetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`
    );
    if (!mediaRes.ok) {
      return res.status(mediaRes.status).json({ success: false, error: 'Gagal mengambil isi dokumen dari Google Drive.' });
    }

    const buf = Buffer.from(await mediaRes.arrayBuffer());
    const safeFileName = sanitizeDriveFileName(meta?.name || `document_${fileId}`);
    const contentType = meta?.mimeType || mediaRes.headers.get('content-type') || 'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buf);
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal memuat konten berkas dari Google Drive.');
  }
});

// 9. Delete file in Google Drive (explicit confirmation enforced in UI)
app.delete('/api/drive/files/:fileId', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const fileId = String(req.params.fileId || '').trim();
    if (!VALID_DRIVE_ID_REGEX.test(fileId)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format fileId tidak valid.' });
    }

    const driveRes = await driveAuthorizedServerFetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}`,
      { method: 'DELETE' }
    );
    if (!driveRes.ok && driveRes.status !== 204) {
      const errJson: any = await driveRes.json().catch(() => ({}));
      throw new ServerDriveError(
        errJson?.error?.message || 'Gagal menghapus file dari Google Drive.',
        'DRIVE_API_ERROR',
        driveRes.status
      );
    }

    res.json({ success: true });
  } catch (err: any) {
    handleServerDriveError(res, err, 'Gagal menghapus file dari Google Drive.');
  }
});

// 10. Persistent Drive PDF Archive Queue (/api/drive/archive-queue)
app.get('/api/drive/archive-queue', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const includeArchived = String(req.query.includeArchived || '').toLowerCase() === 'true';
    const sql = includeArchived
      ? 'SELECT * FROM drive_archive_queue ORDER BY created_at DESC LIMIT 100'
      : "SELECT * FROM drive_archive_queue WHERE status != 'ARCHIVED' ORDER BY created_at ASC LIMIT 100";
    const { results } = await executeD1Query(sql, [], true);
    const items = results || [];
    const summary = {
      queued: items.filter((i: any) => i.status === 'QUEUED').length,
      processing: items.filter((i: any) => i.status === 'PROCESSING').length,
      failed: items.filter((i: any) => i.status === 'FAILED').length,
      archived: items.filter((i: any) => i.status === 'ARCHIVED').length,
    };
    res.json({ success: true, items, summary });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Gagal memuat antrean arsip Google Drive.' });
  }
});

app.post('/api/drive/archive-queue', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const body = req.body || {};
    const validDocTypes = new Set(['qc', 'ipc', 'grn', 'complaint_report', 'complaint_response', 'deviation']);
    const docType = String(body.docType || '').trim();
    const sourceId = String(body.sourceId || '').trim().slice(0, 128);
    const docNumber = String(body.docNumber || '').trim().slice(0, 128);
    const fileName = sanitizeDriveFileName(String(body.fileName || ''));
    const folderCategory = String(body.folderCategory || 'regulatory').trim().slice(0, 40);
    const parentFolderId = body.parentFolderId ? String(body.parentFolderId).trim().slice(0, 128) : null;
    const lastError = body.lastError ? String(body.lastError).trim().slice(0, 1000) : null;

    if (!validDocTypes.has(docType) || !sourceId || !docNumber) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'Parameter docType, sourceId, dan docNumber wajib valid untuk mengantrekan PDF.',
      });
    }

    const id = `dq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await executeD1Query(
      `INSERT INTO drive_archive_queue (
        id, doc_type, source_id, doc_number, file_name, folder_category,
        parent_folder_id, status, retry_count, last_error, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED', 0, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT(doc_type, source_id, file_name) DO UPDATE SET
        doc_number = excluded.doc_number,
        folder_category = excluded.folder_category,
        parent_folder_id = COALESCE(excluded.parent_folder_id, drive_archive_queue.parent_folder_id),
        status = 'QUEUED',
        last_error = excluded.last_error,
        updated_at = datetime('now')`,
      [id, docType, sourceId, docNumber, fileName, folderCategory, parentFolderId, lastError, profile.name || profile.nik]
    );

    const { results } = await executeD1Query(
      'SELECT * FROM drive_archive_queue WHERE doc_type = ? AND source_id = ? AND file_name = ? LIMIT 1',
      [docType, sourceId, fileName],
      true
    );
    res.status(201).json({ success: true, item: results?.[0] || null });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Gagal mencatat antrean arsip Google Drive.' });
  }
});

app.patch('/api/drive/archive-queue/:id', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ success: false, error: 'ID antrean tidak valid.' });
    }
    const body = req.body || {};
    const status = ['QUEUED', 'PROCESSING', 'ARCHIVED', 'FAILED'].includes(String(body.status))
      ? String(body.status)
      : 'QUEUED';
    const incrementRetry = Boolean(body.incrementRetry);
    const lastError = body.lastError !== undefined ? (body.lastError ? String(body.lastError).slice(0, 1000) : null) : undefined;

    const updates: string[] = ['status = ?', "updated_at = datetime('now')"];
    const params: any[] = [status];

    if (incrementRetry) {
      updates.push('retry_count = retry_count + 1');
    }
    if (lastError !== undefined) {
      updates.push('last_error = ?');
      params.push(lastError);
    }
    if (status === 'ARCHIVED') {
      updates.push("archived_at = datetime('now')");
      updates.push('last_error = NULL');
    }
    params.push(id);

    await executeD1Query(`UPDATE drive_archive_queue SET ${updates.join(', ')} WHERE id = ?`, params);
    const { results } = await executeD1Query('SELECT * FROM drive_archive_queue WHERE id = ? LIMIT 1', [id], true);
    res.json({ success: true, item: results?.[0] || null });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Gagal memperbarui status antrean arsip.' });
  }
});

app.delete('/api/drive/archive-queue/:id', async (req: Request, res: Response) => {
  const profile = await requireAuthenticatedAppUser(req, res);
  if (!profile) return;

  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ success: false, error: 'ID antrean tidak valid.' });
    }
    await executeD1Query('DELETE FROM drive_archive_queue WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Gagal menghapus item antrean arsip.' });
  }
});

// -------------------------------------------------------------
// GEMINI AI ASSISTANT: ROOT CAUSE & CAPA ANALYSIS (SERVER-SIDE)
// -------------------------------------------------------------
app.post('/api/ai/analyze-rca-capa', async (req: Request, res: Response) => {
  const rawNik = String(req.headers['x-lms-nik'] || req.query.nik || '').trim();
  if (!rawNik || rawNik.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(rawNik)) {
    return res.status(401).json({
      success: false,
      code: 'APP_AUTH_REQUIRED',
      error: 'Sesi pengguna aplikasi wajib aktif untuk menggunakan Asisten AI.',
    });
  }

  try {
    const { results } = await executeD1Query(
      'SELECT id, nik, name, role, department FROM profiles WHERE lower(nik) = lower(?) LIMIT 1',
      [rawNik]
    );
    if (!results || results.length === 0) {
      return res.status(401).json({
        success: false,
        code: 'APP_AUTH_INVALID',
        error: 'Identitas pengguna tidak ditemukan di sistem.',
      });
    }
  } catch (authErr: any) {
    return res.status(500).json({
      success: false,
      error: authErr?.message || 'Gagal memverifikasi sesi pengguna.',
    });
  }

  const geminiApiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!geminiApiKey || /^(MY_|YOUR_|REPLACE_|PLACEHOLDER)/i.test(geminiApiKey)) {
    return res.status(503).json({
      success: false,
      code: 'GEMINI_NOT_CONFIGURED',
      error: 'Kunci API Gemini belum tersedia. Silakan periksa Settings > Secrets pada aplikasi.',
    });
  }

  const body = req.body || {};
  const moduleType = body.moduleType === 'DEVIATION' ? 'DEVIATION' : 'COMPLAINT';
  const analysisStage: 'FISHBONE' | 'WHY_CAPA' | 'FULL' =
    body.analysisStage === 'FISHBONE'
      ? 'FISHBONE'
      : body.analysisStage === 'WHY_CAPA'
      ? 'WHY_CAPA'
      : 'FULL';
  const capaScope: 'PREVENTIVE_PRIMARY' | 'ALL' =
    body.capaScope === 'PREVENTIVE_PRIMARY' ? 'PREVENTIVE_PRIMARY' : 'ALL';
  const caseNumber = String(body.caseNumber || '-').trim().slice(0, 80);
  const title = String(body.title || '-').trim().slice(0, 240);
  const productOrMaterial = String(body.productOrMaterial || '-').trim().slice(0, 240);
  const batchInfo = String(body.batchInfo || '-').trim().slice(0, 400);
  const category = String(body.category || '-').trim().slice(0, 120);
  const severity = String(body.severity || 'MAJOR').trim().slice(0, 40);
  const description = String(body.description || '').trim().slice(0, 3000);
  const qaAssessmentNotes = String(body.qaAssessmentNotes || '').trim().slice(0, 1500);
  const containmentSummary = String(body.containmentSummary || '').trim().slice(0, 1500);
  const userFocusHint = String(body.userFocusHint || '').trim().slice(0, 800);

  if (!description && !title) {
    return res.status(400).json({
      success: false,
      error: 'Data deskripsi kasus atau judul kasus wajib tersedia untuk dianalisa AI.',
    });
  }

  const selectedCauses: Array<{
    hypothesisId: string;
    category: string;
    factorTitle: string;
    investigationNotes: string;
  }> = Array.isArray(body.selectedCauses)
    ? body.selectedCauses
        .slice(0, 10)
        .map((c: any) => ({
          hypothesisId: String(c?.hypothesisId || '').trim().slice(0, 80),
          category: String(c?.category || 'METHOD').toUpperCase(),
          factorTitle: String(c?.factorTitle || '').trim().slice(0, 500),
          investigationNotes: String(c?.investigationNotes || '').trim().slice(0, 1200),
        }))
        .filter((c: any) => Boolean(c.factorTitle))
    : [];

  const eliminatedCauses: Array<{
    category: string;
    factorTitle: string;
    investigationNotes: string;
  }> = Array.isArray(body.eliminatedCauses)
    ? body.eliminatedCauses
        .slice(0, 15)
        .map((c: any) => ({
          category: String(c?.category || 'METHOD').toUpperCase(),
          factorTitle: String(c?.factorTitle || '').trim().slice(0, 400),
          investigationNotes: String(c?.investigationNotes || '').trim().slice(0, 600),
        }))
        .filter((c: any) => Boolean(c.factorTitle))
    : [];

  if (analysisStage === 'WHY_CAPA' && selectedCauses.length === 0) {
    return res.status(400).json({
      success: false,
      error:
        'Pilih minimal 1 faktor penyebab berstatus Terpilih pada Fishbone 5M terlebih dahulu sebelum menjalankan analisa Why & CAPA dengan AI.',
    });
  }

  const deptInvestigations: Array<{
    department?: string;
    title?: string;
    status?: string;
    findings?: string;
  }> = Array.isArray(body.departmentInvestigations) ? body.departmentInvestigations.slice(0, 12) : [];

  const existingCapas: Array<{
    actionType?: string;
    title?: string;
    department?: string;
    status?: string;
  }> = Array.isArray(body.existingCapas) ? body.existingCapas.slice(0, 15) : [];

  const existingRootCause = body.existingRootCause && typeof body.existingRootCause === 'object'
    ? body.existingRootCause
    : null;

  const invText =
    deptInvestigations.length > 0
      ? deptInvestigations
          .map(
            (d, idx) =>
              `${idx + 1}. [${d.department || 'Umum'}] ${d.title || 'Kajian Departemen'} (Status: ${d.status || '-'}) -> Temuan: ${d.findings || 'Belum ada catatan temuan'}`
          )
          .join('\n')
      : 'Belum ada hasil investigasi/kajian departemen yang tercatat.';

  const existingCapaText =
    existingCapas.length > 0
      ? existingCapas
          .map(
            (c, idx) =>
              `${idx + 1}. [${c.actionType || 'CORRECTIVE'}] ${c.title || '-'} (Dept: ${c.department || '-'}, Status: ${c.status || '-'})`
          )
          .join('\n')
      : 'Belum ada tindakan CAPA terdaftar.';

  const existingHypothesesText =
    Array.isArray(existingRootCause?.fishboneHypotheses) && existingRootCause.fishboneHypotheses.length > 0
      ? existingRootCause.fishboneHypotheses
          .map(
            (h: any, idx: number) =>
              `${idx + 1}. [${h.category || 'METHOD'} | ${h.status || 'INVESTIGATING'}] ${h.factorTitle || '-'}${h.investigationNotes ? ` -> Catatan: ${h.investigationNotes}` : ''}`
          )
          .join('\n')
      : '';

  const existingWhyChainsText =
    Array.isArray(existingRootCause?.whyChains) && existingRootCause.whyChains.length > 0
      ? existingRootCause.whyChains
          .map((c: any, idx: number) => {
            const steps = Array.isArray(c.steps) ? c.steps.filter(Boolean) : [];
            return `Cabang ${idx + 1} (${c.category || 'METHOD'} - ${c.causeTitle || '-'}):\n` +
              steps.map((s: string, sIdx: number) => `  Why ${sIdx + 1}: ${s}`).join('\n');
          })
          .join('\n')
      : '';

  const existingRcaText = existingRootCause
    ? [
        existingRootCause.problemStatement ? `Problem Statement: ${existingRootCause.problemStatement}` : '',
        existingHypothesesText ? `Hipotesis Fishbone 5M Saat Ini:\n${existingHypothesesText}` : '',
        existingWhyChainsText ? `Cabang Why Saat Ini:\n${existingWhyChainsText}` : '',
        !existingWhyChainsText && existingRootCause.why1 ? `Why 1: ${existingRootCause.why1}` : '',
        !existingWhyChainsText && existingRootCause.why2 ? `Why 2: ${existingRootCause.why2}` : '',
        !existingWhyChainsText && existingRootCause.why3 ? `Why 3: ${existingRootCause.why3}` : '',
        !existingWhyChainsText && existingRootCause.why4 ? `Why 4: ${existingRootCause.why4}` : '',
        !existingWhyChainsText && existingRootCause.why5 ? `Why 5: ${existingRootCause.why5}` : '',
        existingRootCause.summary ? `Draft Ringkasan: ${existingRootCause.summary}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const selectedCausesText =
    selectedCauses.length > 0
      ? selectedCauses
          .map(
            (c, idx) =>
              `${idx + 1}. [hypothesisId="${c.hypothesisId || `sel-${idx + 1}`}" | Kategori: ${c.category}] ${c.factorTitle}\n   Hasil Investigasi QA: ${c.investigationNotes || 'Sudah dipilih QA untuk pendalaman akar masalah.'}`
          )
          .join('\n')
      : '';

  const eliminatedCausesText =
    eliminatedCauses.length > 0
      ? eliminatedCauses
          .map(
            (c, idx) =>
              `${idx + 1}. [${c.category}] ${c.factorTitle}${c.investigationNotes ? ` (Alasan gugur: ${c.investigationNotes})` : ''}`
          )
          .join('\n')
      : '';

  const capaFocusNote =
    capaScope === 'PREVENTIVE_PRIMARY'
      ? 'Catatan Alur Mutu Deviasi: Corrective Action (CA) atas dampak langsung sudah dikelola pada tahap Kajian Dampak. Oleh karena itu, fokuskan rekomendasi CAPA Anda pada tindakan PENCEGAHAN SISTEMIK (actionType = "PREVENTIVE") agar akar penyebab tidak terulang di masa depan (mis. revisi SOP/BMR, kontrol proses/poka-yoke, kalibrasi, atau pelatihan). Hanya sertakan maksimal 1 CORRECTIVE bila ada perbaikan korektif susulan yang kritis dan belum ada di daftar CAPA eksisting.'
      : '';

  const stagePromptTask =
    analysisStage === 'FISHBONE'
      ? `\nTugas Anda (TAHAP 1 - PEMETAAN & PENYARINGAN FISHBONE 5M):\n1) Rumuskan problemStatement yang ringkas, objektif, dan terukur;\n2) Tentukan primaryFactor (kategori 5M yang paling dominan);\n3) Evaluasi kejelasan bukti pada Uraian Kasus, Catatan QA Assessment, Tindakan Pengamanan, dan Hasil Investigasi / Kajian Lintas Departemen untuk menyusun fishboneHypotheses:\n   - JIKA penyebab masalah SUDAH JELAS dan terkonfirmasi dari deskripsi kasus atau hasil kajian departemen: langsung tetapkan faktor penyebab tersebut dengan status = 'SELECTED' (Terpilih) pada kategori 5M yang sesuai, dan rangkum bukti faktanya pada investigationNotes. Untuk faktor kategori lain yang sudah jelas terbukti normal / tidak bermasalah pada kajian departemen, tetapkan status = 'ELIMINATED' (Gugur) beserta alasan pembuktiannya.\n   - JIKA deskripsi dan kajian baru menjelaskan gejala atau masih berupa kemungkinan / kecurigaan tanpa bukti pasti: tetapkan status = 'INVESTIGATING' (Investigasi) pada kategori 5M yang relevan, dan isi investigationNotes dengan saran langkah verifikasi/pengecekan konkret di lapangan, dokumen (BMR/SOP), kalibrasi mesin, atau uji lab QC. Faktor yang jelas tidak relevan menurut data tetap boleh diberi status = 'ELIMINATED'.\nJangan membuat cabang Why maupun rekomendasi CAPA dulu pada tahap ini.`
      : analysisStage === 'WHY_CAPA'
      ? `\nFAKTOR PENYEBAB TERPILIH DARI FISHBONE 5M (WAJIB MENJADI DASAR CABANG WHY):\n${selectedCausesText}\n${
          eliminatedCausesText
            ? `\nFAKTOR YANG SUDAH GUGUR (JANGAN DIANALISA ULANG):\n${eliminatedCausesText}`
            : ''
        }\n\nTugas Anda (TAHAP 3 - PENELUSURAN WHY DINAMIS & CAPA):\n1) Untuk SETIAP faktor pada daftar FAKTOR PENYEBAB TERPILIH di atas (pertahankan hypothesisId dan kategorinya), susun cabang Why berantai (whyChains) dengan kedalaman alami hingga akar masalah sistemik (boleh 3 sampai 8+ langkah sesuai kebutuhan, tidak wajib berhenti di 5). Pada stepDetails, SETIAP langkah WAJIB berpasangan { why: pertanyaan ("Mengapa ...?"), because: jawaban penyebab ("Karena ...") }. Dilarang memisahkan pertanyaan di satu langkah dan jawaban di langkah lain;\n2) Integrasikan fakta dari Hasil Investigasi QA pada tiap faktor terpilih serta kajian departemen ke dalam kolom because;\n3) Susun rootCauseSummary yang merangkum akar masalah lintas cabang terpilih, analyticalNotes, suggestedEffectivenessCriteria, dan 3-4 rekomendasi CAPA SMART yang menutup akar masalah tersebut.${capaFocusNote ? `\n4) ${capaFocusNote}` : ''}`
      : `\nTugas Anda: Susun analisa Root Cause BERTINGKAT:\n1) Pemetaan kemungkinan penyebab di Fishbone 5M (fishboneHypotheses) beserta catatan investigasi dan status penyaringan (SELECTED untuk 1-2 penyebab utama yang mengerucut, ELIMINATED untuk yang gugur, atau INVESTIGATING bila perlu verifikasi tambahan);\n2) Untuk SETIAP penyebab berstatus SELECTED, buat cabang Why berantai (whyChains) dengan kedalaman alami hingga akar masalah sistemik (boleh 3 sampai 8 langkah). Pada stepDetails, SETIAP langkah WAJIB berpasangan { why: pertanyaan ("Mengapa ...?"), because: jawaban ("Karena ...") };\n3) Kesimpulan akar masalah serta 3-4 rekomendasi CAPA SMART beserta kriteria verifikasi efektivitas.${capaFocusNote ? `\n4) ${capaFocusNote}` : ''}`;

  const prompt = [
    `Konteks Kasus Mutu (${moduleType === 'DEVIATION' ? 'Laporan Deviasi CPKB' : 'Keluhan Pelanggan Kosmetik'}):`,
    `- Nomor Kasus: ${caseNumber}`,
    `- Judul / Isu Utama: ${title}`,
    `- Produk / Material: ${productOrMaterial}`,
    `- Batch / Lot Terdampak: ${batchInfo}`,
    `- Kategori: ${category} | Tingkat Risiko: ${severity}`,
    `- Uraian Kasus: ${description}`,
    qaAssessmentNotes ? `- Catatan QA Assessment: ${qaAssessmentNotes}` : '',
    containmentSummary ? `- Tindakan Pengamanan / Containment: ${containmentSummary}` : '',
    `\nHasil Investigasi / Kajian Lintas Departemen:\n${invText}`,
    existingRcaText ? `\nDraf Root Cause Saat Ini:\n${existingRcaText}` : '',
    analysisStage !== 'FISHBONE'
      ? `\nDaftar CAPA yang Sudah Ada (jangan duplikasi tindakan yang identik):\n${existingCapaText}`
      : '',
    userFocusHint ? `\nFokus / Arahan Tambahan dari Tim QA:\n${userFocusHint}` : '',
    stagePromptTask,
  ]
    .filter(Boolean)
    .join('\n');

  const fishboneHypothesisSchema = {
    type: Type.OBJECT,
    properties: {
      category: {
        type: Type.STRING,
        description: 'MAN, MACHINE, MATERIAL, METHOD, atau ENVIRONMENT',
      },
      factorTitle: {
        type: Type.STRING,
        description: 'Faktor penyebab yang teridentifikasi pada kategori Fishbone 5M.',
      },
      investigationNotes: {
        type: Type.STRING,
        description:
          analysisStage === 'FISHBONE'
            ? 'Jika status SELECTED/ELIMINATED: ringkas bukti fakta dari deskripsi/kajian. Jika status INVESTIGATING: tulis saran verifikasi konkret (lapangan/BMR/lab) yang harus dicek QA.'
            : 'Hasil verifikasi/investigasi lapangan atau catatan pembuktian atas faktor ini.',
      },
      status: {
        type: Type.STRING,
        description:
          analysisStage === 'FISHBONE'
            ? 'SELECTED (jika penyebab sudah jelas dari deskripsi/kajian), ELIMINATED (jika kajian membuktikan normal/tidak terkait), atau INVESTIGATING (jika masih berupa kemungkinan/kecurigaan yang perlu dicek).'
            : 'SELECTED (lolos/terpilih untuk di-Why), ELIMINATED (gugur), atau INVESTIGATING (perlu cek lanjut)',
      },
    },
    required: ['category', 'factorTitle', 'investigationNotes', 'status'],
  };

  const whyStepSchema = {
    type: Type.OBJECT,
    properties: {
      why: {
        type: Type.STRING,
        description:
          'Pertanyaan investigatif pada langkah ini (mis. "Mengapa penyimpangan ini bisa terjadi?"). Wajib berupa kalimat tanya.',
      },
      because: {
        type: Type.STRING,
        description:
          'Jawaban penyebab spesifik pada langkah ini (awalan "Karena ..."). Wajib menjawab pertanyaan pada field why secara faktual/sistemik.',
      },
    },
    required: ['why', 'because'],
  };

  const whyChainSchema = {
    type: Type.OBJECT,
    properties: {
      hypothesisId: {
        type: Type.STRING,
        description: 'Salin persis hypothesisId dari daftar faktor terpilih (jika tersedia).',
      },
      category: {
        type: Type.STRING,
        description: 'MAN, MACHINE, MATERIAL, METHOD, atau ENVIRONMENT',
      },
      causeTitle: {
        type: Type.STRING,
        description: 'Judul penyebab terpilih dari Fishbone yang didalami.',
      },
      stepDetails: {
        type: Type.ARRAY,
        items: whyStepSchema,
        description:
          'Urutan langkah Why 1..N sampai akar sistemik. SETIAP langkah WAJIB berisi pasangan { why (pertanyaan), because (jawaban "Karena ...") }.',
      },
      branchRootCause: {
        type: Type.STRING,
        description: 'Akar masalah spesifik dari cabang ini.',
      },
    },
    required:
      analysisStage === 'WHY_CAPA'
        ? ['hypothesisId', 'category', 'causeTitle', 'stepDetails', 'branchRootCause']
        : ['category', 'causeTitle', 'stepDetails', 'branchRootCause'],
  };

  const capaRecommendationSchema = {
    type: Type.OBJECT,
    properties: {
      actionType: {
        type: Type.STRING,
        description:
          capaScope === 'PREVENTIVE_PRIMARY'
            ? 'Utamakan PREVENTIVE (tindakan pencegahan sistemik dari RCA). Gunakan CORRECTIVE hanya jika ada koreksi susulan yang belum tercakup di daftar CAPA.'
            : 'Harus CORRECTIVE atau PREVENTIVE',
      },
      title: {
        type: Type.STRING,
        description: 'Judul singkat tindakan CAPA yang spesifik.',
      },
      description: {
        type: Type.STRING,
        description: 'Rincian langkah kerja dan bukti dokumen/foto yang wajib dilampirkan PIC.',
      },
      recommendedDepartment: {
        type: Type.STRING,
        description: 'Harus salah satu dari: production, quality, warehouse, rnd, ppic, procurement, sales',
      },
      suggestedDueDays: {
        type: Type.INTEGER,
        description: 'Target penyelesaian dalam hari kalender (3-30).',
      },
      rationale: {
        type: Type.STRING,
        description: 'Mengapa tindakan ini menutup akar penyebab dan mencegah pengulangan.',
      },
    },
    required: [
      'actionType',
      'title',
      'description',
      'recommendedDepartment',
      'suggestedDueDays',
      'rationale',
    ],
  };

  const stageSystemInstruction =
    analysisStage === 'FISHBONE'
      ? 'Anda adalah QA Lead & Auditor Senior CPKB (Cara Pembuatan Kosmetika yang Baik / BPOM GMP) di pabrik manufaktur kosmetik. ' +
        'Tugas Anda pada tahap Fishbone 5M adalah mengevaluasi Uraian Kasus, QA Assessment, dan Kajian Lintas Departemen dalam Bahasa Indonesia baku: ' +
        '(1) Apabila masalah dan penyebabnya SUDAH JELAS tercantum di deskripsi atau kajian, langsung tentukan status SELECTED (Terpilih) pada faktor penyebab tersebut beserta bukti nyatanya, dan tandai ELIMINATED (Gugur) untuk faktor yang terbukti normal/tidak terkait di kajian. ' +
        '(2) Apabila deskripsi dan kajian baru berupa gejala, kemungkinan, atau kecurigaan yang belum terkonfirmasi, gunakan status INVESTIGATING dan berikan saran langkah investigasi lapangan/dokumen/lab yang praktis pada investigationNotes. Jangan mengarang fakta laboratorium yang tidak ada di input.'
      : analysisStage === 'WHY_CAPA'
      ? 'Anda adalah QA Lead & Auditor Senior CPKB (Cara Pembuatan Kosmetika yang Baik / BPOM GMP) di pabrik manufaktur kosmetik. ' +
        'Tim QA sudah melakukan investigasi Fishbone 5M dan memilih faktor penyebab utama (status Terpilih). ' +
        'Tugas Anda sekarang adalah mendalami HANYA faktor penyebab terpilih tersebut menjadi cabang Why berantai (whyChains) dengan jumlah langkah bebas (bisa 3, 5, 6, 7+ langkah sesuai kedalaman masalah hingga menyentuh akar sistemik), menyimpulkan akar masalah, serta menyusun rekomendasi CAPA SMART beserta bukti verifikasi (mis. BMR, log kalibrasi, catatan IPC, revisi SOP) dan memilih departemen dari: production, quality, warehouse, rnd, ppic, procurement, sales. Jangan mengarang fakta laboratorium yang tidak ada di input.'
      : 'Anda adalah QA Lead & Auditor Senior CPKB (Cara Pembuatan Kosmetika yang Baik / BPOM GMP) di pabrik manufaktur kosmetik. ' +
        'Analisa data investigasi secara objektif, mendalam, bertingkat, dan praktis dalam Bahasa Indonesia baku. ' +
        'Mulailah dari pemetaan Fishbone 5M (fishboneHypotheses), catat hasil investigasi per hipotesis, tentukan status SELECTED (penyebab terpilih), ELIMINATED (gugur), atau INVESTIGATING, lalu buat cabang Why berantai (whyChains) untuk setiap hipotesis SELECTED. ' +
        'Kedalaman Why pada tiap cabang harus mengikuti alur sebab-akibat alami hingga akar sistemik (bisa 4, 5, 6, 7+ langkah, jangan memaksa berhenti di 5 bila masih ada akar proses/SOP di bawahnya). ' +
        'Jangan mengarang fakta laboratorium yang tidak ada di input. Pastikan rekomendasi CAPA spesifik, terukur, memuat bukti dokumen verifikasi (mis. BMR, log kalibrasi, catatan IPC, SOP revisi), dan memilih departemen dari: production, quality, warehouse, rnd, ppic, procurement, sales.';

  const stageResponseSchema =
    analysisStage === 'FISHBONE'
      ? {
          type: Type.OBJECT,
          properties: {
            problemStatement: {
              type: Type.STRING,
              description: 'Pernyataan masalah yang ringkas, objektif, dan terukur.',
            },
            primaryFactor: {
              type: Type.STRING,
              description: 'Faktor dominan utama: MAN, MACHINE, MATERIAL, METHOD, atau ENVIRONMENT',
            },
            fishboneHypotheses: {
              type: Type.ARRAY,
              description: 'Daftar kemungkinan penyebab dari 5 kategori Fishbone beserta poin verifikasi lapangan.',
              items: fishboneHypothesisSchema,
            },
            analyticalNotes: {
              type: Type.STRING,
              description: 'Ringkasan strategi investigasi QA untuk memprioritaskan penyaringan hipotesis Fishbone.',
            },
          },
          required: ['problemStatement', 'primaryFactor', 'fishboneHypotheses', 'analyticalNotes'],
        }
      : analysisStage === 'WHY_CAPA'
      ? {
          type: Type.OBJECT,
          properties: {
            whyChains: {
              type: Type.ARRAY,
              description:
                'Cabang analisis Why berantai untuk setiap faktor terpilih (jumlah langkah bebas sesuai kedalaman masalah, boleh > 5).',
              items: whyChainSchema,
            },
            rootCauseSummary: {
              type: Type.STRING,
              description:
                'Kesimpulan akar penyebab utama (1-2 kalimat padat dan siap masuk dokumen resmi CPKB).',
            },
            analyticalNotes: {
              type: Type.STRING,
              description:
                'Ringkasan pertimbangan teknis QA yang menghubungkan faktor terpilih dan bukti investigasi ke akar penyebab.',
            },
            suggestedEffectivenessCriteria: {
              type: Type.STRING,
              description:
                'Kriteria objektif dan terukur untuk verifikasi efektivitas CAPA (mis. 0 keluhan/deviasi berulang pada 3 batch berturut-turut + audit kepatuhan).',
            },
            capaRecommendations: {
              type: Type.ARRAY,
              items: capaRecommendationSchema,
            },
          },
          required: [
            'whyChains',
            'rootCauseSummary',
            'analyticalNotes',
            'suggestedEffectivenessCriteria',
            'capaRecommendations',
          ],
        }
      : {
          type: Type.OBJECT,
          properties: {
            problemStatement: {
              type: Type.STRING,
              description: 'Pernyataan masalah yang ringkas, objektif, dan terukur.',
            },
            primaryFactor: {
              type: Type.STRING,
              description: 'Faktor dominan utama: MAN, MACHINE, MATERIAL, METHOD, atau ENVIRONMENT',
            },
            fishboneHypotheses: {
              type: Type.ARRAY,
              description: 'Daftar kemungkinan penyebab dari 5 kategori Fishbone beserta hasil investigasi dan statusnya.',
              items: fishboneHypothesisSchema,
            },
            whyChains: {
              type: Type.ARRAY,
              description:
                'Cabang analisis Why berantai untuk setiap hipotesis Fishbone berstatus SELECTED (jumlah langkah bebas sesuai kedalaman masalah, boleh > 5).',
              items: whyChainSchema,
            },
            rootCauseSummary: {
              type: Type.STRING,
              description: 'Kesimpulan akar penyebab utama (1-2 kalimat padat dan siap masuk dokumen resmi CPKB).',
            },
            analyticalNotes: {
              type: Type.STRING,
              description: 'Ringkasan pertimbangan teknis QA yang menghubungkan temuan investigasi ke akar penyebab.',
            },
            suggestedEffectivenessCriteria: {
              type: Type.STRING,
              description:
                'Kriteria objektif dan terukur untuk verifikasi efektivitas CAPA (mis. 0 keluhan/deviasi berulang pada 3 batch berturut-turut + audit kepatuhan).',
            },
            capaRecommendations: {
              type: Type.ARRAY,
              items: capaRecommendationSchema,
            },
          },
          required: [
            'problemStatement',
            'primaryFactor',
            'fishboneHypotheses',
            'whyChains',
            'rootCauseSummary',
            'analyticalNotes',
            'suggestedEffectivenessCriteria',
            'capaRecommendations',
          ],
        };

  const ai = new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const maxAttempts = 2;
  let lastErr: any = null;

  const candidateModels: Array<{ model: string; thinkingLevel?: ThinkingLevel }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.5-flash-lite' },
  ];

  let rawText = '';
  let modelUsed = '';
  let parsed: any = null;
  let fatalKeyError = false;

  for (const target of candidateModels) {
    let attempt = 0;
    while (attempt < maxAttempts) {
      try {
        console.info(`[AI Assistant] Attempting request with model: ${target.model} (attempt ${attempt + 1})`);
        const response = await ai.models.generateContent({
          model: target.model,
          contents: prompt,
          config: {
            systemInstruction: stageSystemInstruction,
            ...(target.thinkingLevel ? { thinkingConfig: { thinkingLevel: target.thinkingLevel } } : {}),
            responseMimeType: 'application/json',
            responseSchema: stageResponseSchema,
          },
        });

        rawText = (response.text || '').trim();
        if (!rawText) {
          throw new Error(`Model ${target.model} mengembalikan respons kosong.`);
        }
        parsed = JSON.parse(rawText);
        modelUsed = target.model;
        console.info(`[AI Assistant] Successfully generated content using model: ${target.model}`);
        break;
      } catch (modelErr: any) {
        console.warn(`[AI Assistant] Model ${target.model} failed on attempt ${attempt + 1}:`, modelErr?.message || modelErr);
        lastErr = modelErr;
        rawText = '';
        parsed = null;
        const status = Number(modelErr?.status || modelErr?.statusCode || 0);
        const msg = String(modelErr?.message || '');

        if ((status === 400 || status === 401 || status === 403) && /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(msg)) {
          fatalKeyError = true;
          break;
        }

        const isTransient =
          status === 429 ||
          status >= 500 ||
          /RESOURCE_EXHAUSTED|UNAVAILABLE|fetch failed|ETIMEDOUT|ECONNRESET|DEADLINE_EXCEEDED/i.test(msg);
        if (isTransient && attempt < maxAttempts - 1) {
          attempt++;
          await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
          continue;
        }
        break;
      }
    }

    if (fatalKeyError || (rawText && parsed)) {
      break;
    }
  }

  if (!rawText || !parsed) {
    const errStatus = Number(lastErr?.status || lastErr?.statusCode || 500);
    const rawMessage = String(lastErr?.message || 'Gagal menjalankan analisa AI Root Cause & CAPA.');
    let userMessage = rawMessage;
    let errorCode = 'GEMINI_UPSTREAM_ERROR';
    let httpStatus = errStatus >= 400 && errStatus < 600 ? errStatus : 500;

    if (errStatus === 403 || errStatus === 400 && /API_KEY_INVALID|API key not valid/i.test(rawMessage) || /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(rawMessage)) {
      errorCode = 'GEMINI_INVALID_API_KEY';
      httpStatus = errStatus === 400 ? 400 : 403;
      userMessage = 'Akses Gemini API ditolak atau kunci API tidak valid. Silakan periksa GEMINI_API_KEY di panel Settings > Secrets.';
    } else if (errStatus === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
      errorCode = 'GEMINI_QUOTA_EXHAUSTED';
      httpStatus = 429;
      userMessage = 'Kuota permintaan Gemini API sedang penuh (429). Silakan coba beberapa saat lagi atau periksa kuota API key di Settings > Secrets.';
    } else if (errStatus === 404 || /NOT_FOUND|no longer available/i.test(rawMessage)) {
      errorCode = 'GEMINI_MODEL_NOT_FOUND';
      httpStatus = 404;
      userMessage = `Model AI tidak tersedia atau tidak didukung (404): ${rawMessage}`;
    } else if (errStatus === 503 || /UNAVAILABLE|high demand/i.test(rawMessage)) {
      errorCode = 'GEMINI_SERVICE_UNAVAILABLE';
      httpStatus = 503;
      userMessage = 'Server model Gemini API sedang sibuk atau mengalami lonjakan permintaan (503). Silakan coba beberapa saat lagi.';
    } else if (errStatus === 504 || /ETIMEDOUT|DEADLINE_EXCEEDED|timeout/i.test(rawMessage)) {
      errorCode = 'GEMINI_TIMEOUT';
      httpStatus = 504;
      userMessage = 'Permintaan ke Gemini API melebihi batas waktu (timeout). Silakan coba lagi atau ringkas fokus analisa.';
    }

    return res.status(httpStatus).json({
      success: false,
      code: errorCode,
      error: userMessage,
    });
  }

  const validFactors = new Set(['MAN', 'MACHINE', 'MATERIAL', 'METHOD', 'ENVIRONMENT']);
  const validStatuses = new Set(['INVESTIGATING', 'ELIMINATED', 'SELECTED']);
  const validDepts = new Set(['production', 'quality', 'warehouse', 'rnd', 'ppic', 'procurement', 'sales']);

  const fallbackPrimary =
    selectedCauses[0]?.category && validFactors.has(selectedCauses[0].category)
      ? selectedCauses[0].category
      : 'METHOD';
  const primaryFactorRaw = String(
    parsed?.primaryFactor || parsed?.fishbone5M?.primaryFactor || fallbackPrimary
  ).toUpperCase();
  const primaryFactor = (validFactors.has(primaryFactorRaw) ? primaryFactorRaw : fallbackPrimary) as
    | 'MAN'
    | 'MACHINE'
    | 'MATERIAL'
    | 'METHOD'
    | 'ENVIRONMENT';

  const fishboneHypotheses =
    analysisStage === 'WHY_CAPA'
      ? []
      : Array.isArray(parsed?.fishboneHypotheses)
      ? parsed.fishboneHypotheses
          .slice(0, 15)
          .map((h: any) => {
            const catRaw = String(h?.category || 'METHOD').toUpperCase();
            const statusRaw = String(h?.status || 'INVESTIGATING').toUpperCase();
            return {
              category: (validFactors.has(catRaw) ? catRaw : 'METHOD') as
                | 'MAN'
                | 'MACHINE'
                | 'MATERIAL'
                | 'METHOD'
                | 'ENVIRONMENT',
              factorTitle: String(h?.factorTitle || '').trim(),
              investigationNotes: String(h?.investigationNotes || '').trim(),
              status: (
                analysisStage === 'FISHBONE' && !validStatuses.has(statusRaw)
                  ? 'INVESTIGATING'
                  : validStatuses.has(statusRaw)
                  ? statusRaw
                  : 'INVESTIGATING'
              ) as 'INVESTIGATING' | 'ELIMINATED' | 'SELECTED',
            };
          })
          .filter((h: any) => Boolean(h.factorTitle))
      : [];

  const whyChains =
    analysisStage === 'FISHBONE'
      ? []
      : Array.isArray(parsed?.whyChains)
      ? parsed.whyChains
          .slice(0, 10)
          .map((c: any) => {
            const catRaw = String(c?.category || primaryFactor).toUpperCase();
            const rawStepDetails = Array.isArray(c?.stepDetails)
              ? c.stepDetails
                  .slice(0, 12)
                  .map((sd: any) => ({
                    why: String(sd?.why || '').trim(),
                    because: String(sd?.because || '').trim(),
                  }))
                  .filter((sd: any) => Boolean(sd.why || sd.because))
              : Array.isArray(c?.steps)
              ? c.steps
                  .slice(0, 12)
                  .map((s: any) => {
                    const txt = String(s || '').trim();
                    return { why: txt.endsWith('?') ? txt : '', because: txt.endsWith('?') ? '' : txt };
                  })
                  .filter((sd: any) => Boolean(sd.why || sd.because))
              : [];
            const steps = rawStepDetails.map((sd: { why: string; because: string }) =>
              sd.why && sd.because
                ? `Why: ${sd.why} | Because: ${sd.because}`
                : sd.why
                ? `Why: ${sd.why}`
                : `Because: ${sd.because}`
            );
            const lastDetail = rawStepDetails[rawStepDetails.length - 1];
            return {
              hypothesisId: String(c?.hypothesisId || '').trim() || undefined,
              category: (validFactors.has(catRaw) ? catRaw : primaryFactor) as
                | 'MAN'
                | 'MACHINE'
                | 'MATERIAL'
                | 'METHOD'
                | 'ENVIRONMENT',
              causeTitle: String(c?.causeTitle || '').trim(),
              steps,
              stepDetails: rawStepDetails,
              branchRootCause: String(
                c?.branchRootCause || lastDetail?.because || steps[steps.length - 1] || ''
              ).trim(),
            };
          })
          .filter((c: any) => Boolean(c.causeTitle) && c.stepDetails.length > 0)
      : [];

  const sumCat = (cat: string) =>
    (fishboneHypotheses.length > 0 ? fishboneHypotheses : selectedCauses)
      .filter((h: any) => h.category === cat)
      .map((h: any) => (h.investigationNotes ? `${h.factorTitle} (${h.investigationNotes})` : h.factorTitle))
      .join('; ');

  const leadDetails = whyChains[0]?.stepDetails || [];
  const formatLead = (idx: number) => {
    const d = leadDetails[idx];
    if (!d) return '';
    return d.why && d.because ? `${d.why} ${d.because}` : d.why || d.because;
  };
  const normalized = {
    problemStatement: String(
      parsed?.problemStatement || existingRootCause?.problemStatement || ''
    ).trim(),
    fiveWhys: {
      why1: formatLead(0),
      why2: formatLead(1),
      why3: formatLead(2),
      why4: formatLead(3),
      why5:
        leadDetails.length > 5
          ? leadDetails
              .slice(4)
              .map((d: any) => (d.why && d.because ? `${d.why} ${d.because}` : d.why || d.because))
              .join(' -> ')
          : formatLead(4),
    },
    fishbone5M: {
      primaryFactor,
      man: sumCat('MAN'),
      machine: sumCat('MACHINE'),
      material: sumCat('MATERIAL'),
      method: sumCat('METHOD'),
      environment: sumCat('ENVIRONMENT'),
    },
    fishboneHypotheses,
    whyChains,
    rootCauseSummary:
      analysisStage === 'FISHBONE' ? '' : String(parsed?.rootCauseSummary || '').trim(),
    analyticalNotes: String(parsed?.analyticalNotes || '').trim(),
    suggestedEffectivenessCriteria:
      analysisStage === 'FISHBONE'
        ? ''
        : String(parsed?.suggestedEffectivenessCriteria || '').trim(),
    capaRecommendations:
      analysisStage === 'FISHBONE'
        ? []
        : Array.isArray(parsed?.capaRecommendations)
        ? parsed.capaRecommendations.slice(0, 6).map((c: any) => {
            const dept = String(c?.recommendedDepartment || 'quality').toLowerCase();
            const actionType =
              String(c?.actionType || 'CORRECTIVE').toUpperCase() === 'PREVENTIVE'
                ? 'PREVENTIVE'
                : 'CORRECTIVE';
            const dueDays = Math.min(60, Math.max(1, Number(c?.suggestedDueDays) || 7));
            return {
              actionType,
              title: String(c?.title || '').trim(),
              description: String(c?.description || '').trim(),
              recommendedDepartment: validDepts.has(dept) ? dept : 'quality',
              suggestedDueDays: dueDays,
              rationale: String(c?.rationale || '').trim(),
            };
          })
        : [],
  };

  return res.json({ success: true, modelUsed, analysis: normalized });
});

// Guard: Guarantee all unhandled /api/* routes return JSON 404, never index.html
app.all('/api/*', (req: Request, res: Response) => {
  res.status(404).json({ error: `API route ${req.method} ${req.originalUrl} not found` });
});

app.get(['/privacy', '/privacy-policy'], (_req: Request, res: Response) => {
  const staticTarget = isProduction
    ? path.resolve(__dirname, 'dist', 'privacy.html')
    : path.resolve(__dirname, 'public', 'privacy.html');
  res.sendFile(staticTarget);
});

// -------------------------------------------------------------
// VITE DEV SERVER / PRODUCTION STATIC SERVING
// -------------------------------------------------------------
async function startServer() {
  if (!isProduction) {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: 'spa',
      })
    );
    vitePromise.catch((err) => {
      console.error('[LMS DDMP] Vite dev middleware failed to initialize:', err);
    });
    app.use(async (req: Request, res: Response, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[LMS DDMP] Server listening on port ${PORT} (Node ${process.version})`);
    console.log(`[LMS DDMP] Cloudflare D1 Storage Engine Active (Zero localStorage)`);
    autoMigrateDatabase()
      .then(() => {
        startDriveTokenKeepAlive();
      })
      .catch((err) => console.error('[D1 Migration] Error:', err));
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('[LMS DDMP] Fatal startup error:', err);
    process.exit(1);
  });
}

export default app;
