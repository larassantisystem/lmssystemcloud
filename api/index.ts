// Vercel Serverless Function: Cloudflare D1 Proxy & Server-Side Google Drive OAuth Proxy
// Handles /api/* requests on Vercel deployment with zero CORS limitations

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

class ServerDriveError extends Error {
  code: 'DRIVE_NOT_CONFIGURED' | 'REFRESH_TOKEN_INVALID' | 'DRIVE_API_ERROR' | 'VALIDATION_ERROR';
  statusCode: number;

  constructor(
    message: string,
    code: 'DRIVE_NOT_CONFIGURED' | 'REFRESH_TOKEN_INVALID' | 'DRIVE_API_ERROR' | 'VALIDATION_ERROR',
    statusCode = 500
  ) {
    super(message);
    this.name = 'ServerDriveError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

let cachedDriveAccessToken: string | null = null;
let cachedDriveTokenExpiresAt = 0;
let pendingDriveRefreshPromise: Promise<string> | null = null;
let cachedServerFolderMap: { rootId: string; subfolders: Record<string, string> } | null = null;

function isNonPlaceholderEnvValue(val?: string): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (/^(YOUR_|MY_|REPLACE_|PLACEHOLDER)/i.test(trimmed)) return false;
  return true;
}

function getCloudflareConfig() {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || process.env.VITE_CLOUDFLARE_ACCOUNT_ID || '').trim();
  const databaseId = (process.env.CLOUDFLARE_DATABASE_ID || process.env.VITE_CLOUDFLARE_DATABASE_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || process.env.VITE_CLOUDFLARE_API_TOKEN || '').trim();
  return {
    accountId,
    databaseId,
    apiToken,
    configured:
      isNonPlaceholderEnvValue(accountId) &&
      isNonPlaceholderEnvValue(databaseId) &&
      isNonPlaceholderEnvValue(apiToken),
  };
}

async function executeD1Query(sql: string, params: any[] = []): Promise<{ results: any[]; meta?: any }> {
  const cf = getCloudflareConfig();
  if (!cf.configured) {
    throw new Error(
      'Cloudflare D1 credentials (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DATABASE_ID, CLOUDFLARE_API_TOKEN) belum dikonfigurasi di Vercel Environment Variables.'
    );
  }

  const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${cf.accountId}/d1/database/${cf.databaseId}/query`;
  const bodyStr = JSON.stringify({ sql, params: params.map((p) => (p === undefined ? null : p)) });
  let lastNetworkErr: any = null;
  let cfRes: globalThis.Response | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      cfRes = await fetch(cfUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cf.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: bodyStr,
        signal: AbortSignal.timeout(20000),
      });
      if (cfRes.status >= 500 || cfRes.status === 429) {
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

  if (lastNetworkErr || !cfRes) {
    const causeCode = lastNetworkErr?.cause?.code || lastNetworkErr?.code || '';
    const causeMsg = lastNetworkErr?.cause?.message || lastNetworkErr?.message || 'Unknown network error';
    throw new Error(
      `Cloudflare D1 connection failed (${causeCode ? `${causeCode}: ` : ''}${causeMsg})`
    );
  }

  const cfData: any = await cfRes.json().catch(() => ({}));
  if (!cfRes.ok || !cfData?.success) {
    throw new Error(cfData?.errors?.[0]?.message || `Cloudflare D1 query failed (HTTP ${cfRes.status})`);
  }

  const resultObj = cfData.result?.[0] || {};
  return {
    results: resultObj.results || [],
    meta: resultObj.meta,
  };
}

function getServerDriveOAuthConfig() {
  const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  const accountEmail = (process.env.GOOGLE_DRIVE_ACCOUNT_EMAIL || 'larassantisystem@gmail.com').trim();
  const configured =
    isNonPlaceholderEnvValue(clientId) &&
    isNonPlaceholderEnvValue(clientSecret) &&
    isNonPlaceholderEnvValue(refreshToken);

  return { clientId, clientSecret, refreshToken, accountEmail, configured };
}

async function getServerDriveAccessToken(forceRefresh = false): Promise<string> {
  const cfg = getServerDriveOAuthConfig();
  if (!cfg.configured) {
    throw new ServerDriveError(
      `Kredensial Refresh Token OAuth server untuk ${cfg.accountEmail} belum dikonfigurasi di Vercel Environment Variables (GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN).`,
      'DRIVE_NOT_CONFIGURED',
      503
    );
  }

  if (!forceRefresh && cachedDriveAccessToken && Date.now() < cachedDriveTokenExpiresAt - 60_000) {
    return cachedDriveAccessToken;
  }

  if (pendingDriveRefreshPromise) {
    return pendingDriveRefreshPromise;
  }

  pendingDriveRefreshPromise = (async () => {
    try {
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: cfg.refreshToken,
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
        throw new ServerDriveError(
          `Autentikasi server Google Drive (${cfg.accountEmail}) gagal (${errCode}): ${errDesc}`,
          'REFRESH_TOKEN_INVALID',
          502
        );
      }

      const expiresInSec = Number(tokenJson.expires_in) || 3500;
      cachedDriveAccessToken = String(tokenJson.access_token);
      cachedDriveTokenExpiresAt = Date.now() + expiresInSec * 1000;
      return cachedDriveAccessToken;
    } finally {
      pendingDriveRefreshPromise = null;
    }
  })();

  return pendingDriveRefreshPromise;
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

async function requireAuthenticatedAppUser(req: any, res: any, url: URL): Promise<any | null> {
  const headerNik = Array.isArray(req.headers?.['x-lms-nik'])
    ? req.headers['x-lms-nik'][0]
    : req.headers?.['x-lms-nik'];
  const rawNik = String(headerNik || url.searchParams.get('nik') || '').trim();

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
    `https://www.googleapis.com/drive/v3/files?q=${rootQuery}&fields=files(id,name)`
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
    const createRootRes = await driveAuthorizedServerFetch('https://www.googleapis.com/drive/v3/files', {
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
      `https://www.googleapis.com/drive/v3/files?q=${subQuery}&fields=files(id,name)`
    );
    let subId: string | null = null;
    if (subSearchRes.ok) {
      const subData: any = await subSearchRes.json();
      if (Array.isArray(subData.files) && subData.files.length > 0) {
        subId = subData.files[0].id;
      }
    }
    if (!subId) {
      const createSubRes = await driveAuthorizedServerFetch('https://www.googleapis.com/drive/v3/files', {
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

function handleServerDriveError(res: any, err: any, fallbackMessage: string) {
  if (err instanceof ServerDriveError) {
    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      error: err.message,
    });
  }
  return res.status(500).json({
    success: false,
    code: 'DRIVE_API_ERROR',
    error: err?.message || fallbackMessage,
  });
}

async function parseRequestJsonBody(req: any): Promise<any> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    return req.body;
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on?.('data', (chunk: any) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on?.('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
    req.on?.('error', () => resolve({}));
    setTimeout(() => resolve({}), 2000);
  });
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, x-lms-nik');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const url = new URL(req.url || '/', 'https://vercel.local');
  const rewrittenSubpath = url.searchParams.get('__path');
  const originalHeaderUrl =
    req.headers?.['x-vercel-original-url'] ||
    req.headers?.['x-invoke-path'] ||
    '';
  let resolvedPath = url.pathname;
  if (rewrittenSubpath) {
    const cleanSub = rewrittenSubpath.replace(/^\/+/, '');
    resolvedPath = cleanSub ? `/api/${cleanSub}` : '/api';
  } else if (
    (resolvedPath === '/api/index' || resolvedPath === '/api/index.ts') &&
    typeof originalHeaderUrl === 'string' &&
    originalHeaderUrl.startsWith('/api')
  ) {
    resolvedPath = new URL(originalHeaderUrl, 'https://vercel.local').pathname;
  }
  const pathname = resolvedPath.replace(/\/+$/, '') || '/';
  const method = String(req.method || 'GET').toUpperCase();

  // 1. HEALTH CHECK
  if (pathname === '/api/health') {
    const cf = getCloudflareConfig();
    return res.status(200).json({
      status: 'ok',
      engine: cf.configured ? 'Cloudflare D1 Remote Network' : 'Vercel Serverless Proxy',
      serverTime: new Date().toISOString(),
      persistentStorage: true,
      localStorageUsed: false,
    });
  }

  // 2. CLOUDFLARE STATUS
  if (pathname === '/api/cloudflare/status' && method === 'GET') {
    const cf = getCloudflareConfig();
    return res.status(200).json({
      connected: cf.configured,
      configured: cf.configured,
      mode: cf.configured ? 'Cloudflare D1 Remote Network' : 'Not Configured',
    });
  }

  // 3. CLOUDFLARE D1 QUERY PROXY
  if (pathname === '/api/d1/query' && method === 'POST') {
    try {
      const body = await parseRequestJsonBody(req);
      const { sql, params = [] } = body || {};
      if (!sql) {
        return res.status(400).json({ error: 'Missing SQL query' });
      }

      const knownGrnColumnTypes: Record<string, string> = {
        coa_drive_file_id: 'TEXT',
        coa_drive_view_link: 'TEXT',
        msds_attachment: 'TEXT',
        halal_attachment: 'TEXT',
        expiry_date: 'TEXT',
        po_number: "TEXT DEFAULT '-'",
        batch_number: "TEXT DEFAULT '-'",
        current_quantity: 'REAL DEFAULT 0',
        received_by_nik: 'TEXT',
        revert_reason: 'TEXT',
        reverted_by: 'TEXT',
        reverted_at: 'TEXT',
        actual_sample_size: 'REAL',
        actual_sample_unit: 'TEXT',
        sampled_containers: 'TEXT',
        sampled_by: 'TEXT',
        sampling_date_time: 'TEXT',
      };

      const fixedCols = new Set<string>();
      let lastErr: any = null;

      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const queryRes = await executeD1Query(sql, params);
          return res.status(200).json({
            success: true,
            results: queryRes.results,
            meta: queryRes.meta,
          });
        } catch (err: any) {
          lastErr = err;
          const errMsg = String(err?.message || '');
          const missingColMatch =
            errMsg.match(/table\s+warehouse_grn\s+has no column named\s+['"]?([a-zA-Z0-9_]+)['"]?/i) ||
            (sql.toLowerCase().includes('warehouse_grn') ? errMsg.match(/no such column:\s*['"]?([a-zA-Z0-9_]+)['"]?/i) : null);

          const missingCol = missingColMatch?.[1];
          if (missingCol && knownGrnColumnTypes[missingCol] && !fixedCols.has(missingCol)) {
            fixedCols.add(missingCol);
            try {
              await executeD1Query(`ALTER TABLE warehouse_grn ADD COLUMN ${missingCol} ${knownGrnColumnTypes[missingCol]};`);
            } catch {
              // Ignore if concurrently added
            }
            continue;
          }
          throw err;
        }
      }

      throw lastErr;
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Error executing query on Cloudflare D1' });
    }
  }

  // 4. COMPLAINTS, CAPA & PROFILES CONVENIENCE ENDPOINTS
  if (pathname === '/api/complaints' && method === 'GET') {
    try {
      const { results } = await executeD1Query('SELECT * FROM quality_complaints ORDER BY created_at DESC');
      return res.status(200).json({ data: results });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load complaints' });
    }
  }

  if (pathname === '/api/capa' && method === 'GET') {
    try {
      const { results } = await executeD1Query('SELECT * FROM capa_actions ORDER BY due_date ASC, created_at DESC');
      return res.status(200).json({ data: results });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load CAPA actions' });
    }
  }

  if (pathname === '/api/profiles' && method === 'GET') {
    try {
      const { results } = await executeD1Query(
        'SELECT id, nik, name, role, department, permissions_json, created_at, updated_at FROM profiles ORDER BY name ASC'
      );
      return res.status(200).json({ data: results });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load profiles' });
    }
  }

  // 4b. QC INSPECTION REPORTS (/api/qc & /api/qc/draft)
  if (pathname === '/api/qc' && method === 'GET') {
    try {
      const id = url.searchParams.get('id');
      if (id) {
        const { results } = await executeD1Query(
          'SELECT * FROM qc_inspection_reports WHERE id = ? OR grn_number = ? OR lot_internal_number = ? LIMIT 1',
          [id, id, id]
        );
        if (!results.length) return res.status(404).json({ error: 'QC Report not found' });
        return res.status(200).json({ data: results[0] });
      }
      const { results } = await executeD1Query(
        'SELECT * FROM qc_inspection_reports ORDER BY created_at DESC LIMIT 500'
      );
      return res.status(200).json({ data: results });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load QC reports' });
    }
  }

  if (pathname === '/api/qc' && method === 'POST') {
    try {
      const b = await parseRequestJsonBody(req);
      const grnRef = b.grnId || b.grn_id;
      const newId =
        b.id ||
        (grnRef
          ? String(grnRef).startsWith('qc-rep-')
            ? String(grnRef)
            : `qc-rep-${grnRef}`
          : `qc-rep-${Date.now()}`);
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
      const samplingJson =
        typeof b.samplingPlan === 'string'
          ? b.samplingPlan
          : JSON.stringify(b.samplingPlan || b.samplingInfo || {});
      const staffSigJson =
        typeof b.staffSignature === 'string' ? b.staffSignature : JSON.stringify(b.staffSignature || {});
      const qmSigJson =
        typeof b.qmSignature === 'string' ? b.qmSignature : JSON.stringify(b.qmSignature || {});
      const aiJson =
        typeof b.aiAssessment === 'string'
          ? b.aiAssessment
          : b.aiAssessment
            ? JSON.stringify(b.aiAssessment)
            : null;

      await executeD1Query(sql, [
        newId,
        b.grnId || b.grn_id || null,
        b.grnNumber || b.grn_number || null,
        b.reportNumber || b.report_number || b.lotInternalNumber || b.lot_internal_number || null,
        b.lotInternalNumber || b.lot_internal_number || null,
        b.materialCode || b.material_code || null,
        b.materialName || b.material_name || null,
        b.materialType || b.material_type || 'raw',
        b.batchNumber || b.batch_number || null,
        Number(b.quantityReceived || b.quantity_received || 0),
        b.unit || 'kg',
        Number(b.containerCount || b.container_count || 1),
        b.containerType || b.container_type || 'Drum / Zak',
        b.manufacturer || null,
        b.distributor || null,
        b.receivedDate || b.received_date || null,
        b.expiryDate || b.expiry_date || null,
        b.retestDate || b.retest_date || null,
        b.storageConditions || b.storage_conditions || null,
        b.status || 'QUARANTINE',
        b.decision || null,
        paramsJson,
        samplingJson,
        b.sampledContainers || b.sampled_containers || null,
        b.sampledBy || b.sampled_by || null,
        b.samplingDateTime || b.sampling_date_time || null,
        Number(b.actualSampleSize || b.actual_sample_size || 0) || null,
        b.actualSampleUnit || b.actual_sample_unit || null,
        b.staffDecision || b.staff_decision || null,
        b.staffNotes || b.staff_notes || null,
        staffSigJson,
        b.qmDecision || b.qm_decision || null,
        b.qmNotes || b.qm_notes || null,
        b.qmDeviationNumber || b.qm_deviation_number || null,
        qmSigJson,
        aiJson,
        b.revertReason || b.revert_reason || null,
        b.revertedBy || b.reverted_by || null,
        b.revertedAt || b.reverted_at || null,
      ]);
      return res.status(201).json({ success: true, id: newId });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to sync QC report' });
    }
  }

  if (pathname === '/api/qc/draft' && method === 'POST') {
    try {
      const b = await parseRequestJsonBody(req);
      const targetId =
        b.id ||
        (b.grnId ? (String(b.grnId).startsWith('qc-rep-') ? String(b.grnId) : `qc-rep-${b.grnId}`) : null);
      const grnNumber = b.grnNumber || b.grn_number;
      const lotNumber = b.lotInternalNumber || b.lot_internal_number;

      if (!targetId && !grnNumber && !lotNumber) {
        return res.status(400).json({ error: 'Missing report identifier for draft saving' });
      }

      const { results } = await executeD1Query(
        'SELECT * FROM qc_inspection_reports WHERE id = ? OR grn_number = ? OR lot_internal_number = ? LIMIT 1',
        [targetId || '', grnNumber || '', lotNumber || '']
      );
      const existing = results[0];
      const finalId = existing?.id || targetId || `qc-rep-${Date.now()}`;
      const incomingParams = Array.isArray(b.parameters)
        ? b.parameters
        : typeof b.parameters === 'string'
          ? JSON.parse(b.parameters || '[]')
          : [];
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
            b.actualSampleSize !== undefined && b.actualSampleSize !== null && !isNaN(Number(b.actualSampleSize))
              ? Number(b.actualSampleSize)
              : null,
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
            b.actualSampleSize !== undefined && b.actualSampleSize !== null && !isNaN(Number(b.actualSampleSize))
              ? Number(b.actualSampleSize)
              : null,
            b.actualSampleUnit || 'gram',
            b.retestDate || null,
            b.sampledContainers || null,
            b.samplingDateTime || null,
          ]
        );
      }

      return res.status(200).json({ success: true, id: finalId, savedAt: new Date().toISOString() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save QC draft' });
    }
  }

  // 5. SERVER-SIDE GOOGLE DRIVE OAUTH PROXY (larassantisystem@gmail.com)
  if (pathname === '/api/drive/status' && method === 'GET') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    const cfg = getServerDriveOAuthConfig();
    if (!cfg.configured) {
      return res.status(200).json({
        configured: false,
        connected: false,
        accountEmail: cfg.accountEmail,
        errorCode: 'DRIVE_NOT_CONFIGURED',
        message: `Kredensial Refresh Token OAuth server untuk ${cfg.accountEmail} belum dikonfigurasi di Vercel Environment Variables (GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN).`,
      });
    }

    try {
      const aboutRes = await driveAuthorizedServerFetch(
        'https://www.googleapis.com/drive/v3/about?fields=user,storageQuota'
      );
      if (!aboutRes.ok) {
        const errJson: any = await aboutRes.json().catch(() => ({}));
        return res.status(200).json({
          configured: true,
          connected: false,
          accountEmail: cfg.accountEmail,
          errorCode: aboutRes.status === 401 ? 'REFRESH_TOKEN_INVALID' : 'DRIVE_API_ERROR',
          message: errJson?.error?.message || `Gagal menghubungi Google Drive (HTTP ${aboutRes.status}).`,
        });
      }
      const about: any = await aboutRes.json();
      const activeEmail = about?.user?.emailAddress || cfg.accountEmail;
      return res.status(200).json({
        configured: true,
        connected: true,
        accountEmail: activeEmail,
        user: {
          displayName: about?.user?.displayName || 'Larassanti System Drive',
          email: activeEmail,
          emailAddress: activeEmail,
          photoLink: about?.user?.photoLink || null,
          photoURL: about?.user?.photoLink || null,
        },
        storageQuota: about?.storageQuota || null,
      });
    } catch (err: any) {
      return res.status(200).json({
        configured: true,
        connected: false,
        accountEmail: cfg.accountEmail,
        errorCode: err instanceof ServerDriveError ? err.code : 'DRIVE_API_ERROR',
        message: err?.message || 'Koneksi server ke Google Drive gagal.',
      });
    }
  }

  if (pathname === '/api/drive/folders/ensure' && method === 'POST') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const structure = await ensureCpkbFoldersServer();
      return res.status(200).json({ success: true, ...structure });
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal menyiapkan struktur folder CPKB di Google Drive.');
    }
  }

  if (pathname === '/api/drive/files' && method === 'GET') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const folderId = (url.searchParams.get('folderId') || '').trim();
      const query = (url.searchParams.get('query') || '').trim();
      const rawPageSize = Number(url.searchParams.get('pageSize')) || 40;
      const pageSize = Math.max(1, Math.min(1000, Math.floor(rawPageSize)));

      if (folderId && !VALID_DRIVE_ID_REGEX.test(folderId)) {
        return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format folderId tidak valid.' });
      }

      const queries: string[] = ['trashed = false'];
      if (folderId) queries.push(`'${folderId}' in parents`);
      if (query) {
        const cleanQ = query.replace(/['\\]/g, '').slice(0, 120);
        if (cleanQ) queries.push(`name contains '${cleanQ}'`);
      }

      const q = encodeURIComponent(queries.join(' and '));
      const fields = encodeURIComponent(
        'files(id, name, mimeType, size, createdTime, modifiedTime, webViewLink, iconLink, parents)'
      );
      const driveUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${pageSize}&fields=${fields}&orderBy=folder,modifiedTime desc`;

      const driveRes = await driveAuthorizedServerFetch(driveUrl);
      if (!driveRes.ok) {
        const errJson: any = await driveRes.json().catch(() => ({}));
        throw new ServerDriveError(
          errJson?.error?.message || `Gagal mengambil daftar file Google Drive (HTTP ${driveRes.status}).`,
          'DRIVE_API_ERROR',
          driveRes.status
        );
      }

      const data: any = await driveRes.json();
      return res.status(200).json({ success: true, files: data.files || [] });
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal memuat daftar berkas Google Drive.');
    }
  }

  const folderNamesMatch = pathname.match(/^\/api\/drive\/folders\/([^/]+)\/names$/);
  if (folderNamesMatch && method === 'GET') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const folderId = decodeURIComponent(folderNamesMatch[1] || '').trim();
      if (!VALID_DRIVE_ID_REGEX.test(folderId)) {
        return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Format folderId tidak valid.' });
      }

      const names: string[] = [];
      let pageToken: string | undefined = undefined;
      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
      const fields = encodeURIComponent('nextPageToken,files(id,name)');

      do {
        const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const driveUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1000&fields=${fields}${tokenParam}`;
        const driveRes = await driveAuthorizedServerFetch(driveUrl);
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

      return res.status(200).json({ success: true, names });
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal memindai nama berkas di Google Drive.');
    }
  }

  if (pathname === '/api/drive/folders' && method === 'POST') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const body = await parseRequestJsonBody(req);
      const folderName = String(body?.folderName || '').trim().slice(0, 200);
      const parentFolderId = body?.parentFolderId ? String(body.parentFolderId).trim() : '';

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
      if (parentFolderId) metadata.parents = [parentFolderId];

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
      return res.status(201).json(created);
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal membuat folder di Google Drive.');
    }
  }

  if (pathname === '/api/drive/upload' && method === 'POST') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const body = await parseRequestJsonBody(req);
      const {
        fileName: rawFileName,
        mimeType: rawMimeType,
        contentBase64,
        contentText,
        parentFolderId,
        folderCategory,
        description,
      } = body || {};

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

      const metadata: Record<string, any> = { name: fileName, mimeType };
      if (description && typeof description === 'string') {
        metadata.description = description.slice(0, 1000);
      }
      if (targetFolderId) {
        metadata.parents = [targetFolderId];
      }

      const buildMultipartBody = (metaObj: Record<string, any>) => {
        const boundary = '-------314159265358979323846';
        const headerStr =
          `\r\n--${boundary}\r\n` +
          `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify(metaObj)}` +
          `\r\n--${boundary}\r\n` +
          `Content-Type: ${mimeType}\r\n\r\n`;
        const footerStr = `\r\n--${boundary}--`;
        return {
          boundary,
          bodyBuffer: Buffer.concat([
            Buffer.from(headerStr, 'utf8'),
            fileBuffer,
            Buffer.from(footerStr, 'utf8'),
          ]),
        };
      };

      const firstPayload = buildMultipartBody(metadata);
      let driveRes = await driveAuthorizedServerFetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,webContentLink,size,createdTime',
        {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${firstPayload.boundary}` },
          body: firstPayload.bodyBuffer,
        }
      );

      if (driveRes.status === 404 && folderCategory && !parentFolderId) {
        cachedServerFolderMap = null;
        const freshStructure = await ensureCpkbFoldersServer();
        const freshFolderId = freshStructure.subfolders[folderCategory as ServerCpkbFolderKey] || freshStructure.rootId;
        metadata.parents = [freshFolderId];
        const retryPayload = buildMultipartBody(metadata);
        driveRes = await driveAuthorizedServerFetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,webContentLink,size,createdTime',
          {
            method: 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${retryPayload.boundary}` },
            body: retryPayload.bodyBuffer,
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
      return res.status(201).json(uploaded);
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal mengunggah berkas ke Google Drive.');
    }
  }

  if (pathname === '/api/drive/search' && method === 'GET') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const cleanName = (url.searchParams.get('q') || '').replace(/['\\]/g, '').trim().slice(0, 120);
      if (!cleanName) {
        return res.status(200).json({ success: true, file: null });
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
        return res.status(200).json({
          success: true,
          file: {
            fileId: f.id,
            fileName: f.name,
            webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
          },
        });
      }

      return res.status(200).json({ success: true, file: null });
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal mencari berkas di Google Drive.');
    }
  }

  const fileContentMatch = pathname.match(/^\/api\/drive\/files\/([^/]+)\/content$/);
  if (fileContentMatch && method === 'GET') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const fileId = decodeURIComponent(fileContentMatch[1] || '').trim();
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
      return res.status(200).send(buf);
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal memuat konten berkas dari Google Drive.');
    }
  }

  const fileDeleteMatch = pathname.match(/^\/api\/drive\/files\/([^/]+)$/);
  if (fileDeleteMatch && method === 'DELETE') {
    const profile = await requireAuthenticatedAppUser(req, res, url);
    if (!profile) return;

    try {
      const fileId = decodeURIComponent(fileDeleteMatch[1] || '').trim();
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

      return res.status(200).json({ success: true });
    } catch (err: any) {
      return handleServerDriveError(res, err, 'Gagal menghapus file dari Google Drive.');
    }
  }

  return res.status(404).json({ error: `Not found: ${req.url}` });
}
