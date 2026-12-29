import { build, context } from 'esbuild'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, rm } from 'node:fs/promises'

// Keep Stencil's native relative imports and lazy chunks intact.
const outdir = 'public/js'
await rm(outdir, { recursive: true, force: true })
await mkdir(outdir, { recursive: true })
for (const part of ['loader', 'dist/esm']) {
  await cp('node_modules/@cloudflare/realtimekit-ui/' + part, outdir + '/ui/' + part, {
    recursive: true,
  })
}
const options = {
  entryPoints: ['src/client/home.ts', 'src/client/theme.ts', 'src/client/room.ts'],
  bundle: true,
  format: 'esm',
  splitting: true,
  target: 'es2022',
  outdir,
  minify: true,
  plugins: [
    {
      name: 'native-ui-loader',
      setup(builder) {
        builder.onResolve({ filter: /^@cloudflare\/realtimekit-ui\/loader$/ }, () => ({
          path: '/js/ui/loader/index.es2017.js',
          external: true,
        }))
      },
    },
  ],
}

const [mode, ...args] = process.argv.slice(2)
if (mode === '--watch' || mode === '--dev') {
  const client = await context({ ...options, logLevel: 'info' })
  await client.watch()

  if (mode === '--dev') {
    try {
      const wrangler = spawn(
        process.execPath,
        [
          'node_modules/wrangler/bin/wrangler.js',
          'dev',
          ...args,
          '--var',
          'MEETING_MAX_MINUTES:0',
          '--var',
          'MEETING_MAX_PARTICIPANTS:0',
        ],
        { stdio: 'inherit' }
      )
      const [code] = await once(wrangler, 'close')
      process.exitCode = code ?? 1
    } finally {
      await client.dispose()
    }
  }
} else {
  await build(options)
}
