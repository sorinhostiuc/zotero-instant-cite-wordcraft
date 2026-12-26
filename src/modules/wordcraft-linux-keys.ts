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
 * WordCraft reads the file only when it starts, and writes all of it back from
 * memory whenever one of its own settings changes, so it must be closed here.
 */

import { getDefaultWordCraftShortcut } from "./preferences";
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

const BACKUP_SUFFIX = ".instantcitewc.bak";
const PROGRAM_TIMEOUT_MS = 8000;

/** Keys of WordCraft's own window commands, which its command catalog leaves out. */
const WINDOW_BINDINGS: Record<string, string> = {
  "Mod+F1": "ui.collapseRibbon",
  "Mod+Alt+R": "ui.resetInterfaceSize",
  "Mod+Shift+0": "ui.linkTextBox",
};

export type Shortcuts = Record<string, string>;

// --- The keyboard setting (pure, unit tested) ---

interface Entry {
  command: string;
  keys: string[];
  /** Table: the entry's line, and what follows the value on it (a comment). */
  line?: number;
  tail?: string;
  /** Array: the entry as written; fields we do not know are kept. */
  raw?: Record<string, unknown>;
}

interface KeyboardSetting {
  form: "none" | "table" | "array";
  entries: Entry[];
  lines: string[];
  /** Table: header line and the line after the section. Array: first line and the line after it. */
  start: number;
  end: number;
  tail?: string;
}

class UnsupportedSetting extends Error {}

const refuse = (): never => { throw new UnsupportedSetting("WordCraft's keyboard setting has an unknown form"); };

/** Parse the few TOML values WordCraft writes here; anything else is refused, never guessed. */
function parseValue(text: string, from = 0): { value: any; end: number } {
  let i = from;
  const space = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const string = (): string => {
    const quote = text[i++];
    let out = "";
    for (;;) {
      if (i >= text.length || text[i] === "\n") refuse();
      const c = text[i++];
      if (c === quote) return out;
      if (c === "\\" && quote === "\"") {
        const next = text[i++];
        if (next !== "\"" && next !== "\\") refuse();
        out += next;
      } else out += c;
    }
  };
  const value = (): any => {
    space();
    if (text.startsWith("\"\"\"", i) || text.startsWith("'''", i)) refuse();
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
        else if (text[i] !== "]") refuse();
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
        else refuse();
        space();
        if (text[i++] !== "=") refuse();
        out[name] = value();
        space();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") refuse();
      }
    }
    const word = /^(true|false|-?\d+)(?![\w.:+-])/.exec(text.slice(i));
    if (!word) return refuse();
    i += word[0].length;
    return word[0] === "true" ? true : word[0] === "false" ? false : Number(word[0]);
  };
  return { value: value(), end: i };
}

function toKeys(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  if (!list.every(k => typeof k === "string")) refuse();
  return (list as string[]).filter(Boolean);
}

const isBlank = (line: string) => /^\s*(#.*)?$/.test(line);

/**
 * First lines of the statements in a TOML file: a value may run over several
 * lines, and those are neither headers nor settings.
 */
export function findStatements(lines: string[]): number[] {
  const starts: number[] = [];
  let depth = 0;
  let open = ""; // the quotes of a multi-line string
  lines.forEach((line, n) => {
    if (!depth && !open) starts.push(n);
    const header = !depth && !open && /^\s*\[/.test(line);
    for (let i = 0; i < line.length;) {
      if (open) {
        if (open === "\"\"\"" && line[i] === "\\") i += 2;
        else if (line.startsWith(open, i)) {
          i += 3;
          while (line[i] === open[0]) i++;
          open = "";
        } else i++;
        continue;
      }
      const c = line[i];
      if (c === "#") break;
      if (c === "\"" || c === "'") {
        if (line.startsWith(c.repeat(3), i)) { open = c.repeat(3); i += 3; continue; }
        i++;
        while (i < line.length && line[i] !== c) i += c === "\"" && line[i] === "\\" ? 2 : 1;
        if (i >= line.length) refuse();
      } else if (!header && (c === "[" || c === "{")) depth++;
      else if (!header && (c === "]" || c === "}")) depth--;
      i++;
    }
    if (depth < 0) refuse();
  });
  if (depth || open) refuse();
  return starts;
}

export function readKeyboardSetting(text: string): KeyboardSetting {
  const lines = text.split("\n").map(l => l.replace(/\r$/, ""));
  const starts = findStatements(lines);
  const headers = starts.filter(n => /^\s*\[/.test(lines[n]));
  // "key\u0062oard" would be the same name: nobody writes that, so it is not read either.
  if (starts.some(n => /^\s*\[*\s*"[^"]*\\/.test(lines[n]))) refuse();
  const firstHeader = headers[0] ?? lines.length;
  const tables = headers.filter(n => /^\s*\[\s*["']?keyboard["']?\s*\]\s*(#.*)?$/.test(lines[n]));
  const inline = starts.filter(n => n < firstHeader && /^\s*["']?keyboard["']?\s*[=.]/.test(lines[n]));
  const nested = headers.some(n => /^\s*\[\[?\s*["']?keyboard["']?\s*(\.|\]\s*\])/.test(lines[n]));
  if (nested || tables.length + inline.length > 1) refuse();
  const once = (entries: Entry[]) => {
    const names = entries.filter(isPlain).map(e => e.command);
    if (new Set(names).size !== names.length) refuse();
    return entries;
  };
  if (tables.length) {
    const start = tables[0];
    const end = headers.find(n => n > start) ?? lines.length;
    const entries: Entry[] = [];
    for (const n of starts) {
      if (n <= start || n >= end || isBlank(lines[n])) continue;
      const m = /^\s*(?:"([^"\\]+)"|'([^']+)'|([\w-]+))\s*=/.exec(lines[n]);
      if (!m) return refuse();
      const parsed = parseValue(lines[n], m[0].length);
      const tail = lines[n].slice(parsed.end);
      if (!isBlank(tail)) refuse();
      entries.push({ command: m[1] ?? m[2] ?? m[3], keys: toKeys(parsed.value), line: n, tail });
    }
    return { form: "table", entries: once(entries), lines, start, end };
  }
  if (inline.length) {
    const start = inline[0];
    const rest = lines.slice(start).join("\n");
    const m = /^\s*["']?keyboard["']?\s*=/.exec(rest);
    if (!m) return refuse();
    const { value, end } = parseValue(rest, m[0].length);
    const tail = rest.slice(end).split("\n")[0];
    if (!Array.isArray(value) || !isBlank(tail)) refuse();
    const entries = value.map((raw: any): Entry => {
      if (!raw || typeof raw.command !== "string") refuse();
      return { command: raw.command, keys: toKeys(raw.keys ?? []), raw };
    });
    return { form: "array", entries: once(entries), lines, start, end: start + rest.slice(0, end).split("\n").length, tail };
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

/** WordCraft on Linux reads these names as Mod, and Option as Alt. */
const plainKey = (key: string) => canonicalKey(key.replace(/\s+/g, "")
  .replace(/\b(ctrl|control|cmd|command|meta)(?=\+)/gi, "Mod").replace(/\boption(?=\+)/gi, "Alt"));
const sameKey = (a: string, b: string) => plainKey(a) === plainKey(b);
/** An entry with nothing but a command and its keys; one with more (a scope, say) is not ours to change. */
function isPlain(e: Entry): boolean {
  return !e.raw || Object.keys(e.raw).every(k => k === "command" || k === "keys");
}

const keysOf = (setting: KeyboardSetting, command: string) =>
  setting.entries.find(e => e.command === command && isPlain(e))?.keys ?? [];

/** Set the keys of these commands. Everything outside the keyboard setting must stay as it is, or nothing is written. */
export function rewriteKeyboardSetting(text: string, wanted: Map<string, string[]>): string {
  const setting = readKeyboardSetting(text);
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const next = new Map([...wanted].filter(([c, keys]) => keysOf(setting, c).join("\n") !== keys.join("\n")));
  if (!next.size) return text;

  const { lines } = setting;
  const row = (command: string, keys: string[]) => `${quote(command)} = ${keys.length === 1 ? quote(keys[0]) : toToml(keys)}`;
  const isNew = ([c, keys]: [string, string[]]) => keys.length && !setting.entries.some(e => e.command === c && isPlain(e));
  const added = [...next].filter(isNew);
  let out: string[] = [];
  if (setting.form === "array") {
    const list = setting.entries
      .map(e => isPlain(e) && next.has(e.command) ? { command: e.command, keys: next.get(e.command)! } : e.raw!)
      .filter(raw => !next.has(raw.command as string) || (raw.keys as string[] | undefined)?.length !== 0);
    for (const [command, keys] of added) list.push({ command, keys });
    out = [...lines.slice(0, setting.start), `keyboard = ${toToml(list)}${setting.tail}`, ...lines.slice(setting.end)];
  } else if (setting.form === "table") {
    lines.forEach((line, n) => {
      const entry = setting.entries.find(e => e.line === n);
      const keys = entry && next.get(entry.command);
      if (!keys) out.push(line);
      else if (keys.length) out.push(row(entry!.command, keys) + entry!.tail);
      if (n === setting.start) out.push(...added.map(([c, k]) => row(c, k)));
    });
  } else {
    out = lines[lines.length - 1] === "" ? lines.slice(0, -1) : [...lines];
    out.push("", "[keyboard]", ...added.map(([c, k]) => row(c, k)), "");
  }
  const result = out.join(eol);
  checkRewrite(setting, readKeyboardSetting(result), next);
  return result;
}

/** A broken file costs the user all WordCraft settings, so the result is read back before it is written. */
function checkRewrite(before: KeyboardSetting, after: KeyboardSetting, next: Map<string, string[]>) {
  const others = (s: KeyboardSetting) => [...s.lines.slice(0, s.start), ...s.lines.slice(s.end)].filter(l => l.trim()).join("\n");
  const entries = (s: KeyboardSetting) => JSON.stringify(s.entries
    .filter(e => !(isPlain(e) && next.has(e.command))).map(e => [e.command, e.keys, e.raw]));
  const set = [...next].every(([c, keys]) => keysOf(after, c).join("\n") === keys.join("\n"));
  if (!set || others(before) !== others(after) || entries(before) !== entries(after)) refuse();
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
  if (custom) return LINUX_COMMANDS.find(c => c.id === custom.command)?.label ?? custom.command;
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
  if (code >= 191 && code <= 202) return `F${code - 178}`;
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

/**
 * Does this key work in WordCraft? F1-F24 with a modifier, or A-Z and 0-9 with
 * Ctrl. Alt with a letter opens the ribbon's KeyTips, and Alt+Shift with a
 * letter never reaches the command (WordCraft 0.22).
 */
export function isLinuxShortcut(shortcut: string): boolean {
  if (!isHelperShortcut(shortcut) || /(^|\+)\s*win\s*\+/i.test(shortcut)) return false;
  return /\+\s*F\d+\s*$/i.test(shortcut) || /(^|\+)\s*ctrl\s*\+/i.test(shortcut);
}

/** Ctrl+Alt+F1 to F12 switch to a text console before any program sees them. */
export function isConsoleKey(key: string): boolean {
  return /^alt\+mod\+F([1-9]|1[0-2])$/.test(plainKey(key));
}

/** "Mod+Shift+I" as people write it: "Ctrl+Shift+I". */
export function toUserShortcut(key: string): string {
  return key.replace(/\bMod(?=\+)/, "Ctrl");
}

// --- Files and programs ---

function logError(what: string, err: unknown) {
  try { Zotero.logError(`InstantCite for WordCraft: WordCraft shortcuts, ${what}: ${err}` as any); } catch { /* ignore */ }
}

async function run(name: string, args: string[]): Promise<string | null> {
  const home = Services.dirsvc.get("Home", Components.interfaces.nsIFile).path;
  const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  for (const dir of ["/usr/bin", "/usr/local/bin", PathUtils.join(home, ".local", "bin")]) {
    const path = PathUtils.join(dir, name);
    if (!await IOUtils.exists(path)) continue;
    let timer: any;
    try {
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("no answer")), PROGRAM_TIMEOUT_MS);
      });
      return await Promise.race([runSubprocess(path, args), late]);
    } catch (err) {
      logError(name, err);
    } finally {
      clearTimeout(timer);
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

/** null when the process list cannot be read. */
async function isWordCraftOpen(): Promise<boolean | null> {
  const out = await run("ps", ["-A", "-o", "comm="]);
  return out === null ? null : listsWordCraftWindow(out);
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
  const backup = path + BACKUP_SUFFIX;
  await IOUtils.writeUTF8(backup, before);
  if (permissions) await IOUtils.setPermissions(backup, permissions, false);
  await IOUtils.writeUTF8(path, after, { tmpPath: path + ".instantcitewc.tmp" });
  if (permissions) await IOUtils.setPermissions(path, permissions, false);
}

export function getLinuxManualInstructions(): string {
  return [
    "To set the key by hand, close WordCraft and add this to ~/.config/wordcraft/config.toml",
    "(under the [keyboard] line, if the file has one):",
    "",
    "[keyboard]",
    `"${WORDCRAFT_CITATION_COMMAND}" = "Mod+Shift+I"`,
  ].join("\n");
}

export function getDefaultLinuxShortcuts(): Shortcuts {
  return { [WORDCRAFT_CITATION_COMMAND]: getDefaultWordCraftShortcut("linux") };
}

const shownKeys = (setting: KeyboardSetting): Shortcuts => Object.fromEntries(
  LINUX_COMMANDS.flatMap(({ id }) => keysOf(setting, id).slice(0, 1).map(key => [id, toUserShortcut(key)])));

/** Keys our commands have that cannot work, because something else uses them too. */
function conflictWarnings(setting: KeyboardSetting, builtIn: Record<string, string>, binds: string | null): string[] {
  const warnings: string[] = [];
  for (const { id, label } of LINUX_COMMANDS) {
    for (const key of keysOf(setting, id)) {
      const inWordCraft = findWordCraftConflict(setting, builtIn, key, [id]);
      if (inWordCraft) warnings.push(`${toUserShortcut(key)} (${label}) is also used by WordCraft's ${inWordCraft}.`);
      const inHyprland = binds ? findHyprlandConflict(binds, key) : null;
      if (inHyprland) warnings.push(`${toUserShortcut(key)} (${label}) is taken by Hyprland: ${inHyprland}.`);
    }
  }
  return warnings;
}

/** The keys WordCraft's settings give the commands now, and what to know about them. */
export async function readLinuxShortcuts(): Promise<{ keys: Shortcuts; warnings: string[] }> {
  const path = await findConfig();
  if (!path) return { keys: {}, warnings: [] };
  const setting = readKeyboardSetting(await IOUtils.readUTF8(path));
  const [builtIn, binds] = await Promise.all([readBuiltIn(), readHyprlandBinds()]);
  const further = LINUX_COMMANDS.map(({ id, label }) => ({ label, keys: keysOf(setting, id).slice(1) })).filter(f => f.keys.length)
    .map(f => `${f.label} also has ${f.keys.map(toUserShortcut).join(", ")} in WordCraft.`);
  return { keys: shownKeys(setting), warnings: [...further, ...conflictWarnings(setting, builtIn, binds)] };
}

/**
 * Give the commands the keys shown in the settings window. A key left as it was
 * is not touched, a changed one replaces it, and an empty field takes all keys
 * of the command away. Nothing is written when any new key is unusable, or when
 * the settings no longer hold the keys the window showed (`shown`).
 */
export async function saveLinuxShortcuts(wanted: Shortcuts, shown: Shortcuts): Promise<ShortcutResult & { current?: Shortcuts }> {
  const fail = (message: string, showManual = false): ShortcutResult => ({ success: false, message, showManual });
  if (!supportsZoteroKeys(await run("wordcraft-cli", ["--version"]))) {
    return fail("This needs WordCraft 0.22 or later, which can bind keys to its Zotero commands.");
  }
  const path = await findConfig();
  if (!path) return fail("WordCraft's settings file was not found. Start WordCraft once, close it and try again.", true);

  try {
    const [builtIn, binds] = await Promise.all([readBuiltIn(), readHyprlandBinds()]);
    const text = await IOUtils.readUTF8(path);
    const setting = readKeyboardSetting(text);
    const current = shownKeys(setting);
    if (LINUX_COMMANDS.some(({ id }) => (current[id] || "") !== (shown[id] || ""))) {
      return { ...fail("The shortcuts were changed in WordCraft in the meantime. The fields now show them; make your change again."), current };
    }
    const next = new Map<string, string[]>();
    const changed: { id: string; label: string; key: string }[] = [];
    for (const { id, label } of LINUX_COMMANDS) {
      const old = keysOf(setting, id);
      const shortcut = (wanted[id] || "").trim();
      if (!shortcut) { next.set(id, []); continue; }
      if (old.length && sameKey(old[0], shortcut)) { next.set(id, old); continue; }
      if (!isLinuxShortcut(shortcut)) {
        return fail(`"${shortcut}" cannot be used for ${label}. Take a letter (A-Z) or a digit together with Ctrl, ` +
          "or F1-F24 with Ctrl, Alt or Shift, for example Ctrl+Shift+I.");
      }
      const key = toWordCraftKey(shortcut, "linux")!;
      if (isConsoleKey(key)) return fail(`${shortcut} switches to a text console on Linux. Choose another key for ${label}.`);
      next.set(id, [key, ...old.slice(1).filter(k => !sameKey(k, key))]);
      changed.push({ id, label, key });
    }
    for (const [i, { label, key }] of changed.entries()) {
      if (changed.slice(0, i).some(c => sameKey(c.key, key))) {
        return fail(`${toUserShortcut(key)} is set for two commands. Choose another key for ${label}.`);
      }
    }

    const rewritten = rewriteKeyboardSetting(text, next);
    const after = readKeyboardSetting(rewritten);
    for (const { id, label, key } of changed) {
      const name = toUserShortcut(key);
      const inWordCraft = findWordCraftConflict(after, builtIn, key, [id]);
      if (inWordCraft) return fail(`${name} is already used in WordCraft by ${inWordCraft}. Choose another key for ${label}.`);
      const inHyprland = binds ? findHyprlandConflict(binds, key) : null;
      if (inHyprland) return fail(`${name} is already used by Hyprland (${inHyprland}). Choose another key for ${label}.`);
    }

    if (rewritten !== text) {
      const open = await isWordCraftOpen();
      if (open) {
        return fail("WordCraft is open and would undo the change. Save your documents, close WordCraft and try again.");
      }
      if (open === null) return fail("It could not be checked whether WordCraft is closed, so nothing was changed.", true);
      if (await IOUtils.readUTF8(path) !== text) return fail("WordCraft's settings have just changed. Try again.");
      await writeConfig(path, text, rewritten);
    }

    const list = LINUX_COMMANDS.filter(c => next.get(c.id)!.length)
      .map(c => `${next.get(c.id)!.map(toUserShortcut).join(" and ")}: ${c.label}`);
    // A key that was already there is not refused, but the user should know when it cannot work.
    const warnings = conflictWarnings(after, builtIn, binds);
    return {
      success: true,
      current: shownKeys(after),
      message: (list.length ? `Saved in WordCraft's settings. ${list.join(", ")}.` : "WordCraft shortcuts removed.") +
        (list.length ? " The keys work only while WordCraft has the focus." : "") +
        (changed.length && binds === null ? " Hyprland's own shortcuts could not be checked." : "") +
        warnings.map(w => `\nWarning: ${w}`).join(""),
    };
  } catch (err) {
    logError("saving", err);
    return fail(err instanceof UnsupportedSetting
      ? `${err.message}, so the file was left as it is.`
      : `WordCraft's settings file could not be changed: ${err}`, true);
  }
}
