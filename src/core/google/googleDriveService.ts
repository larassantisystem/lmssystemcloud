import { authService } from '../auth/authService';
import { supabase } from '../auth/supabaseClient';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive',
] as const;

export const DEFAULT_DRIVE_ACCOUNT_EMAIL = 'larassantisystem@gmail.com';
const LEGACY_CENTRAL_CONFIG_NIK = 'SYSTEM_GDRIVE_CENTRAL';

// Standard CPKB Folder Structure Constants
export const CPKB_ROOT_FOLDER_NAME = 'Sistem CPKB PT Larassanti Makmur Sejahtera';
export const CPKB_ROOT_FOLDER = CPKB_ROOT_FOLDER_NAME;
export const CPKB_COA_FOLDER = '01 - Dokumen CoA Bahan Baku & Kemas';

export const CPKB_FOLDERS = [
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

export type CpkbFolderKey = (typeof CPKB_FOLDERS)[number]['key'];

export interface DriveUser {
  displayName?: string | null;
  email?: string | null;
  emailAddress?: string | null;
  photoURL?: string | null;
  photoLink?: string | null;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  webViewLink?: string;
  iconLink?: string;
  parents?: string[];
}

export interface DriveUploadResult {
  fileId: string;
  fileName: string;
  webViewLink: string;
  webContentLink?: string;
  mimeType: string;
}

export type DriveArchiveDocType =
  | 'qc'
  | 'ipc'
  | 'grn'
  | 'complaint_report'
  | 'complaint_response'
  | 'deviation';

export interface DriveArchiveQueueItem {
  id: string;
  doc_type: DriveArchiveDocType;
  source_id: string;
  doc_number: string;
  file_name: string;
  folder_category: CpkbFolderKey;
  parent_folder_id?: string | null;
  status: 'QUEUED' | 'PROCESSING' | 'ARCHIVED' | 'FAILED';
  retry_count: number;
  last_error?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
}

export interface DriveArchiveQueueSummary {
  queued: number;
  processing: number;
  failed: number;
  archived: number;
}

export interface DriveAuthState {
  isConnected: boolean;
  configured: boolean;
  authMode?: 'service_account' | 'oauth_refresh_token' | 'unconfigured';
  accountEmail: string;
  user: DriveUser | null;
  token: string | null;
  errorCode?: string | null;
  errorReason?: string | null;
  diagnosticHint?: string | null;
  statusMessage?: string | null;
  queuedCount?: number;
  lastRefreshAt?: string | null;
}

export interface DriveServerStatus {
  configured: boolean;
  connected: boolean;
  authMode?: 'service_account' | 'oauth_refresh_token' | 'unconfigured';
  accountEmail: string;
  user?: DriveUser | null;
  storageQuota?: { limit?: string; usage?: string; usageInDrive?: string } | null;
  errorCode?: string;
  errorReason?: string;
  diagnosticHint?: string;
  message?: string;
  queuedCount?: number;
  lastRefreshAt?: string | null;
}

export type DriveErrorCode =
  | 'AUTH_REQUIRED'
  | 'TOKEN_EXPIRED'
  | 'AUTH_CANCELLED'
  | 'POPUP_BLOCKED'
  | 'UNAUTHORIZED_DOMAIN'
  | 'DRIVE_NOT_CONFIGURED'
  | 'REFRESH_TOKEN_INVALID'
  | 'APP_AUTH_REQUIRED';

export class DriveAuthError extends Error {
  code: DriveErrorCode;
  isCancelled: boolean;

  constructor(message: string, code: DriveErrorCode, isCancelled = false) {
    super(message);
    this.name = 'DriveAuthError';
    this.code = code;
    this.isCancelled = isCancelled;
  }
}

export interface DriveFetchOptions {
  interactiveAuth?: boolean;
}

// Strictly in-memory server connection cache (NO browser tokens, NO popups)
let serverConfigured = false;
let serverConnected = false;
let serverAuthMode: 'service_account' | 'oauth_refresh_token' | 'unconfigured' = 'unconfigured';
let serverAccountEmail = DEFAULT_DRIVE_ACCOUNT_EMAIL;
let cachedUser: DriveUser | null = null;
let cachedStorageQuota: { limit?: string; usage?: string; usageInDrive?: string } | null = null;
let cachedFolderMap: { rootId?: string; subfolders: Record<string, string> } | null = null;
let lastStatusErrorCode: string | null = null;
let lastStatusErrorReason: string | null = null;
let lastStatusDiagnosticHint: string | null = null;
let lastStatusMessage: string | null = null;
let lastRefreshTimestamp: string | null = null;
let cachedQueuedCount = 0;
let cachedArchiveQueueItems: DriveArchiveQueueItem[] = [];
let hasInitializedArchiveQueue = false;
let lastDispatchedQueueSignature = '';
let lastArchiveQueueFetchedAt = 0;
const ARCHIVE_QUEUE_CACHE_TTL_MS = 15_000;
let pendingStatusPromise: Promise<DriveServerStatus> | null = null;
let pendingQueueFetchPromise: Promise<{ items: DriveArchiveQueueItem[]; summary: DriveArchiveQueueSummary }> | null = null;
let legacyTokenCleanedUp = false;
let autoRecoveryStarted = false;

type AuthStateListener = (state: DriveAuthState) => void;
const authStateListeners = new Set<AuthStateListener>();

type ArchiveQueueListener = (items: DriveArchiveQueueItem[]) => void;
const archiveQueueListeners = new Set<ArchiveQueueListener>();

function getActiveNik(): string {
  return authService.getCurrentUser()?.nik?.trim() || '';
}

function getCurrentAuthSnapshot(): DriveAuthState {
  return {
    isConnected: serverConnected,
    configured: serverConfigured,
    authMode: serverAuthMode,
    accountEmail: serverAccountEmail,
    user: serverConnected ? cachedUser : null,
    token: serverConnected ? 'server-oauth' : null,
    errorCode: lastStatusErrorCode,
    errorReason: lastStatusErrorReason,
    diagnosticHint: lastStatusDiagnosticHint,
    statusMessage: lastStatusMessage,
    queuedCount: cachedQueuedCount,
    lastRefreshAt: lastRefreshTimestamp,
  };
}

function notifyAuthStateListeners() {
  const snapshot = getCurrentAuthSnapshot();
  authStateListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (err) {
      console.warn('[GoogleDrive] Listener error:', err);
    }
  });
}

function computeQueueSignature(items: DriveArchiveQueueItem[]): string {
  return items.map((i) => `${i.id}:${i.status}:${i.retry_count}`).join('|');
}

function notifyArchiveQueueListeners(emitWindowEvent = false) {
  const snapshot = [...cachedArchiveQueueItems];
  cachedQueuedCount = snapshot.filter((i) => i.status !== 'ARCHIVED').length;
  archiveQueueListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {}
  });
  const nextSignature = computeQueueSignature(snapshot);
  if (emitWindowEvent && nextSignature !== lastDispatchedQueueSignature) {
    lastDispatchedQueueSignature = nextSignature;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('drive-archive-queue-updated', {
          detail: { pendingCount: cachedQueuedCount },
        })
      );
    }
  } else if (!hasInitializedArchiveQueue) {
    lastDispatchedQueueSignature = nextSignature;
  }
}

function ensureAutoRecoveryPolling() {
  if (autoRecoveryStarted || typeof window === 'undefined') return;
  autoRecoveryStarted = true;

  const checkSilently = () => {
    if (!getActiveNik()) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    void googleDriveService.refreshServerStatus();
  };

  setInterval(checkSilently, 60_000);
  window.addEventListener('online', checkSilently);
  window.addEventListener('focus', () => {
    if (!serverConnected) {
      checkSilently();
    }
  });
}

async function cleanupLegacyCentralTokenOnce(): Promise<void> {
  if (legacyTokenCleanedUp) return;
  legacyTokenCleanedUp = true;
  try {
    await supabase.from('profiles').delete().eq('nik', LEGACY_CENTRAL_CONFIG_NIK);
  } catch {
    // Non-fatal
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca data file sebelum diunggah.'));
    reader.readAsDataURL(blob);
  });
}

async function serverDriveFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const nik = getActiveNik();
  if (!nik) {
    throw new DriveAuthError(
      'Silakan login ke aplikasi terlebih dahulu untuk mengakses Google Drive server.',
      'APP_AUTH_REQUIRED'
    );
  }

  const headers = new Headers(init.headers || {});
  headers.set('x-lms-nik', nik);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
  });

  return res;
}

async function parseErrorResponse(res: Response, fallbackMsg: string): Promise<never> {
  const errJson = await res.json().catch(() => ({} as any));
  const code = errJson?.code as string | undefined;
  const msg = errJson?.error || errJson?.message || fallbackMsg;

  if (code === 'DRIVE_NOT_CONFIGURED') {
    serverConfigured = false;
    serverConnected = false;
    lastStatusErrorCode = code;
    lastStatusMessage = msg;
    notifyAuthStateListeners();
    throw new DriveAuthError(msg, 'DRIVE_NOT_CONFIGURED');
  }
  if (code === 'REFRESH_TOKEN_INVALID') {
    serverConfigured = true;
    serverConnected = false;
    lastStatusErrorCode = code;
    lastStatusMessage = msg;
    notifyAuthStateListeners();
    throw new DriveAuthError(msg, 'REFRESH_TOKEN_INVALID');
  }
  if (code === 'APP_AUTH_REQUIRED' || code === 'APP_AUTH_INVALID' || res.status === 401) {
    throw new DriveAuthError(msg, 'APP_AUTH_REQUIRED');
  }

  throw new Error(msg);
}

export const googleDriveService = {
  // Initialize headless server-side Drive status check (never opens popups)
  initAuth: (
    onAuthSuccess?: (user: DriveUser, token: string) => void,
    onAuthFailure?: () => void
  ) => {
    void cleanupLegacyCentralTokenOnce();

    const listener: AuthStateListener = (state) => {
      if (state.isConnected && state.user && state.token) {
        onAuthSuccess?.(state.user, state.token);
      } else {
        onAuthFailure?.();
      }
    };
    authStateListeners.add(listener);

    if (getActiveNik()) {
      ensureAutoRecoveryPolling();
      void googleDriveService.refreshServerStatus();
      void googleDriveService.getArchiveQueue(false).catch(() => {});
    } else {
      onAuthFailure?.();
    }

    return () => {
      authStateListeners.delete(listener);
    };
  },

  subscribeAuthState: (listener: AuthStateListener): (() => void) => {
    authStateListeners.add(listener);
    listener(getCurrentAuthSnapshot());
    if (getActiveNik()) {
      ensureAutoRecoveryPolling();
      if (!pendingStatusPromise && !serverConnected) {
        void googleDriveService.refreshServerStatus();
      }
    }
    return () => {
      authStateListeners.delete(listener);
    };
  },

  subscribeArchiveQueue: (listener: ArchiveQueueListener): (() => void) => {
    archiveQueueListeners.add(listener);
    listener([...cachedArchiveQueueItems]);
    if (getActiveNik() && !pendingQueueFetchPromise) {
      void googleDriveService.getArchiveQueue(false).catch(() => {});
    }
    return () => {
      archiveQueueListeners.delete(listener);
    };
  },

  getArchiveQueueSnapshot: (): DriveArchiveQueueItem[] => {
    return [...cachedArchiveQueueItems];
  },

  refreshServerStatus: async (): Promise<DriveServerStatus> => {
    if (pendingStatusPromise) {
      return pendingStatusPromise;
    }

    const nik = getActiveNik();
    if (!nik) {
      serverConnected = false;
      cachedUser = null;
      lastStatusErrorCode = 'APP_AUTH_REQUIRED';
      lastStatusMessage = 'Sesi aplikasi belum aktif.';
      notifyAuthStateListeners();
      return {
        configured: serverConfigured,
        connected: false,
        accountEmail: serverAccountEmail,
        errorCode: 'APP_AUTH_REQUIRED',
        message: lastStatusMessage,
      };
    }

    pendingStatusPromise = (async () => {
      try {
        const res = await serverDriveFetch('/api/drive/status');
        const data: DriveServerStatus = await res.json().catch(() => ({
          configured: false,
          connected: false,
          accountEmail: DEFAULT_DRIVE_ACCOUNT_EMAIL,
          errorCode: 'DRIVE_API_ERROR',
          message: 'Gagal memeriksa status Google Drive di server.',
        }));

        serverConfigured = Boolean(data.configured);
        serverConnected = Boolean(data.connected);
        serverAuthMode = data.authMode || (serverConfigured ? 'oauth_refresh_token' : 'unconfigured');
        serverAccountEmail = data.accountEmail || DEFAULT_DRIVE_ACCOUNT_EMAIL;
        cachedStorageQuota = data.storageQuota || null;
        if (typeof data.queuedCount === 'number') {
          cachedQueuedCount = data.queuedCount;
        }
        lastRefreshTimestamp = data.lastRefreshAt || null;
        lastStatusErrorCode = data.connected ? null : data.errorCode || (data as any).code || null;
        lastStatusErrorReason = data.connected ? null : data.errorReason || null;
        lastStatusDiagnosticHint = data.connected ? null : data.diagnosticHint || null;
        lastStatusMessage = data.connected
          ? null
          : res.status === 404
          ? 'Endpoint /api/drive/status belum ditemukan (404) di server ini.'
          : data.message || (data as any).error || null;

        if (data.connected) {
          cachedUser = data.user || {
            displayName: 'Larassanti System Drive',
            email: serverAccountEmail,
            emailAddress: serverAccountEmail,
          };
        } else {
          cachedUser = null;
          cachedFolderMap = null;
        }

        notifyAuthStateListeners();
        return data;
      } catch (err: any) {
        serverConnected = false;
        cachedUser = null;
        lastStatusErrorCode = err?.code || 'DRIVE_API_ERROR';
        lastStatusMessage = err?.message || 'Gagal menghubungi server Google Drive.';
        notifyAuthStateListeners();
        return {
          configured: serverConfigured,
          connected: false,
          authMode: serverAuthMode,
          accountEmail: serverAccountEmail,
          errorCode: lastStatusErrorCode || undefined,
          errorReason: lastStatusErrorReason || undefined,
          diagnosticHint: lastStatusDiagnosticHint || undefined,
          message: lastStatusMessage || undefined,
          queuedCount: cachedQueuedCount,
        };
      } finally {
        pendingStatusPromise = null;
      }
    })();

    return pendingStatusPromise;
  },

  getServerStatusSnapshot: (): DriveAuthState => {
    return getCurrentAuthSnapshot();
  },

  getArchiveQueue: async (
    includeArchived = false
  ): Promise<{ items: DriveArchiveQueueItem[]; summary: DriveArchiveQueueSummary }> => {
    if (
      !includeArchived &&
      hasInitializedArchiveQueue &&
      Date.now() - lastArchiveQueueFetchedAt < ARCHIVE_QUEUE_CACHE_TTL_MS
    ) {
      const items = [...cachedArchiveQueueItems];
      return {
        items,
        summary: {
          queued: items.filter((i) => i.status === 'QUEUED').length,
          processing: items.filter((i) => i.status === 'PROCESSING').length,
          failed: items.filter((i) => i.status === 'FAILED').length,
          archived: items.filter((i) => i.status === 'ARCHIVED').length,
        },
      };
    }

    if (!includeArchived && pendingQueueFetchPromise) {
      return pendingQueueFetchPromise;
    }

    const runFetch = async () => {
      const res = await serverDriveFetch(
        `/api/drive/archive-queue${includeArchived ? '?includeArchived=true' : ''}`
      );
      if (!res.ok) {
        await parseErrorResponse(res, 'Gagal memuat antrean arsip Google Drive.');
      }
      const data = await res.json();
      const items: DriveArchiveQueueItem[] = Array.isArray(data.items) ? data.items : [];
      if (!includeArchived) {
        const hadInitialized = hasInitializedArchiveQueue;
        cachedArchiveQueueItems = items;
        lastArchiveQueueFetchedAt = Date.now();
        hasInitializedArchiveQueue = true;
        notifyArchiveQueueListeners(hadInitialized);
      }
      return {
        items,
        summary: data.summary || {
          queued: items.filter((i) => i.status === 'QUEUED').length,
          processing: items.filter((i) => i.status === 'PROCESSING').length,
          failed: items.filter((i) => i.status === 'FAILED').length,
          archived: items.filter((i) => i.status === 'ARCHIVED').length,
        },
      };
    };

    if (!includeArchived) {
      pendingQueueFetchPromise = runFetch().finally(() => {
        pendingQueueFetchPromise = null;
      });
      return pendingQueueFetchPromise;
    }
    return runFetch();
  },

  enqueueArchiveItem: async (input: {
    docType: DriveArchiveDocType;
    sourceId: string;
    docNumber: string;
    fileName: string;
    folderCategory: CpkbFolderKey;
    parentFolderId?: string | null;
    lastError?: string | null;
  }): Promise<DriveArchiveQueueItem | null> => {
    const res = await serverDriveFetch('/api/drive/archive-queue', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      return null;
    }
    const data = await res.json().catch(() => ({}));
    const item: DriveArchiveQueueItem | null = data.item || null;
    if (item) {
      const idx = cachedArchiveQueueItems.findIndex((x) => x.id === item.id);
      if (idx >= 0) {
        cachedArchiveQueueItems[idx] = item;
      } else {
        cachedArchiveQueueItems = [...cachedArchiveQueueItems, item];
      }
      hasInitializedArchiveQueue = true;
      lastArchiveQueueFetchedAt = Date.now();
      notifyArchiveQueueListeners(true);
      notifyAuthStateListeners();
    }
    return item;
  },

  updateArchiveQueueItem: async (
    id: string,
    patch: { status: 'QUEUED' | 'PROCESSING' | 'ARCHIVED' | 'FAILED'; incrementRetry?: boolean; lastError?: string | null }
  ): Promise<DriveArchiveQueueItem | null> => {
    const res = await serverDriveFetch(`/api/drive/archive-queue/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    const item: DriveArchiveQueueItem | null = data.item || null;
    if (patch.status === 'ARCHIVED') {
      cachedArchiveQueueItems = cachedArchiveQueueItems.filter((x) => x.id !== id);
    } else if (item) {
      const idx = cachedArchiveQueueItems.findIndex((x) => x.id === id);
      if (idx >= 0) {
        cachedArchiveQueueItems[idx] = item;
      }
    }
    hasInitializedArchiveQueue = true;
    lastArchiveQueueFetchedAt = Date.now();
    notifyArchiveQueueListeners(true);
    notifyAuthStateListeners();
    return item;
  },

  removeArchiveQueueItem: async (id: string): Promise<void> => {
    await serverDriveFetch(`/api/drive/archive-queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    cachedArchiveQueueItems = cachedArchiveQueueItems.filter((x) => x.id !== id);
    hasInitializedArchiveQueue = true;
    lastArchiveQueueFetchedAt = Date.now();
    notifyArchiveQueueListeners(true);
    notifyAuthStateListeners();
  },

  // Zero-popup replacement: checks server OAuth connection cleanly without browser popup
  signInWithGoogleDrive: async (): Promise<{ user: DriveUser; accessToken: string } | null> => {
    const status = await googleDriveService.refreshServerStatus();
    if (!status.connected) {
      const code =
        status.errorCode === 'DRIVE_NOT_CONFIGURED'
          ? 'DRIVE_NOT_CONFIGURED'
          : status.errorCode === 'REFRESH_TOKEN_INVALID'
          ? 'REFRESH_TOKEN_INVALID'
          : 'AUTH_REQUIRED';
      throw new DriveAuthError(
        status.message ||
          `Koneksi server Google Drive (${serverAccountEmail}) belum aktif. Pastikan Refresh Token OAuth server sudah dikonfigurasi.`,
        code
      );
    }

    const user: DriveUser = status.user || {
      displayName: 'Larassanti System Drive',
      email: status.accountEmail || serverAccountEmail,
      emailAddress: status.accountEmail || serverAccountEmail,
    };

    return { user, accessToken: 'server-oauth' };
  },

  getAccessToken: async (): Promise<string | null> => {
    if (!serverConnected && getActiveNik()) {
      await googleDriveService.refreshServerStatus();
    }
    return serverConnected ? 'server-oauth' : null;
  },

  setCachedToken: (_token: string | null) => {
    void googleDriveService.refreshServerStatus();
  },

  invalidateSession: () => {
    cachedFolderMap = null;
    void googleDriveService.refreshServerStatus();
  },

  signOutGoogleDrive: async (): Promise<void> => {
    // Connection is managed server-side for larassantisystem@gmail.com
    cachedFolderMap = null;
    await googleDriveService.refreshServerStatus();
  },

  isConnected: (): boolean => {
    return serverConnected;
  },

  getCurrentUser: (): DriveUser | null => {
    return serverConnected
      ? cachedUser || {
          displayName: 'Larassanti System Drive',
          email: serverAccountEmail,
          emailAddress: serverAccountEmail,
        }
      : null;
  },

  getCentralUser: (): DriveUser | null => {
    return googleDriveService.getCurrentUser();
  },

  getFilePreviewUrl: (fileId: string): string => {
    const nik = getActiveNik();
    return `/api/drive/files/${encodeURIComponent(fileId)}/content${nik ? `?nik=${encodeURIComponent(nik)}` : ''}`;
  },

  // Ensure full CPKB Folder hierarchy exists in Google Drive (via server proxy)
  ensureCpkbFolders: async (
    _options: DriveFetchOptions = {}
  ): Promise<{ rootId: string; subfolders: Record<string, string> }> => {
    if (
      cachedFolderMap?.rootId &&
      Object.keys(cachedFolderMap.subfolders).length === CPKB_FOLDERS.length
    ) {
      return cachedFolderMap as { rootId: string; subfolders: Record<string, string> };
    }

    const res = await serverDriveFetch('/api/drive/folders/ensure', { method: 'POST' });
    if (!res.ok) {
      await parseErrorResponse(res, `Gagal menyiapkan struktur folder CPKB (HTTP ${res.status}).`);
    }

    const data = await res.json();
    cachedFolderMap = {
      rootId: data.rootId,
      subfolders: data.subfolders || {},
    };
    serverConnected = true;
    serverConfigured = true;
    notifyAuthStateListeners();
    return cachedFolderMap as { rootId: string; subfolders: Record<string, string> };
  },

  getCpkbFolderId: async (
    key: CpkbFolderKey,
    options: DriveFetchOptions = {}
  ): Promise<string | null> => {
    try {
      const structure = await googleDriveService.ensureCpkbFolders(options);
      return structure.subfolders[key] || structure.rootId;
    } catch (err) {
      if (err instanceof DriveAuthError) {
        throw err;
      }
      console.warn('[GoogleDrive] Could not resolve folder ID:', err);
      return null;
    }
  },

  // List files & folders from Google Drive via server proxy
  listFiles: async (params?: {
    query?: string;
    folderId?: string;
    pageSize?: number;
    interactiveAuth?: boolean;
  }): Promise<DriveFileItem[]> => {
    const searchParams = new URLSearchParams();
    if (params?.folderId) searchParams.set('folderId', params.folderId);
    if (params?.query?.trim()) searchParams.set('query', params.query.trim());
    if (params?.pageSize) searchParams.set('pageSize', String(params.pageSize));

    const res = await serverDriveFetch(`/api/drive/files?${searchParams.toString()}`);
    if (!res.ok) {
      await parseErrorResponse(res, `Gagal mengambil daftar file Google Drive (HTTP ${res.status}).`);
    }

    const data = await res.json();
    serverConnected = true;
    serverConfigured = true;
    return data.files || [];
  },

  // List all non-trashed file names inside a folder (paginated for 235+ archives)
  listAllFileNamesInFolder: async (
    folderId: string,
    _options: DriveFetchOptions = {}
  ): Promise<Set<string>> => {
    const res = await serverDriveFetch(`/api/drive/folders/${encodeURIComponent(folderId)}/names`);
    if (!res.ok) {
      await parseErrorResponse(res, `Gagal memindai isi folder Google Drive (HTTP ${res.status}).`);
    }

    const data = await res.json();
    return new Set<string>(Array.isArray(data.names) ? data.names : []);
  },

  // Create folder in Google Drive via server proxy
  createFolder: async (
    folderName: string,
    parentFolderId?: string,
    _options: DriveFetchOptions = {}
  ): Promise<DriveFileItem> => {
    const res = await serverDriveFetch('/api/drive/folders', {
      method: 'POST',
      body: JSON.stringify({ folderName, parentFolderId }),
    });
    if (!res.ok) {
      await parseErrorResponse(res, 'Gagal membuat folder di Google Drive.');
    }

    return await res.json();
  },

  // Upload or Backup file to Google Drive via server proxy (zero popup)
  uploadFile: async (
    fileName: string,
    mimeType: string,
    content: string | Blob,
    parentFolderId?: string,
    folderCategory?: CpkbFolderKey,
    description?: string,
    _options: DriveFetchOptions = {}
  ): Promise<DriveFileItem> => {
    const payload: Record<string, any> = {
      fileName,
      mimeType: mimeType || 'application/octet-stream',
      parentFolderId,
      folderCategory,
      description,
    };

    if (typeof content === 'string') {
      payload.contentText = content;
    } else {
      payload.contentBase64 = await blobToBase64(content);
    }

    const res = await serverDriveFetch('/api/drive/upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      await parseErrorResponse(res, `Gagal mengunggah file ke Google Drive (HTTP ${res.status}).`);
    }

    serverConnected = true;
    serverConfigured = true;
    if (!cachedUser) {
      cachedUser = {
        displayName: 'Larassanti System Drive',
        email: serverAccountEmail,
        emailAddress: serverAccountEmail,
      };
      notifyAuthStateListeners();
    }

    return await res.json();
  },

  // Upload CoA file to standard CPKB CoA folder
  uploadCoaFile: async (
    file: File,
    metadata: {
      grnNumber?: string;
      materialName?: string;
      batchNumber?: string;
    },
    options: DriveFetchOptions = {}
  ): Promise<DriveUploadResult> => {
    const ext = file.name.split('.').pop() || 'pdf';
    const cleanBatch = metadata.batchNumber ? `_Batch-${metadata.batchNumber}` : '';
    const cleanGrn = metadata.grnNumber ? `[${metadata.grnNumber}]_` : '';
    const driveFileName = `${cleanGrn}CoA_${metadata.materialName || 'Bahan'}${cleanBatch}.${ext}`.replace(
      /[\/\\]/g,
      '-'
    );
    const description = `Sertifikat Analisis (CoA) Mutu CPKB untuk GRN ${metadata.grnNumber || '-'} (${metadata.materialName || '-'}). Batch: ${metadata.batchNumber || '-'}`;

    const uploaded = await googleDriveService.uploadFile(
      driveFileName,
      file.type || 'application/octet-stream',
      file,
      undefined,
      'coa',
      description,
      options
    );

    return {
      fileId: uploaded.id,
      fileName: uploaded.name || driveFileName,
      webViewLink: googleDriveService.getFilePreviewUrl(uploaded.id),
      mimeType: uploaded.mimeType || file.type,
    };
  },

  // Search for CoA files in Google Drive via server proxy
  searchCoaFile: async (
    queryName: string,
    _options: DriveFetchOptions = {}
  ): Promise<{ fileId: string; fileName: string; webViewLink: string } | null> => {
    const cleanName = queryName.replace(/['\\]/g, '').trim();
    if (!cleanName) return null;

    const res = await serverDriveFetch(`/api/drive/search?q=${encodeURIComponent(cleanName)}`);
    if (!res.ok) {
      await parseErrorResponse(res, `Gagal mencari dokumen di Google Drive (HTTP ${res.status}).`);
    }

    const data = await res.json();
    if (!data.file?.fileId) return null;
    return {
      fileId: data.file.fileId,
      fileName: data.file.fileName,
      webViewLink: googleDriveService.getFilePreviewUrl(data.file.fileId),
    };
  },

  // Ensure dedicated subfolder inside 05 - Dokumen Regulasi & SOP CPKB for Complaints & Cosmetovigilance
  ensureComplaintFolderId: async (complaintNumber?: string): Promise<string> => {
    const regFolderId = await googleDriveService.getCpkbFolderId('regulatory');
    if (!regFolderId) {
      throw new Error('Folder Regulasi CPKB (05) di Google Drive tidak ditemukan.');
    }
    const rootChildren = await googleDriveService.listFiles({ folderId: regFolderId });
    const parentName = 'Keluhan Pelanggan & Cosmetovigilance';
    let complaintRoot = rootChildren.find(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === parentName
    );
    if (!complaintRoot) {
      complaintRoot = await googleDriveService.createFolder(parentName, regFolderId);
    }

    const cleanTicket = (complaintNumber || '').replace(/[/\\?%*:|"<>]/g, '-').trim();
    if (!cleanTicket) {
      return complaintRoot.id;
    }

    const ticketChildren = await googleDriveService.listFiles({ folderId: complaintRoot.id });
    let ticketFolder = ticketChildren.find(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === cleanTicket
    );
    if (!ticketFolder) {
      ticketFolder = await googleDriveService.createFolder(cleanTicket, complaintRoot.id);
    }
    return ticketFolder.id;
  },

  // Upload Complaint evidence image/video/document via server proxy (zero popup)
  uploadComplaintEvidenceFile: async (
    file: File,
    complaintNumber: string,
    evidenceRole: string = 'SUPPORTING_DOC',
    uploadedBy = 'User ERP'
  ) => {
    const targetFolderId = await googleDriveService.ensureComplaintFolderId(complaintNumber);
    const cleanTicket = complaintNumber.replace(/[/\\?%*:|"<>]/g, '-');
    const safeOriginal = file.name.replace(/[/\\?%*:|"<>]/g, '_');
    const driveFileName = `[${cleanTicket}]_${evidenceRole}_${safeOriginal}`;
    const uploaded = await googleDriveService.uploadFile(
      driveFileName,
      file.type || 'application/octet-stream',
      file,
      targetFolderId,
      'regulatory',
      `Lampiran bukti investigasi keluhan ${complaintNumber} (${evidenceRole}) diunggah oleh ${uploadedBy}`
    );

    const proxyUrl = googleDriveService.getFilePreviewUrl(uploaded.id);
    return {
      fileId: uploaded.id,
      fileName: uploaded.name || driveFileName,
      mimeType: uploaded.mimeType || file.type || 'application/octet-stream',
      previewUrl: proxyUrl,
      webViewLink: proxyUrl,
      evidenceRole,
      uploadedAt: new Date().toISOString(),
      uploadedBy,
    };
  },

  // Ensure dedicated subfolder inside 05 - Dokumen Regulasi & SOP CPKB for CAPA Evidence
  ensureCapaFolderId: async (capaNumber?: string): Promise<string> => {
    const regFolderId = await googleDriveService.getCpkbFolderId('regulatory');
    if (!regFolderId) {
      throw new Error('Folder Regulasi CPKB (05) di Google Drive tidak ditemukan.');
    }
    const rootChildren = await googleDriveService.listFiles({ folderId: regFolderId });
    const parentName = 'CAPA & Tindakan Perbaikan CPKB';
    let capaRoot = rootChildren.find(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === parentName
    );
    if (!capaRoot) {
      capaRoot = await googleDriveService.createFolder(parentName, regFolderId);
    }

    const cleanNum = (capaNumber || '').replace(/[/\\?%*:|"<>]/g, '-').trim();
    if (!cleanNum) {
      return capaRoot.id;
    }

    const capaChildren = await googleDriveService.listFiles({ folderId: capaRoot.id });
    let itemFolder = capaChildren.find(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === cleanNum
    );
    if (!itemFolder) {
      itemFolder = await googleDriveService.createFolder(cleanNum, capaRoot.id);
    }
    return itemFolder.id;
  },

  // Upload CAPA evidence document/photo via server proxy (zero popup)
  uploadCapaEvidenceFile: async (
    file: File,
    capaNumber: string,
    uploadedBy = 'User ERP'
  ) => {
    const targetFolderId = await googleDriveService.ensureCapaFolderId(capaNumber);
    const cleanNum = capaNumber.replace(/[/\\?%*:|"<>]/g, '-');
    const safeOriginal = file.name.replace(/[/\\?%*:|"<>]/g, '_');
    const driveFileName = `[${cleanNum}]_BUKTI_${safeOriginal}`;
    const uploaded = await googleDriveService.uploadFile(
      driveFileName,
      file.type || 'application/octet-stream',
      file,
      targetFolderId,
      'regulatory',
      `Bukti pelaksanaan CAPA ${capaNumber} diunggah oleh ${uploadedBy}`
    );

    const proxyUrl = googleDriveService.getFilePreviewUrl(uploaded.id);
    return {
      fileId: uploaded.id,
      fileName: uploaded.name || driveFileName,
      mimeType: uploaded.mimeType || file.type || 'application/octet-stream',
      previewUrl: proxyUrl,
      webViewLink: proxyUrl,
      uploadedAt: new Date().toISOString(),
      uploadedBy,
    };
  },

  // Ensure dedicated subfolder inside 05 - Dokumen Regulasi & SOP CPKB for Deviation Evidence
  ensureDeviationFolderId: async (deviationNumber?: string): Promise<string> => {
    const regFolderId = await googleDriveService.getCpkbFolderId('regulatory');
    if (!regFolderId) {
      throw new Error('Folder Regulasi CPKB (05) di Google Drive tidak ditemukan.');
    }
    const rootChildren = await googleDriveService.listFiles({ folderId: regFolderId });
    const parentName = 'Laporan Deviasi Mutu CPKB';
    let devRoot = rootChildren.find(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === parentName
    );
    if (!devRoot) {
      devRoot = await googleDriveService.createFolder(parentName, regFolderId);
    }

    const cleanNum = (deviationNumber || '').replace(/[/\\?%*:|"<>]/g, '-').trim();
    if (!cleanNum) {
      return devRoot.id;
    }

    const devChildren = await googleDriveService.listFiles({ folderId: devRoot.id });
    let itemFolder = devChildren.find(
      (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === cleanNum
    );
    if (!itemFolder) {
      itemFolder = await googleDriveService.createFolder(cleanNum, devRoot.id);
    }
    return itemFolder.id;
  },

  // Upload Deviation evidence image/video/document via server proxy (zero popup)
  uploadDeviationEvidenceFile: async (
    file: File,
    deviationNumber: string,
    evidenceRole: string = 'SUPPORTING_DOC',
    uploadedBy = 'User ERP'
  ) => {
    const targetFolderId = await googleDriveService.ensureDeviationFolderId(deviationNumber);
    const cleanNum = deviationNumber.replace(/[/\\?%*:|"<>]/g, '-');
    const safeOriginal = file.name.replace(/[/\\?%*:|"<>]/g, '_');
    const driveFileName = `[${cleanNum}]_${evidenceRole}_${safeOriginal}`;
    const uploaded = await googleDriveService.uploadFile(
      driveFileName,
      file.type || 'application/octet-stream',
      file,
      targetFolderId,
      'regulatory',
      `Lampiran bukti deviasi ${deviationNumber} (${evidenceRole}) diunggah oleh ${uploadedBy}`
    );

    const proxyUrl = googleDriveService.getFilePreviewUrl(uploaded.id);
    return {
      fileId: uploaded.id,
      fileName: uploaded.name || driveFileName,
      mimeType: uploaded.mimeType || file.type || 'application/octet-stream',
      previewUrl: proxyUrl,
      webViewLink: proxyUrl,
      evidenceRole,
      uploadedAt: new Date().toISOString(),
      uploadedBy,
    };
  },

  // Delete file in Google Drive via server proxy (Destructive - callers must confirm explicitly)
  deleteFile: async (fileId: string, _options: DriveFetchOptions = {}): Promise<void> => {
    const res = await serverDriveFetch(`/api/drive/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
    });
    if (!res.ok && res.status !== 204) {
      await parseErrorResponse(res, 'Gagal menghapus file dari Google Drive.');
    }
  },

  // Get server account & storage info
  getAbout: async (
    _options: DriveFetchOptions = {}
  ): Promise<{
    user?: { displayName: string; emailAddress: string; photoLink?: string };
    storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
  }> => {
    const status = await googleDriveService.refreshServerStatus();
    if (!status.connected) {
      const code =
        status.errorCode === 'DRIVE_NOT_CONFIGURED'
          ? 'DRIVE_NOT_CONFIGURED'
          : status.errorCode === 'REFRESH_TOKEN_INVALID'
          ? 'REFRESH_TOKEN_INVALID'
          : 'AUTH_REQUIRED';
      throw new DriveAuthError(
        status.message || 'Gagal mengambil informasi akun Google Drive server.',
        code
      );
    }

    return {
      user: {
        displayName: status.user?.displayName || 'Larassanti System Drive',
        emailAddress: status.accountEmail || serverAccountEmail,
        photoLink: status.user?.photoLink || undefined,
      },
      storageQuota: status.storageQuota || cachedStorageQuota || undefined,
    };
  },
};

// Unified convenience exports for CoA & Warehouse workflows
export const initDriveAuth = googleDriveService.initAuth;
export const subscribeDriveAuthState = googleDriveService.subscribeAuthState;
export const googleDriveSignIn = googleDriveService.signInWithGoogleDrive;
export const googleDriveSignOut = googleDriveService.signOutGoogleDrive;
export const getDriveAccessToken = googleDriveService.getAccessToken;
export const getDriveUser = googleDriveService.getCurrentUser;
export const isDriveConnected = googleDriveService.isConnected;
export const uploadCoaFileToDrive = googleDriveService.uploadCoaFile;
export const searchCoaFileInDrive = googleDriveService.searchCoaFile;
