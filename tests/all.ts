import { report } from './harness';
import { runLevelValidation } from './levels.test';
import { runSimTests } from './sim.test';
import { runClientTests } from './client.test';

runLevelValidation();
runSimTests();
runClientTests();
process.exit(report());
