import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/modules/wordcraft-shortcut", async (original) => ({
  ...await original<typeof import("../src/modules/wordcraft-shortcut")>(), startWordCraftShortcut: vi.fn(), stopWordCraftShortcut: vi.fn(),
}));

/** What bootstrap.js does: a new evaluation of the bundle, then the hooks of the instance */
async function load() {
  vi.resetModules();
  await import("../src/index");
  return (Zotero as any).InstantCiteWordCraft.hooks;
}

describe("loading the add-on again in the same Zotero session", () => {
  afterEach(() => { vi.useRealTimers(); delete (globalThis as any).Zotero; });

  it("keeps the chain finite when another add-on wrapped ours meanwhile", async () => {
    vi.useFakeTimers();
    const native = vi.fn(async () => "native");
    const Integration: any = { displayDialog: native, Interface: class {} };
    (globalThis as any).Zotero = {
      Integration, log: vi.fn(), initializationPromise: Promise.resolve(),
      Prefs: { get: vi.fn() }, getMainWindow: () => null, getMainWindows: () => [],
    };
    const first = await load();
    await first.onStartup();

    const inner = Integration.displayDialog;
    Integration.displayDialog = function (this: any, ...args: any[]) { return inner.apply(this, args); };
    first.onShutdown();

    const second = await load();
    expect(second).not.toBe(first); // the reloaded or updated code is the one that runs
    await second.onStartup();
    expect(await Integration.displayDialog("url", "", {}, undefined)).toBe("native");
    expect(native).toHaveBeenCalledTimes(1);
  });
});
