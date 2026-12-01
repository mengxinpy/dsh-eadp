import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const fileName = 'operations.jsonl'
const defaultCapacity = 500

export function operationsDirectory() {
  return resolve(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'eadp')
}

function valid(record) {
  return Boolean(record) && typeof record === 'object' && !Array.isArray(record) &&
    Number.isSafeInteger(record.id) && record.id > 0 &&
    typeof record.time === 'string' && Number.isFinite(Date.parse(record.time))
}

function timestamp(record) {
  const time = Date.parse(record.time)
  return Number.isFinite(time) ? time : null
}

function parseLine(line) {
  if (!line.trim()) return null
  try {
    const record = JSON.parse(line)
    return valid(record) ? record : null
  } catch {
    return null
  }
}

function requestedOffset(value) {
  return Number.isInteger(value) && value > 0 ? value : 0
}

function requestedLimit(value) {
  return Number.isInteger(value) && value > 0 ? value : Infinity
}

/**
 * 追加式 JSONL 操作记录：内存里保留最近 capacity 条供列表使用，落盘失败只降级、不抛错。
 * 记录对象由调用方传入（参数与输出须已脱敏），本模块不再改动字段。
 */
export function createOperations(options = {}) {
  const directory = options.dir ?? operationsDirectory()
  const file = options.file ?? join(directory, fileName)
  const capacity = Number.isInteger(options.capacity) && options.capacity > 0 ? options.capacity : defaultCapacity
  let records = []
  let queue = Promise.resolve()
  let ensured = false
  let loading
  let degraded = false
  let failure

  function markDegraded(error) {
    degraded = true
    if (!failure) failure = error?.message ?? String(error)
  }

  function add(record) {
    records = [record, ...records.filter(item => item.id !== record.id)].slice(0, capacity)
    return record
  }

  function maxId() {
    return records.reduce((id, record) => Math.max(id, record.id), 0)
  }

  async function ensureDirectory() {
    if (ensured) return
    await mkdir(directory, { recursive: true, mode: 0o700 })
    ensured = true
  }

  async function compact(loaded) {
    if (loaded.length <= capacity) return
    const kept = loaded.slice(-capacity)
    const staging = file + '.staging'
    await ensureDirectory()
    await writeFile(staging, kept.map(record => JSON.stringify(record) + '\n').join(''), { mode: 0o600 })
    await rename(staging, file)
  }

  function load() {
    loading ??= (async () => {
      let text = ''
      try {
        text = await readFile(file, 'utf8')
      } catch (error) {
        if (error.code !== 'ENOENT') markDegraded(error)
      }
      const loaded = []
      for (const line of text.split('\n')) {
        const record = parseLine(line)
        if (record) loaded.push(record)
      }
      // 文件里是旧到新；内存是新的在前。先放本次进程内新增的活记录，再补磁盘记录。
      const liveIds = new Set(records.map(record => record.id))
      const merged = [...records]
      for (let index = loaded.length - 1; index >= 0; index--) {
        if (!liveIds.has(loaded[index].id)) merged.push(loaded[index])
      }
      records = merged.slice(0, capacity)
      try {
        await compact(loaded)
      } catch (error) {
        markDegraded(error)
      }
    })()
    return loading
  }

  function persist(record) {
    let line
    try {
      line = JSON.stringify(record) + '\n'
    } catch (error) {
      markDegraded(error)
      return Promise.resolve()
    }
    queue = queue.then(async () => {
      await ensureDirectory()
      await appendFile(file, line, { mode: 0o600 })
    }).catch(markDegraded)
    return queue
  }

  function list(filters = {}) {
    const { kind, from, to } = filters
    const offset = requestedOffset(filters.offset)
    const limit = requestedLimit(filters.limit)
    const matched = []
    for (const record of records) {
      if (kind !== undefined && record.kind !== kind) continue
      if (from !== undefined || to !== undefined) {
        const time = timestamp(record)
        if (time === null) continue
        if (from !== undefined && time < from) continue
        if (to !== undefined && time > to) continue
      }
      matched.push(record)
    }
    return matched.slice(offset, Number.isFinite(limit) ? offset + limit : undefined)
  }

  async function get(id) {
    const cached = records.find(record => record.id === id)
    if (cached) return cached
    await load()
    const loaded = records.find(record => record.id === id)
    if (loaded) return loaded
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') markDegraded(error)
      return undefined
    }
    const lines = text.split('\n')
    for (let index = lines.length - 1; index >= 0; index--) {
      const record = parseLine(lines[index])
      if (record?.id === id) return record
    }
    return undefined
  }

  async function flush() {
    await loading
    await queue
  }

  return {
    file,
    capacity,
    load,
    add,
    persist,
    list,
    get,
    flush,
    maxId,
    get degraded() {
      return degraded
    },
    get failure() {
      return failure
    },
    get size() {
      return records.length
    },
  }
}
