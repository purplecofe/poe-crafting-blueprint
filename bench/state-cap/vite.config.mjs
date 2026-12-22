import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';
// OLD_SOLVER=<git ref> builds the same page with the solver of that commit, to compare the two.
const oldSolver = { name: 'old-solver', enforce: 'pre', transform: (_, id) => (id.endsWith('/solver/howardSolver.ts') ? execFileSync('git', ['show', `${process.env.OLD_SOLVER}:src/solver/howardSolver.ts`], { encoding: 'utf8' }) : null) };
const extra = [process.env.OLD_SOLVER && oldSolver].filter(Boolean);
export default defineConfig({
  plugins: extra,
  root: 'bench/state-cap/page', publicDir: '../../../public', worker: { format: 'es', plugins: () => extra },
  build: { target: 'es2022', outDir: `../../../node_modules/.cache/state-cap/${process.env.OLD_SOLVER ? 'page-old' : 'page'}`, emptyOutDir: true },
});
