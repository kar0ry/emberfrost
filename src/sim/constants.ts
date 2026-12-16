export const TILE = 40;
export const VIEW_W = 32 * TILE;
export const VIEW_H = 18 * TILE;

export const SUBSTEP = 1 / 60;
export const MAX_STEPS_PER_FRAME = 5;

export const GRAVITY = 1500;
export const MAX_FALL = 700;
export const RUN_SPEED = 195;
export const JUMP_SPEED = 551;
export const JUMP_CUT = 0.45;
export const COYOTE_TIME = 0.09;
export const JUMP_BUFFER = 0.1;
export const ACCEL_GROUND = 2600;
export const ACCEL_AIR = 1700;

export const PLAYER_W = 24;
export const PLAYER_H = 34;
export const PLAYER_HALF_W = PLAYER_W / 2;

export const ELEMENT_WALK = 0.62;
export const ELEMENT_GRAVITY = 0.36;
export const ELEMENT_MAX_FALL = 150;
export const ELEMENT_BUOY = -420;

export const DOOR_W = 2;
export const DOOR_H = 3;

export const BOX_SIZE = 32;
export const BOX_GRAVITY = 2000;
export const BOX_MAX_FALL = 700;
export const BOX_PUSH_SPEED = 92;

export const DEATH_DELAY = 0.85;
export const PORTAL_COOLDOWN = 0.55;

export const INPUT_LEFT = 1;
export const INPUT_RIGHT = 2;
export const INPUT_JUMP = 4;
export const INPUT_DOWN = 8;

export const DOOR_REACH = 26;
export const DOOR_INNER = 12;
export const DOOR_OPEN_TIME = 0.45;

export const TILE_EMPTY = 0;
export const TILE_SOLID = 1;
export const TILE_WATER = 2;
export const TILE_LAVA = 3;
export const TILE_ACID = 4;
export const TILE_GRATE = 5;

export type HazardTile = typeof TILE_WATER | typeof TILE_LAVA | typeof TILE_ACID;
