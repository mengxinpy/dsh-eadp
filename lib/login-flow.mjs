import { randomUUID } from 'node:crypto'

export function createLoginFlow(connect, lifetime) {
  let current

  function requireAttempt(id) {
    if (!current || id !== current.id || current.controller.signal.aborted) {
      throw new Error('登录已失效，请重新登录。')
    }
    return current
  }

  async function waitForStep(attempt, signal) {
    const abort = () => attempt.controller.abort(new Error('已取消登录。'))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    try {
      return await attempt.reply.promise
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  return {
    start(input, signal) {
      if (current) throw new Error('已有登录正在进行，请先完成或取消。')
      const controller = new AbortController()
      const interval = AbortSignal.timeout(300_000)
      const control = AbortSignal.any([controller.signal, interval, lifetime])
      const attempt = { id: randomUUID(), controller, reply: Promise.withResolvers() }
      current = attempt

      function settle(error) {
        current = undefined
        if (error) attempt.reply.reject(error)
        else attempt.reply.resolve({ ok: true })
      }

      function ask(challenge) {
        control.throwIfAborted()
        const answer = Promise.withResolvers()
        attempt.answer = answer
        const abort = () => answer.reject(new Error('登录已取消或失效，请重新登录。'))
        control.addEventListener('abort', abort, { once: true })
        attempt.reply.resolve({ ok: true, id: attempt.id, challenge })
        return answer.promise.finally(() => control.removeEventListener('abort', abort))
      }

      void Promise.resolve().then(() => connect(input, ask, control)).then(() => settle(), settle)
      return waitForStep(attempt, signal)
    },
    answer(id, value, signal) {
      const attempt = requireAttempt(id)
      if (!attempt.answer) throw new Error('请等待当前验证完成。')
      const answer = attempt.answer
      attempt.answer = undefined
      attempt.reply = Promise.withResolvers()
      answer.resolve({ value })
      return waitForStep(attempt, signal)
    },
    cancel(id) {
      if (current?.id === id) current.controller.abort(new Error('已取消登录。'))
    },
  }
}
