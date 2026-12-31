import {
  MODULE_ID as MODULE, DEFAULT_FEET, chooseOrigin, configure, groundContainsZero,
  metricGrid, runMacro, summon, towerPresent, validLayout, validOrigin, worldTowerOptions
} from "./tower.mjs";

import { FloorplanLibrary } from "./floorplans.mjs";
const QUERY = `${MODULE}.place`;
const CAST_WINDOW_MS = 15 * 60 * 1000;
const RANGE_FEET = 30;
const casting = new Set();
let pendingBuilds = Promise.resolve();

Hooks.once("init", () => {
  if (game.system.id !== "dnd5e" || game.release.generation !== 14 || game.release.build < 371) return;

  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM || !controls.tokens) return;
    controls.tokens.tools.summonableTower = {
      name: "summonableTower",
      title: "Summonable Tower",
      icon: "fa-solid fa-chess-rook",
      order: 99,
      button: true,
      onChange: runMacro
    };
  });

  game.settings.register(MODULE, "spellItems", {
    name: "Authorized tower spells",
    hint: "Paste the UUID of each character's embedded summoning spell. Separate multiple UUIDs with spaces or commas.",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });
  for (const [key, label] of [["towerWidth", "Width"], ["towerDepth", "Depth"]]) {
    game.settings.register(MODULE, key, {
      name: `Tower ${label.toLowerCase()} (feet)`,
      hint: "Use a whole number of squares on your scene grid. On a 5 ft grid, use 10 for two squares or 15 for three.",
      scope: "world",
      config: true,
      type: new foundry.data.fields.NumberField({min: 0.01, nullable: false}),
      default: DEFAULT_FEET
    });
  }
  game.settings.register(MODULE, "floorplans", {
    scope: "world",
    config: false,
    type: Object,
    default: {items: []}
  });
  game.settings.registerMenu(MODULE, "floorplanLibrary", {
    name: "Floorplan artwork",
    label: "Manage Floorplans",
    hint: "Add a floor to the picker or give a bundled room or roof your own artwork.",
    icon: "fa-solid fa-map",
    type: FloorplanLibrary,
    restricted: true
  });
  game.settings.register(MODULE, "assetBase", {
    name: "Legacy artwork folder",
    hint: "Leave blank to use the included artwork. A folder from an older installation can still supply the old GT*.webp files.",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });
  game.settings.register(MODULE, "usedCasts", {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });

  CONFIG.queries[QUERY] = (request, {user}) => {
    requireActiveGM();
    // Serialize validation, consumption of the cast card, and scene writes on the GM client.
    const next = pendingBuilds.then(() => placeOnBehalf(request, user));
    pendingBuilds = next.catch(() => {});
    return next;
  };

  Hooks.on("dnd5e.preUseActivity", activity => {
    if (!handles(activity)) return;
    try {
      requireCastContext(activity);
      if (casting.has(activity.item.uuid)) {
        throw new Error("Finish or cancel your current tower placement before casting again.");
      }
    } catch (error) {
      ui.notifications.warn(error.message);
      return false;
    }
  });
  Hooks.on("dnd5e.preCreateUsageMessage", (activity, options) => {
    if (!handles(activity)) return;
    const token = casterToken(activity);
    if (token) options.data.speaker = foundry.documents.ChatMessage.getSpeaker({token});
  });
  Hooks.on("dnd5e.postUseActivity", (activity, _usage, results) => {
    if (!handles(activity)) return;
    const itemUuid = activity.item.uuid;
    if (casting.has(itemUuid)) return false;
    casting.add(itemUuid);
    void placeFromCaster(activity, results.message).catch(error => {
      ui.notifications.error(error.message);
    }).finally(() => {
      casting.delete(itemUuid);
    });
    // The tower has its own placement interaction in place of a 5e area-template prompt.
    return false;
  });
});

function approved(uuid) {
  return typeof uuid === "string"
    && game.settings.get(MODULE, "spellItems").split(/[\s,]+/).includes(uuid);
}

function handles(activity) {
  const item = activity.item;
  return !game.user.isGM && item.type === "spell" && item.isOwner && approved(item.uuid);
}

function casterToken(activity) {
  if (!canvas.ready || !canvas.scene || !canvas.level) return;
  const eligible = token => token.level === canvas.level.id && token.actor?.uuid === activity.actor?.uuid
    && token.canUserModify(game.user, "update");
  const tokens = [...canvas.scene.tokens].filter(eligible);
  const controlled = tokens.filter(token => token.object?.controlled);
  if (controlled.length === 1) return controlled[0];
  if (tokens.length === 1) return tokens[0];
}

function requireCastContext(activity) {
  if (!game.users.activeGM) throw new Error("An active GM client is needed to create the tower.");
  if (!game.user.hasPermission("QUERY_USER")) throw new Error("Summonable Tower requires Foundry's Query User permission.");
  if (game.paused) throw new Error("Unpause the game before casting Summonable Tower.");
  if (!canvas.ready || !canvas.scene?.active || !canvas.scene.grid.isSquare || !groundContainsZero(canvas.level)) {
    throw new Error("Cast your summoning spell from the ground level of the active square-grid scene.");
  }
  if (towerPresent(canvas.scene)) throw new Error("This scene already has a summoned tower.");
  worldTowerOptions(canvas.scene);
  const token = casterToken(activity);
  if (!token || token.elevation < 0 || token.elevation >= 10) {
    throw new Error("Select your caster's ground-floor token before casting Summonable Tower.");
  }
  return token;
}

async function placeFromCaster(activity, message) {
  const token = requireCastContext(activity);
  if (!message?.id || message.speaker?.token !== token.id) {
    throw new Error("This cast needs a D&D 5e usage card linked to the caster's token.");
  }
  const scene = token.parent;
  const level = scene.levels.get(token.level);
  const options = worldTowerOptions(scene);
  const {footprint} = options;
  const settings = await configure(options);
  if (!settings || canvas.scene !== scene || canvas.level !== level) return;
  const origin = await chooseOrigin(scene, level, footprint, point => rangeError(scene, token, point, footprint));
  if (!origin) return;

  const gm = game.users.activeGM;
  if (!gm) throw new Error("The active GM disconnected before placement. A GM client must be online.");
  const {columns, rows} = footprint;
  await gm.query(QUERY, {messageId: message.id, ...origin, columns, rows, settings}, {timeout: 30_000});
  ui.notifications.info("Summonable Tower is ready.");
}

function rangeError(scene, token, {x, y}, {width, height}) {
  const start = token.getCenterPoint();
  const end = {x: x + width / 2, y: y + height / 2};
  const distance = scene.grid.measurePath([{x: start.x, y: start.y}, end]).distance;
  const range = metricGrid(scene) ? 9 : RANGE_FEET;
  if (!Number.isFinite(distance) || distance > range) {
    return `Choose a tower center within ${range === 9 ? "9 meters" : "30 feet"} of the caster.`;
  }
}

function requireActiveGM() {
  if (!game.user.isGM || !game.user.isActiveGM) throw new Error("The designated active GM must handle tower creation.");
}

async function placeOnBehalf(request, user) {
  requireActiveGM();
  if (!user?.active || user.isGM || !user.hasPermission("QUERY_USER") || game.paused) {
    throw new Error("Only a connected player in an unpaused game may request tower placement.");
  }
  const {messageId, x, y, columns, rows, settings} = request ?? {};
  if (typeof messageId !== "string" || !/^[A-Za-z0-9]{16}$/.test(messageId) || !settings) {
    throw new Error("Invalid Summonable Tower placement data.");
  }

  const message = game.messages.get(messageId);
  const itemUuid = message?.system?.item?.uuid;
  const created = message?._stats?.createdTime;
  const now = Date.now();
  if (message?.author?.id !== user.id || message.type !== "usage" || !approved(itemUuid)
    || !Number.isFinite(created) || created > now + 60_000 || now - created > CAST_WINDOW_MS) {
    throw new Error("Placement requires your own recent usage card for an authorized Summonable Tower spell.");
  }
  const scene = game.scenes.get(message.speaker.scene);
  const token = scene?.tokens.get(message.speaker.token);
  const ground = scene?.levels.get(token?.level);
  if (!scene?.active || !token?.canUserModify(user, "update") || token.elevation < 0 || token.elevation >= 10
    || !groundContainsZero(ground)
    || (user.viewedScene && user.viewedScene !== scene.id)
    || (user.viewedLevel && user.viewedLevel !== ground.id)) {
    throw new Error("The caster must own the token and still be on the ground level of the active scene.");
  }

  const item = token.actor?.items.get(message.system.item.id);
  const activity = item?.system.activities?.get(message.system.activity?.id);
  if (item?.type !== "spell" || item.uuid !== itemUuid || !activity || activity.uuid !== message.system.activity.uuid) {
    throw new Error("This usage card does not match the caster's authorized spell activity.");
  }
  if (towerPresent(scene)) throw new Error("This scene already has a summoned tower.");
  const options = worldTowerOptions(scene);
  const {footprint, catalog} = options;
  if (columns !== footprint.columns || rows !== footprint.rows || !validLayout(settings, catalog)) {
    throw new Error("The tower settings changed or the selection is invalid. Check the floorplan and dimensions.");
  }
  const origin = {x, y};
  if (!validOrigin(scene, origin, footprint)) throw new Error("The entire tower must fit inside the playable map.");
  const reason = rangeError(scene, token, origin, footprint);
  if (reason) throw new Error(reason);

  // This world setting is GM-owned. A forged or edited client request cannot clear used casts.
  const ledger = game.settings.get(MODULE, "usedCasts");
  if (Object.hasOwn(ledger, message.id)) throw new Error("This cast has already been used.");
  const recent = Object.fromEntries(Object.entries(ledger).filter(([, time]) => now - time <= CAST_WINDOW_MS));
  recent[message.id] = created;
  await game.settings.set(MODULE, "usedCasts", recent);

  await summon(scene, ground, settings, origin, options);
  return true;
}
