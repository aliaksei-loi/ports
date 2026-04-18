import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/cli.tsx'],
  format: ['esm'],
  target: 'node20',
  clean: true,
  sourcemap: false,
  splitting: false,
  minify: false,
  dts: false,
  banner: {
    js: '#!/usr/bin/env node',
  },
});
