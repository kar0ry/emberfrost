import type { LevelDef } from './types';

function grid(entries: Record<number, string>): string[] {
  const rows = new Array<string>(16).fill('');
  for (const key of Object.keys(entries)) {
    const index = Number(key);
    rows[index] = entries[index];
  }
  return rows;
}

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: '初次相遇',
    hint: '火人怕水、水人怕火，但各自能安全踩进自己的液体。绿酸液谁碰都会死。两人都站进自己颜色的门里才算过关。',
    rows: grid({ 15: '........^^....~~.......###....' }),
    spawns: [
      { x: 4, y: 16, element: 'fire' },
      { x: 21, y: 16, element: 'water' },
    ],
    doors: [
      { x: 28, y: 16, element: 'fire' },
      { x: 2, y: 16, element: 'water' },
    ],
    gems: [
      { x: 6, y: 15, element: 'fire' },
      { x: 25, y: 15, element: 'water' },
      { x: 12, y: 15, element: 'fire' },
      { x: 19, y: 15, element: 'water' },
    ],
    times: [20, 30, 45],
  },
  {
    id: 2,
    name: '按住按钮',
    hint: '圆形按钮只在有人或箱子压住时才生效，人一走开升降台就会降回去。让一个人踩住按钮，另一个人上去。',
    rows: grid({ 8: '...................###########' }),
    spawns: [
      { x: 11, y: 16, element: 'fire' },
      { x: 4, y: 16, element: 'water' },
    ],
    doors: [
      { x: 26, y: 8, element: 'fire' },
      { x: 2, y: 16, element: 'water' },
    ],
    switches: [{ kind: 'button', x: 6, y: 16, signal: 'B' }],
    movers: [{ x: 16, y: 15, w: 2, h: 1, dx: 0, dy: -6, speed: 0.45, requires: ['B'], kind: 'lift' }],
    gems: [
      { x: 15, y: 14, element: 'fire' },
      { x: 9, y: 14, element: 'water' },
      { x: 3, y: 15, element: 'water' },
      { x: 22, y: 8, element: 'fire' },
    ],
    times: [28, 42, 62],
  },
  {
    id: 3,
    name: '拉杆与吊桥',
    hint: '方块拉杆是开关，拉一次就一直保持。有人得先坐升降台上平台去拉第二根拉杆，对岸的吊桥才会落下来。',
    rows: grid({
      9: '.........#########............',
      15: '..................%%%%%%%%%...',
    }),
    spawns: [
      { x: 3, y: 16, element: 'fire' },
      { x: 6, y: 16, element: 'water' },
    ],
    doors: [
      { x: 28, y: 16, element: 'fire' },
      { x: 17, y: 9, element: 'water' },
    ],
    switches: [
      { kind: 'lever', x: 4, y: 16, signal: 'L1' },
      { kind: 'lever', x: 15, y: 9, signal: 'L2' },
    ],
    movers: [
      { x: 8, y: 15, w: 2, h: 1, dx: 0, dy: -5, speed: 0.5, requires: ['L1'], kind: 'lift' },
      { x: 19, y: 11, w: 9, h: 1, dx: 0, dy: 4, speed: 1, requires: ['L2'], kind: 'bridge' },
    ],
    gems: [
      { x: 7, y: 14, element: 'fire' },
      { x: 12, y: 9, element: 'water' },
      { x: 22, y: 14, element: 'fire' },
      { x: 2, y: 15, element: 'water' },
    ],
    times: [35, 55, 80],
  },
  {
    id: 4,
    name: '箱子的重量',
    hint: '箱子可以推，也能压住按钮。把箱子推上按钮，升降台就再也降不下来。上面那根拉杆可以关掉门口的激光。',
    rows: grid({
      9: '.........#########............',
      14: '........................######',
    }),
    spawns: [
      { x: 5, y: 16, element: 'fire' },
      { x: 12, y: 16, element: 'water' },
    ],
    doors: [
      { x: 27, y: 16, element: 'fire' },
      { x: 29, y: 16, element: 'water' },
    ],
    switches: [
      { kind: 'button', x: 22, y: 16, signal: 'B' },
      { kind: 'lever', x: 14, y: 9, signal: 'L' },
    ],
    movers: [{ x: 8, y: 15, w: 2, h: 1, dx: 0, dy: -5, speed: 0.5, requires: ['B'], kind: 'lift' }],
    lasers: [{ x: 25, y: 16, dir: 'right', signal: 'L', inverted: true }],
    boxes: [{ x: 18, y: 16 }],
    gems: [
      { x: 11, y: 9, element: 'fire' },
      { x: 16, y: 9, element: 'water' },
      { x: 20, y: 15, element: 'fire' },
      { x: 3, y: 15, element: 'water' },
    ],
    times: [40, 60, 90],
  },
  {
    id: 5,
    name: '传送门',
    hint: '传送门一进一出，成对使用。左边那间密室没有门，只能靠水门进去：进去拉下机关，吊闸才会升起来。',
    rows: grid({
      8: '######........................',
      10: '#########....................',
      11: '........#.....................',
      12: '........#.....................',
      13: '........#.....................',
      14: '........#.....................',
      15: '........#.....................',
    }),
    spawns: [
      { x: 17, y: 16, element: 'fire' },
      { x: 19, y: 16, element: 'water' },
    ],
    doors: [
      { x: 27, y: 16, element: 'fire' },
      { x: 29, y: 16, element: 'water' },
    ],
    switches: [{ kind: 'lever', x: 7, y: 16, signal: 'G' }],
    movers: [{ x: 22, y: 11, w: 1, h: 6, dx: 0, dy: -6, speed: 0.8, requires: ['G'], kind: 'gate' }],
    portals: [
      { x: 5, y: 16, pair: 'a', element: 'water' },
      { x: 14, y: 16, pair: 'a', element: 'water' },
      { x: 12, y: 16, pair: 'b', element: 'fire' },
      { x: 3, y: 8, pair: 'b', element: 'fire' },
    ],
    gems: [
      { x: 4, y: 15, element: 'water' },
      { x: 5, y: 8, element: 'fire' },
      { x: 11, y: 15, element: 'water' },
      { x: 25, y: 15, element: 'fire' },
    ],
    times: [45, 70, 100],
  },
  {
    id: 6,
    name: '自动渡台',
    hint: '紫色渡台永远在来回移动，看准时机跳上去。上楼的那部升降台仍然需要有人踩住按钮。',
    rows: grid({
      8: '........................######',
      15: '..........%%%%%%%%%%%.........',
    }),
    spawns: [
      { x: 4, y: 16, element: 'fire' },
      { x: 6, y: 16, element: 'water' },
    ],
    doors: [
      { x: 28, y: 16, element: 'fire' },
      { x: 27, y: 8, element: 'water' },
    ],
    switches: [{ kind: 'button', x: 22, y: 16, signal: 'B' }],
    movers: [
      { x: 11, y: 15, w: 3, h: 1, dx: 8, dy: 0, speed: 0.3, requires: [], oscillate: true, kind: 'bridge' },
      { x: 23, y: 15, w: 2, h: 1, dx: 0, dy: -6, speed: 0.5, requires: ['B'], kind: 'lift' },
    ],
    gems: [
      { x: 5, y: 15, element: 'fire' },
      { x: 16, y: 14, element: 'water' },
      { x: 26, y: 7, element: 'fire' },
      { x: 24, y: 8, element: 'water' },
    ],
    times: [45, 70, 100],
  },
  {
    id: 7,
    name: '一个人过不去',
    hint: '桥只能靠按住的按钮维持。必须有一个人一直站在按钮上，另一个人过去拉下拉杆把桥锁死，两个人才能都过去。',
    rows: grid({
      14: '.......................#######',
      15: '........%%%%..................',
    }),
    spawns: [
      { x: 3, y: 16, element: 'fire' },
      { x: 5, y: 16, element: 'water' },
    ],
    doors: [
      { x: 26, y: 16, element: 'fire' },
      { x: 28, y: 16, element: 'water' },
    ],
    switches: [
      { kind: 'button', x: 6, y: 16, signal: 'B' },
      { kind: 'lever', x: 15, y: 16, signal: 'S2' },
    ],
    movers: [
      { x: 9, y: 11, w: 4, h: 1, dx: 0, dy: 4, speed: 1.4, requires: ['B'], kind: 'bridge' },
      { x: 9, y: 11, w: 4, h: 1, dx: 0, dy: 4, speed: 1.4, requires: ['S2'], kind: 'bridge' },
    ],
    lasers: [{ x: 24, y: 16, dir: 'right', signal: 'S2', inverted: true }],
    gems: [
      { x: 7, y: 15, element: 'fire' },
      { x: 14, y: 15, element: 'water' },
      { x: 18, y: 15, element: 'fire' },
      { x: 21, y: 15, element: 'water' },
    ],
    times: [40, 62, 90],
  },
  {
    id: 8,
    name: '双塔',
    hint: '两台升降台，两台都得有人照顾。先拉下面的拉杆让升降台升起来，人上去踩住按钮，另一台才能动。',
    rows: grid({
      8: '.........................#####',
      9: '.............#######..........',
      14: '.........................#####',
      15: '..........%%%%................',
    }),
    spawns: [
      { x: 4, y: 16, element: 'fire' },
      { x: 6, y: 16, element: 'water' },
    ],
    doors: [
      { x: 27, y: 16, element: 'fire' },
      { x: 29, y: 16, element: 'water' },
    ],
    switches: [
      { kind: 'lever', x: 3, y: 16, signal: 'S1' },
      { kind: 'button', x: 17, y: 9, signal: 'BT' },
      { kind: 'lever', x: 28, y: 8, signal: 'S2' },
    ],
    movers: [
      { x: 12, y: 15, w: 2, h: 1, dx: 0, dy: -5, speed: 0.5, requires: ['S1'], kind: 'lift' },
      { x: 24, y: 15, w: 2, h: 1, dx: 0, dy: -6, speed: 0.45, requires: ['BT'], kind: 'lift' },
    ],
    lasers: [{ x: 25, y: 16, dir: 'right', signal: 'S2', inverted: true }],
    gems: [
      { x: 5, y: 15, element: 'fire' },
      { x: 16, y: 14, element: 'water' },
      { x: 15, y: 9, element: 'fire' },
      { x: 19, y: 9, element: 'water' },
      { x: 24, y: 14, element: 'fire' },
      { x: 27, y: 8, element: 'water' },
    ],
    times: [60, 90, 130],
  },
];
