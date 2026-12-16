import { LEVELS } from '../sim/levels';
import type { Element } from '../net/protocol';

export interface Progress {
  best: Record<string, { time: number; stars: number }>;
}

export interface Handlers {
  startLocal: () => void;
  openLevels: () => void;
  openOnline: () => void;
  openHelp: () => void;
  backToMenu: () => void;
  selectLevel: (index: number) => void;
  createRoom: () => void;
  startHostGame: () => void;
  joinRoom: (code: string) => void;
  leaveRoom: () => void;
  resume: () => void;
  restart: () => void;
  nextLevel: () => void;
  retry: () => void;
  copy: (text: string) => void;
  setElement: (element: Element) => void;
  watchRoom: (code: string) => void;
}

export function starsFor(time: number, times: [number, number, number]): number {
  if (time <= times[0]) return 3;
  if (time <= times[1]) return 2;
  if (time <= times[2]) return 1;
  return 0;
}

export function bestFor(progress: Progress, levelId: number): { time: number; stars: number } | null {
  return progress.best[String(levelId)] ?? null;
}

export interface Chapter {
  title: string;
  subtitle: string;
  from: number;
  to: number;
}

export const CHAPTERS: Chapter[] = [
  { title: '第一殿', subtitle: '元素入门', from: 1, to: 10 },
  { title: '第二殿', subtitle: '机关联动', from: 11, to: 20 },
  { title: '第三殿', subtitle: '极限配合', from: 21, to: 30 },
];

export function chapterOf(levelId: number): Chapter | null {
  return CHAPTERS.find((c) => levelId >= c.from && levelId <= c.to) ?? null;
}

export function chapterProgress(progress: Progress, chapter: Chapter): number {
  let done = 0;
  for (const level of LEVELS) {
    if (level.id < chapter.from || level.id > chapter.to) continue;
    if (progress.best[String(level.id)]) done += 1;
  }
  return done;
}

export function unlockedCount(progress: Progress): number {
  let count = 1;
  for (const level of LEVELS) {
    if (progress.best[String(level.id)]) count = Math.max(count, level.id + 1);
  }
  return Math.min(count, LEVELS.length);
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function screenEl(): HTMLDivElement {
  return node('div', 'screen');
}

export function renderMenu(root: HTMLElement, progress: Progress, h: Handlers): void {
  root.replaceChildren();
  const box = screenEl();
  const brand = node('div', 'brand');
  brand.appendChild(node('h1', undefined, '冰火双子'));
  brand.appendChild(node('div', 'sub', 'Ember & Frost'));
  box.appendChild(brand);
  box.appendChild(
    node(
      'p',
      'lead',
      '两个角色、一堵墙、一堆机关。火人怕水、水人怕火，绿酸液谁碰都会死。二十个关卡，必须两个人一起才能走到底。',
    ),
  );

  const menu = node('div', 'menu');

  const local = node('button');
  local.appendChild(node('span', 'title', '本地双人'));
  local.appendChild(node('span', 'desc', '一台电脑一个键盘，或者一部手机两人各控一块摇杆。不联网也能玩。'));
  local.addEventListener('click', h.startLocal);
  menu.appendChild(local);

  const online = node('button', 'fire');
  online.appendChild(node('span', 'title', '联机协作'));
  online.appendChild(node('span', 'desc', '生成房间码，发给朋友；两台设备各控一个角色。'));
  online.addEventListener('click', h.openOnline);
  menu.appendChild(online);

  const levels = node('button');
  levels.appendChild(node('span', 'title', '关卡选择'));
  const done = Object.keys(progress.best).length;
  levels.appendChild(node('span', 'desc', `已通关 ${done} / ${LEVELS.length}`));
  levels.addEventListener('click', h.openLevels);
  menu.appendChild(levels);

  const help = node('button', 'ghost');
  help.textContent = '操作说明';
  help.addEventListener('click', h.openHelp);
  menu.appendChild(help);

  box.appendChild(menu);
  box.appendChild(node('div', 'tiny', '提示：关卡里的宝石是可选的，但能证明你把谜题走通了。'));
  root.appendChild(box);
}

export function renderLevels(root: HTMLElement, progress: Progress, h: Handlers): void {
  root.replaceChildren();
  const box = screenEl();
  box.appendChild(node('h2', undefined, '关卡选择'));
  const unlocked = unlockedCount(progress);
  for (const chapter of CHAPTERS) {
    const entries = LEVELS.map((level, index) => ({ level, index })).filter(
      (entry) => entry.level.id >= chapter.from && entry.level.id <= chapter.to,
    );
    if (entries.length === 0) continue;
    const head = node('div', 'chapter');
    head.appendChild(node('span', 'chapter-title', `${chapter.title} · ${chapter.subtitle}`));
    head.appendChild(
      node('span', 'chapter-count', `${chapterProgress(progress, chapter)} / ${entries.length}`),
    );
    box.appendChild(head);
    const grid = node('div', 'levels');
    for (const { level, index } of entries) {
      const best = bestFor(progress, level.id);
      const locked = level.id > unlocked;
      const card = node('div', `level-card${locked ? ' locked' : ''}`);
      card.appendChild(node('div', 'num', `LEVEL ${String(level.id).padStart(2, '0')}`));
      card.appendChild(node('div', 'name', level.name));
      const stars = node('div', 'stars');
      const count = best?.stars ?? 0;
      stars.innerHTML = [0, 1, 2].map((i) => `<span class="${i < count ? 'on' : ''}">\u2605</span>`).join('');
      card.appendChild(stars);
      if (best) {
        const secs = best.time.toFixed(2);
        card.appendChild(node('div', 'num', `最佳 ${secs}s`));
      }
      if (!locked) card.addEventListener('click', () => h.selectLevel(index));
      grid.appendChild(card);
    }
    box.appendChild(grid);
  }
  const row = node('div', 'row compact');
  const back = node('button', 'ghost');
  back.textContent = '返回';
  back.addEventListener('click', h.backToMenu);
  row.appendChild(back);
  box.appendChild(row);
  root.appendChild(box);
}

export function renderOnline(
  root: HTMLElement,
  h: Handlers,
  code: string | null,
  status: string,
  waiting: boolean,
  error: string | null,
  element: Element,
): void {
  root.replaceChildren();
  const box = screenEl();
  box.appendChild(node('h2', undefined, '联机协作'));
  box.appendChild(
    node('p', 'lead', '一台开房、一台输入房间码。房主控制火人，加入者控制水人。同一房间码在同一时间只有两个人。'),
  );

  const roleRow = node('div', 'row compact');
  const firePick = node('button', element === 'fire' ? 'fire' : 'ghost');
  firePick.textContent = '我控火人';
  firePick.addEventListener('click', () => h.setElement('fire'));
  const waterPick = node('button', element === 'water' ? 'fire' : 'ghost');
  waterPick.textContent = '我控水人';
  waterPick.addEventListener('click', () => h.setElement('water'));
  roleRow.appendChild(firePick);
  roleRow.appendChild(waterPick);
  box.appendChild(roleRow);

  if (!code) {
    const row = node('div', 'row');
    const create = node('button');
    create.appendChild(node('span', 'title', '创建房间'));
    create.appendChild(node('span', 'desc', `房主控${element === 'fire' ? '火人' : '水人'}，生成 4 位房间码`));
    create.addEventListener('click', h.createRoom);
    row.appendChild(create);
    box.appendChild(row);

    const joinRow = node('div', 'row');
    const input = node('input', 'code-input') as HTMLInputElement;
    input.maxLength = 4;
    input.placeholder = '房间码';
    input.autocapitalize = 'characters';
    input.spellcheck = false;
    const join = node('button');
    join.appendChild(node('span', 'title', '加入房间'));
    join.appendChild(node('span', 'desc', '你控另一个角色'));
    const doJoin = () => {
      const value = input.value.trim().toUpperCase();
      if (value.length === 4) h.joinRoom(value);
    };
    join.addEventListener('click', doJoin);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') doJoin();
    });
    joinRow.appendChild(input);
    joinRow.appendChild(join);
    box.appendChild(joinRow);

    const watchRow = node('div', 'row');
    const watch = node('button', 'ghost');
    watch.appendChild(node('span', 'title', '只看不玩（观战）'));
    watch.appendChild(
      node('span', 'desc', '用同一个房间码旁观，不占用玩家位；观战时可以在画面底部发弹幕'),
    );
    const doWatch = () => {
      const value = input.value.trim().toUpperCase();
      if (value.length === 4) h.watchRoom(value);
    };
    watch.addEventListener('click', doWatch);
    watchRow.appendChild(watch);
    box.appendChild(watchRow);
  } else {
    box.appendChild(node('div', 'code', code));
    box.appendChild(
      node('div', 'status', `你控${element === 'fire' ? '火人' : '水人'}（房间里的另一个角色由对方控制）`),
    );
    const row = node('div', 'row compact');
    const copy = node('button', 'ghost');
    copy.textContent = '复制房间码';
    copy.addEventListener('click', () => h.copy(code));
    row.appendChild(copy);
    if (waiting) {
      const start = node('button', 'ghost');
      start.textContent = '我自己先开始（进入等待）';
      start.addEventListener('click', h.startHostGame);
      row.appendChild(start);
    }
    const leave = node('button', 'ghost');
    leave.textContent = '离开房间';
    leave.addEventListener('click', h.leaveRoom);
    row.appendChild(leave);
    box.appendChild(row);
  }

  const state = node('div', `status${error ? ' bad' : ''}`, error ?? status);
  box.appendChild(state);

  const row = node('div', 'row compact');
  const back = node('button', 'ghost');
  back.textContent = '返回';
  back.addEventListener('click', h.backToMenu);
  row.appendChild(back);
  box.appendChild(row);
  root.appendChild(box);
}

export function renderHelp(root: HTMLElement, h: Handlers): void {
  root.replaceChildren();
  const box = screenEl();
  box.appendChild(node('h2', undefined, '操作说明'));
  const keys = node('div', 'keys');
  const fire = node('div');
  fire.appendChild(node('div', 'who fire', '火人 Ember'));
  fire.innerHTML += '<div><kbd>A</kbd><kbd>D</kbd> 左右移动</div><div><kbd>W</kbd> 跳跃</div>';
  const water = node('div');
  water.appendChild(node('div', 'who water', '水人 Frost'));
  water.innerHTML +=
    '<div><kbd>\u2190</kbd><kbd>\u2192</kbd> 左右移动</div><div><kbd>\u2191</kbd> 跳跃</div><div><kbd>\u2193</kbd> 进门</div>';
  keys.appendChild(fire);
  keys.appendChild(water);
  box.appendChild(keys);
  box.appendChild(
    node(
      'div',
      'hint',
      '火人可以走进岩浆，水人可以走进水池，反过来会死；绿色酸液两个人都会死。宝石是分色的：橙红只有火人能捡，淡蓝只有水人能捡。方形拉杆，踩一下切换开关；圆形是按钮，必须持续压住。走近自己颜色的门，门会自动打开；等门完全打开后站在门里按 S / ↓ 才算进门，两个人都进门才通关。',
    ),
  );
  const extra = node('div', 'hint');
  extra.textContent = '按 R 立即重开本关，按 Esc 暂停。宝石可选，收集齐了才算把关卡挖干净。';
  box.appendChild(extra);
  const touch = node('div', 'hint');
  touch.textContent =
    '手机/平板：屏幕左下是摇杆（火人），右下是摇杆加跳跃键（水人）。摇杆推到斜上方等于"边跑边跳"。联机时只显示你自己那个角色的摇杆。游戏默认横屏，进入时会自动申请全屏并锁定横向；浏览器不支持就直接把手机横过来。';
  box.appendChild(touch);
  const row = node('div', 'row compact');
  const back = node('button', 'ghost');
  back.textContent = '返回';
  back.addEventListener('click', h.backToMenu);
  row.appendChild(back);
  box.appendChild(row);
  root.appendChild(box);
}

export function renderPause(root: HTMLElement, h: Handlers, online: boolean): void {
  root.replaceChildren();
  const box = screenEl();
  box.appendChild(node('h2', undefined, '暂停'));
  box.appendChild(node('p', 'lead', online ? '联机时暂停只影响你自己画面，房主的模拟仍在继续。' : '按 Esc 继续游戏。'));
  const menu = node('div', 'menu');
  const resume = node('button');
  resume.appendChild(node('span', 'title', '继续游戏'));
  resume.addEventListener('click', h.resume);
  menu.appendChild(resume);
  const restart = node('button');
  restart.appendChild(node('span', 'title', '重玩本关'));
  restart.addEventListener('click', h.restart);
  menu.appendChild(restart);
  const back = node('button', 'ghost');
  back.textContent = online ? '离开房间' : '返回菜单';
  back.addEventListener('click', h.backToMenu);
  menu.appendChild(back);
  box.appendChild(menu);
  root.appendChild(box);
}

export interface ResultData {
  level: number;
  name: string;
  time: number;
  gems: number;
  totalGems: number;
  deaths: number;
  stars: number;
  best: boolean;
  hasNext: boolean;
  host: boolean;
}

export function renderResult(root: HTMLElement, data: ResultData, h: Handlers): void {
  root.replaceChildren();
  const box = screenEl();
  box.appendChild(node('h2', undefined, `第 ${data.level} 关 · ${data.name} 通关`));
  const grid = node('div', 'result-grid');
  const stat = (key: string, value: string) => {
    const cell = node('div', 'stat');
    cell.appendChild(node('div', 'k', key));
    cell.appendChild(node('div', 'v', value));
    grid.appendChild(cell);
  };
  stat('用时', `${data.time.toFixed(2)}s`);
  stat('宝石', `${data.gems}/${data.totalGems}`);
  stat('死亡', String(data.deaths));
  stat('评级', data.stars > 0 ? '\u2605'.repeat(data.stars) : '—');
  box.appendChild(grid);
  if (data.best) box.appendChild(node('div', 'status', '新纪录！'));

  const menu = node('div', 'menu');
  if (data.hasNext) {
    const next = node('button', 'fire');
    next.appendChild(node('span', 'title', '下一关'));
    next.appendChild(node('span', 'desc', data.host ? '' : '由房主决定下一关'));
    next.disabled = !data.host;
    next.addEventListener('click', h.nextLevel);
    menu.appendChild(next);
  }
  const retry = node('button');
  retry.appendChild(node('span', 'title', '再来一次'));
  retry.appendChild(node('span', 'desc', `目标：${Math.round(data.time)} 秒内完成`));
  retry.addEventListener('click', h.retry);
  menu.appendChild(retry);
  const back = node('button', 'ghost');
  back.textContent = '返回菜单';
  back.addEventListener('click', h.backToMenu);
  menu.appendChild(back);
  box.appendChild(menu);
  root.appendChild(box);
}

export function clearOverlay(root: HTMLElement): void {
  root.replaceChildren();
}

export function renderMessage(root: HTMLElement, title: string, body: string, onOk: () => void): void {
  root.replaceChildren();
  const box = screenEl();
  box.appendChild(node('h2', undefined, title));
  box.appendChild(node('p', 'lead', body));
  const row = node('div', 'row compact');
  const ok = node('button');
  ok.textContent = '知道了';
  ok.addEventListener('click', onOk);
  row.appendChild(ok);
  box.appendChild(row);
  root.appendChild(box);
}
