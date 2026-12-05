import { spawn } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
let backend
let frontend
let stopping = false

function stop(code = 0) {
  if (stopping) return
  stopping = true
  backend?.kill('SIGTERM')
  frontend?.kill('SIGTERM')
  process.exitCode = code
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function apiIsHealthy() {
  try {
    const response = await fetch('http://127.0.0.1:5000/api/health', { signal: AbortSignal.timeout(1000) })
    return response.ok
  } catch {
    return false
  }
}

async function waitForApi() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await apiIsHealthy()) return true
    await wait(400)
  }
  return false
}

async function findRunningFrontend() {
  const lockDirectory = resolve('frontend/node_modules/.vite/lock')
  try {
    for (const file of await readdir(lockDirectory)) {
      if (!file.endsWith('.json')) continue
      const lock = JSON.parse(await readFile(join(lockDirectory, file), 'utf8'))
      if (lock.command !== 'dev' || resolve(lock.root) !== resolve('frontend')) continue
      try {
        process.kill(lock.pid, 0)
        const url = lock.urls?.local?.[0]
        if (url) return url
      } catch {
        // Ignore a stale lock whose process no longer exists.
      }
    }
  } catch {
    return null
  }
  return null
}

/*
 * Vite's own lock records the actual URL and process ID. Reading it avoids
 * starting a duplicate dev server when an existing browser session is active.
 */
async function useOrStartFrontend() {
  const existingFrontendUrl = await findRunningFrontend()
  if (existingFrontendUrl) {
    console.log(`Using the already running EARTH OS frontend at ${existingFrontendUrl}.`)
    return false
  }
  frontend = spawn(npm, ['--prefix', 'frontend', 'run', 'dev', '--', '--host', '127.0.0.1'], { stdio: 'inherit' })
  frontend.once('exit', (code) => stop(code ?? 1))
  return true
}

if (!await apiIsHealthy()) {
  backend = spawn(npm, ['--prefix', 'backend', 'start'], { stdio: 'inherit' })
}

if (!await waitForApi()) {
  console.error('EARTH OS API did not become ready on http://127.0.0.1:5000.')
  console.error('Check backend/.env and confirm that port 5000 is available.')
  stop(1)
} else {
  if (!backend) console.log('Using the already running EARTH OS API.')
  await useOrStartFrontend()
  backend?.once('exit', async (code) => {
    if (stopping) return
    await wait(300)
    if (!await apiIsHealthy()) {
      console.error(`EARTH OS API stopped unexpectedly (exit ${code ?? 'unknown'}); stopping the frontend.`)
      stop(code ?? 1)
    }
  })
}
