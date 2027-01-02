import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

export interface TreeEnsembleObservation {
  symbol: string;
  permanentId?: string;
  asOf: string;
  featureAvailableAt: string;
  labelAvailableAt?: string;
  target?: 0 | 1;
  features: Record<string, number | string | null>;
}
export type ModelTier = 'core' | 'gbdt' | 'neural' | 'foundation' | 'interpretable' | 'ensemble' | 'all';
export interface TreeEnsembleModelSelection {
  tiers: ModelTier[];
  modelIds?: string[];
}
export interface TreeEnsembleRequest {
  mode?: 'live_inference';
  modelSelection?: TreeEnsembleModelSelection;
  training: TreeEnsembleObservation[];
  prediction: TreeEnsembleObservation[];
  trainingCutoff: string;
  seed?: number;
}
const workerPath = resolve(process.cwd(), 'server/ml/tree_ensemble_worker.py');
let activeWorkers = 0;
const MAX_ACTIVE_WORKERS = 2;
const MAX_INPUT_BYTES = 7_500_000;

export interface TreeEnsembleWalkForwardRequest {
  mode: 'walk_forward';
  modelSelection?: TreeEnsembleModelSelection;
  observations: Array<TreeEnsembleObservation & { permanentId: string; target: 0 | 1; labelAvailableAt: string }>;
  evaluationCutoff: string;
  targetDefinitionVersion: string;
  minimumTrainingDates?: number;
  testWindowDates?: number;
  stepDates?: number;
  maximumFolds?: number;
  seed?: number;
}
export function runTreeEnsembleModels(input: TreeEnsembleRequest | TreeEnsembleWalkForwardRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (activeWorkers >= MAX_ACTIVE_WORKERS) {
      reject(new Error('Tree-ensemble worker capacity is full; retry after an active research run completes.'));
      return;
    }
    let serialized: string;
    try { serialized = JSON.stringify(input); }
    catch { reject(new Error('Tree-ensemble request could not be serialized.')); return; }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_INPUT_BYTES) {
      reject(new Error('Tree-ensemble request exceeds the 7.5 MB worker input limit.'));
      return;
    }
    activeWorkers += 1;
    const executable = process.env.ML_PYTHON_EXECUTABLE || 'python3';
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(executable, [workerPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUNBUFFERED: '1', OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1', NUMEXPR_NUM_THREADS: '1' },
      });
    } catch (error) {
      activeWorkers = Math.max(0, activeWorkers - 1);
      reject(new Error('Unable to create the ML worker process: ' + (error instanceof Error ? error.message : 'unknown error')));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error?: Error, result?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeWorkers = Math.max(0, activeWorkers - 1);
      if (error) reject(error); else resolve(result);
    };
    const timeoutMs = 'mode' in input && input.mode === 'walk_forward' ? 600_000 : 'mode' in input && input.mode === 'live_inference' ? 480_000 : 240_000;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error('Tree-ensemble worker timed out after ' + Math.round(timeoutMs / 1000) + ' seconds.'));
    }, timeoutMs);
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
      let parsed: any;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        return finish(new Error(code !== 0
          ? (stderr.trim() || 'ML worker exited with code ' + code + '. Install requirements-ml.txt and configure Python.')
          : 'ML worker returned invalid JSON. ' + stderr.slice(-1000)));
      }
      if (parsed?.error) return finish(new Error(String(parsed.error)));
      if (code !== 0) return finish(new Error(stderr.trim() || 'ML worker exited with code ' + code + '. Install requirements-ml.txt and configure Python.'));
      finish(undefined, parsed);
    });
    child.stdin.on('error', (error) => finish(new Error('Could not send model input to ML worker: ' + error.message)));
    child.stdin.end(serialized);
  });
}
