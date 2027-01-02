# Summonable Tower

Place a furnished, multistory tower on a square-grid Foundry VTT scene. Choose two to eight interior floors and a roof. Players climb the ladder from the southeast square. Each interior layout uses the same artwork at every level, with a north-center threshold. Foundry places the operable door on the ground floor.

## Install

In Foundry Setup, open **Add-on Modules → Install Module** and paste this URL into **Manifest URL**.

```text
https://github.com/RollSight/summonable-tower/releases/latest/download/module.json
```

Install and enable **Summonable Tower** in the world. The package is for Foundry V14 build 371 or later in V14 and D&D 5e 6.0.3 or later. It was verified on V14.371 and D&D 5e 6.0.3.

## Use

- **GM placement.** Open the **Token Controls** toolbar and click the **Summonable Tower** rook icon. Choose the floors, then click the center of the tower on the ground level. Click the same toolbar button to remove an existing tower once its occupants have left.
- **Player casting.** In **Configure Settings → Summonable Tower → Authorized tower spells**, paste the Document UUID of each character’s embedded summoning spell. With a GM connected, the owning player casts from the character sheet, chooses rooms and places the tower within 30 feet of their ground-level token. Placement proceeds without a GM confirmation. The world supplies the spell.
- **Climbing.** Move an owned token onto the ladder and click the floor arrows. Players can climb an existing tower while the GM is offline.
- **Dimensions and artwork.** Set width and depth independently in the module settings. The default is 10 × 10 feet, with separately furnished artwork for 15 × 15 feet. Other dimensions scale one of those sets and must fit whole grid squares. Use **Manage Floorplans** to add your own room, override a named layout, or replace the roof. A custom plan can have separate artwork for the ground-floor entrance.

Existing towers pick up updated floorplans when clients reload. Remove and resummon a tower to replace its spiral stairs with a ladder.

The bundled floor art uses original AI-generated textures and overhead furnishings composed into layout-specific maps. The module is independently distributed. Its assets are included in the install package.

[Releases and manual ZIP](https://github.com/RollSight/summonable-tower/releases) · [Report an issue](https://github.com/RollSight/summonable-tower/issues)
