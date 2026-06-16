import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import { Innertube } from 'youtubei.js'
import { spawn } from 'child_process'
import { mkdirSync, existsSync, writeFileSync } from 'fs'
import { readdir, readFile, stat, unlink } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DOWNLOADS_DIR = path.join(__dirname, 'downloads')
const FFMPEG_BIN    = path.join(__dirname, 'ffmpeg', 'bin')
const YTDLP         = path.join(FFMPEG_BIN, 'yt-dlp.exe')
const LISTA_PATH    = path.join(__dirname, 'lista.txt')

if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true })

if (!existsSync(YTDLP)) {
  console.error('ERRO: yt-dlp.exe não encontrado em', YTDLP)
  process.exit(1)
}

console.log('Iniciando cliente YouTube...')
const youtube = await Innertube.create()
console.log('Pronto.')

const jobs = new Map()
let jobCounter = 0

const fastify = Fastify({ logger: false })

await fastify.register(fastifyStatic, {
  root: path.join(__dirname, 'public'),
  prefix: '/',
})

await fastify.register(fastifyStatic, {
  root: DOWNLOADS_DIR,
  prefix: '/files/',
  decorateReply: false,
})

// ── Helpers ────────────────────────────────────────────────────────────

function extractYouTubeId(str) {
  try {
    const url = new URL(str.trim())
    if (url.hostname === 'youtu.be') return url.pathname.slice(1).split('?')[0]
    if (url.hostname.includes('youtube.com')) {
      if (url.pathname === '/watch') return url.searchParams.get('v')
      const shorts = url.pathname.match(/^\/shorts\/([^/?]+)/)
      if (shorts) return shorts[1]
    }
  } catch {}
  return null
}

// ── Rotas ──────────────────────────────────────────────────────────────

fastify.get('/health', async () => ({ ok: true }))

fastify.post('/api/search', {
  schema: {
    body: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string', minLength: 1, maxLength: 500 } },
    },
  },
}, async (req) => {
  const { query } = req.body

  const videoId = extractYouTubeId(query)
  if (videoId) {
    try {
      const info = await youtube.getInfo(videoId)
      const b = info.basic_info
      const secs = b.duration || 0
      return [{
        id: videoId,
        title: b.title || 'Sem título',
        author: b.author || '',
        duration: secs ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : '',
        thumbnail: b.thumbnail?.[0]?.url || '',
      }]
    } catch (err) {
      console.error(`[getInfo] falhou para ${videoId}:`, err.message)
      // Retorna resultado mínimo — o download ainda funciona pelo ID
      return [{ id: videoId, title: `video_${videoId}`, author: '', duration: '', thumbnail: '' }]
    }
  }

  const results = await youtube.search(query, { type: 'video' })
  return results.videos.slice(0, 10).map(v => ({
    id: v.video_id,
    title: v.title?.text || 'Sem título',
    author: v.author?.name || '',
    duration: v.length_text?.text || '',
    thumbnail: v.thumbnails?.[0]?.url || '',
  }))
})

fastify.post('/api/download', {
  schema: {
    body: {
      type: 'object',
      required: ['videoId', 'title'],
      properties: {
        videoId: { type: 'string', minLength: 1, maxLength: 20 },
        title:   { type: 'string', minLength: 1, maxLength: 300 },
        format:  { type: 'string', enum: ['mp3', 'mp4'], default: 'mp3' },
      },
    },
  },
}, async (req) => {
  const { videoId, title, format = 'mp3' } = req.body
  const jobId = `job_${++jobCounter}`
  jobs.set(jobId, { status: 'queued', title, format, progress: '' })
  setImmediate(() => runDownload(jobId, videoId, title, format))
  return { jobId }
})

fastify.post('/api/download-list', {
  schema: {
    body: {
      type: 'object',
      required: ['songs'],
      properties: {
        songs:  { type: 'array', items: { type: 'string', maxLength: 300 }, maxItems: 500 },
        format: { type: 'string', enum: ['mp3', 'mp4'], default: 'mp3' },
      },
    },
  },
}, async (req) => {
  const { songs, format = 'mp3' } = req.body
  const created = songs.map(song => {
    const jobId = `job_${++jobCounter}`
    jobs.set(jobId, { status: 'queued', title: song, format, progress: '' })
    return { jobId, title: song }
  })
  setImmediate(() => processBulkQueue(created, format))
  return created
})

fastify.get('/api/jobs', async () => Object.fromEntries(jobs))

fastify.get('/api/jobs/:id', async (req, reply) => {
  const job = jobs.get(req.params.id)
  if (!job) return reply.status(404).send({ error: 'não encontrado' })
  return job
})

fastify.delete('/api/jobs/:id', async (req) => {
  jobs.delete(req.params.id)
  return { ok: true }
})

fastify.get('/api/files', async () => {
  const files = await readdir(DOWNLOADS_DIR)
  const media = files.filter(f => f.endsWith('.mp3') || f.endsWith('.mp4'))
  const infos = await Promise.all(media.map(async f => {
    const s = await stat(path.join(DOWNLOADS_DIR, f))
    const ext = f.endsWith('.mp4') ? 'mp4' : 'mp3'
    return { name: f, ext, url: `/files/${encodeURIComponent(f)}`, size: s.size }
  }))
  return infos.sort((a, b) => a.name.localeCompare(b.name))
})

fastify.get('/api/lista', async (req, reply) => {
  try {
    const content = await readFile(LISTA_PATH, 'utf-8')
    return content.split('\n').map(s => s.trim()).filter(Boolean)
  } catch {
    return reply.status(404).send({ error: 'lista.txt não encontrada' })
  }
})

fastify.delete('/api/files/:name', async (req, reply) => {
  const name = decodeURIComponent(req.params.name)

  // Previne path traversal: resolve o caminho e verifica se fica dentro de DOWNLOADS_DIR
  const resolved = path.resolve(DOWNLOADS_DIR, name)
  const inDir = resolved.startsWith(DOWNLOADS_DIR + path.sep) || resolved === DOWNLOADS_DIR

  if (!inDir || (!name.endsWith('.mp3') && !name.endsWith('.mp4'))) {
    return reply.status(400).send({ error: 'arquivo inválido' })
  }

  try {
    await unlink(resolved)
    return { ok: true }
  } catch (err) {
    if (err.code === 'ENOENT') return reply.status(404).send({ error: 'não encontrado' })
    throw err
  }
})

// ── Download via yt-dlp ────────────────────────────────────────────────

function ytdlpArgs(videoId, safe, format) {
  const url = `https://www.youtube.com/watch?v=${videoId}`
  const outTpl = path.join(DOWNLOADS_DIR, `${safe}.%(ext)s`)

  if (format === 'mp4') {
    return [
      '-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best',
      '--merge-output-format', 'mp4',
      '--ffmpeg-location', FFMPEG_BIN,
      '--no-playlist', '--no-warnings', '--newline',
      '-o', outTpl,
      url,
    ]
  }

  return [
    '-x',
    '--audio-format', 'mp3',
    '--audio-quality', '192K',
    '--ffmpeg-location', FFMPEG_BIN,
    '--no-playlist', '--no-warnings', '--newline',
    '-o', outTpl,
    url,
  ]
}

async function runDownload(jobId, videoId, title, format = 'mp3') {
  const safe = sanitizeName(title)
  const ext  = format === 'mp4' ? 'mp4' : 'mp3'
  const outFinal = path.join(DOWNLOADS_DIR, `${safe}.${ext}`)

  if (existsSync(outFinal)) {
    jobs.set(jobId, { ...jobs.get(jobId), status: 'done', file: `${safe}.${ext}`, progress: '100%' })
    return
  }

  try {
    jobs.set(jobId, { ...jobs.get(jobId), status: 'downloading', progress: '0%' })

    await new Promise((resolve, reject) => {
      const proc = spawn(YTDLP, ytdlpArgs(videoId, safe, format))
      let stderr = ''

      proc.stdout.on('data', chunk => {
        const m = chunk.toString().match(/\[download\]\s+(\d+(?:\.\d+)?)%/)
        if (m) {
          jobs.set(jobId, { ...jobs.get(jobId), progress: `${Math.round(parseFloat(m[1]))}%` })
        }
      })

      proc.stderr.on('data', d => { stderr += d.toString() })
      proc.on('close', code => code === 0 ? resolve() : reject(new Error((stderr || 'yt-dlp falhou').slice(-300))))
      proc.on('error', err => reject(new Error(`Não foi possível iniciar yt-dlp: ${err.message}`)))
    })

    jobs.set(jobId, { ...jobs.get(jobId), status: 'done', file: `${safe}.${ext}`, progress: '100%' })
  } catch (err) {
    const msg = err.message?.slice(0, 250) || 'Erro desconhecido'
    jobs.set(jobId, { ...jobs.get(jobId), status: 'error', error: msg })
    console.error(`[${jobId}] Erro ao baixar "${title}":`, msg)
  }
}

async function processBulkQueue(items, format = 'mp3') {
  for (const { jobId, title } of items) {
    if (jobs.get(jobId)?.status !== 'queued') continue

    try {
      jobs.set(jobId, { ...jobs.get(jobId), status: 'searching' })
      const res = await youtube.search(title, { type: 'video' })

      if (!res.videos.length) {
        jobs.set(jobId, { ...jobs.get(jobId), status: 'error', error: 'Nenhum resultado encontrado' })
        continue
      }

      await runDownload(jobId, res.videos[0].video_id, title, format)
    } catch (err) {
      const msg = err.message?.slice(0, 250) || 'Erro desconhecido'
      jobs.set(jobId, { ...jobs.get(jobId), status: 'error', error: msg })
      console.error(`[${jobId}] Erro na busca "${title}":`, msg)
    }

    await new Promise(r => setTimeout(r, 1000))
  }
}

function sanitizeName(name) {
  return (name || 'unknown')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 120) || 'unknown'
}

// ── Iniciar somente em localhost ───────────────────────────────────────

const PORT = parseInt(process.env.PORT || '0', 10)

try {
  await fastify.listen({ port: PORT, host: '127.0.0.1' })
  const { port } = fastify.server.address()
  const url = `http://127.0.0.1:${port}`

  writeFileSync(path.join(__dirname, 'port.txt'), String(port))

  console.log('\n====================================')
  console.log(`  Servidor rodando em: ${url}`)
  console.log('  (somente acesso local)')
  console.log('====================================\n')
} catch (err) {
  console.error('Falha ao iniciar servidor:', err)
  process.exit(1)
}

// ── Graceful shutdown ──────────────────────────────────────────────────

const shutdown = async () => {
  await fastify.close()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
