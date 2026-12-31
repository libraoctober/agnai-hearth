/**
 * Builds the folder that is given to users: node selfhost/build.mjs [windows|linux-x64|linux-arm64]
 *
 * It contains everything that is needed to run Agnai, so nothing has to be installed.
 * Install the dependencies first: npx pnpm@10 install --frozen-lockfile
 */
import { build } from 'esbuild'
import AdmZip from 'adm-zip'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const NODE_VERSION = 'v26.15.1'

const platform = process.argv[2] || 'windows'
const targets = { windows: 'win32-x64', 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64' }
const target = targets[platform]
if (!target) throw new Error(`Unknown platform: ${platform}`)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'selfhost')
const VERSION = fs.readFileSync(path.join(ROOT, 'selfhost', 'VERSION'), 'utf8').trim()
const OUT = path.join(ROOT, 'release', platform, 'Agnai')
const APP = path.join(OUT, 'app')

fs.rmSync(path.join(ROOT, 'release', platform), { recursive: true, force: true })
fs.mkdirSync(path.join(APP, 'server'), { recursive: true })
fs.mkdirSync(CACHE, { recursive: true })

console.log('Building the interface...')
const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
const result = spawnSync(process.execPath, [vite, 'build', '--sourcemap', 'false'], {
  cwd: ROOT,
  stdio: ['ignore', 'ignore', 'inherit'],
})
if (result.status !== 0) throw new Error('Could not build the interface')
fs.cpSync(path.join(ROOT, 'dist'), path.join(APP, 'dist'), { recursive: true })

console.log('Building the server...')
await build({
  entryPoints: [
    path.join(ROOT, 'srv', 'selfhost', 'run.ts'),
    path.join(ROOT, 'srv', 'selfhost', 'backup.ts'),
  ],
  outdir: path.join(APP, 'server'),
  bundle: true,
  platform: 'node',
  target: 'node24',
  minify: true,
  keepNames: true,
  legalComments: 'external',
  external: ['sharp'],
  logLevel: 'error',
  plugins: [
    {
      name: 'project-folders',
      setup(build) {
        build.onResolve({ filter: /^\/?(srv|common)\// }, (args) =>
          build.resolve(`./${args.path.replace(/^\//, '')}`, {
            resolveDir: ROOT,
            kind: args.kind,
          })
        )
        // Only used to find the folders above without a bundler
        build.onResolve({ filter: /^module-alias\/register$/ }, () => ({
          path: 'module-alias',
          namespace: 'empty',
        }))
        build.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '' }))
      },
    },
  ],
})

console.log('Adding the image library and Node.js...')
addSharp()
await addNode()

console.log('Adding the source code...')
packSource(path.join(APP, 'dist', 'source.zip'))
for (const file of ['README.md', 'LICENSE.md']) copy(file)
fs.cpSync(path.join(ROOT, 'selfhost', 'docs'), path.join(OUT, 'selfhost', 'docs'), {
  recursive: true,
})
if (platform === 'windows') {
  for (const file of ['Start Agnai.bat', 'Backup Agnai.bat', 'Restore Agnai.bat']) copy(file)
} else {
  addLinuxFiles()
}

const archive = pack()
console.log(`${archive}\n${mb(folderSize(OUT))} MB, ${mb(fs.statSync(archive).size)} MB packed`)

function pack() {
  const name = path.join(ROOT, 'release', `agnai-hearth-${VERSION}-${platform}`)
  if (platform === 'windows') {
    const zip = new AdmZip()
    zip.addLocalFolder(OUT, 'Agnai')
    zip.writeZip(`${name}.zip`)
    return `${name}.zip`
  }

  // Unlike a ZIP, this always keeps the permission to run the scripts
  const args = ['-czf', `${name}.tar.gz`, '--owner=0', '--group=0', '--numeric-owner', 'Agnai']
  const tar = spawnSync('tar', args, { cwd: path.dirname(OUT), encoding: 'utf8' })
  if (tar.status !== 0) throw new Error(`Could not pack the release: ${tar.stderr}`)
  return `${name}.tar.gz`
}

function addLinuxFiles() {
  const folder = path.join(ROOT, 'selfhost', 'linux')
  const cpu = platform === 'linux-arm64' ? '64-bit ARM (aarch64)' : '64-bit Intel or AMD (x86_64)'
  const check = fs.readFileSync(path.join(folder, 'check.sh'), 'utf8').replace('@CPU@', cpu)
  fs.writeFileSync(path.join(APP, 'check.sh'), check)

  fs.cpSync(path.join(folder, platform.replace('linux', 'lib')), path.join(APP, 'lib'), {
    recursive: true,
  })
  fs.copyFileSync(path.join(folder, 'README-lib.txt'), path.join(APP, 'lib', 'README.txt'))

  for (const name of ['start-agnai.sh', 'backup-agnai.sh', 'restore-agnai.sh']) {
    fs.copyFileSync(path.join(folder, name), path.join(OUT, name))
    fs.chmodSync(path.join(OUT, name), 0o755)
  }
}

function copy(file) {
  fs.copyFileSync(path.join(ROOT, file), path.join(OUT, file))
}

function addSharp() {
  const modules = path.join(APP, 'node_modules')
  const own = createRequire(path.join(ROOT, 'package.json'))
  const sharp = path.dirname(own.resolve('sharp/package.json'))
  const { optionalDependencies } = own('sharp/package.json')
  const inner = createRequire(path.join(fs.realpathSync(sharp), 'package.json'))

  fs.cpSync(fs.realpathSync(sharp), path.join(modules, 'sharp'), {
    recursive: true,
    filter: (file) => !['node_modules', 'src', 'install'].includes(path.basename(file)),
  })

  const add = (name, find) => {
    const entry = find.resolve(name)
    const folder = entry.slice(0, entry.lastIndexOf(path.join('node_modules', name)))
    const source = path.join(folder, 'node_modules', name)
    if (fs.existsSync(path.join(modules, name))) return
    fs.cpSync(source, path.join(modules, name), {
      recursive: true,
      dereference: true,
      filter: (file) => path.basename(file) !== 'node_modules',
    })
    const { dependencies = {} } = JSON.parse(
      fs.readFileSync(path.join(source, 'package.json'), 'utf8')
    )
    const next = createRequire(path.join(fs.realpathSync(source), 'package.json'))
    for (const dependency of Object.keys(dependencies)) add(dependency, next)
  }
  for (const name of ['color', 'detect-libc', 'semver']) add(name, inner)

  // The package manager only installs these for the computer that builds the release
  const natives = [`@img/sharp-${target}`]
  if (platform !== 'windows') natives.push(`@img/sharp-libvips-${target}`)
  for (const name of natives) {
    const folder = path.join(CACHE, name.replace('/', '-'))
    fs.rmSync(folder, { recursive: true, force: true })
    fs.mkdirSync(folder, { recursive: true })
    const npm = spawnSync(`npm pack ${name}@${optionalDependencies[name]} --json --silent`, {
      cwd: folder,
      shell: true,
      encoding: 'utf8',
    })
    if (npm.status !== 0) throw new Error(`Could not download ${name}: ${npm.stderr}`)
    const file = fs.readdirSync(folder).find((name) => name.endsWith('.tgz'))
    const tar = spawnSync('tar', ['-xzf', file], { cwd: folder })
    if (tar.status !== 0) throw new Error(`Could not extract ${name}`)
    fs.cpSync(path.join(folder, 'package'), path.join(modules, name), { recursive: true })
  }
}

async function addNode() {
  const url = `https://nodejs.org/dist/${NODE_VERSION}`
  const sums = await download(`${url}/SHASUMS256.txt`).then((data) => data.toString())
  const license = await download(
    `https://raw.githubusercontent.com/nodejs/node/${NODE_VERSION}/LICENSE`
  )
  fs.writeFileSync(path.join(APP, 'node-LICENSE.txt'), license)

  const name =
    platform === 'windows' ? 'win-x64/node.exe' : `node-${NODE_VERSION}-${platform}.tar.gz`
  const file = path.join(CACHE, `${NODE_VERSION}-${name.replace('/', '-')}`)
  if (!fs.existsSync(file)) fs.writeFileSync(file, await download(`${url}/${name}`))

  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  if (!sums.split('\n').includes(`${hash}  ${name}`)) {
    fs.rmSync(file)
    throw new Error('The Node.js download is damaged. Please try again.')
  }

  if (platform === 'windows') {
    fs.copyFileSync(file, path.join(APP, 'node.exe'))
    return
  }
  const node = `node-${NODE_VERSION}-${platform}/bin/node`
  const tar = spawnSync('tar', ['-xzf', file, '-C', APP, '--strip-components=2', node])
  if (tar.status !== 0) throw new Error('Could not extract Node.js')
}

async function download(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

/**
 * The license requires that everyone using this app over a network can get its source code.
 * Only lists known source locations, so that personal files in the folder are never published.
 */
function packSource(file) {
  const folders = 'common srv web selfhost tests model instructions static'.split(' ')
  const files = [
    '.env.template',
    '.gitattributes',
    '.gitignore',
    '.postcssrc',
    '.prettierrc',
    'api.tsconfig.json',
    'Backup Agnai.bat',
    'LICENSE.md',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'poetry.lock',
    'pyproject.toml',
    'README-AGNAI.md',
    'README.md',
    'Restore Agnai.bat',
    'SECURITY.md',
    'sprites.js',
    'srv.tsconfig.json',
    'Start Agnai.bat',
    'tailwind.config.js',
    'template.settings.json',
    'tsconfig.json',
    'vite.config.mts',
  ]

  const zip = new AdmZip()
  const add = (file) => {
    // Compiled next to the TypeScript file it was made from
    const source = file.replace(/\.js(\.map)?$/, '')
    const isCompiled =
      source !== file && ['.ts', '.tsx'].some((ext) => fs.existsSync(path.join(ROOT, source + ext)))
    if (isCompiled) return
    const folder = path.posix.dirname(file)
    zip.addLocalFile(path.join(ROOT, file), folder === '.' ? 'Agnai' : `Agnai/${folder}`)
  }

  for (const folder of folders) {
    const entries = fs.readdirSync(path.join(ROOT, folder), {
      recursive: true,
      withFileTypes: true,
    })
    for (const entry of entries) {
      if (!entry.isFile() || entry.name === 'settings.json') continue
      add(path.relative(ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    }
  }
  for (const file of files) if (fs.existsSync(path.join(ROOT, file))) add(file)
  zip.writeZip(file)
}

function folderSize(folder) {
  let total = 0
  for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) total += fs.statSync(path.join(entry.parentPath, entry.name)).size
  }
  return total
}

function mb(bytes) {
  return (bytes / 1e6).toFixed(0)
}
