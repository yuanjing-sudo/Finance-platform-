import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export interface TreeEnsembleObservation {
  symbol: string;
  asOf: string;
  featureAvailableAt: string;
  labelAvailableAt?: string;
  target?: 0 | 1;
  features: Record<string, number | string | null>;
}
export interface TreeEnsembleRequest {
  training: TreeEnsembleObservation[];
  prediction: TreeEnsembleObservation[];
  trainingCutoff: string;
  seed?: number;
}
const workerPath = fileURLToPath(new URL('../ml/tree_ensemble_worker.py', import.meta.url));

export function runTreeEnsembleModels(input: TreeEnsembleRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const executable = process.env.ML_PYTHON_EXECUTABLE || 'python3';
    const child = spawn(executable, [workerPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error('Tree-ensemble worker timed out after 120 seconds.'));
    }, 120_000);
    if (!child.stdout || !child.stderr || !child.stdin) {
      child.kill('SIGKILL');
      finish(new Error('Python worker did not expose the expected input/output streams.'));
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 8_000_000) {
        child.kill('SIGKILL');
        finish(new Error('Tree-ensemble worker response exceeded the 8 MB safety limit.'));
      }
    });
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-12_000); });
    child.on('error', (error) => finish(new Error('Unable to start the optional ML runtime: ' + error.message)));
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) return finish(new Error(stderr.trim() || 'ML worker exited with code ' + code + '. Install requirements-ml.txt and configure Python.'));
      try {
        const parsed = JSON.parse(stdout);
        if (parsed?.error) return finish(new Error(String(parsed.error)));
        finish(undefined, parsed);
      } catch {
        finish(new Error('ML worker returned invalid JSON. ' + stderr.slice(-1000)));
      }
    });
    child.stdin.on('error', (error) => finish(new Error('Could not send model input to ML worker: ' + error.message)));
    child.stdin.end(JSON.stringify(input));
  });
}
