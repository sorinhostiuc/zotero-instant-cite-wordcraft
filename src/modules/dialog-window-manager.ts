import { getSearchDialogWindowSize } from "./preferences";
import { forceForeground } from "./win-foreground";

type DialogWindow = Window & {
  _instantCiteInitialized?: boolean;
};

const DIALOG_URL = "chrome://instantcitewc/content/instantcite.xhtml";
const DIALOG_NAME = "instantcitewc-search";

let persistentDialogWindow: DialogWindow | null = null;

/** Settles when the newest dialog window has loaded or was closed; null when nothing is loading */
let loading: Promise<void> | null = null;
const LOAD_WAIT_MS = 5000;

function getDialogFeatures(raised = false): string {
  const { width, height } = getSearchDialogWindowSize();
  const features = `chrome,centerscreen,resizable=yes,width=${width},height=${height}`;
  return raised ? `${features},${getCitationRaiseFeature()}` : features;
}

/**
 * Same raise mode Zotero uses for its own citation dialog. It only orders the
 * window among Gecko windows; raising it above another app's window on
 * Windows is forceForeground's job.
 */
export function getCitationRaiseFeature(): string {
  try {
    if (!Zotero.isMac && Zotero.Prefs.get("integration.keepAddCitationDialogRaised")) {
      return "popup";
    }
  } catch { /* ignore */ }
  return "alwaysRaised";
}

function isLiveDialogWindow(win: DialogWindow | null): win is DialogWindow {
  return !!win && !(win as any).closed;
}

export function getPersistentDialogWindow(): DialogWindow | null {
  return isLiveDialogWindow(persistentDialogWindow) ? persistentDialogWindow : null;
}

export function clearPersistentDialogWindow(win?: Window) {
  if (!win || win === persistentDialogWindow) {
    persistentDialogWindow = null;
  }
}

/**
 * Zotero.Utilities.Internal.activate() brings the Zotero process forward on
 * macOS (Carbon) and X11; it registers a one-shot `load` listener for the
 * Carbon call, so it must run *before* the window finishes loading. On Windows
 * it only flashes the taskbar button, so loaded windows also go through
 * raiseLoadedWindow().
 */
function activateWindow(win: Window) {
  try {
    if (typeof Zotero !== "undefined") (Zotero as any)?.Utilities?.Internal?.activate?.(win);
  } catch { /* ignore */ }
}

/** Focus a loaded window and, on Windows, force it in front of other apps. */
function raiseLoadedWindow(win: Window) {
  try { win.focus(); } catch { /* ignore */ }
  forceForeground(win);
}

/** Raise an already loaded window to the foreground. */
export function bringToForeground(win: Window) {
  activateWindow(win);
  raiseLoadedWindow(win);
}

// The native window may not be shown yet when `load` fires; try once more.
const FOREGROUND_RETRY_MS = 200;

/** Remember that the window is loading until its page has loaded or it is closed */
function trackLoading(win: DialogWindow) {
  let limit: ReturnType<typeof setTimeout>;
  const current: Promise<void> = new Promise<void>(resolve => {
    win.addEventListener("load", () => resolve(), { once: true } as any);
    win.addEventListener("unload", () => {
      // The blank page also unloads when the dialog page replaces it
      setTimeout(() => { if (win.closed) resolve(); }, 0);
    });
    // Never hold a citation for a window that does not load
    limit = setTimeout(resolve, LOAD_WAIT_MS);
  }).then(() => { clearTimeout(limit); if (loading === current) loading = null; });
  loading = current;
}

/**
 * Null, or a promise to wait for before the dialog window may be closed. Zotero 7
 * keeps an empty copy of the page when its first window is closed while loading,
 * and shows "XML Parsing Error" in every later one until it is restarted.
 */
export function dialogWindowLoading(): Promise<void> | null {
  return getPersistentDialogWindow() ? loading : null;
}

/**
 * Open a new dialog window, cache it, and wire up its lifecycle. The window is
 * raised to the foreground, because a window opened while another app (Word,
 * LibreOffice, WordCraft) is frontmost otherwise loads behind it.
 */
function createDialogWindow(
  mainWindow: Window & { openDialog: (...args: any[]) => Window },
  onLoad: (win: Window) => void,
  raised = false,
): DialogWindow {
  const win = mainWindow.openDialog(DIALOG_URL, DIALOG_NAME, getDialogFeatures(raised)) as DialogWindow;
  persistentDialogWindow = win;
  // Before load: activate() needs to hook the window's load event itself.
  activateWindow(win);
  win.addEventListener("load", () => {
    raiseLoadedWindow(win);
    onLoad(win);
    try {
      win.setTimeout(() => { if (!(win as any).closed) raiseLoadedWindow(win); }, FOREGROUND_RETRY_MS);
    } catch { /* ignore */ }
  }, { once: true } as any);
  trackLoading(win);
  win.addEventListener("unload", () => {
    // The blank page also unloads when the dialog page replaces it
    if (win.location?.toString() !== "about:blank") clearPersistentDialogWindow(win);
  });
  return win;
}

export function openOrReuseDialogWindow(
  mainWindow: Window & { openDialog: (...args: any[]) => Window },
  onLoad: (win: Window) => void,
): Window {
  const existing = getPersistentDialogWindow();
  if (existing) {
    bringToForeground(existing);
    return existing;
  }

  return createDialogWindow(mainWindow, onLoad);
}

export function openFreshDialogWindow(
  mainWindow: Window & { openDialog: (...args: any[]) => Window },
  onLoad: (win: Window) => void,
  options: { raised?: boolean } = {},
): Window {
  const existing = getPersistentDialogWindow();
  if (existing) {
    clearPersistentDialogWindow(existing);
    try { existing.close(); } catch { /* ignore */ }
  }

  return createDialogWindow(mainWindow, onLoad, options.raised);
}

export function sendDialogToBackground(win: Window) {
  try { win.blur(); } catch { /* ignore */ }
}

export function __resetPersistentDialogWindowForTests() {
  persistentDialogWindow = null;
  loading = null;
}
