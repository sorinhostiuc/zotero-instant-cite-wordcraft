/**
 * Settings dialog — modal overlay within the search dialog.
 * Reads/writes preferences via the preferences module.
 */

import {
  getPref, setPref,
  getDisabledSources, setDisabledSources,
  getDefaultWordCraftShortcut,
  PREF_DEFS, ALL_SOURCE_NAMES,
} from "./preferences";
import {
  installWordCraftShortcut, uninstallWordCraftShortcut,
  getWordCraftManualInstructions,
} from "./wordcraft-shortcut";
import { detectPlatform, isWordCraftSupported } from "./platform";
import { isHelperShortcut } from "./wordcraft-hotkey";
import {
  getDefaultLinuxShortcuts, getLinuxManualInstructions, LINUX_COMMANDS, readLinuxShortcuts, saveLinuxShortcuts,
} from "./wordcraft-linux-keys";

/**
 * Open the settings dialog as a modal overlay inside the given document.
 * @param onClose - callback after settings are saved (to apply changes)
 */
export function openSettingsDialog(doc: Document, onClose?: () => void) {
  const alreadyOpen = doc.querySelector(".settings-modal");
  if (alreadyOpen) {
    focusFirstControl(alreadyOpen);
    return;
  }

  // --- Build modal overlay ---
  const overlay = doc.createElement("div");
  overlay.className = "edit-overlay";

  const modal = doc.createElement("div");
  modal.className = "edit-modal settings-modal";

  // Header
  const header = doc.createElement("div");
  header.className = "edit-modal-header";
  header.textContent = "InstantCite Settings";
  modal.appendChild(header);

  // Form
  const form = doc.createElement("div");
  form.className = "edit-modal-form";

  // --- Default sources section ---
  const sourcesSection = doc.createElement("div");
  sourcesSection.className = "settings-section";

  const sourcesTitle = doc.createElement("div");
  sourcesTitle.className = "settings-section-title";
  sourcesTitle.textContent = "Default Search Sources";
  sourcesSection.appendChild(sourcesTitle);

  const sourcesDesc = doc.createElement("div");
  sourcesDesc.className = "settings-description";
  sourcesDesc.textContent = "Sources enabled by default when opening the search dialog";
  sourcesSection.appendChild(sourcesDesc);

  const disabledSources = new Set(getDisabledSources());
  const sourceCheckboxes: Array<{ id: string; checkbox: HTMLInputElement }> = [];

  const sourcesGrid = doc.createElement("div");
  sourcesGrid.className = "settings-sources-grid";

  for (const source of ALL_SOURCE_NAMES) {
    const wrapper = doc.createElement("label");
    wrapper.className = "settings-checkbox-label";

    const cb = doc.createElement("input") as HTMLInputElement;
    cb.type = "checkbox";
    cb.checked = !disabledSources.has(source.id);
    sourceCheckboxes.push({ id: source.id, checkbox: cb });

    wrapper.appendChild(cb);
    wrapper.appendChild(doc.createTextNode(" " + source.label));
    sourcesGrid.appendChild(wrapper);
  }
  sourcesSection.appendChild(sourcesGrid);

  // The OpenAIRE licence asks for the source to be named
  const credit = doc.createElement("div");
  credit.className = "settings-description";
  credit.style.marginTop = "6px";
  credit.textContent = "OpenAIRE records come from the OpenAIRE Graph: ";
  const link = doc.createElement("a");
  link.href = "https://graph.openaire.eu/";
  link.textContent = "graph.openaire.eu";
  link.addEventListener("click", (e) => { e.preventDefault(); Zotero.launchURL(link.href); });
  credit.appendChild(link);
  sourcesSection.appendChild(credit);
  form.appendChild(sourcesSection);

  // --- Separator ---
  form.appendChild(createSeparator(doc));

  // --- Other preferences ---
  const inputMap = new Map<string, HTMLInputElement | HTMLSelectElement>();

  for (const pref of PREF_DEFS) {
    const row = doc.createElement("div");
    row.className = "settings-row";

    const labelDiv = doc.createElement("div");
    labelDiv.className = "settings-row-label";

    const label = doc.createElement("div");
    label.className = "settings-label";
    label.textContent = pref.label;
    labelDiv.appendChild(label);

    if (pref.description) {
      const desc = doc.createElement("div");
      desc.className = "settings-description";
      desc.textContent = pref.description;
      labelDiv.appendChild(desc);
    }
    row.appendChild(labelDiv);

    const controlDiv = doc.createElement("div");
    controlDiv.className = "settings-row-control";

    if (pref.type === "boolean") {
      const toggle = doc.createElement("input") as HTMLInputElement;
      toggle.type = "checkbox";
      toggle.className = "settings-toggle";
      toggle.checked = getPref<boolean>(pref.name);
      controlDiv.appendChild(toggle);
      inputMap.set(pref.name, toggle);
    } else if (pref.type === "number") {
      const wrapper = doc.createElement("div");
      wrapper.className = "settings-number-wrapper";

      const input = doc.createElement("input") as HTMLInputElement;
      input.type = "number";
      input.className = "settings-number-input";
      input.min = String(pref.min ?? 1);
      input.max = String(pref.max ?? 100);
      input.value = String(getPref<number>(pref.name));
      wrapper.appendChild(input);

      if (pref.unit) {
        const unit = doc.createElement("span");
        unit.className = "settings-unit";
        unit.textContent = pref.unit;
        wrapper.appendChild(unit);
      }

      controlDiv.appendChild(wrapper);
      inputMap.set(pref.name, input);
    } else if (pref.type === "select") {
      const select = doc.createElement("select") as HTMLSelectElement;
      select.className = "settings-select";
      for (const opt of pref.options ?? []) {
        const option = doc.createElement("option");
        option.value = opt.value;
        option.textContent = opt.label;
        select.appendChild(option);
      }
      select.value = getPref<string>(pref.name);
      controlDiv.appendChild(select);
      inputMap.set(pref.name, select);
    } else if (pref.type === "text") {
      const input = doc.createElement("input") as HTMLInputElement;
      input.type = pref.secret ? "password" : "text";
      input.className = "settings-text-input";
      input.spellcheck = false;
      input.autocomplete = "off";
      if (pref.placeholder) input.placeholder = pref.placeholder;
      input.value = String(getPref<string>(pref.name) ?? "");
      controlDiv.appendChild(input);
      inputMap.set(pref.name, input);
    }

    row.appendChild(controlDiv);
    form.appendChild(row);
  }

  const platform = detectPlatform();
  const wordcraftDefaultShortcut = getDefaultWordCraftShortcut(platform);

  const shortcutFields: HTMLElement[] = [];
  let installShortcut: (() => void) | null = null;

  // --- WordCraft Integration section ---
  if (platform === "linux") {
    form.appendChild(createSeparator(doc));
    const section = createLinuxShortcutSection(doc);
    form.appendChild(section.element);
    shortcutFields.push(...section.fields);
    installShortcut = section.save;
  } else if (isWordCraftSupported(platform)) {
    form.appendChild(createSeparator(doc));

    const wordSection = doc.createElement("div");
    wordSection.className = "settings-section";

    const wordTitle = doc.createElement("div");
    wordTitle.className = "settings-section-title";
    wordTitle.textContent = "WordCraft Integration";
    wordSection.appendChild(wordTitle);

    const wordDesc = doc.createElement("div");
    wordDesc.className = "settings-description";
    wordDesc.textContent =
      "A keyboard shortcut for Zotero Add/Edit Citation in WordCraft, which has no keyboard setting " +
      "for its Zotero commands. While Zotero runs, a small helper presses the ribbon button for you " +
      "whenever WordCraft is in front; other programs keep the key.";
    wordSection.appendChild(wordDesc);

    // Shortcut input row
    const shortcutRow = doc.createElement("div");
    shortcutRow.style.cssText = "display:flex;gap:8px;margin-top:8px;align-items:center;";
    const shortcutLabel = doc.createElement("span");
    shortcutLabel.className = "settings-label";
    shortcutLabel.textContent = "Shortcut:";
    shortcutRow.appendChild(shortcutLabel);
    const shortcutInput = doc.createElement("input") as HTMLInputElement;
    shortcutInput.type = "text";
    shortcutInput.className = "settings-number-input";
    shortcutInput.style.cssText = "width:160px;font-family:monospace;";
    shortcutInput.value = getPref<string>("wordcraftShortcut") || wordcraftDefaultShortcut;
    shortcutInput.placeholder = wordcraftDefaultShortcut;
    // Press the keys instead of typing their names.
    shortcutInput.addEventListener("keydown", (e: KeyboardEvent) => {
      const pressed = shortcutFromKeyEvent(e);
      if (!pressed) return;
      e.preventDefault();
      e.stopPropagation();
      shortcutInput.value = pressed;
    });
    shortcutRow.appendChild(shortcutInput);
    wordSection.appendChild(shortcutRow);

    const wordBtnRow = doc.createElement("div");
    wordBtnRow.style.cssText = "display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap;";

    const installBtn = doc.createElement("button");
    installBtn.className = "footer-btn primary";
    installBtn.textContent = "Install Shortcut";
    installBtn.style.cssText = "margin:0;";

    const removeBtn = doc.createElement("button");
    removeBtn.className = "footer-btn";
    removeBtn.textContent = "Remove";
    removeBtn.style.cssText = "margin:0;";

    const manualBtn = doc.createElement("button");
    manualBtn.className = "footer-btn";
    manualBtn.textContent = "Manual Setup";
    manualBtn.style.cssText = "margin:0;";

    const wordStatus = doc.createElement("div");
    wordStatus.className = "settings-description";
    wordStatus.style.cssText = "margin-top:6px;white-space:pre-wrap;max-height:200px;overflow-y:auto;";

    installBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const shortcut = shortcutInput.value.trim() || wordcraftDefaultShortcut;
      installBtn.disabled = true;
      installBtn.textContent = "Installing...";
      wordStatus.textContent = "";
      try {
        const res = await installWordCraftShortcut(shortcut);
        wordStatus.textContent = res.message;
        wordStatus.style.color = res.success ? "#4caf50" : "#f44336";
        if (res.showManual) {
          manualBtn.style.display = "";
        }
      } catch (err) {
        wordStatus.textContent = "Error: " + err;
        wordStatus.style.color = "#f44336";
      }
      installBtn.disabled = false;
      installBtn.textContent = "Install Shortcut";
    });

    removeBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      removeBtn.disabled = true;
      removeBtn.textContent = "Removing...";
      wordStatus.textContent = "";
      try {
        const res = await uninstallWordCraftShortcut();
        wordStatus.textContent = res.message;
        wordStatus.style.color = res.success ? "#4caf50" : "#f44336";
      } catch (err) {
        wordStatus.textContent = "Error: " + err;
        wordStatus.style.color = "#f44336";
      }
      removeBtn.disabled = false;
      removeBtn.textContent = "Remove";
    });

    manualBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      wordStatus.textContent = getWordCraftManualInstructions();
      wordStatus.style.color = "";
    });

    shortcutFields.push(shortcutInput);
    installShortcut = () => installBtn.click();

    // Hide manual button initially — shown on error
    manualBtn.style.display = "none";

    wordBtnRow.appendChild(installBtn);
    wordBtnRow.appendChild(removeBtn);
    wordBtnRow.appendChild(manualBtn);
    wordSection.appendChild(wordBtnRow);
    wordSection.appendChild(wordStatus);
    form.appendChild(wordSection);
  }


  modal.appendChild(form);

  // Footer
  const footer = doc.createElement("div");
  footer.className = "edit-modal-footer";

  const cancelBtn = doc.createElement("button");
  cancelBtn.className = "footer-btn";
  cancelBtn.textContent = "Cancel";
  footer.appendChild(cancelBtn);

  const saveBtn = doc.createElement("button");
  saveBtn.className = "footer-btn primary";
  saveBtn.textContent = "Save";
  footer.appendChild(saveBtn);

  modal.appendChild(footer);
  overlay.appendChild(modal);
  const previousFocus = doc.activeElement as HTMLElement | null;
  const behind = Array.from(doc.body.children).filter(el => !el.hasAttribute("inert"));
  behind.forEach(el => el.setAttribute("inert", ""));
  doc.body.appendChild(overlay);
  focusFirstControl(modal);

  // --- Event handlers ---
  const closeModal = () => {
    doc.defaultView?.removeEventListener("keydown", keepKeysHere, true);
    overlay.remove();
    behind.forEach(el => el.removeAttribute("inert"));
    previousFocus?.focus?.();
  };

  // While the panel is open, a key pressed with the focus elsewhere must not
  // close or send the citation behind it.
  const keepKeysHere = (e: KeyboardEvent) => {
    if (overlay.contains(e.target as Node)) return;
    e.stopImmediatePropagation();
    if (e.key === "Escape") { e.preventDefault(); closeModal(); }
  };
  doc.defaultView?.addEventListener("keydown", keepKeysHere, true);

  const saveAndClose = () => {
    // Save sources
    const newDisabled: string[] = [];
    for (const { id, checkbox } of sourceCheckboxes) {
      if (!checkbox.checked) newDisabled.push(id);
    }
    setDisabledSources(newDisabled);

    // Save other preferences
    for (const pref of PREF_DEFS) {
      const input = inputMap.get(pref.name);
      if (!input) continue;

      if (pref.type === "boolean") {
        setPref(pref.name, (input as HTMLInputElement).checked);
      } else if (pref.type === "number") {
        let val = parseInt((input as HTMLInputElement).value, 10);
        if (isNaN(val)) val = getPref<number>(pref.name);
        if (pref.min !== undefined) val = Math.max(pref.min, val);
        if (pref.max !== undefined) val = Math.min(pref.max, val);
        setPref(pref.name, val);
      } else if (pref.type === "select") {
        setPref(pref.name, (input as HTMLSelectElement).value);
      } else if (pref.type === "text") {
        setPref(pref.name, (input as HTMLInputElement).value.trim());
      }
    }

    Zotero.log("[InstantCite WordCraft] Settings saved");
    closeModal();
    if (onClose) onClose();
  };

  cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); closeModal(); });
  saveBtn.addEventListener("click", (e) => { e.stopPropagation(); saveAndClose(); });
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(); });

  overlay.addEventListener("keydown", (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); closeModal(); }
    if (e.key === "Enter") {
      const target = e.target as HTMLElement;
      // Enter on a button presses that button.
      if (target?.tagName === "TEXTAREA" || target?.tagName === "BUTTON") return;
      e.preventDefault();
      if (target && shortcutFields.includes(target)) { installShortcut?.(); return; }
      saveAndClose();
    }
  });
}

/** The WordCraft Integration section on Linux, where WordCraft itself holds the keys. */
export function createLinuxShortcutSection(doc: Document): { element: HTMLElement; fields: HTMLInputElement[]; save: () => void } {
  const section = doc.createElement("div");
  section.className = "settings-section";

  const title = doc.createElement("div");
  title.className = "settings-section-title";
  title.textContent = "WordCraft Integration";
  section.appendChild(title);

  const desc = doc.createElement("div");
  desc.className = "settings-description";
  desc.textContent =
    "Keyboard shortcuts for the Zotero commands in WordCraft. They are saved in WordCraft's own settings and " +
    "work only while WordCraft has the focus. Close WordCraft, click a field and press the keys; leave it empty " +
    "for no shortcut.";
  section.appendChild(desc);

  const inputs = new Map<string, HTMLInputElement>();
  for (const { id, label } of LINUX_COMMANDS) {
    const row = doc.createElement("div");
    row.style.cssText = "display:flex;gap:8px;margin-top:8px;align-items:center;";
    const name = doc.createElement("label");
    name.className = "settings-label";
    name.style.cssText = "width:170px;";
    name.textContent = `${label}:`;
    const input = doc.createElement("input") as HTMLInputElement;
    input.type = "text";
    input.id = `instantcitewc-key-${id.split(".").pop()}`;
    input.className = "settings-number-input";
    input.style.cssText = "width:160px;font-family:monospace;";
    input.placeholder = "none";
    name.setAttribute("for", input.id);
    input.addEventListener("keydown", (e: KeyboardEvent) => {
      const pressed = shortcutFromKeyEvent(e);
      if (!pressed) return;
      e.preventDefault();
      e.stopPropagation();
      input.value = pressed;
    });
    inputs.set(id, input);
    row.append(name, input);
    section.appendChild(row);
  }

  const status = doc.createElement("div");
  status.className = "settings-description";
  status.style.cssText = "margin-top:6px;white-space:pre-wrap;max-height:200px;overflow-y:auto;";
  const show = (text: string, ok?: boolean) => {
    status.textContent = text;
    status.style.color = ok === undefined ? "" : ok ? "#4caf50" : "#f44336";
  };

  const fill = (keys: Record<string, string>) => {
    for (const [id, input] of inputs) input.value = keys[id] || "";
  };
  let shown: Record<string, string> = {};
  const buttons: HTMLButtonElement[] = [];
  const apply = async () => {
    for (const b of buttons) b.disabled = true;
    show("Saving...");
    try {
      const res = await saveLinuxShortcuts(Object.fromEntries([...inputs].map(([id, input]) => [id, input.value])), shown);
      if (res.current) fill(shown = res.current);
      show(res.message + (res.showManual ? `\n\n${getLinuxManualInstructions()}` : ""), res.success);
    } catch (err) {
      show("Error: " + err, false);
    }
    for (const b of buttons) b.disabled = false;
  };

  const row = doc.createElement("div");
  row.style.cssText = "display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap;";
  const add = (label: string, primary: boolean, before?: () => void) => {
    const button = doc.createElement("button");
    button.className = primary ? "footer-btn primary" : "footer-btn";
    button.style.cssText = "margin:0;";
    button.textContent = label;
    button.disabled = true;
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      before?.();
      void apply();
    });
    buttons.push(button);
    row.appendChild(button);
  };
  add("Save Shortcuts", true);
  add("Restore Default", false, () => {
    for (const [id, key] of Object.entries(getDefaultLinuxShortcuts())) inputs.get(id)!.value = key;
  });
  add("Remove All", false, () => fill({}));
  section.append(row, status);

  // The fields show what WordCraft's settings hold now, also after a change made in WordCraft itself.
  void readLinuxShortcuts().then(({ keys, warnings }) => {
    shown = keys;
    for (const [id, input] of inputs) if (!input.value) input.value = keys[id] || "";
    if (warnings.length) show(warnings.join("\n"), false);
  }).catch(err => show(`WordCraft's settings could not be read: ${err?.message || err}`, false)).then(() => {
    for (const b of buttons) b.disabled = false;
  });

  return { element: section, fields: [...inputs.values()], save: () => { if (!buttons[0].disabled) buttons[0].click(); } };
}

/** "Ctrl+Shift+I" for a key press the shortcut helper can hold, null for any other key. */
export function shortcutFromKeyEvent(
  e: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "keyCode">,
): string | null {
  // keyCode follows the keyboard layout, like the helper's virtual key.
  const vk = e.keyCode;
  let key = "";
  if ((vk >= 65 && vk <= 90) || (vk >= 48 && vk <= 57)) key = String.fromCharCode(vk);
  else if (vk >= 112 && vk <= 135) key = `F${vk - 111}`;
  if (!key) return null;
  const parts = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Win", key];
  const shortcut = parts.filter(Boolean).join("+");
  // Copy, paste and the like stay available for editing the field by hand.
  if (e.ctrlKey && !e.altKey && !e.shiftKey && "ACVXZ".includes(key)) return null;
  return isHelperShortcut(shortcut) ? shortcut : null;
}

function focusFirstControl(modal: Element) {
  (modal.querySelector("input, select, button") as HTMLElement | null)?.focus();
}

function createSeparator(doc: Document): HTMLElement {
  const sep = doc.createElement("div");
  sep.className = "settings-separator";
  return sep;
}
