import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSubprocessRunner } from "../src/modules/wordcraft-detector";
import {
  findHyprlandConflict, findWordCraftConflict, isConsoleKey, isLinuxShortcut, listsWordCraftWindow, parseCommandCatalog,
  readKeyboardSetting, readLinuxShortcuts, rewriteKeyboardSetting, saveLinuxShortcuts, settlePending, supportsZoteroKeys,
} from "../src/modules/wordcraft-linux-keys";
import { WORDCRAFT_CITATION_COMMAND as CITE } from "../src/modules/wordcraft-shortcut";

const BIB = "ui.zotero.addEditBibliography";
const REFRESH = "ui.zotero.refresh";
const set = (text: string, add: string, remove: string[] = []) => rewriteKeyboardSetting(text, [{ command: CITE, remove, add }]);

const TABLE = `schema_version = 1
tab = "Home" # mine

[keyboard]
# my keys
"format.bold" = "Mod+Alt+B"
"format.smallCaps" = ""

[fontPicker]
favorites = ["[keyboard]"]
`;
const ARRAY = `schema_version = 1
keyboard= [{ command = "format.bold", keys = ["Mod+B", "Mod+Alt+B"] }, { command = "x.y", keys = ["F6"], scope = "table" }]
tab = "Home"

[fontPicker]
favorites = []
`;

describe("WordCraft's keyboard setting", () => {
  it("adds a key to the table and leaves every other line alone", () => {
    const out = set(TABLE, "Mod+Shift+I");
    expect(out).toBe(TABLE.replace("[keyboard]\n#", `[keyboard]\n"${CITE}" = "Mod+Shift+I"\n#`));
    expect(set(out, "Mod+Shift+I")).toBe(out);
    expect(set(out, "", ["Mod+Shift+I"])).toBe(TABLE);
  });

  it("changes a key in place", () => {
    const out = set(set(TABLE, "Mod+Shift+I"), "Mod+Alt+Y", ["Shift+Mod+i"]);
    expect(out).toContain(`"${CITE}" = "Mod+Alt+Y"`);
    expect(out).not.toContain("Mod+Shift+I");
  });

  it("adds the section when there is none", () => {
    expect(set("schema_version = 1\n", "Mod+Shift+I")).toBe(`schema_version = 1\n\n[keyboard]\n"${CITE}" = "Mod+Shift+I"\n`);
    expect(set("", "Mod+Shift+I")).toBe(`\n[keyboard]\n"${CITE}" = "Mod+Shift+I"\n`);
  });

  it("edits the array form and keeps entries it does not know", () => {
    const out = set(ARRAY, "Mod+Shift+I");
    expect(out.split("\n")[1]).toBe('keyboard = [{ command = "format.bold", keys = ["Mod+B", "Mod+Alt+B"] }, ' +
      `{ command = "x.y", keys = ["F6"], scope = "table" }, { command = "${CITE}", keys = ["Mod+Shift+I"] }]`);
    expect(out.split("\n").slice(2)).toEqual(ARRAY.split("\n").slice(2));
    expect(readKeyboardSetting(set(out, "", ["Mod+Shift+I"])).entries).toEqual(readKeyboardSetting(ARRAY).entries);
  });

  it("keeps a second key the user gave the command in WordCraft", () => {
    const two = `keyboard = [{ command = "${CITE}", keys = ["Mod+Shift+I", "Mod+Alt+Y"] }]\n`;
    expect(set(two, "Mod+Alt+J", ["Mod+Shift+I"])).toBe(two.replace("Mod+Shift+I", "Mod+Alt+J"));
    expect(set(two, "", ["Mod+Shift+I"])).toBe(`keyboard = [{ command = "${CITE}", keys = ["Mod+Alt+Y"] }]\n`);
  });

  it("moves the table to the array form when a command gets a second key", () => {
    const out = set(set(TABLE, "Mod+Alt+Y"), "Mod+Shift+I");
    expect(readKeyboardSetting(out).form).toBe("array");
    expect(readKeyboardSetting(out).entries.find(e => e.command === CITE)!.keys).toEqual(["Mod+Shift+I", "Mod+Alt+Y"]);
    expect(out).toContain('"format.smallCaps", keys = []');
    expect(out).toContain('[fontPicker]\nfavorites = ["[keyboard]"]');
    expect(out.indexOf("keyboard =")).toBeLessThan(out.indexOf("[fontPicker]"));
  });

  it.each([
    "[keyboard.assigned]\n\"a\" = \"b\"\n", "[[keyboard]]\ncommand = \"a\"\n", "keyboard.x = \"y\"\n",
    "[keyboard]\n\"a\" = 3\n", "[keyboard]\n\"a\" = \"\"\"b\"\"\"\n", "keyboard = [\n# note\n]\n", "keyboard = \"x\"\n",
    "keyboard = [{ command = \"a\", keys = [\"b\"] }",
  ])("refuses a form it does not know: %j", (text) => {
    expect(() => set(text, "Mod+Shift+I")).toThrow(/unknown form/);
  });
});

describe("conflicts", () => {
  const builtIn = parseCommandCatalog(JSON.stringify([
    { id: "edit.redo", shortcut: "Mod+Y / Mod+Shift+Z" }, { id: "format.smallCaps", shortcut: "Mod+Shift+K" }, { id: "x", shortcut: "" },
  ]));

  it("finds WordCraft's built-in and custom keys", () => {
    const none = { entries: [] };
    expect(findWordCraftConflict(none, builtIn, "Mod+Shift+Z", [CITE])).toBe("edit.redo");
    expect(findWordCraftConflict(none, builtIn, "Mod+F1", [CITE])).toBe("ui.collapseRibbon");
    expect(findWordCraftConflict(none, builtIn, "Mod+Shift+I", [CITE])).toBeNull();
    const mine = readKeyboardSetting(TABLE);
    expect(findWordCraftConflict(mine, builtIn, "Alt+Mod+b", [CITE])).toBe("format.bold");
    expect(findWordCraftConflict(mine, builtIn, "Mod+Shift+K", [CITE])).toBeNull(); // the user took it off smallCaps
  });

  it("finds the Hyprland binding that takes the key", () => {
    const bind = (o: object) => JSON.stringify([{ modmask: 5, submap: "", key: "", keycode: 0, description: "Mine", ...o }]);
    expect(findHyprlandConflict(bind({ key: "i" }), "Mod+Shift+I")).toBe("Mine");
    expect(findHyprlandConflict(bind({ key: "i", modmask: 21 }), "Mod+Shift+I")).toBe("Mine"); // Num Lock
    expect(findHyprlandConflict(bind({ key: "I", modmask: 69 }), "Mod+Shift+I")).toBeNull(); // Super too
    expect(findHyprlandConflict(bind({ keycode: 11 }), "Mod+Shift+2")).toBe("Mine");
    expect(findHyprlandConflict(bind({ key: "code:75" }), "Mod+Shift+F9")).toBe("Mine");
    expect(findHyprlandConflict(bind({ key: "i", submap: "resize" }), "Mod+Shift+I")).toBeNull();
    expect(findHyprlandConflict(bind({ key: "i", non_consuming: true }), "Mod+Shift+I")).toBeNull();
    expect(findHyprlandConflict(bind({ key: "i", description: "", dispatcher: "exec", arg: "foo" }), "Mod+Shift+I")).toBe("exec foo");
  });

  it("accepts only keys WordCraft can hold", () => {
    expect(["Ctrl+Shift+I", "Alt+7", "Shift+F6", "Ctrl+Alt+F9"].every(isLinuxShortcut)).toBe(true);
    expect(["I", "Shift+I", "F6", "Win+Shift+I", "Ctrl+Win+I", "Ctrl+Enter", ""].some(isLinuxShortcut)).toBe(false);
    expect(["Mod+Alt+F9", "Alt+Mod+F12"].every(isConsoleKey)).toBe(true);
    expect(["Mod+Alt+F13", "Mod+F9", "Mod+Alt+Shift+F9", "Mod+Alt+J"].some(isConsoleKey)).toBe(false);
  });

  it("tells the WordCraft window from its command line tool, and old versions from new", () => {
    expect(listsWordCraftWindow("bash\nwordcraft\n")).toBe(true);
    expect(listsWordCraftWindow("wordcraft-cli\nwordcraft-helper\n")).toBe(false);
    expect(supportsZoteroKeys("wordcraft-cli 0.21.0")).toBe(false);
    expect(["wordcraft-cli 0.22.0", "1.0.0", null, "nightly"].every(v => supportsZoteroKeys(v))).toBe(true);
  });
});

describe("saving", () => {
  const CONFIG = "/home/u/.config/wordcraft/config.toml";
  let files: Record<string, string>;
  let prefs: Record<string, unknown>;
  let open: boolean;
  let version: string;
  let binds: string;
  let modes: Record<string, number>;

  beforeEach(() => {
    files = { [CONFIG]: TABLE, "/usr/bin/ps": "", "/usr/bin/wordcraft-cli": "", "/usr/bin/hyprctl": "" };
    prefs = {}; open = false; version = "wordcraft-cli 0.22.0"; binds = "[]"; modes = {};
    vi.stubGlobal("Zotero", {
      logError: vi.fn(), debug: vi.fn(),
      Prefs: { get: (k: string) => prefs[k], set: (k: string, v: unknown) => { prefs[k] = v; }, clear: (k: string) => { delete prefs[k]; } },
    });
    vi.stubGlobal("Services", {
      appinfo: { OS: "Linux" }, dirsvc: { get: () => ({ path: "/home/u" }) },
      env: { get: (k: string) => k === "HYPRLAND_INSTANCE_SIGNATURE" ? "sig" : "" },
    });
    vi.stubGlobal("Components", {
      interfaces: {},
      classes: { "@mozilla.org/file/local;1": { createInstance: () => ({ path: "", initWithPath(p: string) { this.path = p; }, normalize() {} }) } },
    });
    vi.stubGlobal("PathUtils", { join: (...p: string[]) => p.join("/") });
    vi.stubGlobal("IOUtils", {
      exists: async (p: string) => p in files, readUTF8: async (p: string) => files[p],
      writeUTF8: async (p: string, t: string) => { files[p] = t; }, stat: async () => ({ permissions: 0o600 }),
      setPermissions: async (p: string, m: number) => { modes[p] = m; },
    });
    vi.stubGlobal("ChromeUtils", { importESModule: () => ({ setInterval: () => 1, clearInterval: () => {} }) });
    setSubprocessRunner(async (cmd, args) => {
      if (cmd.endsWith("ps")) return open ? "zotero\nwordcraft\n" : "zotero\nwordcraft-cli\n";
      if (cmd.endsWith("hyprctl")) return binds;
      return args[0] === "--version" ? version : JSON.stringify([{ id: "format.smallCaps", shortcut: "Mod+Shift+K" }, { id: "edit.redo", shortcut: "Mod+Y" }]);
    });
  });
  afterEach(() => { setSubprocessRunner(null); vi.unstubAllGlobals(); });

  it("sets, moves, removes and restores the keys", async () => {
    const res = await saveLinuxShortcuts({ [CITE]: "Ctrl+Shift+I", [BIB]: "ctrl+shift+b" });
    expect(res).toMatchObject({ success: true });
    expect(res.message).toContain("Ctrl+Shift+I: Add/Edit Citation, Ctrl+Shift+B: Add/Edit Bibliography");
    expect(res.message).not.toContain("reopen");
    expect((await readLinuxShortcuts()).keys).toEqual({ [CITE]: "Ctrl+Shift+I", [BIB]: "Ctrl+Shift+B" });
    expect(files[`${CONFIG}.instantcitewc.bak`]).toBe(TABLE);
    expect(modes[CONFIG]).toBe(0o600);
    await saveLinuxShortcuts({ [CITE]: "Ctrl+Alt+J" });
    expect((await readLinuxShortcuts()).keys).toEqual({ [CITE]: "Ctrl+Alt+J" });
    expect((await saveLinuxShortcuts({})).message).toContain("removed");
    expect(files[CONFIG]).toBe(TABLE);
  });

  it("writes nothing when a key is taken, invalid or used twice", async () => {
    binds = JSON.stringify([{ modmask: 5, key: "I", submap: "", description: "Screenshot" }]);
    for (const [wanted, why] of [
      [{ [CITE]: "Ctrl+Shift+I" }, /Hyprland \(Screenshot\)/], [{ [CITE]: "Ctrl+Y" }, /edit\.redo/],
      [{ [CITE]: "Ctrl+Alt+B" }, /format\.bold/], [{ [CITE]: "Win+I" }, /cannot be used/],
      [{ [CITE]: "Ctrl+Alt+J", [REFRESH]: "Alt+Ctrl+J" }, /two commands/], [{ [CITE]: "Ctrl+Alt+J", [BIB]: "Ctrl+Y" }, /edit\.redo/],
    ] as const) {
      const res = await saveLinuxShortcuts(wanted as Record<string, string>);
      expect(res.success).toBe(false);
      expect(res.message).toMatch(why);
    }
    expect(files[CONFIG]).toBe(TABLE);
    expect(Object.keys(files)).toHaveLength(4);
  });

  it("swaps keys between commands and sees a user's extra key on another of them", async () => {
    await saveLinuxShortcuts({ [CITE]: "Ctrl+Alt+J", [BIB]: "Ctrl+Alt+L" });
    expect((await saveLinuxShortcuts({ [CITE]: "Ctrl+Alt+L", [BIB]: "Ctrl+Alt+J" })).success).toBe(true);
    files[CONFIG] = `keyboard = [{ command = "${CITE}", keys = ["Mod+Alt+L", "Mod+Alt+U"] }]\n`;
    expect((await saveLinuxShortcuts({ [CITE]: "Ctrl+Alt+L", [BIB]: "Ctrl+Alt+U" })).message).toContain(CITE);
  });

  it("reports a conflict that came up later", async () => {
    await saveLinuxShortcuts({ [CITE]: "Ctrl+Shift+I" });
    binds = JSON.stringify([{ modmask: 5, key: "I", submap: "", description: "Screenshot" }]);
    expect((await readLinuxShortcuts()).warnings).toEqual(["Ctrl+Shift+I (Add/Edit Citation) is taken by Hyprland: Screenshot."]);
  });

  it("puts a change back when WordCraft, open at the time, wrote its old settings on closing", async () => {
    open = true;
    expect((await saveLinuxShortcuts({ [CITE]: "Ctrl+Shift+I" })).message).toContain("Close and reopen WordCraft");
    files[CONFIG] = TABLE.replace("Home", "Citations");
    expect(await settlePending()).toBe(false);
    expect(files[CONFIG]).not.toContain(CITE);
    open = false;
    expect(await settlePending()).toBe(true);
    expect(files[CONFIG]).toContain(`"${CITE}" = "Mod+Shift+I"`);
    expect(files[CONFIG]).toContain("Citations");
    // Settled: a key the user removes in WordCraft later stays removed.
    files[CONFIG] = TABLE;
    expect(await settlePending()).toBe(true);
    expect(files[CONFIG]).toBe(TABLE);
  });

  it("refuses an old WordCraft, a missing file and a form it does not know", async () => {
    version = "wordcraft-cli 0.21.0";
    expect((await saveLinuxShortcuts({ [CITE]: "Ctrl+Shift+I" })).message).toContain("0.22");
    version = "wordcraft-cli 0.22.0";
    files[CONFIG] = "[keyboard.x]\n";
    expect((await saveLinuxShortcuts({ [CITE]: "Ctrl+Shift+I" })).message).toContain("left as it is");
    expect(files[CONFIG]).toBe("[keyboard.x]\n");
    delete files[CONFIG];
    expect(await saveLinuxShortcuts({ [CITE]: "Ctrl+Shift+I" })).toMatchObject({ success: false, showManual: true });
  });
});
