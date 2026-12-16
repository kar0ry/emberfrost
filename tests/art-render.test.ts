import { Renderer, type HudInfo } from '../src/render/renderer';
import { SpriteAtlas } from '../src/render/atlas';
import { parseLevel } from '../src/sim/level';
import { LEVELS } from '../src/sim/levels';
import { Sim } from '../src/sim/sim';
import { CanvasStub, StubElement, installImageStub } from './domstub';
import { assert, check, suite } from './harness';

const HUD: HudInfo = {
  hint: '',
  mode: 'local',
  connection: '',
  connectionState: 'off',
  waiting: false,
  hintTimer: 0,
  starTimes: [20, 30, 45],
};

function freshCanvas(): { element: StubElement; ctx: CanvasStub } {
  const element = new StubElement('canvas');
  return { element, ctx: element.getContext() as CanvasStub };
}

export async function runArtRenderTests(): Promise<void> {
  suite('atlas-render');

  installImageStub('ok');
  const atlas = new SpriteAtlas('art/');
  const loaded = await atlas.preload();
  check('preloads every sprite successfully', loaded === true);
  check('atlas reports ready', atlas.ready === true);

  const { element, ctx } = freshCanvas();
  const renderer = new Renderer(element as unknown as HTMLCanvasElement);
  const rendererLoaded = await renderer.preloadArt();
  check('renderer preloads its own atlas', rendererLoaded === true);
  check('renderer reports art ready', renderer.artReady === true);
  const sim = new Sim(parseLevel(LEVELS[0]));
  for (let i = 0; i < 90; i++) sim.step([0, 0]);

  let threw: string | null = null;
  try {
    for (let i = 0; i < 60; i++) {
      sim.step([i % 20 < 10 ? 2 : 1, i % 15 < 8 ? 2 : 1]);
      renderer.draw(sim, HUD, 1 / 60);
    }
  } catch (error) {
    threw = error instanceof Error ? `${error.message}` : String(error);
  }
  check('sprite path renders 60 frames without throwing', threw === null, threw ?? '');
  const drawImageCalls = ctx.calls['drawImage'] ?? 0;
  check('sprite path blits real images', drawImageCalls > 2000, `drawImage=${drawImageCalls}`);

  const allLevelsOk: string[] = [];
  for (let index = 0; index < LEVELS.length; index++) {
    const levelSim = new Sim(parseLevel(LEVELS[index]));
    const levelCanvas = freshCanvas();
    const levelRenderer = new Renderer(levelCanvas.element as unknown as HTMLCanvasElement);
    await levelRenderer.preloadArt();
    try {
      for (let i = 0; i < 30; i++) {
        levelSim.step([0, 0]);
        levelRenderer.draw(levelSim, HUD, 1 / 60);
      }
      if ((levelCanvas.ctx.calls['drawImage'] ?? 0) < 100) allLevelsOk.push(`level ${index + 1} drew almost nothing`);
    } catch (error) {
      allLevelsOk.push(`level ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  check('all eight levels render with sprites', allLevelsOk.length === 0, allLevelsOk.join('; '));

  installImageStub('fail');
  const failing = new SpriteAtlas('art/');
  const failed = await failing.preload();
  check('a broken pack reports failure instead of throwing', failed === false);
  check('a broken pack stays not-ready', failing.ready === false);
  check('a broken pack records the failure', failing.failed === true);

  const fallbackCanvas = freshCanvas();
  const fallbackRenderer = new Renderer(fallbackCanvas.element as unknown as HTMLCanvasElement);
  const fallbackSim = new Sim(parseLevel(LEVELS[0]));
  let fallbackThrew: string | null = null;
  try {
    for (let i = 0; i < 40; i++) {
      fallbackSim.step([0, 0]);
      fallbackRenderer.draw(fallbackSim, HUD, 1 / 60);
    }
  } catch (error) {
    fallbackThrew = error instanceof Error ? error.message : String(error);
  }
  check('falls back to geometry when the pack fails', fallbackThrew === null, fallbackThrew ?? '');
  assert((fallbackCanvas.ctx.calls['fillRect'] ?? 0) > 0, 'procedural fallback still paints');
}
