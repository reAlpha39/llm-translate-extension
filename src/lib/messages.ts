export interface SegmentPayload {
  id: number
  text: string
}

export interface SegmentResult {
  id: number
  translated: string | null // null → keep original, mark skipped
}

/** Content/popup → background worker */
export type WorkerRequest =
  | { type: 'translateSegments'; segments: SegmentPayload[] }
  | { type: 'pingProvider' }
  | { type: 'listModels' }
  | { type: 'getAutoTranslate'; origin: string }
  | { type: 'setAutoTranslate'; origin: string; enabled: boolean }
  | { type: 'shouldAutoStart'; origin: string }
  | { type: 'setTabTranslating'; active: boolean }

export type PingResult =
  | { ok: true; models: string[]; modelInstalled: boolean }
  | { ok: false; status: number | null } // 401/403 → auth/permission guidance; null → unreachable/no permission

export interface WorkerResponses {
  translateSegments: { results: SegmentResult[]; providerDown: boolean }
  pingProvider: PingResult
  listModels: { models: string[] }
  getAutoTranslate: { enabled: boolean }
  setAutoTranslate: { ok: true }
  shouldAutoStart: { start: boolean }
  setTabTranslating: { ok: true }
}

/** Popup/worker → content script (tab messages) */
export type TabRequest =
  | { type: 'startTranslate' }
  | { type: 'revert' }
  | { type: 'getPageStatus' }
  | { type: 'urlChanged' }

export interface PageStatus {
  state: 'idle' | 'translating' | 'done' | 'paused'
  translated: number
  skipped: number
  pending: number
}
