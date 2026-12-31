import type { CloudPayload, DriveSession } from '../types';
import { saveProjectState, saveState, state } from '../state';
import { closeDriveMenu, showCompactStatus, updateBadges } from './ui';

const DEFAULT_GOOGLE_CLIENT_ID =
  '171365058113-v61r6pknmjnmsim32nu33lgel95pjjas.apps.googleusercontent.com';

const GDRIVE_AUTOSYNC_KEY = 'dangmath_gdrive_autosync';
const GDRIVE_LIVESYNC_KEY = 'dangmath_gdrive_livesync';
const GDRIVE_SESSION_KEY = 'dangmath_gdrive_session_v21';
const GDRIVE_DEVICE_ID_KEY = 'dangmath_device_id';
const GDRIVE_FILENAME = 'dangmath_cloud_data.json';
const GDRIVE_SCOPES =
  'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: Record<string, unknown>) => {
            requestAccessToken: (opts?: Record<string, unknown>) => void;
          };
          revoke: (token: string, cb: () => void) => void;
        };
      };
    };
  }
}

export interface DriveSyncHooks {
  onDataPulled?: () => void;
}
let hooks: DriveSyncHooks = {};
export function setDriveHooks(h: DriveSyncHooks): void {
  hooks = h;
}

function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(GDRIVE_DEVICE_ID_KEY);
  if (!id) {
    id = 'dev_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
    localStorage.setItem(GDRIVE_DEVICE_ID_KEY, id);
  }
  return id;
}
const DEVICE_ID = getOrCreateDeviceId();

let gdriveAccessToken: string | null = null;
let gdriveTokenExpiresAt = 0;
let gdriveUserEmail: string | null = null;
let gdriveFileId: string | null = null;
let gdriveLastModifiedTime: string | null = null;
let gdriveAutoSyncTimer: number | null = null;
let gdriveLivePollTimer: number | null = null;
let gdriveRefreshTimer: number | null = null;
let gdriveSyncing = false;
let lastLocalEditAt = 0;

function persistDriveSession(): void {
  const sess: DriveSession = {
    accessToken: gdriveAccessToken || '',
    expiresAt: gdriveTokenExpiresAt || 0,
    email: gdriveUserEmail || '',
    fileId: gdriveFileId || '',
    lastModifiedTime: gdriveLastModifiedTime || '',
  };
  try {
    localStorage.setItem(GDRIVE_SESSION_KEY, JSON.stringify(sess));
  } catch {
    // ignore quota error
  }
}

function clearDriveSessionStorage(): void {
  try {
    localStorage.removeItem(GDRIVE_SESSION_KEY);
  } catch {
    // ignore
  }
}

function setLiveInfoText(msg: string): void {
  const el = document.getElementById('gdrive-live-info');
  if (el) el.textContent = msg;
}

export function initDriveSync(): void {
  const autoChk = document.getElementById('chk-gdrive-autosync') as HTMLInputElement | null;
  const savedAuto = localStorage.getItem(GDRIVE_AUTOSYNC_KEY);
  if (autoChk && savedAuto !== null) autoChk.checked = savedAuto === 'true';

  const liveChk = document.getElementById('chk-gdrive-livesync') as HTMLInputElement | null;
  const savedLive = localStorage.getItem(GDRIVE_LIVESYNC_KEY);
  if (liveChk && savedLive !== null) liveChk.checked = savedLive === 'true';

  window.addEventListener('focus', () => {
    if (gdriveAccessToken) void checkDriveRemoteUpdate(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && gdriveAccessToken) {
      void checkDriveRemoteUpdate(false);
    }
  });

  restoreSavedDriveSession();
}

function restoreSavedDriveSession(): void {
  try {
    const raw = localStorage.getItem(GDRIVE_SESSION_KEY);
    if (!raw) return;
    const sess = JSON.parse(raw) as DriveSession;
    if (!sess?.email) return;

    gdriveUserEmail = sess.email;
    gdriveFileId = sess.fileId || null;
    gdriveLastModifiedTime = sess.lastModifiedTime || null;

    if (sess.accessToken && sess.expiresAt && Date.now() < sess.expiresAt - 60000) {
      gdriveAccessToken = sess.accessToken;
      gdriveTokenExpiresAt = sess.expiresAt;
      updateDriveUI('connected');
      scheduleSilentTokenRefresh();
      startDriveLiveSync();
      window.setTimeout(() => void checkDriveRemoteUpdate(true), 1200);
    } else {
      updateDriveUI('expired');
      waitForGsiAndSilentReconnect(sess.email);
    }
  } catch {
    // ignore invalid session
  }
}

function waitForGsiAndSilentReconnect(hintEmail: string): void {
  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts++;
    if (window.google?.accounts?.oauth2) {
      window.clearInterval(timer);
      trySilentDriveReconnect(hintEmail);
    } else if (attempts > 25) {
      window.clearInterval(timer);
    }
  }, 400);
}

function trySilentDriveReconnect(hintEmail: string): void {
  if (!DEFAULT_GOOGLE_CLIENT_ID || !hintEmail || !window.google?.accounts?.oauth2) return;
  try {
    const silentClient = window.google.accounts.oauth2.initTokenClient({
      client_id: DEFAULT_GOOGLE_CLIENT_ID,
      scope: GDRIVE_SCOPES,
      hint: hintEmail,
      callback: (resp: { error?: string; access_token?: string; expires_in?: string }) => {
        if (resp.error || !resp.access_token) {
          updateDriveUI('expired');
          return;
        }
        const expiresInSec = parseInt(resp.expires_in || '3600', 10);
        gdriveAccessToken = resp.access_token;
        gdriveTokenExpiresAt = Date.now() + expiresInSec * 1000;
        gdriveUserEmail = hintEmail;
        persistDriveSession();
        updateDriveUI('connected');
        scheduleSilentTokenRefresh();
        startDriveLiveSync();
        void checkDriveRemoteUpdate(true);
      },
      error_callback: () => updateDriveUI('expired'),
    });
    silentClient.requestAccessToken({ prompt: '' });
  } catch {
    updateDriveUI('expired');
  }
}

function scheduleSilentTokenRefresh(): void {
  if (gdriveRefreshTimer) window.clearTimeout(gdriveRefreshTimer);
  if (!gdriveTokenExpiresAt || !gdriveUserEmail) return;
  const msUntilRefresh = Math.max(30000, gdriveTokenExpiresAt - Date.now() - 5 * 60 * 1000);
  gdriveRefreshTimer = window.setTimeout(() => {
    if (gdriveUserEmail) trySilentDriveReconnect(gdriveUserEmail);
  }, msUntilRefresh);
}

export function saveGDriveAutoSync(): void {
  const checked = !!(document.getElementById('chk-gdrive-autosync') as HTMLInputElement | null)?.checked;
  localStorage.setItem(GDRIVE_AUTOSYNC_KEY, String(checked));
}

export function saveGDriveLiveSync(): void {
  const checked = !!(document.getElementById('chk-gdrive-livesync') as HTMLInputElement | null)?.checked;
  localStorage.setItem(GDRIVE_LIVESYNC_KEY, String(checked));
  if (checked && gdriveAccessToken) {
    startDriveLiveSync();
    void checkDriveRemoteUpdate(true);
  } else {
    stopDriveLiveSync();
  }
}

function updateDriveUI(stateMode: 'connected' | 'expired' | 'disconnected', labelText?: string): void {
  const dot = document.getElementById('gdrive-dot');
  const btnLabel = document.getElementById('gdrive-btn-label');
  const badge = document.getElementById('gdrive-status-badge');
  const btnSignIn = document.getElementById('btn-gdrive-signin');
  const btnSignOut = document.getElementById('btn-gdrive-signout');
  const syncActions = document.getElementById('gdrive-sync-actions');
  const shortEmail = gdriveUserEmail ? gdriveUserEmail.split('@')[0] : 'Drive';

  if (stateMode === 'connected') {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
    if (btnLabel) btnLabel.textContent = labelText || `☁ ${shortEmail}`;
    if (badge) {
      badge.textContent = gdriveUserEmail || 'Đã kết nối';
      badge.className =
        'text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold truncate max-w-[155px]';
    }
    if (btnSignIn) btnSignIn.textContent = 'Đổi Gmail';
    btnSignOut?.classList.remove('hidden');
    syncActions?.classList.remove('hidden');
  } else if (stateMode === 'expired') {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-400';
    if (btnLabel) btnLabel.textContent = `☁ ${shortEmail}`;
    if (badge) {
      badge.textContent = `${gdriveUserEmail} (Hết phiên)`;
      badge.className =
        'text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold truncate max-w-[155px]';
    }
    if (btnSignIn) btnSignIn.textContent = 'Kết nối lại Gmail';
    btnSignOut?.classList.remove('hidden');
    syncActions?.classList.add('hidden');
    setLiveInfoText('Phiên 1 giờ đã hết — bấm "Kết nối lại Gmail" để tiếp tục đồng bộ.');
  } else {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-300';
    if (btnLabel) btnLabel.textContent = '☁ Drive';
    if (badge) {
      badge.textContent = 'Chưa đăng nhập';
      badge.className = 'text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-medium';
    }
    if (btnSignIn) btnSignIn.textContent = 'Đăng nhập Google';
    btnSignOut?.classList.add('hidden');
    syncActions?.classList.add('hidden');
    setLiveInfoText('Trạng thái: Chưa bật đồng bộ Live');
  }
}

export function signOutGoogleDrive(): void {
  if (gdriveAccessToken && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(gdriveAccessToken, () => {});
    } catch {
      // ignore
    }
  }
  gdriveAccessToken = null;
  gdriveTokenExpiresAt = 0;
  gdriveUserEmail = null;
  gdriveFileId = null;
  gdriveLastModifiedTime = null;
  if (gdriveAutoSyncTimer) window.clearTimeout(gdriveAutoSyncTimer);
  if (gdriveRefreshTimer) window.clearTimeout(gdriveRefreshTimer);
  stopDriveLiveSync();
  clearDriveSessionStorage();
  updateDriveUI('disconnected');
  showCompactStatus('Đã đăng xuất Google');
}

export function signInGoogleDrive(): void {
  if (!window.google?.accounts?.oauth2) {
    alert('Thư viện Google Identity chưa tải xong. Vui lòng kiểm tra kết nối mạng và thử lại.');
    return;
  }

  const isReconnectingSame = !gdriveAccessToken && !!gdriveUserEmail;
  const clientCfg: Record<string, unknown> = {
    client_id: DEFAULT_GOOGLE_CLIENT_ID,
    scope: GDRIVE_SCOPES,
    callback: async (resp: { error?: string; access_token?: string; expires_in?: string }) => {
      if (resp.error || !resp.access_token) {
        showCompactStatus('Hủy hoặc lỗi đăng nhập', true);
        return;
      }
      const expiresInSec = parseInt(resp.expires_in || '3600', 10);
      gdriveAccessToken = resp.access_token;
      gdriveTokenExpiresAt = Date.now() + expiresInSec * 1000;
      const prevEmail = gdriveUserEmail;
      gdriveUserEmail = null;
      showCompactStatus('☁ Đang kết nối Drive...');

      try {
        const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: 'Bearer ' + gdriveAccessToken },
        });
        if (uRes.ok) {
          const u = (await uRes.json()) as { email?: string };
          gdriveUserEmail = u.email || null;
        }
      } catch {
        // ignore userinfo error
      }

      if (gdriveUserEmail !== prevEmail) {
        gdriveFileId = null;
        gdriveLastModifiedTime = null;
      }

      persistDriveSession();
      updateDriveUI('connected');
      closeDriveMenu();
      scheduleSilentTokenRefresh();
      startDriveLiveSync();

      const existing = await findDriveBackupFile();
      if (existing) {
        gdriveFileId = existing.id;
        const isNewerRemote =
          !gdriveLastModifiedTime ||
          (existing.modifiedTime && Date.parse(existing.modifiedTime) > Date.parse(gdriveLastModifiedTime));
        persistDriveSession();

        if (isReconnectingSame && gdriveUserEmail === prevEmail) {
          if (isNewerRemote) await syncPullFromDrive(true, true);
          else showCompactStatus('✓ Đã kết nối lại Drive');
        } else {
          const modTime = existing.modifiedTime
            ? new Date(existing.modifiedTime).toLocaleString('vi-VN')
            : '';
          if (
            confirm(
              `Đã đăng nhập: ${gdriveUserEmail || 'Google Drive'}\nTìm thấy bản lưu trên Google Drive của bạn (cập nhật: ${modTime}).\n\n• Bấm OK để TẢI VỀ máy này.\n• Bấm Cancel để giữ nguyên dữ liệu hiện tại trên máy.`
            )
          ) {
            await syncPullFromDrive(false, false);
          } else {
            gdriveLastModifiedTime = existing.modifiedTime || gdriveLastModifiedTime;
            persistDriveSession();
            showCompactStatus('✓ Đã kết nối Drive');
          }
        }
      } else {
        await syncPushToDrive(true);
        showCompactStatus(`✓ Đã tạo bản lưu trên Drive (${gdriveUserEmail || 'Gmail'})`);
      }
    },
  };

  if (isReconnectingSame) clientCfg.hint = gdriveUserEmail;
  const tokenClient = window.google.accounts.oauth2.initTokenClient(clientCfg);
  tokenClient.requestAccessToken({ prompt: isReconnectingSame ? '' : 'select_account' });
}

async function findDriveBackupFile(): Promise<{ id: string; modifiedTime?: string } | null> {
  if (!gdriveAccessToken) return null;
  const q = encodeURIComponent(`name='${GDRIVE_FILENAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`;
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + gdriveAccessToken },
  });
  if (res.status === 401) {
    handleDriveTokenExpired();
    return null;
  }
  if (!res.ok) return null;
  const data = (await res.json()) as { files?: Array<{ id: string; modifiedTime?: string }> };
  return data.files && data.files.length ? data.files[0] : null;
}

function handleDriveTokenExpired(): void {
  gdriveAccessToken = null;
  gdriveTokenExpiresAt = 0;
  stopDriveLiveSync();
  persistDriveSession();
  updateDriveUI(gdriveUserEmail ? 'expired' : 'disconnected');
}

function buildCloudPayload(): CloudPayload {
  return {
    app: 'DangMath',
    version: 34,
    deviceId: DEVICE_ID,
    owner: gdriveUserEmail || '',
    updatedAt: new Date().toISOString(),
    bank: state.bank,
    staging: state.staging,
    matrixRows: state.matrixRows,
    projectFiles: state.projectFiles,
    activeFilePath: state.activeFilePath,
    openTabs: state.openTabs,
  };
}

export async function syncPushToDrive(silent = false): Promise<void> {
  if (!gdriveAccessToken || gdriveSyncing) return;
  gdriveSyncing = true;
  if (!silent) showCompactStatus('☁ Đang đẩy lên Drive...');
  try {
    if (!gdriveFileId) {
      const existing = await findDriveBackupFile();
      if (existing) gdriveFileId = existing.id;
    }
    const payloadStr = JSON.stringify(buildCloudPayload());
    const metadata = { name: GDRIVE_FILENAME, mimeType: 'application/json' };
    const boundary = '-------dangmath_boundary_v34';
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      payloadStr +
      `\r\n--${boundary}--`;

    const url = gdriveFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${gdriveFileId}?uploadType=multipart&fields=id,modifiedTime`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime`;
    const method = gdriveFileId ? 'PATCH' : 'POST';

    const res = await fetch(url, {
      method,
      headers: {
        Authorization: 'Bearer ' + gdriveAccessToken,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (res.status === 401) {
      handleDriveTokenExpired();
      if (!silent) showCompactStatus('Phiên Google hết hạn, hãy kết nối lại', true);
      return;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const saved = (await res.json()) as { id?: string; modifiedTime?: string };
    if (saved.id) gdriveFileId = saved.id;
    if (saved.modifiedTime) gdriveLastModifiedTime = saved.modifiedTime;
    persistDriveSession();

    const t = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    updateDriveUI('connected', `☁ ${t.slice(0, 5)}`);
    setLiveInfoText(`⚡ Live đang bật • Đã đẩy lên lúc ${t}`);
    if (!silent) showCompactStatus(`✓ Đã lưu lên Drive (${t.slice(0, 5)})`);
  } catch (err) {
    if (!silent) showCompactStatus('Lỗi đẩy Drive: ' + (err instanceof Error ? err.message : String(err)), true);
  } finally {
    gdriveSyncing = false;
  }
}

export async function syncPullFromDrive(silent = false, isLiveAuto = false): Promise<void> {
  if (!gdriveAccessToken || gdriveSyncing) return;
  gdriveSyncing = true;
  if (!silent) showCompactStatus('☁ Đang tải từ Drive...');
  try {
    let meta: { id: string; modifiedTime?: string } | null = null;
    if (!gdriveFileId) {
      meta = await findDriveBackupFile();
      if (!meta) {
        if (!silent) showCompactStatus('Chưa có file lưu trên Drive');
        return;
      }
      gdriveFileId = meta.id;
    } else {
      const mRes = await fetch(`https://www.googleapis.com/drive/v3/files/${gdriveFileId}?fields=id,modifiedTime`, {
        headers: { Authorization: 'Bearer ' + gdriveAccessToken },
      });
      if (mRes.ok) meta = (await mRes.json()) as { id: string; modifiedTime?: string };
    }

    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${gdriveFileId}?alt=media`, {
      headers: { Authorization: 'Bearer ' + gdriveAccessToken },
    });
    if (res.status === 401) {
      handleDriveTokenExpired();
      return;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = (await res.json()) as Partial<CloudPayload>;

    if (meta?.modifiedTime) gdriveLastModifiedTime = meta.modifiedTime;
    else if (data.updatedAt) gdriveLastModifiedTime = data.updatedAt;
    persistDriveSession();

    if (isLiveAuto && data.deviceId && data.deviceId === DEVICE_ID) return;

    if (Array.isArray(data.bank)) state.bank = data.bank;
    if (Array.isArray(data.staging)) state.staging = data.staging;
    if (Array.isArray(data.matrixRows)) state.matrixRows = data.matrixRows;
    if (Array.isArray(data.projectFiles) && data.projectFiles.length) {
      state.projectFiles = data.projectFiles;
      state.activeFilePath = typeof data.activeFilePath === 'string' ? data.activeFilePath : '';
      state.openTabs = Array.isArray(data.openTabs)
        ? data.openTabs.filter((p) => state.projectFiles.some((f) => f.path === p && !f.isBinary))
        : state.activeFilePath
          ? [state.activeFilePath]
          : [];
    }

    saveState(true);
    saveProjectState(true);
    updateBadges();
    hooks.onDataPulled?.();

    const t = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    updateDriveUI('connected', `☁ ${t.slice(0, 5)}`);
    setLiveInfoText(`⚡ Live đang bật • Đồng bộ từ máy khác lúc ${t}`);
    showCompactStatus(
      isLiveAuto ? `⚡ Đã đồng bộ Live (${t.slice(0, 5)})` : `✓ Đã tải ${state.bank.length} câu từ Drive`
    );
  } catch (err) {
    if (!silent) showCompactStatus('Lỗi tải Drive: ' + (err instanceof Error ? err.message : String(err)), true);
  } finally {
    gdriveSyncing = false;
  }
}

async function checkDriveRemoteUpdate(forceCheck = false): Promise<void> {
  if (!gdriveAccessToken || gdriveSyncing) return;
  const liveChk = document.getElementById('chk-gdrive-livesync') as HTMLInputElement | null;
  if (!forceCheck && liveChk && !liveChk.checked) return;
  if (!forceCheck && Date.now() - lastLocalEditAt < 2500) return;

  try {
    let remoteMeta: { id: string; modifiedTime?: string; trashed?: boolean } | null = null;
    if (gdriveFileId) {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${gdriveFileId}?fields=id,modifiedTime,trashed`,
        { headers: { Authorization: 'Bearer ' + gdriveAccessToken } }
      );
      if (res.status === 401) {
        handleDriveTokenExpired();
        return;
      }
      if (res.ok) {
        const m = (await res.json()) as { id: string; modifiedTime?: string; trashed?: boolean };
        if (!m.trashed) remoteMeta = m;
        else gdriveFileId = null;
      } else if (res.status === 404) {
        gdriveFileId = null;
      }
    }
    if (!remoteMeta) {
      remoteMeta = await findDriveBackupFile();
      if (remoteMeta) gdriveFileId = remoteMeta.id;
    }
    if (!remoteMeta?.modifiedTime) return;

    const remoteTs = Date.parse(remoteMeta.modifiedTime);
    const localTs = gdriveLastModifiedTime ? Date.parse(gdriveLastModifiedTime) : 0;
    if (!localTs || remoteTs > localTs + 500) {
      await syncPullFromDrive(true, true);
    }
  } catch {
    // ignore transient poll failure
  }
}

function startDriveLiveSync(): void {
  stopDriveLiveSync();
  const liveChk = document.getElementById('chk-gdrive-livesync') as HTMLInputElement | null;
  if (liveChk && !liveChk.checked) {
    setLiveInfoText('Đồng bộ Live đang tắt');
    return;
  }
  setLiveInfoText('⚡ Đồng bộ Live đang hoạt động (kiểm tra mỗi 8 giây)');
  gdriveLivePollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void checkDriveRemoteUpdate(false);
  }, 8000);
}

function stopDriveLiveSync(): void {
  if (gdriveLivePollTimer) {
    window.clearInterval(gdriveLivePollTimer);
    gdriveLivePollTimer = null;
  }
}

export function scheduleDriveAutoSync(): void {
  lastLocalEditAt = Date.now();
  if (!gdriveAccessToken) return;
  const autoChk = document.getElementById('chk-gdrive-autosync') as HTMLInputElement | null;
  if (autoChk && !autoChk.checked) return;
  if (gdriveAutoSyncTimer) window.clearTimeout(gdriveAutoSyncTimer);
  gdriveAutoSyncTimer = window.setTimeout(() => void syncPushToDrive(true), 1500);
}
