import { IMAGES, MODULE_ID } from "./tower.mjs";

const Dialog = foundry.applications.api.DialogV2;
const escape = foundry.utils.escapeHTML;
const builtinNames = new Map(Object.keys(IMAGES).map(name => [name.toLowerCase(), name]));

function paths(row) {
  return Object.fromEntries([...row.querySelectorAll("file-picker")].map(picker => [picker.name, picker.value.trim()]));
}

function isImagePath(value) {
  if (!value || /^(?:data|javascript|blob):/i.test(value)) return false;
  try {
    const url = new URL(value, document.baseURI);
    return ["http:", "https:"].includes(url.protocol)
      && /\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function floorplanRow({name = "", src = "", entry = ""} = {}) {
  return `
    <fieldset data-floorplan>
      <label>Floorplan name
        <input data-name type="text" maxlength="80" value="${escape(name)}">
      </label>
      <div class="form-group">
        <label>Floor image</label>
        <file-picker type="image" name="src" value="${escape(src)}" aria-label="Floor image"></file-picker>
      </div>
      <div class="form-group">
        <label>Ground-floor image (optional)</label>
        <file-picker type="image" name="entry" value="${escape(entry)}" aria-label="Ground-floor image"></file-picker>
      </div>
      <button type="button" data-remove-floorplan>Remove floorplan</button>
    </fieldset>`;
}

export class FloorplanLibrary extends Dialog {
  constructor() {
    const items = game.settings.get(MODULE_ID, "floorplans").items ?? [];
    super({
      window: {title: "Tower Floorplan Artwork"},
      position: {width: Math.min(620, innerWidth - 24), height: Math.min(600, innerHeight - 24)},
      form: {closeOnSubmit: false},
      content: `
        <div style="max-height:65vh;overflow:auto">
          <p>Pick an image from Foundry’s file browser. Use a new name to add a room, or match a bundled room’s name to replace its art. Use <strong>Roof</strong> to replace the roof.</p>
          <div data-floorplans>${items.map(floorplanRow).join("")}</div>
          <button type="button" data-add-floorplan><i class="fa-solid fa-plus" inert></i> Add Floorplan</button>
        </div>`,
      buttons: [
        {action: "save", label: "Save Floorplans", callback: (_event, button, dialog) => this.save(button.form, dialog)},
        {action: "cancel", label: "Cancel", type: "button", callback: (_event, _button, dialog) => dialog.close()}
      ]
    });
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const list = this.element.querySelector("[data-floorplans]");
    this.element.querySelector("[data-add-floorplan]").addEventListener("click", () => {
      list.insertAdjacentHTML("beforeend", floorplanRow());
      list.lastElementChild.querySelector("[data-name]").focus();
    });
    list.addEventListener("click", event => {
      event.target.closest("[data-remove-floorplan]")?.closest("[data-floorplan]").remove();
    });
  }

  async save(form, dialog) {
    const items = [];
    const used = new Set();
    try {
      for (const row of form.querySelectorAll("[data-floorplan]")) {
        const rawName = row.querySelector("[data-name]").value.trim();
        const lower = rawName.toLowerCase();
        const {src, entry} = paths(row);
        if (!rawName || !isImagePath(src) || (entry && !isImagePath(entry))) {
          throw new Error("Each floorplan needs a name and a valid image path. The ground-floor image is optional.");
        }
        if (used.has(lower)) throw new Error(`“${rawName}” is used twice. Give each floorplan a unique name.`);
        used.add(lower);
        items.push({name: builtinNames.get(lower) ?? rawName, src, entry});
      }
      await game.settings.set(MODULE_ID, "floorplans", {items});
      await dialog.close();
    } catch (error) {
      ui.notifications.error(error.message);
    }
  }
}
