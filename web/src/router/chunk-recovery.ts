// A tab opened before deployment can still reference removed, hashed route chunks.
// Recover once using the new HTML; persistent failures must never reload in a loop.
const RETRY_KEY = 'farm_route_chunk_retry'
const CHUNK_LOAD_ERROR_RE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading chunk [\w-]+ failed/i

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return CHUNK_LOAD_ERROR_RE.test(message)
}

export function getCurrentRelativePath(loc?: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
  const target = loc ?? (typeof window !== 'undefined' ? window.location : undefined)
  if (!target)
    return '/'
  return `${target.pathname || '/'}${target.search || ''}${target.hash || ''}`
}

export function recoverRouteChunk(
  error: unknown,
  destination: string,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  replace: (path: string) => void,
) {
  if (!isChunkLoadError(error))
    return false
  if (!destination.startsWith('/') || destination.startsWith('//') || destination.includes('\\') || Array.from(destination).some(char => char.charCodeAt(0) < 32))
    return false
  try {
    if (storage.getItem(RETRY_KEY))
      return false
    storage.setItem(RETRY_KEY, '1')
  }
  catch {
    // Without durable per-tab state a reload could repeat indefinitely.
    return false
  }
  replace(destination)
  return true
}

export function recoverCurrentChunk(
  error: unknown,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  replace?: (path: string) => void,
  loc?: Pick<Location, 'pathname' | 'search' | 'hash'>,
): boolean {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined)
  const targetReplace = replace ?? (typeof window !== 'undefined' ? (path: string) => window.location.replace(path) : undefined)
  if (!targetStorage || !targetReplace)
    return false
  return recoverRouteChunk(error, getCurrentRelativePath(loc), targetStorage, targetReplace)
}

export function clearRouteChunkRetry(storage: Pick<Storage, 'removeItem'>) {
  try {
    storage.removeItem(RETRY_KEY)
  }
  catch {}
}
