export type RegionId =
  | 'forgotten_village'
  | 'ashen_chapel'
  | 'crimson_cathedral'
  | 'silent_catacombs'
  | 'ashen_castle';

export type RoomId =
  | 'fv_outskirts'
  | 'fv_crossroads'
  | 'ac_sanctuary'
  | 'cc_nave'
  | 'cc_cloister'
  | 'cc_belfry'
  | 'cc_boss_altar'
  | 'cc_secret_ossuary'
  | 'cat_descent'
  | 'cat_ossuary'
  | 'cat_secret_vault'
  | 'cat_shrine'
  | 'ak_bridge'
  | 'ak_courtyard'
  | 'ak_throne';

export type AbilityId = 'shadow_dash' | 'ashen_leap';

export type CheckpointId =
  | 'cp_village'
  | 'cp_chapel'
  | 'cp_cathedral'
  | 'cp_catacombs'
  | 'cp_castle';

export type EnemyType =
  | 'hollow_soldier'
  | 'cursed_archer'
  | 'grave_hound'
  | 'cathedral_knight';

export type BossId = 'crimson_paladin' | 'ashen_king';

export type ShortcutId = 'sc_cathedral_gate' | 'sc_castle_gate';

export type RelicId = 'relic_crimson_heart' | 'relic_ember_flask';

export type NpcId = 'npc_pilgrim_elara' | 'npc_ashen_scribe' | 'npc_hollow_knight';

export type LoreId =
  | 'lore_kingdom_fall'
  | 'lore_ash_bell'
  | 'lore_ashen_oath'
  | 'lore_crimson_schism'
  | 'lore_paladin_vow'
  | 'lore_heresy'
  | 'lore_first_ember'
  | 'lore_winged_ash'
  | 'lore_ashen_king'
  | 'lore_oath_broken';

export type PlayerState =
  | 'Idle'
  | 'Run'
  | 'Jump'
  | 'Fall'
  | 'Land'
  | 'LightAttack'
  | 'HeavyAttack'
  | 'Dodge'
  | 'Block'
  | 'Hit'
  | 'Death'
  | 'Heal'
  | 'AbilityAction';

export type Facing = 1 | -1;

export type EndingType = 'normal' | 'true_ember';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends readonly (infer U)[]
    ? readonly U[]
    : T[P] extends object
      ? DeepPartial<T[P]>
      : T[P];
};
