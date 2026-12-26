import Addon from "./addon";
import * as hooks from "./hooks";

// Always replace: up to 0.2.7 the instance survived an update, so the new
// version's code never ran until Zotero was restarted.
const addon = new Addon();
Zotero.InstantCiteWordCraft = addon;
// Expose lifecycle hooks for bootstrap.js
(Zotero.InstantCiteWordCraft as any).hooks = hooks;
