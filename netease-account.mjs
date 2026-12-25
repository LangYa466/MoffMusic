// Serialize restoration and persistence so a late write cannot undo logout.
export function createNeteaseAccount(store, onAccountChange) {
  let session = null
  let warning
  let pending

  function update(task) {
    pending ??= restore()
    const result = pending.then(task)
    pending = result.catch(() => {})
    return result
  }

  async function restore() {
    if (!store) return
    try {
      const record = await store.load()
      if (typeof record?.cookie === 'string' && /^MUSIC_U=[^;\s]+$/.test(record.cookie)) session = record
    } catch {
      warning = '無法還原網易雲音樂登入資料，請重新登入。'
    }
  }

  function clear(expected) {
    return update(async () => {
      if (expected && session !== expected) return
      session = null
      warning = undefined
      onAccountChange?.()
      await store?.clear()
    })
  }

  return {
    async load() {
      pending ??= restore()
      await pending
      if (session?.expiresAt != null && (!Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()))
        await clear(session)
      return session
    },
    get warning() {
      return warning
    },
    save(record, current) {
      return update(async () => {
        if (!current() || record.expiresAt <= Date.now()) return false
        let persisted = false
        if (store) {
          try {
            await store.save(record)
            persisted = true
          } catch {
            // Never leave another user's account on disk after switching.
            await store.clear()
          }
          if (!current()) {
            if (persisted) await store.clear()
            return false
          }
        }
        warning = persisted ? undefined : '登入資料只會保留到程式關閉。'
        session = record
        onAccountChange?.()
        return true
      })
    },
    clear,
  }
}
