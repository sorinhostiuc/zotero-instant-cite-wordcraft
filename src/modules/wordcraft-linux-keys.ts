/**
 * Keyboard shortcuts for WordCraft's Zotero commands on Linux.
 *
 * WordCraft 0.22 binds keys to its Zotero commands itself, from the keyboard
 * setting in ~/.config/wordcraft/config.toml, so no helper program and no
 * global hotkey is needed: the key reaches the command only while a WordCraft
 * window has the focus. WordCraft writes the setting in one of two forms:
 *
 *   [keyboard]
 *   "ui.zotero.addEditCitation" = "Mod+Shift+I"
 *
 *   keyboard = [{ command = "ui.zotero.addEditCitation", keys = ["Mod+Shift+I", "Mod+Alt+Y"] }]
 *
 * An entry replaces the command's built-in keys; an empty one takes them away.
 * A key that two commands claim does not reach ours, so conflicts are refused.
 * WordCraft reads the file only when it starts.
 */

import { getDefaultWordCraftShortcut, getPref, setPref } from "./preferences";
import { runSubprocess } from "./wordcraft-detector";
import {
  canonicalKey, getWordCraftConfigDirCandidates, toWordCraftKey, WORDCRAFT_CITATION_COMMAND,
  WORDCRAFT_DEFAULT_BINDINGS, type ShortcutResult,
} from "./wordcraft-shortcut";
import { isHelperShortcut } from "./wordcraft-hotkey";

export interface LinuxCommand { id: string; label: string }

export const LINUX_COMMANDS: LinuxCommand[] = [
  { id: WORDCRAFT_CITATION_COMMAND, label: "Add/Edit Citation" },
  { id: "ui.zotero.addEditBibliography", label: "Add/Edit Bibliography" },
  { id: "ui.zotero.refresh", label: "Refresh" },
];

const STATE_PREF = "wordcraftLinuxKeys";
const BACKUP_SUFFIX = ".instantcitewc.bak";
const PENDING_CHECK_MS = 10000;

/** Keys of WordCraft's own window commands, which its command catalog leaves out. */
const WINDOW_BINDINGS: Record<string, string> = {
  "Mod+F1": "ui.collapseRibbon",
  "Mod+Alt+R": "ui.resetInterfaceSize",
  "Mod+Shift+0": "ui.linkTextBox",
};

export type Shortcuts = Record<string, string>;

// --- The keyboard setting (pure, unit tested) ---

interface Entry { command: string; keys: string[]; line?: number; extra?: Record<string, unknown> }

interface KeyboardSetting {
  form: "none" | "table" | "array";
  entries: Entry[];
  lines: string[];
  /** Table: header line and the line after the section. Array: first line and the line after it. */
  start: number;
  end: number;
}

class UnsupportedSetting extends Error {}

/** Parse the few TOML values WordCraft writes here; anything else is refused, never guessed. */
function parseValue(text: string, from = 0): { value: any; end: number } {
  let i = from;
  const fail = (): never => { throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form"); };
  const space = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const string = (): string => {
    const quote = text[i++];
    let out = "";
    for (;;) {
      if (i >= text.length || text[i] === "\n") fail();
      const c = text[i++];
      if (c === quote) return out;
      if (c === "\\" && quote === "\"") {
        const next = text[i++];
        if (next !== "\"" && next !== "\\") fail();
        out += next;
      } else out += c;
    }
  };
  const value = (): any => {
    space();
    if (text.startsWith("\"\"\"", i) || text.startsWith("'''", i)) fail();
    const c = text[i];
    if (c === "\"" || c === "'") return string();
    if (c === "[") {
      i++;
      const out: any[] = [];
      for (;;) {
        space();
        if (text[i] === "]") { i++; return out; }
        out.push(value());
        space();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") fail();
      }
    }
    if (c === "{") {
      i++;
      const out: Record<string, any> = {};
      for (;;) {
        space();
        if (text[i] === "}") { i++; return out; }
        const bare = /^[\w-]+/.exec(text.slice(i));
        let name = "";
        if (text[i] === "\"" || text[i] === "'") name = string();
        else if (bare) { name = bare[0]; i += name.length; }
        else fail();
        space();
        if (text[i++] !== "=") fail();
        out[name] = value();
        space();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") fail();
      }
    }
    const word = /^(true|false|-?\d+)(?![\w.:+-])/.exec(text.slice(i));
    if (!word) return fail();
    i += word[0].length;
    return word[0] === "true" ? true : word[0] === "false" ? false : Number(word[0]);
  };
  return { value: value(), end: i };
}

function toKeys(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  if (!list.every(k => typeof k === "string")) throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
  return (list as string[]).filter(Boolean);
}

const isHeader = (line: string) => /^\s*\[/.test(line);
const isBlank = (line: string) => /^\s*(#.*)?$/.test(line);

export function readKeyboardSetting(text: string): KeyboardSetting {
  const lines = text.split("\n");
  let firstHeader = lines.findIndex(isHeader);
  if (firstHeader < 0) firstHeader = lines.length;
  const table = lines.findIndex(l => /^\s*\[\s*["']?keyboard["']?\s*\]\s*(#.*)?$/.test(l));
  const inline = lines.findIndex((l, n) => n < firstHeader && /^\s*["']?keyboard["']?\s*[=.]/.test(l));
  const nested = lines.some(l => /^\s*\[\[?\s*["']?keyboard["']?\s*(\.|\]\])/.test(l));
  if (nested || (table >= 0 && inline >= 0)) throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
  if (table >= 0) {
    let end = lines.findIndex((l, n) => n > table && isHeader(l));
    if (end < 0) end = lines.length;
    const entries: Entry[] = [];
    for (let n = table + 1; n < end; n++) {
      if (isBlank(lines[n])) continue;
      const m = /^\s*(?:"([^"\\]+)"|'([^']+)'|([\w-]+))\s*=/.exec(lines[n]);
      if (!m) throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
      const parsed = parseValue(lines[n], m[0].length);
      if (!isBlank(lines[n].slice(parsed.end))) throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
      entries.push({ command: m[1] ?? m[2] ?? m[3], keys: toKeys(parsed.value), line: n });
    }
    return { form: "table", entries, lines, start: table, end };
  }
  if (inline >= 0) {
    const rest = lines.slice(inline).join("\n");
    const m = /^\s*["']?keyboard["']?\s*=/.exec(rest);
    if (!m) throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
    const { value, end } = parseValue(rest, m[0].length);
    const tail = rest.slice(end).split("\n")[0];
    if (!Array.isArray(value) || !isBlank(tail)) throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
    const entries = value.map((e: any): Entry => {
      if (!e || typeof e.command !== "string") throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form");
      const { command, keys, ...extra } = e;
      return { command, keys: toKeys(keys ?? []), extra };
    });
    return { form: "array", entries, lines, start: inline, end: inline + rest.slice(0, end).split("\n").length };
  }
  return { form: "none", entries: [], lines, start: firstHeader, end: firstHeader };
}

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;

function toToml(v: any): string {
  if (typeof v === "string") return quote(v);
  if (Array.isArray(v)) return `[${v.map(toToml).join(", ")}]`;
  if (v && typeof v === "object") {
    return `{ ${Object.entries(v).map(([k, x]) => `${/^[\w-]+$/.test(k) ? k : quote(k)} = ${toToml(x)}`).join(", ")} }`;
  }
  return String(v);
}

const sameKey = (a: string, b: string) => canonicalKey(a) === canonicalKey(b);
const isPlain = (e: Entry) => !e.extra || Object.keys(e.extra).length === 0;

/**
 * Take `remove` away from each command and give it `add`. Keys the user gave the
 * command in WordCraft stay, and so does every other line of the file.
 */
export function rewriteKeyboardSetting(
  text: string, changes: { command: string; remove: string[]; add: string }[],
): string {
  const setting = readKeyboardSetting(text);
  const { lines } = setting;
  const next = new Map<string, string[]>();
  for (const { command, remove, add } of changes) {
    const old = setting.entries.find(e => e.command === command && isPlain(e))?.keys ?? [];
    const keys = old.filter(k => !remove.some(r => sameKey(r, k)) && !(add && sameKey(add, k)));
    if (add) keys.unshift(add);
    if (keys.join("\n") !== old.join("\n")) next.set(command, keys);
  }
  if (!next.size) return text;

  const entries = setting.entries.map(e => next.has(e.command) && isPlain(e) ? { ...e, keys: next.get(e.command)! } : e);
  for (const [command, keys] of next) {
    if (!setting.entries.some(e => e.command === command && isPlain(e))) entries.push({ command, keys });
  }
  // A Zotero command has no built-in key, so an empty entry for it says nothing.
  const kept = entries.filter(e => e.keys.length || !next.has(e.command));

  if (setting.form === "array" || kept.some(e => next.has(e.command) && e.keys.length > 1)) {
    const array = `keyboard = ${toToml(kept.map(e => ({ command: e.command, keys: e.keys, ...(e.extra ?? {}) })))}`;
    if (setting.form === "array") {
      return [...lines.slice(0, setting.start), array, ...lines.slice(setting.end)].join("\n");
    }
    const rest = [...lines.slice(0, setting.start), ...lines.slice(setting.end)];
    let at = rest.findIndex(isHeader);
    if (at < 0) at = rest.length && rest[rest.length - 1] === "" ? rest.length - 1 : rest.length;
    return [...rest.slice(0, at), array, ...rest.slice(at)].join("\n");
  }

  const row = (e: Entry) => `${quote(e.command)} = ${quote(e.keys[0])}`;
  const fresh = kept.filter(e => next.has(e.command) && e.line === undefined).map(row);
  if (setting.form === "none") {
    const body = text === "" || text.endsWith("\n") ? text : text + "\n";
    return `${body}\n[keyboard]\n${fresh.join("\n")}\n`;
  }
  const out: string[] = [];
  lines.forEach((line, n) => {
    const entry = setting.entries.find(e => e.line === n);
    if (entry && next.has(entry.command)) {
      const after = kept.find(e => e.line === n);
      if (after) out.push(row(after));
    } else out.push(line);
    if (n === setting.start) out.push(...fresh);
  });
  return out.join("\n");
}

// --- Conflicts (pure, unit tested) ---

/** Built-in keys from `wordcraft-cli commands --json`: { "Mod+Y": "edit.redo", ... } */
export function parseCommandCatalog(json: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of JSON.parse(json)) {
    for (const k of String(c.shortcut || "").split(" / ")) if (k) out[k] = c.id;
  }
  return out;
}

/** The WordCraft command that answers to this key now, leaving out `ours`. */
export function findWordCraftConflict(
  setting: Pick<KeyboardSetting, "entries">, builtIn: Record<string, string>, key: string, ours: string[],
): string | null {
  const custom = setting.entries.find(e => !(ours.includes(e.command) && isPlain(e)) && e.keys.some(k => sameKey(k, key)));
  if (custom) return custom.command;
  const overridden = new Set(setting.entries.filter(isPlain).map(e => e.command));
  const hit = Object.entries({ ...WINDOW_BINDINGS, ...builtIn }).find(([k, id]) => sameKey(k, key) && !overridden.has(id));
  return hit ? hit[1] : null;
}

const MODS: Record<string, number> = { shift: 1, mod: 4, ctrl: 4, alt: 8, super: 64 };
const CODE_ROWS: [number, string][] = [[10, "1234567890"], [24, "QWERTYUIOP"], [38, "ASDFGHJKL"], [52, "ZXCVBNM"]];

/** Key name of an X keycode as Hyprland counts them ("code:10" is the 1 key). */
function keyFromCode(code: number): string {
  for (const [first, row] of CODE_ROWS) if (code >= first && code < first + row.length) return row[code - first];
  if (code >= 67 && code <= 76) return `F${code - 66}`;
  if (code === 95 || code === 96) return `F${code - 84}`;
  return "";
}

/** The Hyprland binding that swallows this key before WordCraft sees it (`hyprctl binds -j`). */
export function findHyprlandConflict(bindsJson: string, key: string): string | null {
  const parts = key.split("+");
  const name = parts.pop()!.toUpperCase();
  const mask = parts.reduce((m, p) => m | (MODS[p.toLowerCase()] ?? 0), 0);
  for (const b of JSON.parse(bindsJson)) {
    if (b.mouse || b.non_consuming || (b.submap && String(b.submap_universal) !== "true")) continue;
    if ((Number(b.modmask) & 77) !== mask) continue;
    const code = Number(b.keycode) || Number(/^code:(\d+)$/i.exec(b.key || "")?.[1] || 0);
    const bound = code ? keyFromCode(code) : String(b.key || "").toUpperCase();
    if (b.catch_all || bound === name) return b.description || `${b.dispatcher || "binding"} ${b.arg || ""}`.trim();
  }
  return null;
}

/** Can WordCraft hold this key? A-Z, 0-9 and F1-F24 with Ctrl or Alt; Shift alone only with a function key. */
export function isLinuxShortcut(shortcut: string): boolean {
  return isHelperShortcut(shortcut) && !/(^|\+)\s*win\s*\+/i.test(shortcut);
}

/** Ctrl+Alt+F1 to F12 switch to a text console before any program sees them. */
export function isConsoleKey(key: string): boolean {
  return /^alt\+mod\+F([1-9]|1[0-2])$/.test(canonicalKey(key));
}

/** "Mod+Shift+I" as people write it: "Ctrl+Shift+I". */
export function toUserShortcut(key: string): string {
  return key.replace(/^Mod(?=\+)/, "Ctrl");
}

// --- Files and programs ---

interface State {
  /** Keys this add-on gave to each command, in WordCraft's notation. */
  keys: Shortcuts;
  /** Set while WordCraft was open at the last change: checked again once it is closed. */
  pending?: { command: string; remove: string[]; add: string }[];
}

function loadState(): State {
  try {
    const s = JSON.parse(getPref<string>(STATE_PREF) || "{}");
    return { keys: s.keys ?? {}, pending: s.pending };
  } catch {
    return { keys: {} };
  }
}

function saveState(state: State) {
  setPref(STATE_PREF, JSON.stringify(state));
}

function logError(what: string, err: unknown) {
  try { Zotero.logError(`InstantCite for WordCraft: WordCraft shortcuts, ${what}: ${err}` as any); } catch { /* ignore */ }
}

async function run(name: string, args: string[]): Promise<string | null> {
  const home = Services.dirsvc.get("Home", Components.interfaces.nsIFile).path;
  for (const dir of ["/usr/bin", "/usr/local/bin", PathUtils.join(home, ".local", "bin")]) {
    const path = PathUtils.join(dir, name);
    if (!await IOUtils.exists(path)) continue;
    try {
      return await runSubprocess(path, args);
    } catch (err) {
      logError(name, err);
    }
  }
  return null;
}

/** The settings file itself, behind any link to it, so that a link stays a link. */
async function findConfig(): Promise<string | null> {
  for (const dir of getWordCraftConfigDirCandidates("linux")) {
    const path = PathUtils.join(dir, "config.toml");
    if (!await IOUtils.exists(path)) continue;
    const file = (Components.classes as any)["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
    file.initWithPath(path);
    file.normalize();
    return file.path;
  }
  return null;
}

/** Is the WordCraft window program running? wordcraft-cli, which agents keep open, does not count. */
export function listsWordCraftWindow(ps: string): boolean {
  return ps.split("\n").some(l => /^wordcraft$/i.test(l.trim().split("/").pop() || ""));
}

async function isWordCraftOpen(): Promise<boolean> {
  const out = await run("ps", ["-A", "-o", "comm="]);
  return out === null || listsWordCraftWindow(out);
}

async function readBuiltIn(): Promise<Record<string, string>> {
  const json = await run("wordcraft-cli", ["commands", "--json"]);
  try {
    if (json) return parseCommandCatalog(json);
  } catch (err) {
    logError("command catalog", err);
  }
  return WORDCRAFT_DEFAULT_BINDINGS;
}

/** Hyprland's bindings; "" outside Hyprland, null when they cannot be read. */
async function readHyprlandBinds(): Promise<string | null> {
  let signature = "";
  try { signature = Services.env.get("HYPRLAND_INSTANCE_SIGNATURE"); } catch { /* unset */ }
  if (!signature) return "";
  const json = await run("hyprctl", ["binds", "-j"]);
  try {
    return json && Array.isArray(JSON.parse(json)) ? json : null;
  } catch {
    return null;
  }
}

/** False for a WordCraft that has no key for its Zotero commands; true when the version is unknown. */
export function supportsZoteroKeys(version: string | null): boolean {
  const m = /(\d+)\.(\d+)/.exec(version || "");
  return !m || Number(m[1]) > 0 || Number(m[2]) >= 22;
}

async function writeConfig(path: string, before: string, after: string): Promise<void> {
  if (after === before) return;
  const { permissions } = await IOUtils.stat(path) as any;
  await IOUtils.writeUTF8(path + BACKUP_SUFFIX, before);
  await IOUtils.writeUTF8(path, after, { tmpPath: path + ".instantcitewc.tmp" });
  if (permissions) {
    for (const p of [path, path + BACKUP_SUFFIX]) await IOUtils.setPermissions(p, permissions, false);
  }
}

export function getLinuxManualInstructions(): string {
  return [
    "To set the keys in WordCraft itself, search for \"Keyboard Shortcuts\" in WordCraft and look for",
    "Add/Edit Citation, or close WordCraft and add this to ~/.config/wordcraft/config.toml:",
    "",
    "[keyboard]",
    `"${WORDCRAFT_CITATION_COMMAND}" = "Mod+Shift+I"`,
  ].join("\n");
}

export function getDefaultLinuxShortcuts(): Shortcuts {
  return { [WORDCRAFT_CITATION_COMMAND]: getDefaultWordCraftShortcut("linux") };
}

/** The keys WordCraft's settings give the commands now, and what is wrong with them. */
export async function readLinuxShortcuts(): Promise<{ keys: Shortcuts; warnings: string[] }> {
  const keys: Shortcuts = {};
  const warnings: string[] = [];
  const path = await findConfig();
  if (!path) return { keys, warnings };
  const setting = readKeyboardSetting(await IOUtils.readUTF8(path));
  const [builtIn, binds] = await Promise.all([readBuiltIn(), readHyprlandBinds()]);
  const own = loadState().keys;
  for (const { id, label } of LINUX_COMMANDS) {
    const list = setting.entries.find(e => e.command === id && isPlain(e))?.keys ?? [];
    const key = list.find(k => own[id] && sameKey(k, own[id])) ?? list[0];
    if (!key) continue;
    keys[id] = toUserShortcut(key);
    const inWordCraft = findWordCraftConflict(setting, builtIn, key, [id]);
    if (inWordCraft) warnings.push(`${keys[id]} (${label}) is also used by WordCraft's ${inWordCraft}.`);
    const inHyprland = binds ? findHyprlandConflict(binds, key) : null;
    if (inHyprland) warnings.push(`${keys[id]} (${label}) is taken by Hyprland: ${inHyprland}.`);
  }
  return { keys, warnings };
}

/** Give the commands these keys ("" for none). Nothing is written when any key is unusable. */
export async function saveLinuxShortcuts(wanted: Shortcuts): Promise<ShortcutResult> {
  const fail = (message: string, showManual = false): ShortcutResult => ({ success: false, message, showManual });
  const next: Shortcuts = {};
  for (const { id, label } of LINUX_COMMANDS) {
    const shortcut = (wanted[id] || "").trim();
    if (!shortcut) continue;
    if (!isLinuxShortcut(shortcut)) {
      return fail(`"${shortcut}" cannot be used for ${label}. Take a letter (A-Z), a digit or F1-F24 together with ` +
        "Ctrl or Alt, for example Ctrl+Shift+I.");
    }
    const key = toWordCraftKey(shortcut, "linux")!;
    if (isConsoleKey(key)) return fail(`${shortcut} switches to a text console on Linux. Choose another key for ${label}.`);
    const twin = Object.keys(next).find(c => sameKey(next[c], key));
    if (twin) return fail(`${shortcut} is set for two commands. Choose another key for ${label}.`);
    next[id] = key;
  }

  if (!supportsZoteroKeys(await run("wordcraft-cli", ["--version"]))) {
    return fail("This needs WordCraft 0.22 or later, which can bind keys to its Zotero commands.");
  }
  const path = await findConfig();
  if (!path) return fail("WordCraft's settings file was not found. Start WordCraft once, close it and try again.", true);

  try {
    const [builtIn, binds] = await Promise.all([readBuiltIn(), readHyprlandBinds()]);
    const open = await isWordCraftOpen();
    const state = loadState();
    const text = await IOUtils.readUTF8(path);
    const setting = readKeyboardSetting(text);

    // What the settings window showed for a command is what this replaces, whoever set it.
    const changes = LINUX_COMMANDS.map(({ id }) => {
      const list = setting.entries.find(e => e.command === id && isPlain(e))?.keys ?? [];
      const shown = list.find(k => state.keys[id] && sameKey(k, state.keys[id])) ?? list[0];
      return { command: id, remove: shown ? [shown] : [], add: next[id] || "" };
    });
    const rewritten = rewriteKeyboardSetting(text, changes);
    const after = readKeyboardSetting(rewritten);
    for (const { id, label } of LINUX_COMMANDS) {
      if (!next[id]) continue;
      const shown = toUserShortcut(next[id]);
      const inWordCraft = findWordCraftConflict(after, builtIn, next[id], [id]);
      if (inWordCraft) return fail(`${shown} is already used in WordCraft by ${inWordCraft}. Choose another key for ${label}.`);
      const inHyprland = binds ? findHyprlandConflict(binds, next[id]) : null;
      if (inHyprland) return fail(`${shown} is already used by Hyprland (${inHyprland}). Choose another key for ${label}.`);
    }

    await writeConfig(path, text, rewritten);
    saveState({ keys: next, ...(open ? { pending: changes } : {}) });
    if (open) watchPending();

    const list = LINUX_COMMANDS.filter(c => next[c.id]).map(c => `${toUserShortcut(next[c.id])}: ${c.label}`);
    return {
      success: true,
      message: (list.length ? `Saved in WordCraft's settings. ${list.join(", ")}.` : "WordCraft shortcuts removed.") +
        (open ? " Close and reopen WordCraft to apply the change." : "") +
        (list.length ? " The keys work only while WordCraft has the focus." : "") +
        (binds === null ? " Hyprland's own shortcuts could not be checked." : ""),
    };
  } catch (err) {
    logError("saving", err);
    return fail(err instanceof UnsupportedSetting
      ? `${err.message}, so the file was left as it is.`
      : `WordCraft's settings file could not be changed: ${err}`, true);
  }
}

// --- A change made while WordCraft was open ---

let timer: any = null;

/**
 * WordCraft may write the settings it loaded back when it closes. Once it is
 * closed, put a change made in the meantime back if it got lost.
 */
export async function settlePending(): Promise<boolean> {
  const state = loadState();
  if (!state.pending) return true;
  try {
    if (await isWordCraftOpen()) return false;
    const path = await findConfig();
    if (path) {
      const text = await IOUtils.readUTF8(path);
      await writeConfig(path, text, rewriteKeyboardSetting(text, state.pending));
    }
  } catch (err) {
    logError("finishing a change", err);
  }
  saveState({ keys: state.keys });
  return true;
}

function watchPending() {
  if (timer) return;
  const { setInterval } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  let busy = false;
  timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (await settlePending()) stopLinuxShortcuts();
    } finally {
      busy = false;
    }
  }, PENDING_CHECK_MS);
}

export function startLinuxShortcuts(): void {
  if (loadState().pending) watchPending();
}

export function stopLinuxShortcuts(): void {
  if (!timer) return;
  const { clearInterval } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  clearInterval(timer);
  timer = null;
}
