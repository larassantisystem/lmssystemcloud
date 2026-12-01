import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../../firebase-applet-config.json';
import { supabase } from '../auth/supabaseClient';

// Initialize Firebase App singleton safely (never re-initialize if already initialized)
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);

// Preserve existing Workspace Drive scopes
export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive',
] as const;

const provider = new GoogleAuthProvider();
GOOGLE_DRIVE_SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({
  prompt: 'select_account',
});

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

export interface DriveAuthState {
  isConnected: boolean;
  user: DriveUser | null;
  token: string | null;
}

export class DriveAuthError extends Error {
  code: string;
  isCancelled: boolean;

  constructor(
    message: string,
    code: 'AUTH_REQUIRED' | 'TOKEN_EXPIRED' | 'AUTH_CANCELLED' | 'POPUP_BLOCKED' | 'UNAUTHORIZED_DOMAIN',
    isCancelled = false
  ) {
    super(message);
    this.name = 'DriveAuthError';
    this.code = code;
    this.isCancelled = isCancelled;
  }
}

// Strictly in-memory session cache (NO localStorage, NO sessionStorage, NO DB token caching)
let cachedAccessToken: string | null = null;
let cachedUser: DriveUser | null = null;
let cachedFolderMap: { rootId?: string; subfolders: Record<string, string> } | null = null;
let isSigningIn = false;
let pendingSignInPromise: Promise<{ user: DriveUser; accessToken: string } | null> | null = null;
let legacyTokenCleanedUp = false;

type AuthStateListener = (state: DriveAuthState) => void;
const authStateListeners = new Set<AuthStateListener>();

function notifyAuthStateListeners() {
  const snapshot: DriveAuthState = {
    isConnected: Boolean(cachedAccessToken),
    user: cachedUser,
    token: cachedAccessToken,
  };
  authStateListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (err) {
      console.warn('[GoogleDrive] Listener error:', err);
    }
  });
}

async function cleanupLegacyCentralTokenOnce(): Promise<void> {
  if (legacyTokenCleanedUp) return;
  legacyTokenCleanedUp = true;
  try {
    await supabase.from('profiles').delete().eq('nik', LEGACY_CENTRAL_CONFIG_NIK);
  } catch {
    // Non-fatal: table or network may be offline
  }
}

function clearInMemorySession() {
  cachedAccessToken = null;
  cachedUser = null;
  cachedFolderMap = null;
  notifyAuthStateListeners();
}

export interface DriveFetchOptions {
  interactiveAuth?: boolean;
}

async function ensureSessionToken(interactiveAuth: boolean): Promise<string> {
  if (cachedAccessToken) {
    return cachedAccessToken;
  }

  if (!interactiveAuth) {
    throw new DriveAuthError(
      'Sesi Google Drive belum aktif. Silakan klik Sign in with Google.',
      'AUTH_REQUIRED'
    );
  }

  const signInResult = await googleDriveService.signInWithGoogleDrive();
  if (!signInResult?.accessToken) {
    throw new DriveAuthError(
      'Autentikasi Google Drive dibatalkan.',
      'AUTH_CANCELLED',
      true
    );
  }
  return signInResult.accessToken;
}

async function authorizedDriveFetch(
  url: string,
  init: RequestInit = {},
  options: DriveFetchOptions = {}
): Promise<Response> {
  const { interactiveAuth = true } = options;

  let activeToken = await ensureSessionToken(interactiveAuth);

  const executeWithToken = (token: string) => {
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, {
      ...init,
      headers,
    });
  };

  let response = await executeWithToken(activeToken);

  if (response.status === 401) {
    // Only invalidate if another concurrent request has not already rotated the token
    if (cachedAccessToken === activeToken) {
      clearInMemorySession();
    }

    if (!interactiveAuth) {
      throw new DriveAuthError(
        'Sesi Google Drive telah kedaluwarsa (401). Silakan login ulang dengan Google.',
        'TOKEN_EXPIRED'
      );
    }

    // Re-authenticate once via single-flight popup lock or reuse already-refreshed token
    const freshToken =
      cachedAccessToken && cachedAccessToken !== activeToken
        ? cachedAccessToken
        : (await googleDriveService.signInWithGoogleDrive())?.accessToken;

    if (!freshToken) {
      throw new DriveAuthError(
        'Login ulang Google Drive dibatalkan.',
        'AUTH_CANCELLED',
        true
      );
    }

    activeToken = freshToken;
    response = await executeWithToken(activeToken);
  }

  return response;
}

export const googleDriveService = {
  // Initialize Firebase auth state listener (strictly in-memory token lifecycle)
  initAuth: (
    onAuthSuccess?: (user: DriveUser, token: string) => void,
    onAuthFailure?: () => void
  ) => {
    void cleanupLegacyCentralTokenOnce();

    const unsubscribeFirebase = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser && cachedAccessToken) {
        if (!cachedUser) {
          cachedUser = {
            displayName: firebaseUser.displayName,
            email: firebaseUser.email,
            emailAddress: firebaseUser.email,
            photoURL: firebaseUser.photoURL,
            photoLink: firebaseUser.photoURL,
          };
        }
        notifyAuthStateListeners();
        if (onAuthSuccess && cachedUser) {
          onAuthSuccess(cachedUser, cachedAccessToken);
        }
      } else if (!isSigningIn) {
        if (!firebaseUser) {
          cachedAccessToken = null;
          cachedUser = null;
          cachedFolderMap = null;
        }
        notifyAuthStateListeners();
        if (onAuthFailure) {
          onAuthFailure();
        }
      }
    });

    const listener: AuthStateListener = (state) => {
      if (state.isConnected && state.user && state.token) {
        onAuthSuccess?.(state.user, state.token);
      } else if (!isSigningIn) {
        onAuthFailure?.();
      }
    };
    authStateListeners.add(listener);

    return () => {
      unsubscribeFirebase();
      authStateListeners.delete(listener);
    };
  },

  subscribeAuthState: (listener: AuthStateListener): (() => void) => {
    authStateListeners.add(listener);
    listener({
      isConnected: Boolean(cachedAccessToken),
      user: cachedUser,
      token: cachedAccessToken,
    });
    return () => {
      authStateListeners.delete(listener);
    };
  },

  // Interactive Google Sign-In with popup (single-flight locked)
  signInWithGoogleDrive: async (): Promise<{ user: DriveUser; accessToken: string } | null> => {
    if (pendingSignInPromise) {
      return pendingSignInPromise;
    }

    pendingSignInPromise = (async () => {
      try {
        isSigningIn = true;
        const result = await signInWithPopup(auth, provider);
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (!credential?.accessToken) {
          throw new Error('Gagal memperoleh access token Google Drive dari autentikasi.');
        }

        const normalizedUser: DriveUser = {
          displayName: result.user.displayName || 'Akun Google Drive',
          email: result.user.email,
          emailAddress: result.user.email,
          photoURL: result.user.photoURL,
          photoLink: result.user.photoURL,
        };

        cachedAccessToken = credential.accessToken;
        cachedUser = normalizedUser;
        cachedFolderMap = null;
        notifyAuthStateListeners();
        void cleanupLegacyCentralTokenOnce();

        return { user: normalizedUser, accessToken: cachedAccessToken };
      } catch (error: any) {
        if (
          error?.code === 'auth/popup-closed-by-user' ||
          error?.code === 'auth/cancelled-popup-request'
        ) {
          console.info('[GoogleDrive] Sign-in popup ditutup atau dibatalkan oleh pengguna.');
          return null;
        }
        if (error?.code === 'auth/popup-blocked') {
          throw new DriveAuthError(
            'Popup login Google diblokir oleh browser. Harap izinkan pop-up pada peramban Anda atau klik tombol Sign in with Google secara manual.',
            'POPUP_BLOCKED'
          );
        }
        if (error?.code === 'auth/unauthorized-domain') {
          const hostname = typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
          throw new DriveAuthError(
            `Domain (${hostname}) belum diizinkan di Authorized Domains Firebase Console.`,
            'UNAUTHORIZED_DOMAIN'
          );
        }
        console.warn('[GoogleDrive] Sign-in notice:', error?.message || error);
        throw error;
      } finally {
        isSigningIn = false;
        pendingSignInPromise = null;
      }
    })();

    return pendingSignInPromise;
  },

  // Strictly in-memory token getter
  getAccessToken: async (): Promise<string | null> => {
    return cachedAccessToken;
  },

  setCachedToken: (token: string | null) => {
    cachedAccessToken = token;
    if (!token) {
      cachedFolderMap = null;
    }
    notifyAuthStateListeners();
  },

  invalidateSession: () => {
    clearInMemorySession();
  },

  signOutGoogleDrive: async (): Promise<void> => {
    try {
      await signOut(auth);
    } finally {
      clearInMemorySession();
      void cleanupLegacyCentralTokenOnce();
    }
  },

  isConnected: (): boolean => {
    return Boolean(cachedAccessToken);
  },

  getCurrentUser: (): DriveUser | null => {
    return cachedAccessToken ? cachedUser : null;
  },

  // Alias preserved for backward compatibility
  getCentralUser: (): DriveUser | null => {
    return cachedAccessToken ? cachedUser : null;
  },

  // Ensure full CPKB Folder hierarchy exists in Google Drive
  ensureCpkbFolders: async (
    options: DriveFetchOptions = {}
  ): Promise<{ rootId: string; subfolders: Record<string, string> }> => {
    const { interactiveAuth = true } = options;

    if (cachedFolderMap?.rootId && Object.keys(cachedFolderMap.subfolders).length === CPKB_FOLDERS.length) {
      return cachedFolderMap as { rootId: string; subfolders: Record<string, string> };
    }

    // 1. Find or create Root Folder
    let rootId: string | null = null;
    const rootQuery = encodeURIComponent(
      `name = '${CPKB_ROOT_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );

    const rootSearchRes = await authorizedDriveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${rootQuery}&fields=files(id,name)`,
      {},
      { interactiveAuth }
    );

    if (rootSearchRes.ok) {
      const data = await rootSearchRes.json();
      if (data.files && data.files.length > 0) {
        rootId = data.files[0].id;
      }
    } else {
      const errJson = await rootSearchRes.json().catch(() => ({}));
      throw new Error(errJson?.error?.message || `Gagal mengakses folder Google Drive (HTTP ${rootSearchRes.status}).`);
    }

    if (!rootId) {
      const rootCreateRes = await authorizedDriveFetch(
        'https://www.googleapis.com/drive/v3/files',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: CPKB_ROOT_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
            description: 'Folder Induk Sistem Manajemen CPKB PT Larassanti Makmur Sejahtera',
          }),
        },
        { interactiveAuth }
      );
      if (rootCreateRes.ok) {
        const rootCreated = await rootCreateRes.json();
        rootId = rootCreated.id;
      } else {
        const errJson = await rootCreateRes.json().catch(() => ({}));
        throw new Error(errJson?.error?.message || 'Gagal membuat Folder Induk CPKB di Google Drive.');
      }
    }

    // 2. Find or create each Subfolder inside Root Folder
    const subfolderMap: Record<string, string> = {};

    for (const folderConfig of CPKB_FOLDERS) {
      const subQuery = encodeURIComponent(
        `name = '${folderConfig.name}' and '${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
      );

      const subSearchRes = await authorizedDriveFetch(
        `https://www.googleapis.com/drive/v3/files?q=${subQuery}&fields=files(id,name)`,
        {},
        { interactiveAuth }
      );

      let subId: string | null = null;
      if (subSearchRes.ok) {
        const subData = await subSearchRes.json();
        if (subData.files && subData.files.length > 0) {
          subId = subData.files[0].id;
        }
      }

      if (!subId) {
        const subCreateRes = await authorizedDriveFetch(
          'https://www.googleapis.com/drive/v3/files',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: folderConfig.name,
              mimeType: 'application/vnd.google-apps.folder',
              parents: [rootId],
              description: folderConfig.description,
            }),
          },
          { interactiveAuth }
        );
        if (subCreateRes.ok) {
          const subCreated = await subCreateRes.json();
          subId = subCreated.id;
        }
      }

      if (subId) {
        subfolderMap[folderConfig.key] = subId;
      }
    }

    cachedFolderMap = { rootId: rootId!, subfolders: subfolderMap };
    return cachedFolderMap as { rootId: string; subfolders: Record<string, string> };
  },

  // Get specific folder ID by CPKB key (bubbles auth errors so caller knows if re-auth occurred/failed)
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
      console.warn('[GoogleDrive] Could not resolve folder ID, falling back to root:', err);
      return null;
    }
  },

  // List files & folders from Google Drive
  listFiles: async (params?: {
    query?: string;
    folderId?: string;
    pageSize?: number;
    interactiveAuth?: boolean;
  }): Promise<DriveFileItem[]> => {
    const pageSize = params?.pageSize || 40;
    const queries: string[] = ['trashed = false'];

    if (params?.folderId) {
      queries.push(`'${params.folderId}' in parents`);
    }

    if (params?.query && params.query.trim()) {
      const cleanQ = params.query.replace(/'/g, "\\'");
      queries.push(`name contains '${cleanQ}'`);
    }

    const q = encodeURIComponent(queries.join(' and '));
    const fields = encodeURIComponent(
      'files(id, name, mimeType, size, createdTime, modifiedTime, webViewLink, iconLink, parents)'
    );
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${pageSize}&fields=${fields}&orderBy=folder,modifiedTime desc`;

    const response = await authorizedDriveFetch(
      url,
      {},
      { interactiveAuth: params?.interactiveAuth ?? true }
    );

    if (!response.ok) {
      const errJson = await response.json().catch(() => ({}));
      throw new Error(errJson?.error?.message || `Gagal mengambil daftar file: HTTP ${response.status}`);
    }

    const data = await response.json();
    return data.files || [];
  },

  // Create folder in Google Drive
  createFolder: async (
    folderName: string,
    parentFolderId?: string,
    options: DriveFetchOptions = {}
  ): Promise<DriveFileItem> => {
    const metadata: Record<string, any> = {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    };

    if (parentFolderId) {
      metadata.parents = [parentFolderId];
    }

    const response = await authorizedDriveFetch(
      'https://www.googleapis.com/drive/v3/files',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(metadata),
      },
      { interactiveAuth: options.interactiveAuth ?? true }
    );

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err?.error?.message || 'Gagal membuat folder di Google Drive.');
    }

    return await response.json();
  },

  // Upload or Backup file to Google Drive (Multipart upload)
  uploadFile: async (
    fileName: string,
    mimeType: string,
    content: string | Blob,
    parentFolderId?: string,
    folderCategory?: CpkbFolderKey,
    description?: string,
    options: DriveFetchOptions = {}
  ): Promise<DriveFileItem> => {
    const interactiveAuth = options.interactiveAuth ?? true;

    let targetFolderId = parentFolderId;
    if (!targetFolderId && folderCategory) {
      targetFolderId = (await googleDriveService.getCpkbFolderId(folderCategory, { interactiveAuth })) || undefined;
    }

    const metadata: Record<string, any> = {
      name: fileName,
      mimeType,
    };
    if (description) {
      metadata.description = description;
    }
    if (targetFolderId) {
      metadata.parents = [targetFolderId];
    }

    const boundary = '-------314159265358979323846';
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelimiter = `\r\n--${boundary}--`;

    let bodyData: Uint8Array;

    if (typeof content === 'string') {
      const multipartRequestBody =
        delimiter +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata) +
        delimiter +
        `Content-Type: ${mimeType}\r\n\r\n` +
        content +
        closeDelimiter;
      bodyData = new TextEncoder().encode(multipartRequestBody);
    } else {
      const fileData = await content.arrayBuffer();
      const fileBytes = new Uint8Array(fileData);

      const metadataString = JSON.stringify(metadata);
      const multipartHeader =
        `${delimiter}` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${metadataString}` +
        `${delimiter}` +
        `Content-Type: ${mimeType}\r\n\r\n`;

      const headerBytes = new TextEncoder().encode(multipartHeader);
      const footerBytes = new TextEncoder().encode(closeDelimiter);

      bodyData = new Uint8Array(headerBytes.length + fileBytes.length + footerBytes.length);
      bodyData.set(headerBytes, 0);
      bodyData.set(fileBytes, headerBytes.length);
      bodyData.set(footerBytes, headerBytes.length + fileBytes.length);
    }

    const response = await authorizedDriveFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,webContentLink,size,createdTime',
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: bodyData as unknown as BodyInit,
      },
      { interactiveAuth }
    );

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Gagal mengunggah file ke Google Drive (HTTP ${response.status}).`);
    }

    return await response.json();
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
      { interactiveAuth: options.interactiveAuth ?? true }
    );

    return {
      fileId: uploaded.id,
      fileName: uploaded.name || driveFileName,
      webViewLink:
        uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view?usp=drivesdk`,
      mimeType: uploaded.mimeType || file.type,
    };
  },

  // Search for CoA files in Google Drive by filename or query
  searchCoaFile: async (
    queryName: string,
    options: DriveFetchOptions = {}
  ): Promise<{ fileId: string; fileName: string; webViewLink: string } | null> => {
    const cleanName = queryName.replace(/['\\]/g, '').trim();
    if (!cleanName) return null;

    const q = encodeURIComponent(`name contains '${cleanName}' and trashed = false`);
    const res = await authorizedDriveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,webViewLink)&pageSize=5`,
      {},
      { interactiveAuth: options.interactiveAuth ?? false }
    );

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Gagal mencari dokumen di Google Drive (HTTP ${res.status}).`);
    }

    const data = await res.json();
    if (data.files && data.files.length > 0) {
      const f = data.files[0];
      return {
        fileId: f.id,
        fileName: f.name,
        webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
      };
    }

    return null;
  },

  // Delete file in Google Drive (Destructive - callers must confirm explicitly)
  deleteFile: async (fileId: string, options: DriveFetchOptions = {}): Promise<void> => {
    const response = await authorizedDriveFetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}`,
      { method: 'DELETE' },
      { interactiveAuth: options.interactiveAuth ?? true }
    );

    if (!response.ok && response.status !== 204) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err?.error?.message || 'Gagal menghapus file dari Google Drive.');
    }
  },

  // Get user storage info
  getAbout: async (
    options: DriveFetchOptions = {}
  ): Promise<{
    user?: { displayName: string; emailAddress: string; photoLink?: string };
    storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
  }> => {
    const response = await authorizedDriveFetch(
      'https://www.googleapis.com/drive/v3/about?fields=user,storageQuota',
      {},
      { interactiveAuth: options.interactiveAuth ?? true }
    );

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err?.error?.message || 'Gagal mengambil informasi akun Google Drive.');
    }

    return await response.json();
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
