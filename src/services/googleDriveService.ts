import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App instance
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
];

const provider = new GoogleAuthProvider();
GOOGLE_DRIVE_SCOPES.forEach((scope) => provider.addScope(scope));

// In-memory token cache (never stored in localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export interface GoogleDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  iconLink?: string;
}

export interface GoogleDriveUser {
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  uid: string;
}

export const initGoogleAuth = (
  onAuthSuccess?: (user: GoogleDriveUser, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user && cachedAccessToken) {
      if (onAuthSuccess) {
        onAuthSuccess(
          {
            displayName: user.displayName,
            email: user.email,
            photoURL: user.photoURL,
            uid: user.uid,
          },
          cachedAccessToken
        );
      }
    } else {
      if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    }
  });
};

export const signInWithGoogleDrive = async (): Promise<{
  user: GoogleDriveUser;
  accessToken: string;
}> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Falha ao obter token de acesso Google Drive.');
    }

    cachedAccessToken = credential.accessToken;
    const gdUser: GoogleDriveUser = {
      displayName: result.user.displayName,
      email: result.user.email,
      photoURL: result.user.photoURL,
      uid: result.user.uid,
    };

    return { user: gdUser, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Erro na autenticação Google Drive:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getGoogleDriveAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const signOutGoogleDrive = async (): Promise<void> => {
  await firebaseSignOut(auth);
  cachedAccessToken = null;
};

export const getGoogleDriveCurrentProfile = (): GoogleDriveUser | null => {
  const current = auth.currentUser;
  if (!current || !cachedAccessToken) return null;
  return {
    displayName: current.displayName,
    email: current.email,
    photoURL: current.photoURL,
    uid: current.uid,
  };
};

/**
 * Encontra ou cria uma pasta de trabalho no Google Drive
 */
async function getOrCreateFolder(
  folderName: string,
  token: string
): Promise<string | null> {
  try {
    const q = `mimeType='application/vnd.google-apps.folder' and name='${folderName}' and trashed=false`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
    const searchRes = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!searchRes.ok) return null;
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) {
      return searchData.files[0].id;
    }

    // Criar pasta
    const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createRes.ok) return null;
    const created = await createRes.json();
    return created.id || null;
  } catch (e) {
    console.warn('Não foi possível criar/obter pasta no Drive:', e);
    return null;
  }
}

/**
 * Lista arquivos da pasta do Sistema Fábrica PRO no Google Drive
 */
export const listGoogleDriveFiles = async (
  folderName = 'Sistema Fabrica PRO'
): Promise<GoogleDriveFile[]> => {
  const token = await getGoogleDriveAccessToken();
  if (!token) throw new Error('Conecte sua conta Google Drive para listar arquivos.');

  const folderId = await getOrCreateFolder(folderName, token);
  let query = 'trashed=false';
  if (folderId) {
    query += ` and '${folderId}' in parents`;
  }

  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    query
  )}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink)&orderBy=modifiedTime desc&pageSize=50`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Falha ao listar arquivos do Drive (${res.status}).`);
  }

  const data = await res.json();
  return (data.files || []).map((f: any) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    size: f.size,
    modifiedTime: f.modifiedTime,
    webViewLink: f.webViewLink,
    iconLink: f.iconLink,
  }));
};

/**
 * Faz upload multipart de arquivo para o Google Drive
 */
export const uploadFileToGoogleDrive = async (
  blob: Blob,
  filename: string,
  mimeType = 'application/octet-stream',
  folderName = 'Sistema Fabrica PRO'
): Promise<GoogleDriveFile> => {
  const token = await getGoogleDriveAccessToken();
  if (!token) throw new Error('Conecte sua conta Google Drive para fazer upload.');

  const folderId = await getOrCreateFolder(folderName, token);

  const metadata: Record<string, any> = {
    name: filename,
    mimeType,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = '-------FabricaProBoundary' + Math.random().toString(36).substring(2);
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const metadataPart = `${delimiter}Content-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
    metadata
  )}`;
  const mediaPartHeader = `${delimiter}Content-Type: ${mimeType}\r\n\r\n`;

  const blobArrayBuffer = await blob.arrayBuffer();
  const multipartBody = new Blob(
    [
      metadataPart,
      mediaPartHeader,
      new Uint8Array(blobArrayBuffer),
      closeDelimiter,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Falha ao enviar arquivo para o Google Drive (${res.status}).`);
  }

  return await res.json();
};

/**
 * Exclui arquivo do Google Drive com confirmação do usuário obrigatória
 */
export const deleteGoogleDriveFile = async (
  fileId: string,
  fileName: string
): Promise<boolean> => {
  const token = await getGoogleDriveAccessToken();
  if (!token) throw new Error('Conecte sua conta Google Drive para excluir.');

  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok && res.status !== 204) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Falha ao excluir arquivo do Drive (${res.status}).`);
  }

  return true;
};
