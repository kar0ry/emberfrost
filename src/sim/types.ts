export type ElementKind = 'fire' | 'water';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SwitchDef {
  kind: 'lever' | 'button';
  x: number;
  y: number;
  signal: string;
}

export interface MoverDef {
  x: number;
  y: number;
  w: number;
  h: number;
  dx: number;
  dy: number;
  speed: number;
  requires: string[];
  inverted?: boolean;
  oscillate?: boolean;
  kind?: 'lift' | 'bridge' | 'gate';
}

export interface LaserDef {
  x: number;
  y: number;
  dir: 'up' | 'down' | 'left' | 'right';
  signal: string;
  inverted?: boolean;
}

export interface PortalDef {
  x: number;
  y: number;
  pair: string;
  element?: ElementKind;
}

export interface BoxDef {
  x: number;
  y: number;
}

export interface GemDef {
  x: number;
  y: number;
  element: ElementKind;
}

export interface DoorDef {
  x: number;
  y: number;
  element: ElementKind;
}

export interface SpawnDef {
  x: number;
  y: number;
  element: ElementKind;
}

export interface LevelDef {
  id: number;
  name: string;
  hint: string;
  rows: string[];
  spawns: [SpawnDef, SpawnDef];
  doors: [DoorDef, DoorDef];
  gems?: GemDef[];
  switches?: SwitchDef[];
  movers?: MoverDef[];
  lasers?: LaserDef[];
  portals?: PortalDef[];
  boxes?: BoxDef[];
  times: [number, number, number];
}

export interface ParsedLevel {
  id: number;
  name: string;
  hint: string;
  w: number;
  h: number;
  tiles: Uint8Array;
  spawns: [SpawnDef, SpawnDef];
  doors: DoorDef[];
  gems: GemDef[];
  switches: SwitchDef[];
  movers: MoverDef[];
  lasers: LaserDef[];
  portals: PortalDef[];
  boxes: BoxDef[];
  signals: string[];
  times: [number, number, number];
}
