import './style.css'
import { browser } from 'wxt/browser'
import type { LogEntry, PageStatus, PingResult, WorkerResponses } from '@/lib/messages'
import { languageDisplayName } from '@/lib/languageName'
import { popupViewModel } from '@/lib/popupViewModel'
import { getSettings } from '@/lib/settings'
import { initSettingsForm, loadSettingsForm } from './settingsView'

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

/** E2E can pin a tab with ?tabId=N (the popup page itself is the active tab there). */
async function targetTabId(): Promise<number | undefined> {
  const fromQuery = new URLSearchParams(location.search).get('tabId')
  if (fromQuery) return Number(fromQuery)
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  return tab?.id
}

async function pageStatus(tabId: number | undefined): Promise<PageStatus | 'untranslatable' | null> {
  if (tabId === undefined) return null
  try {
    // frameId 0 = top frame: with allFrames injection, several frames respond
    // and the first would win the race. Counts stay top-frame-only for v1.
    return await browser.tabs.sendMessage(tabId, { type: 'getPageStatus' }, { frameId: 0 })
  } catch {
    return 'untranslatable' // no content script in this tab (chrome://, PDF, store …)
  }
}

async function render(): Promise<void> {
  try {
    const tabId = await targetTabId()
    const [settings, ping, status] = await Promise.all([
      getSettings(),
      browser.runtime.sendMessage({ type: 'pingProvider' }) as Promise<PingResult>,
      pageStatus(tabId),
    ])
    const view = popupViewModel(ping, settings, status)

    el('error').classList.add('hidden')
    for (const id of ['section-down', 'section-no-model', 'section-model-missing', 'section-cannot-translate', 'section-ready']) {
      el(id).classList.add('hidden')
    }

    if (view.kind === 'provider-down') {
      el('section-down').classList.remove('hidden')
      el('guidance').replaceChildren(
        ...view.guidance.map((line) => {
          const li = document.createElement('li')
          li.textContent = line
          return li
        }),
      )
      return
    }
    if (view.kind === 'cannot-translate') {
      el('section-cannot-translate').classList.remove('hidden')
      el('cannot-translate-msg').textContent =
        view.reason === 'tab'
          ? "This page can't be translated — it's a browser page, PDF, or store page with no content to translate."
          : "Couldn't translate this page. Open the logs to see why."
      el<HTMLButtonElement>('retry').classList.toggle('hidden', !view.canRetry)
      return
    }
    if (view.kind === 'no-model') {
      el('section-no-model').classList.remove('hidden')
      return
    }
    if (view.kind === 'model-missing') {
      el('section-model-missing').classList.remove('hidden')
      el('missing-model').textContent = view.model
      return
    }

    el('section-ready').classList.remove('hidden')
    const translateBtn = el<HTMLButtonElement>('translate')
    const isTranslating = view.state === 'translating'
    translateBtn.disabled = isTranslating
    translateBtn.classList.toggle('is-loading', isTranslating)
    translateBtn.textContent = isTranslating ? 'Translating…' : 'Translate page'
    const arrow = document.createElement('span')
    arrow.className = 'arrow'
    arrow.textContent = '→'
    const sourceName = settings.sourceLang ? languageDisplayName(settings.sourceLang) : 'auto'
    el('lang-pair').replaceChildren(`${sourceName} `, arrow, ` ${languageDisplayName(settings.targetLang)}`)
    el('model-line').textContent = settings.model ?? ''
    const counts = el('counts')
    const sep = view.countsLine.indexOf(' translated')
    if (sep > 0) {
      const emphasized = document.createElement('span')
      emphasized.className = 'font-medium text-fg'
      emphasized.textContent = view.countsLine.slice(0, sep)
      counts.replaceChildren(emphasized, view.countsLine.slice(sep))
    } else {
      counts.textContent = view.countsLine
    }
    el<HTMLButtonElement>('revert').classList.toggle('hidden', !view.canRevert)

    const tab = tabId === undefined ? undefined : await browser.tabs.get(tabId)
    if (tab?.url) {
      const origin = new URL(tab.url).origin
      const { enabled }: WorkerResponses['getAutoTranslate'] = await browser.runtime.sendMessage({
        type: 'getAutoTranslate',
        origin,
      })
      el<HTMLInputElement>('auto').checked = enabled
      el<HTMLInputElement>('auto').onchange = async (event) => {
        await browser.runtime.sendMessage({
          type: 'setAutoTranslate',
          origin,
          enabled: (event.target as HTMLInputElement).checked,
        })
      }
    }
  } catch (err) {
    console.debug('[llmt] popup render failed', err)
    for (const id of ['section-down', 'section-no-model', 'section-model-missing', 'section-cannot-translate', 'section-ready']) {
      el(id).classList.add('hidden')
    }
    el('error').classList.remove('hidden')
  }
}

async function sendToTab(type: 'startTranslate' | 'revert' | 'retry'): Promise<void> {
  try {
    const tabId = await targetTabId()
    if (tabId !== undefined) await browser.tabs.sendMessage(tabId, { type })
    await render()
  } catch (err) {
    console.debug('[llmt] sendToTab failed', err)
  }
}

function showView(view: 'main' | 'settings' | 'logs'): void {
  el('view-main').classList.toggle('hidden', view !== 'main')
  el('view-settings').classList.toggle('hidden', view !== 'settings')
  el('view-logs').classList.toggle('hidden', view !== 'logs')
}

function logEntryLine(e: LogEntry): HTMLLIElement {
  const li = document.createElement('li')
  const time = new Date(e.ts).toLocaleTimeString()
  const mark = e.ok ? '✓' : '✗'
  const detail = e.ok
    ? `${e.ms}ms${e.model ? ` · ${e.model}` : ''}`
    : `${e.error ?? 'error'}${e.status ? ` ${e.status}` : ''}${e.model ? ` · ${e.model}` : ''}${e.detail ? ` — ${e.detail}` : ''}`
  li.textContent = `${time}  ${e.kind} ${mark} ${detail}`
  li.className = e.ok ? 'ok' : 'fail'
  return li
}

async function renderLogs(): Promise<void> {
  const { entries }: WorkerResponses['getLogs'] = await browser.runtime.sendMessage({ type: 'getLogs' })
  const list = el('log-list')
  if (entries.length === 0) {
    const li = document.createElement('li')
    li.textContent = 'No activity yet.'
    li.className = 'ok'
    list.replaceChildren(li)
    return
  }
  list.replaceChildren(...[...entries].reverse().map(logEntryLine)) // newest first
}

async function openLogs(): Promise<void> {
  showView('logs')
  await renderLogs()
}

async function openSettings(): Promise<void> {
  showView('settings')
  await loadSettingsForm() // fresh values every time the view opens
  el<HTMLInputElement>('endpoint').focus()
}

el('translate').addEventListener('click', () => void sendToTab('startTranslate'))
el('revert').addEventListener('click', () => void sendToTab('revert'))
el('retry').addEventListener('click', () => void sendToTab('retry'))
el('cannot-translate-logs').addEventListener('click', () => void openLogs())
el('open-logs').addEventListener('click', () => void openLogs())
el('logs-back').addEventListener('click', () => {
  showView('main')
  el('open-logs').focus()
  void render()
})
el('open-settings').addEventListener('click', () => void openSettings())
el('open-settings-1').addEventListener('click', () => void openSettings())
el('open-settings-2').addEventListener('click', () => void openSettings())
el('back').addEventListener('click', () => {
  showView('main')
  el('open-settings').focus()
  void render() // model/endpoint may have changed while in settings
})

initSettingsForm()
if (location.hash === '#settings') void openSettings()

void render()
const REFRESH_MS = 1000
setInterval(() => void render(), REFRESH_MS) // live progress while translating; touches #view-main only

export {}
