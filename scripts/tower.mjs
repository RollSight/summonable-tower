const MODULE_ID = "galder-tower-casting";
const BASE_URL = "modules/galder-tower-casting/assets/";
const DEFAULT_FEET = 10;
const IMAGES = {
  "Empty Level": ["empty", "GTEmpty%20Level.webp"],
  "Kitchen": ["kitchen", "GTKitchen.webp"],
  "Master Bedroom": ["master-bedroom", "GTBedroom.webp"],
  "Lounge": ["lounge", "GTLounge.webp"],
  "Observatory": ["observatory", "GTObservatory.webp"],
  "Study": ["study", "GTStudy.webp"],
  "Bathroom": ["bathroom", "GTAltBathroom.webp"],
  "AltKitchen": ["alternate-kitchen", "GTAltKitchen.webp"],
  "Bunk Bedroom": ["bunk-bedroom", "GTAltBedroom.webp"],
  "Roof": ["roof", "GTRoof.webp"]
};

function towerOptions(scene, {width = DEFAULT_FEET, depth = DEFAULT_FEET, floorplans = {}, assetBase = "", bundledRoot = BASE_URL} = {}) {
  if (!scene.grid.isSquare) throw userError("Summonable Tower requires a square grid.");
  const grid = scene.grid.size;
  const feetToUnits = metricGrid(scene) ? 0.3 : 1;
  const fit = feet => {
    const cells = feet * feetToUnits / scene.grid.distance;
    const snapped = Math.round(cells);
    if (!Number.isSafeInteger(snapped) || snapped < 1 || Math.abs(cells - snapped) > 1e-6) {
      throw userError("Set tower width and depth to whole grid squares for this scene.");
    }
    return snapped;
  };
  const columns = fit(width);
  const rows = fit(depth);
  const footprint = {columns, rows, width: columns * grid, height: rows * grid};
  const bounds = scene.dimensions.sceneRect;
  if (footprint.width > bounds.width || footprint.height > bounds.height) {
    throw userError("The tower is larger than the playable scene.");
  }

  const profile = Math.min(columns, rows) <= 2 ? 2 : 3;
  const legacyRoot = assetBase.trim().replace(/\/+$/, "");
  const catalog = new Map(Object.entries(IMAGES).map(([label, [asset, legacy]]) => {
    if (legacyRoot) return [label, {src: legacyRoot + "/" + legacy}];
    const path = `${bundledRoot}${profile}/${asset}`;
    return [label, {src: `${path}.webp`, entry: label === "Roof" ? "" : `${path}-entry.webp`}];
  }));
  for (const {name, src, entry} of floorplans.items ?? []) catalog.set(name, {src, entry});
  return {footprint, catalog, stairsRoot: bundledRoot + "stairs/"};
}

function worldTowerOptions(scene) {
  if (!game.settings.settings.has(`${MODULE_ID}.towerWidth`)) return towerOptions(scene);
  return towerOptions(scene, {
    width: game.settings.get(MODULE_ID, "towerWidth"),
    depth: game.settings.get(MODULE_ID, "towerDepth"),
    floorplans: game.settings.get(MODULE_ID, "floorplans"),
    assetBase: game.settings.get(MODULE_ID, "assetBase"),
    bundledRoot: `modules/${MODULE_ID}/assets/`
  });
}

function metricGrid(scene) {
  return /^m(?:eters?|etres?)?$/i.test(scene.grid.units?.trim() ?? "");
}

const TITLE = "Summonable Tower";
const CONFIG_FLAG = "galderTower_mod";
const INSTANCE_FLAG = "galderTowerV14";
const LEGACY_HIDE_FLAG = "galderTower_initHide_mod";
const flag = (doc, key) => doc.getFlag("world", key);
const instance = doc => flag(doc, INSTANCE_FLAG);
const config = doc => flag(doc, CONFIG_FLAG);
const Dialog = foundry.applications.api.DialogV2;

async function runMacro() {
  if (!game.user.isGM) return ui.notifications.warn("A GM can summon or remove the tower. Players use the spiral stairs on the map.");
  if (game.release.generation !== 14 || game.release.build < 371) {
    return ui.notifications.error("This macro requires Foundry V14 build 371 or later in V14.");
  }
  if (!canvas.ready || !canvas.scene || !canvas.level) return ui.notifications.warn("Open a scene first.");

  const scene = canvas.scene;
  const locks = globalThis[Symbol.for("world.galderTowerV14.macroLocks")] ??= new Set();
  if (locks.has(scene.id)) return ui.notifications.warn("Summonable Tower is already being configured on this client.");
  locks.add(scene.id);

  try {
    if (towerPresent(scene)) {
      const answer = await Dialog.wait({
        window: {title: "Summonable Tower"},
        position: {width: 380},
        content: "<p>Would you like to despawn Summonable Tower?</p>",
        buttons: [
          {action: "despawn", label: "Despawn Tower", icon: "fa-solid fa-trash"},
          {action: "cancel", label: "Cancel", default: true}
        ]
      });
      if (answer === "despawn") await despawn(scene);
    } else {
      if (!canvas.grid.isSquare) throw userError("Summonable Tower requires a square grid.");
      if (!groundContainsZero(canvas.level)) {
        throw userError("Switch to the scene level that contains elevation 0 before summoning.");
      }
      const ground = canvas.level;
      const options = worldTowerOptions(scene);
      const settings = await configure(options);
      if (settings && canvas.scene === scene && canvas.level === ground) {
        const origin = await chooseOrigin(scene, ground, options.footprint);
        if (origin) {
          await summon(scene, ground, settings, origin, options);
          ui.notifications.info("Summonable Tower is ready.");
        }
      }
    }
  } catch (error) {
    if (!error.galderUserMessage) console.error("Summonable Tower:", error);
    ui.notifications.error(error.message);
  } finally {
    locks.delete(scene.id);
  }
}

function userError(message) {
  return Object.assign(new Error(message), {galderUserMessage: true});
}

function isLegacyTile(doc) {
  return !instance(doc) && flag(doc, "galderTowerTile_mod") === true;
}

function isLegacyWall(doc) {
  return !instance(doc) && (Number.isInteger(flag(doc, "galderTowerFloor_mod"))
    || ["up", "down"].includes(flag(doc, "galderElevator_mod")));
}

function towerPresent(scene) {
  return Boolean(config(scene) || flag(scene, LEGACY_HIDE_FLAG)
    || [...scene.tiles].some(isLegacyTile) || [...scene.walls].some(isLegacyWall)
    || [scene.levels, scene.regions, scene.tiles, scene.walls].some(collection => [...collection].some(instance)));
}

function groundContainsZero(level) {
  return level?.elevation.bottom <= 0 && level.elevation.top > 0;
}

function validOrigin(scene, {x, y}, {width, height}) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !scene.grid.isSquare) return false;
  const bounds = scene.dimensions.sceneRect;
  if (x < bounds.x || y < bounds.y || x + width > bounds.right || y + height > bounds.bottom) return false;
  const snapped = scene.grid.getTopLeftPoint(scene.grid.getOffset({x, y}));
  return x === snapped.x && y === snapped.y;
}

function validLayout({count, picks, walls}, catalog) {
  return Number.isInteger(count) && count >= 2 && count <= 8 && typeof walls === "boolean"
    && Array.isArray(picks) && picks.length === count
    && picks.every(label => typeof label === "string" && label !== "Roof" && catalog.has(label));
}

function configure({catalog, footprint}) {
  const labels = [...catalog.keys()].filter(label => label !== "Roof");
  const options = labels.map(label => {
    const escaped = foundry.utils.escapeHTML(label);
    return `<option value="${escaped}">${escaped}</option>`;
  }).join("");
  const counts = Array.from({length: 7}, (_, i) => `<option>${i + 2}</option>`).join("");
  const rows = Array.from({length: 8}, (_, i) => `
    <div class="form-group" data-galder-floor="${i + 1}" ${i > 1 ? "hidden" : ""}>
      <label for="galder-layout-${i + 1}">Floor ${i + 1}</label>
      <select id="galder-layout-${i + 1}" name="floor${i + 1}">${options}</select>
    </div>`).join("");
  return Dialog.wait({
    window: {title: TITLE},
    position: {width: Math.min(520, innerWidth - 24), height: Math.min(500, innerHeight - 24)},
    content: `
      <div style="overflow:auto;max-height:min(365px,65vh)">
        <p>${footprint.columns} × ${footprint.rows} grid squares</p>
        <div class="form-group">
          <label for="galder-count">Interior floors</label>
          <select name="count" id="galder-count">${counts}</select>
        </div>
        ${rows}
        <div class="form-group">
          <label for="galder-walls">Create perimeter walls</label>
          <input id="galder-walls" name="walls" type="checkbox" checked>
        </div>
      </div>`,
    render: (_event, dialog) => {
      const select = dialog.element.querySelector("[name=count]");
      const floorRows = dialog.element.querySelectorAll("[data-galder-floor]");
      const resize = () => {
        for (const row of floorRows) {
          const hidden = Number(row.dataset.galderFloor) > Number(select.value);
          row.hidden = hidden;
          row.style.display = hidden ? "none" : "";
        }
      };
      select.addEventListener("change", resize);
      resize();
    },
    buttons: [
      {
        action: "summon", label: "Summon", default: true,
        callback: (_event, button) => {
          const fields = new FormData(button.form);
          const count = Number(fields.get("count"));
          return {
            count,
            walls: fields.has("walls"),
            picks: Array.from({length: count}, (_, i) => fields.get(`floor${i + 1}`))
          };
        }
      },
      {action: "cancel", label: "Cancel", callback: () => null}
    ]
  });
}

function chooseOrigin(scene, ground, footprint, rejectPlacement) {
  ui.notifications.info("Click the center of the tower on the map. Press Escape to cancel.");
  const stage = canvas.stage;
  const board = canvas.app.view;
  return new Promise(resolve => {
    const finish = point => {
      board.removeEventListener("pointerdown", click, true);
      window.removeEventListener("keydown", cancel, true);
      Hooks.off("canvasTearDown", tearDown);
      resolve(point);
    };
    const click = event => {
      if (event.button !== 0 || canvas.scene !== scene || canvas.level !== ground) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const rect = board.getBoundingClientRect();
      const screen = canvas.app.screen;
      const point = stage.toLocal({
        x: (event.clientX - rect.left) * screen.width / rect.width,
        y: (event.clientY - rect.top) * screen.height / rect.height
      });
      // Snap the inferred corner. This also centers even-width footprints between cells.
      const corner = {
        x: point.x - (footprint.width - scene.grid.size) / 2,
        y: point.y - (footprint.height - scene.grid.size) / 2
      };
      const origin = scene.grid.getTopLeftPoint(scene.grid.getOffset(corner));
      if (!validOrigin(scene, origin, footprint)) {
        ui.notifications.warn("The entire tower must fit inside the playable map.");
        return;
      }
      const reason = rejectPlacement?.(origin);
      if (reason) {
        ui.notifications.warn(reason);
        return;
      }
      finish(origin);
    };
    const cancel = event => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      finish(null);
    };
    const tearDown = Hooks.once("canvasTearDown", () => finish(null));
    board.addEventListener("pointerdown", click, true);
    window.addEventListener("keydown", cancel, true);
  });
}

function tags(id, floor, extra = {}) {
  return {world: {[INSTANCE_FLAG]: id, galderTowerFloor_mod: floor, ...extra}};
}

function perimeterWalls(scene, level, floor, {x, y}, id, {width, height, columns, rows}) {
  const distance = scene.grid.distance;
  const window = {
    light: CONST.EDGE_SENSE_TYPES.PROXIMITY,
    sight: CONST.EDGE_SENSE_TYPES.PROXIMITY,
    sound: CONST.EDGE_SENSE_TYPES.NORMAL,
    move: CONST.WALL_MOVEMENT_TYPES.NORMAL,
    threshold: {light: distance, sight: distance, attenuation: true}
  };
  const sides = [
    {x, y, dx: 1, dy: 0, size: width},
    {x: x + width, y, dx: 0, dy: 1, size: height},
    {x: x + width, y: y + height, dx: -1, dy: 0, size: width},
    {x, y: y + height, dx: 0, dy: -1, size: height}
  ];

  return sides.flatMap((side, index) => {
    const northDoor = index === 0 && floor === 1;
    const compactDoor = northDoor && Math.min(columns, rows) <= 2;
    const first = compactDoor ? [0.05, 0.16] : [1 / 12, 1 / 4];
    const openings = [{span: first, properties: window}];
    if (northDoor) {
      const span = compactDoor ? [0.2, 0.8] : [1 / 3, 2 / 3];
      openings.push({span, properties: {door: CONST.WALL_DOOR_TYPES.DOOR}});
    }
    openings.push({span: [1 - first[1], 1 - first[0]], properties: window});
    const segments = [];
    let cursor = 0;
    const add = (start, end, properties) => {
      segments.push({
        c: [side.x + side.dx * start, side.y + side.dy * start, side.x + side.dx * end, side.y + side.dy * end],
        ...properties,
        levels: [level.id],
        flags: tags(id, floor)
      });
    };
    for (const {span, properties} of openings) {
      const [start, end] = span.map(fraction => Math.round(side.size * fraction));
      if (start > cursor) add(cursor, start);
      if (end > start) add(start, end, properties);
      cursor = end;
    }
    if (cursor < side.size) add(cursor, side.size);
    return segments;
  });
}

function requireActiveGM() {
  if (game.users.activeGM?.id !== game.user.id) {
    throw userError("Use Foundry's designated active GM account to summon or despawn while multiple GMs are connected.");
  }
}

async function summon(scene, ground, settings, {x, y}, {footprint, catalog, stairsRoot} = towerOptions(scene)) {
  requireActiveGM();
  if (!groundContainsZero(ground) || ground.parent !== scene || !validOrigin(scene, {x, y}, footprint) || !validLayout(settings, catalog)) {
    throw userError("Summonable Tower needs a valid layout and a ground-floor footprint on the scene grid.");
  }
  const builds = globalThis[Symbol.for("world.galderTowerV14.builds")] ??= new Set();
  if (towerPresent(scene) || builds.has(scene.id)) {
    throw userError("This scene already has a tower or has one under construction.");
  }

  const {count, picks, walls} = settings;
  const grid = scene.grid.size;
  const {width, height} = footprint;
  const id = foundry.utils.randomID();
  const data = {version: 14, id, state: "building", count, originX: x, originY: y, grid, width, height, picks, ground: ground.id};

  builds.add(scene.id);
  try {
    // Write the recovery marker first. A failed build can be cleaned by rerunning the macro.
    await scene.setFlag("world", CONFIG_FLAG, data);
    const levelData = Array.from({length: count}, (_, i) => {
      const floor = i + 2;
      return {
        name: floor === count + 1 ? "Summonable Tower · Roof" : `Summonable Tower · Floor ${floor}`,
        elevation: {bottom: (floor - 1) * 10, top: floor * 10},
        visibility: {levels: []},
        flags: tags(id, floor)
      };
    });
    const levels = await scene.createEmbeddedDocuments("Level", levelData);
    const byFloor = [ground, ...levels.sort((a, b) => flag(a, "galderTowerFloor_mod") - flag(b, "galderTowerFloor_mod"))];
    const layouts = [...picks, "Roof"];
    const floorTiles = layouts.map((label, i) => {
      const {src, entry} = catalog.get(label);
      return {
        x, y, width, height, elevation: i * 10,
        levels: [byFloor[i].id], locked: true,
        // In V14 x/y locate the texture anchor. Match the wall and region's top-left origin.
        texture: {src: (i === 0 && entry) || src, anchorX: 0, anchorY: 0, fit: "fill"},
        flags: tags(id, i + 1, {galderTowerTile_mod: true})
      };
    });
    const stairsSize = Math.round(grid * 0.90);
    const stairsInset = Math.floor((grid + stairsSize) / 2);
    const stairsTiles = byFloor.map((level, i) => {
      const art = i === 0 ? "ascent" : i === byFloor.length - 1 ? "roof" : "landing";
      return {
        x: x + width - stairsInset, y: y + height - stairsInset,
        width: stairsSize, height: stairsSize, sort: 1, elevation: i * 10,
        levels: [level.id], locked: true,
        texture: {src: stairsRoot + art + ".webp", anchorX: 0, anchorY: 0, fit: "fill"},
        flags: tags(id, i + 1, {galderTowerStair_mod: true})
      };
    });
    await scene.createEmbeddedDocuments("Tile", [...floorTiles, ...stairsTiles]);
    if (walls) {
      const payload = byFloor.slice(0, count)
        .flatMap((level, i) => perimeterWalls(scene, level, i + 1, {x, y}, id, footprint));
      await scene.createEmbeddedDocuments("Wall", payload);
    }

    const [region] = await scene.createEmbeddedDocuments("Region", [{
      name: "Summonable Tower · Spiral stairs",
      levels: byFloor.map(level => level.id),
      shapes: [{type: "rectangle", x, y, width, height}],
      flags: tags(id, 0)
    }]);
    const {BEHAVIOR_VIEWED, BEHAVIOR_UNVIEWED} = CONST.REGION_EVENTS;
    await region.createEmbeddedDocuments("RegionBehavior", [{
      type: "executeScript",
      name: "Summonable Tower · Local stair controls",
      system: {
        events: [BEHAVIOR_VIEWED, BEHAVIOR_UNVIEWED],
        source: `(${stairClient.toString()})(scene, region, behavior, event);`
      }
    }]);
    await scene.update({[`flags.world.${CONFIG_FLAG}.state`]: "ready"});
  } catch (error) {
    // Keep tagged partial documents recoverable when a request failed or its reply was lost.
    throw new Error(`Tower creation stopped. Run the macro again to review and clean up any partial tower. ${error.message}`, {cause: error});
  } finally {
    builds.delete(scene.id);
  }
}

async function despawn(scene) {
  requireActiveGM();
  if (globalThis[Symbol.for("world.galderTowerV14.builds")]?.has(scene.id)) {
    throw userError("Wait for the current tower build to finish before despawning.");
  }
  const tower = config(scene);
  const ownedLevels = [...scene.levels].filter(instance);
  const removed = new Set(ownedLevels.map(level => level.id));
  const upperTokens = [...scene.tokens].filter(token => removed.has(token.level));
  if (upperTokens.length) {
    throw userError(`Bring these tokens down before despawning: ${upperTokens.map(token => token.name).join(", ")}.`);
  }
  if (tower?.version === 14 && tower.state === "ready" && [...scene.tokens].some(token => {
    const {x, y} = token.getCenterPoint();
    return token.level === tower.ground && x >= tower.originX && x < tower.originX + (tower.width ?? tower.tile)
      && y >= tower.originY && y < tower.originY + (tower.height ?? tower.tile);
  })) {
    throw userError("Move tokens out of the ground-floor footprint before despawning.");
  }

  // Core Level deletion also deletes single-level placeables and edits multi-level assignments.
  // Refuse that cascade if the scene has anything we did not create on the tower levels.
  const foreign = [];
  for (const collection of Object.keys(scene.constructor.hierarchy)) {
    if (collection === "levels") continue;
    for (const doc of scene[collection] ?? []) {
      const tagged = tower?.id && instance(doc) === tower.id && ["Tile", "Wall", "Region"].includes(doc.documentName);
      const refersToTower = removed.has(doc.level) || [...(doc.levels ?? [])].some(level => removed.has(level));
      if (refersToTower && !tagged) foreign.push(doc.name || doc.documentName);
    }
  }
  if (foreign.length || removed.has(scene.initialLevel?.id)
    || [...scene.levels].some(level => !removed.has(level.id) && [...level.visibility.levels].some(id => removed.has(id)))) {
    throw userError("A pre-existing scene setting or another placeable uses tower levels. Reassign those references before despawning.");
  }

  const legacyTiles = [...scene.tiles].filter(isLegacyTile);
  if (legacyTiles.length && [...scene.tokens].some(token => {
    const {x, y} = token.getCenterPoint();
    return token.elevation >= 10 && legacyTiles.some(tile => x >= tile.x && x < tile.x + tile.width
      && y >= tile.y && y < tile.y + tile.height);
  })) {
    throw userError("Bring upper-floor legacy tokens down before removing their tower.");
  }

  if (tower?.version === 14 && tower.state !== "removing") {
    await scene.update({[`flags.world.${CONFIG_FLAG}.state`]: "removing"});
  }
  async function remove(type, docs) {
    const ids = docs.map(doc => doc.id);
    if (ids.length) await scene.deleteEmbeddedDocuments(type, ids);
  }
  const legacyHook = globalThis.__galder_elevator_hook__;
  if ((legacyTiles.length || tower?.version !== 14) && legacyHook) {
    Hooks.off("updateWall", legacyHook);
    delete globalThis.__galder_elevator_hook__;
  }
  if (removed.has(canvas.level?.id) && canvas.scene === scene) await scene.view({level: tower?.ground ?? scene.initialLevel.id});

  try {
    await remove("Region", [...scene.regions].filter(instance));
    await remove("Wall", [...scene.walls].filter(doc => instance(doc) || isLegacyWall(doc)));
    await remove("Tile", [...scene.tiles].filter(doc => instance(doc) || isLegacyTile(doc)));
    // Recheck the token collection immediately before the core's cascading Level delete.
    if ([...scene.tokens].some(token => removed.has(token.level))) {
      throw userError("A token reached a tower level during cleanup. Use the token configuration to return it to ground, then rerun this macro.");
    }
    await remove("Level", ownedLevels);
    const {ForcedDeletion} = foundry.data.operators;
    await scene.update({flags: {world: {
      [CONFIG_FLAG]: new ForcedDeletion(),
      [LEGACY_HIDE_FLAG]: new ForcedDeletion()
    }}});
    ui.notifications.info("Summonable Tower was despawned.");
  } catch (error) {
    throw new Error(`Tower cleanup stopped. Rerun the macro to finish after resolving this error. ${error.message}`, {cause: error});
  }
}

// This function is saved as the scene's GM-authored Execute Script region behavior.
// It runs on each viewing client and must remain self-contained.
function stairClient(scene, region, behavior, event) {
  const cache = globalThis[Symbol.for("world.galderTowerV14.clients")] ??= new Map();
  const moves = globalThis[Symbol.for("world.galderTowerV14.moves")] ??= new Set();
  const key = region.uuid;
  if (event.name === CONST.REGION_EVENTS.BEHAVIOR_UNVIEWED) {
    cache.get(key)?.();
    return;
  }
  if (cache.has(key) || canvas.scene !== scene) return;

  const panel = document.createElement("div");
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Summonable Tower stairs");
  panel.hidden = true;
  Object.assign(panel.style, {position: "fixed", inset: "0", pointerEvents: "none", zIndex: "5"});
  const buttons = [];
  for (const direction of [1, -1]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.direction = String(direction);
    button.setAttribute("aria-label", direction > 0 ? "Ascend one floor" : "Descend one floor");
    button.title = button.getAttribute("aria-label");
    button.textContent = direction > 0 ? "↑" : "↓";
    Object.assign(button.style, {
      position: "absolute", display: "grid", placeItems: "center", pointerEvents: "auto",
      transform: "translate(-50%, -50%)", padding: "0", lineHeight: "1",
      color: "#fff3d2", background: "#292217", border: "1px solid #dfbc70",
      borderRadius: "5px", boxShadow: "0 1px 4px #000", cursor: "pointer", fontWeight: "bold"
    });
    button.addEventListener("click", () => move(direction));
    panel.append(button);
    buttons.push(button);
  }
  const elevationLabel = document.createElement("output");
  elevationLabel.setAttribute("aria-label", "Current floor and token elevation");
  Object.assign(elevationLabel.style, {
    position: "absolute", pointerEvents: "none", transform: "translate(-50%, -100%)",
    whiteSpace: "nowrap", padding: "2px 6px", fontSize: "12px", lineHeight: "1.2",
    color: "#fff3d2", background: "#292217", border: "1px solid #dfbc70", borderRadius: "5px"
  });
  panel.append(elevationLabel);
  document.body.append(panel);

  const refs = [];
  const refreshEvents = ["canvasPan", "controlToken", "createToken", "updateToken", "deleteToken",
    "moveToken", "refreshToken", "updateScene", "updateUser"];
  for (const name of refreshEvents) {
    refs.push([name, Hooks.on(name, schedule)]);
  }
  refs.push(["deleteRegion", Hooks.on("deleteRegion", doc => { if (doc === region) dispose(); })]);
  refs.push(["canvasTearDown", Hooks.on("canvasTearDown", dispose)]);
  let frame = 0;
  let initializeVision = true;
  cache.set(key, dispose);
  schedule();

  function dispose() {
    for (const [name, id] of refs) Hooks.off(name, id);
    cancelAnimationFrame(frame);
    panel.remove();
    cache.delete(key);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(refresh);
  }

  function context() {
    const tower = scene.getFlag("world", "galderTower_mod");
    if (canvas.scene !== scene || !canvas.ready || !behavior.active || tower?.state !== "ready"
      || region.getFlag("world", "galderTowerV14") !== tower.id) return;
    const levels = [scene.levels.get(tower.ground), ...[...scene.levels]
      .filter(level => level.getFlag("world", "galderTowerV14") === tower.id)
      .sort((a, b) => a.elevation.bottom - b.elevation.bottom)];
    const index = levels.findIndex(level => level?.id === canvas.level?.id);
    if (levels.length === tower.count + 1 && index >= 0) return {tower, index, levels};
  }

  function chooseToken({tower, index, levels}) {
    const eligible = token => {
      if (!token || !token.canUserModify(game.user, "update") || !token.actor
        || token.level !== levels[index].id
        || token.elevation < index * 10 || token.elevation >= (index + 1) * 10) return false;
      const {x, y} = token.getCenterPoint();
      const right = tower.originX + (tower.width ?? tower.tile);
      const bottom = tower.originY + (tower.height ?? tower.tile);
      return x >= right - tower.grid && x < right && y >= bottom - tower.grid && y < bottom;
    };
    const selected = canvas.tokens.controlled.map(token => token.document).filter(eligible);
    if (game.user.isGM) return selected.length === 1 ? selected[0] : undefined;
    const character = game.user.character;
    if (character) {
      const assigned = [...scene.tokens].filter(token => token.actorId === character.id && eligible(token));
      const controlled = assigned.filter(token => selected.includes(token));
      return controlled.length === 1 ? controlled[0] : assigned.length === 1 ? assigned[0] : undefined;
    }
    // An unassigned player must explicitly select a single owned character.
    const characters = selected.filter(token => token.actor.type === "character");
    return characters.length === 1 ? characters[0] : undefined;
  }

  function refresh() {
    cancelAnimationFrame(frame);
    frame = 0;
    const current = context();
    const token = current && chooseToken(current);
    panel.hidden = !token;
    if (!token) return;
    // The new floor mounts its own controls. Refresh native sight after the owned token is in view.
    if (initializeVision) {
      initializeVision = false;
      if (scene.tokenVision) canvas.perception.update({initializeVision: true});
    }
    const {tower, index, levels} = current;
    const view = canvas.app.view.getBoundingClientRect();
    const scaleX = view.width / canvas.app.screen.width;
    const scaleY = view.height / canvas.app.screen.height;
    const right = tower.originX + (tower.width ?? tower.tile);
    const centerY = tower.originY + (tower.height ?? tower.tile) - tower.grid / 2;
    const base = canvas.stage.toGlobal({x: right - tower.grid, y: centerY});
    const end = canvas.stage.toGlobal({x: right, y: centerY});
    const size = Math.round(Math.min(32, Math.max(8, (end.x - base.x) * scaleX * 0.32)));
    let controlsVisible = false;
    for (const button of buttons) {
      const direction = Number(button.dataset.direction);
      const x = view.left + (base.x + (end.x - base.x) * (direction > 0 ? 0.28 : 0.72)) * scaleX;
      const y = view.top + base.y * scaleY;
      const visible = levels[index + direction] && x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
      button.style.display = visible ? "grid" : "none";
      controlsVisible ||= Boolean(visible);
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
      button.style.width = button.style.height = `${size}px`;
      button.style.fontSize = `${Math.round(size * 0.68)}px`;
      button.disabled = moves.has(token.uuid);
    }

    const floor = index === levels.length - 1 ? "Roof" : `Floor ${index + 1}`;
    const units = scene.grid.units?.trim();
    const elevation = Math.round(token.elevation * 100) / 100;
    const status = `${floor} · ${elevation}${units ? ` ${units}` : ""}`;
    if (elevationLabel.textContent !== status) elevationLabel.textContent = status;
    elevationLabel.hidden = !controlsVisible;
    elevationLabel.style.left = `${view.left + (base.x + end.x) * scaleX / 2}px`;
    elevationLabel.style.top = `${view.top + base.y * scaleY - size / 2 - 5}px`;
  }

  async function move(direction) {
    const current = context();
    const token = current && chooseToken(current);
    const target = current?.levels[current.index + direction];
    if (!token || !target || canvas.loading || moves.has(token.uuid)) return;
    if (game.paused && !game.user.isGM) return ui.notifications.warn("The game is paused.");
    const source = current.levels[current.index].id;
    const elevation = target.id === current.tower.ground ? 0 : target.elevation.bottom;
    const {x, y} = token;
    moves.add(token.uuid);
    refresh();
    try {
      const arrived = await token.move({x, y, level: target.id, elevation, action: "displace"}, {
        autoRotate: false,
        showRuler: false,
        constrainOptions: {ignoreWalls: true, ignoreCost: true}
      });
      if (!arrived || token.level !== target.id || token.elevation !== elevation || token.x !== x || token.y !== y) {
        throw new Error("Foundry did not complete the stair climb.");
      }
      if (canvas.scene === scene && !canvas.loading && canvas.level?.id === source) {
        await scene.view({level: target.id, controlledTokens: [token.id]});
      }
    } catch (error) {
      console.error("Summonable Tower stairs:", error);
      ui.notifications.error(error.message);
    } finally {
      moves.delete(token.uuid);
      // A level switch may already have installed a fresh panel.
      Hooks.callAll("galderTowerStairsSettled", scene);
    }
  }

  refs.push(["galderTowerStairsSettled", Hooks.on("galderTowerStairsSettled", schedule)]);
}

export { MODULE_ID, DEFAULT_FEET, IMAGES, metricGrid, worldTowerOptions, chooseOrigin, configure, stairClient, groundContainsZero, perimeterWalls, runMacro, summon, towerPresent, validLayout, validOrigin };
