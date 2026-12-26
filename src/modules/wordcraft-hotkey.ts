/**
 * Keyboard shortcut for WordCraft's Zotero Add/Edit Citation (Windows).
 *
 * WordCraft (up to 0.21.0) offers no keyboard binding for its Zotero commands: they
 * are ribbon buttons only, absent from Customize Keyboard and unknown to its
 * command catalog. A small helper program (helper/WordCraftCite.cs, shipped
 * as chrome/content/helper/WordCraftCite.exe) fills the gap: while a
 * WordCraft window is in the foreground it holds a global hotkey, and on that
 * key it presses Citations > Add/Edit Citation through UI Automation. Zotero
 * starts it with its own process id and the helper exits when Zotero does.
 */

import { getDefaultWordCraftShortcut, getPref } from "./preferences";
import { detectPlatform } from "./platform";

const HELPER_URL = "chrome://instantcitewc/content/helper/WordCraftCite.exe";
const HELPER_DIR = "instantcitewc";

let helper: any = null;
let generation = 0;

function log(message: string) {
  try { Zotero.debug(`[InstantCite WordCraft] ${message}`); } catch { /* ignore */ }
}

export function isWordCraftHotkeySupported(): boolean {
  return detectPlatform() === "windows";
}

export function getHelperLogPath(): string {
  return PathUtils.join(PathUtils.profileDir, HELPER_DIR, "wordcraft-helper.log");
}

/** FNV-1a hash of the helper, so each build gets its own file name. */
export function helperFileName(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  return `WordCraftCite-${(hash >>> 0).toString(16).padStart(8, "0")}.exe`;
}

/**
 * Copy the helper out of the add-on package, which Windows cannot run from.
 * The file name follows the content, so an update never has to overwrite an
 * executable that an older helper may still hold open.
 */
async function extractHelper(): Promise<string> {
  const dir = PathUtils.join(PathUtils.profileDir, HELPER_DIR);
  const win: any = Zotero.getMainWindow() ?? (Services as any).appShell.hiddenDOMWindow;
  const bytes = new Uint8Array(await (await win.fetch(HELPER_URL)).arrayBuffer());
  const target = PathUtils.join(dir, helperFileName(bytes));
  if (await IOUtils.exists(target)) return target;
  await IOUtils.makeDirectory(dir, { ignoreExisting: true });
  await IOUtils.write(target, bytes);
  for (const child of await IOUtils.getChildren(dir)) {
    if (child !== target && /WordCraftCite-.*\.exe$/i.test(child)) {
      try { await IOUtils.remove(child); } catch { /* still running */ }
    }
  }
  return target;
}

/**
 * Can the helper hold this shortcut? It takes A-Z, 0-9 and F1-F24 with Ctrl,
 * Alt or Win; Shift alone only with a function key, else it would eat typing.
 */
export function isHelperShortcut(shortcut: string): boolean {
  const parts = shortcut.split("+").map(p => p.trim().toLowerCase());
  const key = parts.pop() ?? "";
  const functionKey = /^f([1-9]|1[0-9]|2[0-4])$/.test(key);
  if (!functionKey && !/^[a-z0-9]$/.test(key)) return false;
  if (!parts.length || !parts.every(p => /^(ctrl|control|shift|alt|win)$/.test(p))) return false;
  return functionKey || parts.some(p => p !== "shift");
}

function createHelperProcess(path: string): any {
  const exe = (Components.classes as any)["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
  exe.initWithPath(path);
  const proc = (Components.classes as any)["@mozilla.org/process/util;1"].createInstance(Components.interfaces.nsIProcess);
  proc.init(exe);
  proc.startHidden = true;
  return proc;
}

export type ShortcutCheck = "ok" | "invalid" | "taken" | "error";

/** Ask the helper whether the key can be registered now. Stops the running helper first. */
export async function checkWordCraftHotkey(shortcut: string): Promise<ShortcutCheck> {
  stopWordCraftHotkey();
  try {
    const proc = createHelperProcess(await extractHelper());
    const args = ["--check", "--key", shortcut, "--log", getHelperLogPath()];
    const exitCode = await new Promise<number>((resolve, reject) => {
      proc.runwAsync(args, args.length, {
        observe: (_subject: unknown, topic: string) => {
          if (topic === "process-finished") resolve(proc.exitValue);
          else reject(new Error(topic));
        },
      } as any);
    });
    if (exitCode === 0) return "ok";
    if (exitCode === 2) return "invalid";
    if (exitCode === 3) return "taken";
    throw new Error(`exit code ${exitCode}`);
  } catch (err) {
    try { Zotero.logError(`InstantCite for WordCraft: the WordCraft shortcut helper does not run: ${err}` as any); } catch { /* ignore */ }
    return "error";
  }
}

/** Start (or restart) the helper when the shortcut is enabled. Resolves true when it runs. */
export async function startWordCraftHotkey(): Promise<boolean> {
  stopWordCraftHotkey();
  if (!isWordCraftHotkeySupported() || !getPref<boolean>("wordcraftShortcutKeep")) return false;
  const run = generation;
  const shortcut = getPref<string>("wordcraftShortcut") || getDefaultWordCraftShortcut();
  try {
    const path = await extractHelper();
    // Another start, a stop or Remove may have come in while the file was copied.
    if (run !== generation) return false;
    const proc = createHelperProcess(path);
    const args = ["--key", shortcut, "--parent", String(Services.appinfo.processID), "--log", getHelperLogPath()];
    proc.runwAsync(args, args.length, {
      observe: (_subject: unknown, topic: string) => {
        log(`WordCraft shortcut helper ended (${topic}, exit ${proc.exitValue})`);
        if (helper === proc) helper = null;
      },
    } as any);
    helper = proc;
    log(`WordCraft shortcut helper started for ${shortcut}`);
    return true;
  } catch (err) {
    try { Zotero.logError(`InstantCite for WordCraft: cannot start the WordCraft shortcut helper: ${err}` as any); } catch { /* ignore */ }
    return false;
  }
}

export function stopWordCraftHotkey(): void {
  generation++;
  const proc = helper;
  helper = null;
  try {
    if (proc?.isRunning) proc.kill();
  } catch { /* already gone */ }
}
