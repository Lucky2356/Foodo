import { useSyncExternalStore } from 'react';
import { cancelUpdateDownload, checkForUpdate, downloadUpdate, getAppInfo, installUpdate, onInstallStatus, openInstallSettings } from './updater';
import type { AppInfo } from './updater';
import { errorCode, installStatusMessage, noUpdateMessage, readAutoCheck, shouldAutoCheck, updateErrorMessage, writeAutoCheck } from './updateLogic';

/**
 * Update state shared by the banner (App shell) and the «Обновления приложения» settings section.
 * Android app only; this module is loaded lazily behind NATIVE_BUILD.
 */
export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'checking'; manual: boolean }
  | { kind: 'none'; message: string }
  | { kind: 'available'; version: string; notes: string; size: number }
  | { kind: 'downloading'; version: string; downloaded: number; total: number }
  | { kind: 'needsPermission'; version: string }
  | { kind: 'installing'; version: string }
  | {
      kind: 'error';
      /** «check»: a manual check failed (shown in settings); «update»: the update itself failed (banner). */
      origin: 'check' | 'update';
      message: string;
      version: string | null;
      /** What «Повторить» does; null when only a new check helps (e.g. verification failed). */
      retry: 'download' | 'install' | null;
    };

export interface UpdateState {
  info: AppInfo | null;
  phase: UpdatePhase;
  autoCheck: boolean;
  lastCheckedAt: number | null;
  /** «Позже» hides the banner for this version until the next manual check or app restart. */
  dismissedVersion: string | null;
}

let state: UpdateState = { info: null, phase: { kind: 'idle' }, autoCheck: readAutoCheck(), lastCheckedAt: null, dismissedVersion: null };
const listeners = new Set<() => void>();
let installInFlight = false;
let downloadToken = 0;
let beforeDownload: Extract<UpdatePhase, { kind: 'available' }> | null = null;
let installReturnTimer: ReturnType<typeof setTimeout> | null = null;
let installTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

function clearInstallTimers(): void {
  if (installReturnTimer !== null) {
    clearTimeout(installReturnTimer);
    installReturnTimer = null;
  }
  if (installTimeoutTimer !== null) {
    clearTimeout(installTimeoutTimer);
    installTimeoutTimer = null;
  }
}

function set(patch: Partial<UpdateState>): void {
  if (patch.phase && patch.phase.kind !== 'installing') clearInstallTimers();
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, () => state);
}

function versionOf(phase: UpdatePhase): string | null {
  return 'version' in phase ? phase.version : null;
}

function updateError(message: string, version: string | null, retry: 'download' | 'install' | null): UpdatePhase {
  return { kind: 'error', origin: 'update', message, version, retry };
}

const isBusy = (p: UpdatePhase) => p.kind === 'checking' || p.kind === 'downloading';

export async function loadInfo(): Promise<void> {
  try {
    set({ info: await getAppInfo() });
  } catch {
    // The settings section then shows no version number; checks report their own errors.
  }
}

/**
 * Asks GitHub for the latest release. Quiet checks (manual = false) never show errors: a failed
 * background check is not worth interrupting the user, and the next one runs in six hours.
 */
export async function checkNow(manual: boolean): Promise<void> {
  const previous = state.phase;
  if (isBusy(previous) || previous.kind === 'installing') return;
  // A quiet check does not interrupt an update the user is already looking at.
  if (!manual && previous.kind !== 'idle' && previous.kind !== 'none') return;
  if (manual && !navigator.onLine) {
    set({ phase: { kind: 'error', origin: 'check', message: updateErrorMessage({ code: 'NETWORK' }), version: null, retry: null } });
    return;
  }
  set({ phase: { kind: 'checking', manual } });
  try {
    const result = await checkForUpdate();
    set({ lastCheckedAt: Date.now() });
    if (result.available) {
      set({ phase: { kind: 'available', version: result.version, notes: result.notes, size: result.size }, ...(manual ? { dismissedVersion: null } : {}) });
    } else {
      set({ phase: manual ? { kind: 'none', message: noUpdateMessage(result.reason) } : { kind: 'idle' } });
    }
  } catch (e) {
    set({ phase: manual ? { kind: 'error', origin: 'check', message: updateErrorMessage(e), version: null, retry: null } : previous });
  }
}

/** «Обновить» / «Повторить»: download and verify if needed, then hand the APK to Android's installer. */
export async function startUpdate(): Promise<void> {
  const phase = state.phase;
  const version = versionOf(phase);
  if (!version || isBusy(phase) || installInFlight) return;
  const needsDownload = phase.kind === 'available' || (phase.kind === 'error' && phase.retry === 'download');
  const canInstall = needsDownload || phase.kind === 'needsPermission' || phase.kind === 'installing' || (phase.kind === 'error' && phase.retry === 'install');
  if (!canInstall) return;
  if (needsDownload) {
    const token = ++downloadToken;
    beforeDownload = phase.kind === 'available' ? phase : null;
    set({ phase: { kind: 'downloading', version, downloaded: 0, total: phase.kind === 'available' ? phase.size : 0 } });
    try {
      await downloadUpdate((p) => {
        if (token === downloadToken && state.phase.kind === 'downloading') {
          set({ phase: { kind: 'downloading', version, downloaded: p.downloaded, total: p.total } });
        }
      });
      if (token !== downloadToken) return;
    } catch (e) {
      if (token !== downloadToken) return;
      // A file that failed verification is deleted by the plugin; only a new check can help.
      set({ phase: updateError(updateErrorMessage(e), version, errorCode(e) === 'VERIFY_FAILED' ? null : 'download') });
      return;
    }
    if (token !== downloadToken) return;
  }
  await install(version);
}

export function cancelDownload(): void {
  if (state.phase.kind !== 'downloading') return;
  const version = state.phase.version;
  downloadToken += 1;
  void cancelUpdateDownload().catch(() => undefined);
  const prev = beforeDownload;
  beforeDownload = null;
  set({ phase: prev && prev.version === version ? prev : { kind: 'idle' } });
}

async function install(version: string): Promise<void> {
  if (installInFlight) return;
  installInFlight = true;
  clearInstallTimers();
  set({ phase: { kind: 'installing', version } });
  try {
    await installUpdate();
    // If Android closes the confirmation dialog silently without a status broadcast, don't stay stuck forever.
    installTimeoutTimer = setTimeout(() => {
      if (state.phase.kind === 'installing' && state.phase.version === version) {
        set({ phase: updateError('Не дождались ответа от установщика Android. Попробуйте повторить установку.', version, 'install') });
      }
    }, 60_000);
  } catch (e) {
    const code = errorCode(e);
    if (code === 'INSTALL_PERMISSION') {
      set({ phase: { kind: 'needsPermission', version } });
    } else if (code === 'NO_UPDATE') {
      // The verified file is gone (for example, Android restarted the app).
      set({ phase: updateError('Файл обновления больше недоступен. Скачайте его заново.', version, 'download') });
    } else if (code === 'VERIFY_FAILED') {
      set({ phase: updateError(updateErrorMessage(e), version, null) });
    } else {
      set({ phase: updateError(updateErrorMessage(e), version, 'install') });
    }
  } finally {
    installInFlight = false;
  }
}

export async function allowInstalls(): Promise<void> {
  try {
    await openInstallSettings();
  } catch (e) {
    set({ phase: updateError(updateErrorMessage(e), versionOf(state.phase), 'install') });
  }
}

/** After returning from the settings screen or system installer dialog. */
async function resumeAfterSettings(): Promise<void> {
  if (document.visibilityState !== 'visible') return;
  if (state.phase.kind === 'installing') {
    const version = state.phase.version;
    if (installReturnTimer === null) {
      // Give UpdateStatusReceiver a brief window to deliver STATUS_ABORTED / STATUS_FAILURE first.
      installReturnTimer = setTimeout(() => {
        installReturnTimer = null;
        if (!installInFlight && state.phase.kind === 'installing' && state.phase.version === version && document.visibilityState === 'visible') {
          set({ phase: updateError('Окно установки закрыто. Нажмите «Повторить», если обновление ещё не установлено.', version, 'install') });
        }
      }, 1500);
    }
    return;
  }
  if (state.phase.kind !== 'needsPermission') return;
  const version = state.phase.version;
  try {
    const info = await getAppInfo();
    if (info?.canInstall && state.phase.kind === 'needsPermission') await install(version);
  } catch {
    // Stay on the permission prompt; «Установить» retries.
  }
}

export function dismiss(): void {
  if (state.phase.kind === 'downloading') {
    downloadToken += 1;
    void cancelUpdateDownload().catch(() => undefined);
  }
  beforeDownload = null;
  set({ dismissedVersion: versionOf(state.phase), phase: { kind: 'idle' } });
}

export function setAutoCheck(on: boolean): void {
  writeAutoCheck(on);
  set({ autoCheck: on });
  if (on) void checkNow(false);
}

/**
 * Starts the background schedule: a quiet check shortly after start and then every six hours while
 * the app runs, plus the installer status listener. Returns a cleanup function.
 */
export function startUpdateService(): () => void {
  void loadInfo();
  const tick = () => {
    if (shouldAutoCheck({ enabled: state.autoCheck, online: navigator.onLine, lastCheckedAt: state.lastCheckedAt, now: Date.now() })) void checkNow(false);
  };
  // A short delay keeps the first network request away from app start-up.
  const first = setTimeout(tick, 3000);
  // Every 15 minutes: has it been six hours? (Timers pause while the phone sleeps.)
  const timer = setInterval(tick, 15 * 60 * 1000);
  const onVisible = () => {
    void resumeAfterSettings();
    tick();
  };
  document.addEventListener('visibilitychange', onVisible);
  let removeStatus: (() => void) | null = null;
  let stopped = false;
  void onInstallStatus((s) => {
    const message = installStatusMessage(s.status);
    if (message) set({ phase: updateError(message, versionOf(state.phase), 'install') });
  })
    .then((remove) => {
      if (stopped) remove();
      else removeStatus = remove;
    })
    // Without the listener the installer still works; only its result is not shown in the banner.
    .catch(() => undefined);
  return () => {
    stopped = true;
    clearInstallTimers();
    clearTimeout(first);
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    removeStatus?.();
  };
}
