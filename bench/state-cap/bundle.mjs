/** bundle.mjs <name...> : bundle Node scripts. */
import { build } from 'esbuild';
const names = process.argv.slice(2);
await build({
  entryPoints: names.map((n) => `bench/state-cap/${n}.ts`), outdir: 'node_modules/.cache/state-cap', outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', logLevel: 'warning',
});
