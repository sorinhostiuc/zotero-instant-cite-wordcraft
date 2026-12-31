# Instant Cite for WordCraft

Instant Cite for WordCraft brings the Instant Cite search, add and cite dialog to the
[WordCraft](https://wordcraft.app) word processor. When you choose **Add/Edit Citation** in
WordCraft, the plugin opens Instant Cite instead of Zotero's citation dialog, so you can
search your library and online sources, add a paper to Zotero and cite it in one step.

![Instant Cite search results](docs/images/01-instant-cite-search-clear.png)

## What it does

- Searches by title, author, keyword, DOI, ISBN, PMID, or PMCID.
- Finds every DOI, PMID, PMCID and ISBN in a pasted text: a reference list, a table, a paragraph, a web page. Several identifiers open a list that is looked up in your library first, then online; exact matches are ticked, doubtful ones are left for you to choose.
- Takes the page with the search: "popescu consent p. 45" cites that work at page 45.
- Puts the works already cited in the document first among the results that match, marks them, and can show only those (Alt+D).
- Inserts the whole selection with **Shift+Enter**, from the search box, the results or the list of selected references. Press **F1** for all keyboard shortcuts.
- Selects the reference for you when you search for its DOI, PMID or ISBN, or when a complete search finds only one. Every selected reference is listed at the bottom of the window and can be removed there.
- Takes a web link: a DOI, PMID or OpenAlex ID in the link is looked up directly; otherwise Zotero's own translators read the page, as the Zotero Connector would, and the reference is saved with every field they fill.
- Merge turns two or more selected references into one, from the library or from an online source. You choose the one to keep; it keeps its item type.
- Advanced search narrows a query by title, author, DOI or ISBN, document type, and year or year range.
- Queries your Zotero library and the academic, bibliographic, or legal sources you enable, among them CrossRef, PubMed, Europe PMC, OpenAlex, OpenAIRE and DataCite. They receive only what you search for, never the text of your document.
- Orders results by relevance and checks them against items already in your library and document.
- Shows authors, publication, year, DOI, and abstract before you cite.
- Can locate an open-access PDF when one is available.
- Inserts citations in WordCraft and keeps the bibliography linked to Zotero.
- Gives WordCraft's Zotero Add/Edit Citation a keyboard shortcut (default Ctrl+Shift+I, Windows and Linux).

## How WordCraft is recognised

WordCraft connects to Zotero through the LibreOffice integration protocol (TCP port 23116), so
Zotero itself sees a LibreOffice session. The plugin looks at the process on the other end of
that connection (`netstat` and `tasklist` on Windows, `lsof` on macOS and Linux) and only
takes over the citation dialog when that process is WordCraft. Citations from Word,
LibreOffice and Google Docs keep Zotero's own dialog, or the original Instant Cite if it is
installed. When the process lookup is inconclusive, the session is treated as WordCraft.

The **Only WordCraft documents** setting turns this check off; the plugin then intercepts
every citation dialog, like the original Instant Cite.

## Search options

Choose the sources and search options in Zotero. An OpenAlex API key is optional; adding a free key from your openalex.org account raises the daily OpenAlex quota. CourtListener is searched only with a free API token from your courtlistener.com profile.

## Using it next to Instant Cite

The plugin has its own add-on ID, preferences (`extensions.zotero.InstantCiteWordCraft.*`) and
menu entries (**Tools > Instant Cite (WordCraft) - ...**), so it can be installed together with
the original Instant Cite. With both installed:

- Zotero's Ctrl+Shift+I / Alt+Shift+P shortcuts and the item context menu entry stay with the original plugin.
- Whichever plugin Zotero loads last sees the citation request first. If the original
  Instant Cite intercepts WordCraft citations too, both open the same kind of dialog; turn off
  **Intercept citations** in the original plugin if you want it to handle only Word and LibreOffice.

## Keyboard shortcut in WordCraft

Open Instant Cite from Zotero (**Tools > Instant Cite (WordCraft) - Search Papers**), open the
settings and use **WordCraft Integration**.

### Windows

Use **Install Shortcut**.

WordCraft (checked up to 0.21.0) has no keyboard setting for its Zotero commands (they are ribbon buttons only and are
missing from Customize Keyboard), so the shortcut is held by a small helper program instead (Windows only):

- `helper/WordCraftCite.cs`, built into `addon/chrome/content/helper/WordCraftCite.exe` by `helper/build.cmd`
  with the .NET Framework compiler that ships with Windows. Zotero copies it into
  `<profile>/instantcitewc/` and starts it with its own process id; the helper exits with Zotero.
- While a WordCraft window is in the foreground the helper registers the hotkey. On the key it opens the
  **Citations** ribbon tab (named Zotero in older versions), presses **Add/Edit Citation** through UI Automation and switches back to the tab that
  was open. In every other program the key keeps its usual meaning.
- Log: `<profile>/instantcitewc/wordcraft-helper.log`. `WordCraftCite.exe --probe` lists WordCraft's ribbon
  tabs without pressing anything.
- Versions up to 0.2.3 wrote the key into WordCraft's `ui.json`, which WordCraft loads but never fires. That
  entry is removed (with a `ui.json.instantcitewc.bak` backup) the next time WordCraft is closed while Zotero runs.

### Linux

WordCraft 0.22 and later can bind keys to its Zotero commands itself, so no helper runs. Click a field, press the
keys and use **Save Shortcuts**; there is one field each for Add/Edit Citation, Add/Edit Bibliography and Refresh.
**Restore Default** sets Ctrl+Shift+I for Add/Edit Citation and leaves the other two alone. **Remove All** takes away
every key of the three commands, also one you set in WordCraft itself.

- The keys are saved in the `keyboard` setting of `~/.config/wordcraft/config.toml`; the file as it was before the last
  change is kept in `config.toml.instantcitewc.bak`. Your other WordCraft settings and shortcuts stay as they are, and
  Hyprland's configuration is only read.
- WordCraft handles the key, so it works only while a WordCraft window has the focus. Close WordCraft before you save:
  it writes its settings back from memory and would undo the change.
- A key that WordCraft or Hyprland already uses is refused, with the name of the command that has it. So are
  Ctrl+Alt+F1 to F12, which switch to a text console, and letters or digits
  without Ctrl, which WordCraft keeps for its KeyTips or does not pass on.
- The keys stay in WordCraft when the add-on is turned off or removed, and then open Zotero's own dialog. Use
  **Remove All** first if you do not want that.
- With the original Instant Cite installed too, the key opens whichever of the two handles WordCraft citations.

## Floating windows in Hyprland

A tiling window manager gives the citation window and Zotero's progress bar a tile of their own, which shrinks the
document. In Hyprland 0.57 with a Lua configuration (Omarchy, for example), these rules in `~/.config/hypr/hyprland.lua`
make them float:

```lua
hl.window_rule({
  match = { class = "^Zotero$", initial_title = "^(Zotero Instant Cite|Zotero - .+)$" },
  float = true, center = true,
})
-- Zotero's progress bar opens without a title
hl.window_rule({
  match = { class = "^Zotero$", initial_title = "^$" },
  float = true, no_initial_focus = true, move = { "(monitor_w-window_w)/2", "(monitor_h-window_h-60)" },
})
```

## Installation

1. Build the plugin (see below) or take `zotero-instant-cite-wordcraft.xpi` from the project folder.
2. In Zotero, open **Tools > Plugins**.
3. Choose **Install Plugin From File**, select the `.xpi`, and restart Zotero if asked.

Runs on Zotero 9, 10 and 11, on Windows, macOS, and Linux. WordCraft needs its Zotero integration enabled (the
Citations tab in its ribbon). On Zotero 7, version 0.2.11 is the last one that runs, and Zotero keeps it there by itself.
Zotero 8 is not supported: with styles such as APA or Chicago it keeps about 100 MB of memory for every document in
which you cite, with or without this add-on, so 0.2.11 stays off there.

## Development

```bash
npm ci
npm test
npm run build
```

`npm run build` writes `zotero-instant-cite-wordcraft.xpi` and a versioned copy to the project root.

## License

[MIT](LICENSE). Derived from Zotero Instant Cite; see [NOTICE.md](NOTICE.md).
