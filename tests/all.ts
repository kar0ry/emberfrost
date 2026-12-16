import { report } from './harness';
import { runLevelValidation } from './levels.test';
import { runSimTests } from './sim.test';

runLevelValidation();
runSimTests();
process.exit(report());
