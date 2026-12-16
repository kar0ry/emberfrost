import { report } from './harness';
import { runAtlasTests } from './atlas.test';
import { runLevelValidation } from './levels.test';
import { runSimTests } from './sim.test';
import { runClientTests } from './client.test';
import { runDanmakuTests } from './danmaku.test';
import { runSolvableTests } from './solvable.test';
import { runArtRenderTests } from './art-render.test';

runAtlasTests();
runLevelValidation();
runSimTests();
runClientTests();
runDanmakuTests();
runSolvableTests();
await runArtRenderTests();
process.exit(report());
