let passed = 0;
const failures: string[] = [];
let currentSuite = '';

export function suite(name: string): void {
  currentSuite = name;
  process.stdout.write(`\n\u25b8 ${name}\n`);
}

export function test(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    process.stdout.write(`  \u2713 ${name}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${currentSuite} \u203a ${name}: ${message}`);
    process.stdout.write(`  \u2717 ${name}\n      ${message.split('\n').join('\n      ')}\n`);
  }
}

export function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++;
    process.stdout.write(`  \u2713 ${name}\n`);
  } else {
    const message = detail ? `${name} (${detail})` : name;
    failures.push(`${currentSuite} \u203a ${message}`);
    process.stdout.write(`  \u2717 ${name}${detail ? ` (${detail})` : ''}\n`);
  }
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${String(expected)}, got ${String(actual)})`);
  }
}

export function assertClose(actual: number, expected: number, tolerance: number, message: string): void {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message} (expected ~${expected}, got ${actual})`);
  }
}

export function report(): number {
  process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length > 0) {
    process.stdout.write(`\nFailures:\n${failures.map((f) => `  - ${f}`).join('\n')}\n`);
    return 1;
  }
  return 0;
}
