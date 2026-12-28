import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage } from 'node:http'

export interface SettingsPeer {
  readonly principal: { readonly kind: string }
  readonly signal?: AbortSignal
}

interface LegacyConnection {
  admit(req: IncomingMessage): { peer: SettingsPeer } | { rejection: 401 | 403 }
}

/** New routers supply the admitted peer. Older ones delegate admission to Connection. */
export function settingsAccessStatus(ctx: Context, req: IncomingMessage, peer?: SettingsPeer): 200 | 401 | 403 | 503 {
  try {
    if (peer === undefined) {
      const connection = ctx.get('connection') as LegacyConnection | undefined
      const admission = connection?.admit(req)
      if (!admission) return 503
      if ('rejection' in admission) {
        return admission.rejection === 401 || admission.rejection === 403 ? admission.rejection : 503
      }
      peer = admission.peer
    }
    if (peer?.signal?.aborted) return 401
    const kind = peer?.principal?.kind
    if (typeof kind !== 'string' || !kind) return 503
    return kind === 'owner' ? 200 : 403
  } catch {
    return 503
  }
}
