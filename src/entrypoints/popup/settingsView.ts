import { browser } from 'wxt/browser'
import { needsPermission, originPattern } from '@/lib/endpoint'
import type { WorkerResponses } from '@/lib/messages'
import { saveOptions } from '@/lib/optionsSave'
import { DEFAULT_PROMPT_TEMPLATE } from '@/lib/prompt'
import { getSettings } from '@/lib/settings'

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

/** Origin pattern the visible "Allow access" button will request. */
let grantPattern = ''

async function refreshModels(selected: string | null): Promise<void> {
  const { models }: WorkerResponses['listModels'] = await browser.runtime.sendMessage({ type: 'listModels' })
  el('models').replaceChildren(
    ...models.map((name) => {
      const option = document.createElement('option')
      option.value = name
      return option
    }),
  )
  el('model-hint').textContent = models.length
    ? 'Models come from /v1/models on the configured endpoint.'
    : 'No models found — is LM Studio or Ollama running on this endpoint?'
  // Always show the stored/typed model, even if it's not in the fetched list
  // (hosted providers paginate /v1/models). A missing model is caught downstream
  // by the popup's section-model-missing card.
  el<HTMLInputElement>('model').value = selected ?? ''
}

function showGrant(pattern: string): void {
  grantPattern = pattern
  el('grant').classList.remove('hidden')
}

function hideGrant(): void {
  grantPattern = ''
  el('grant').classList.add('hidden')
}

/** Surface the grant button when the stored endpoint's permission is missing. */
async function syncGrantState(endpoint: string): Promise<void> {
  if (!needsPermission(endpoint)) {
    hideGrant()
    return
  }
  const pattern = originPattern(endpoint)
  if (await browser.permissions.contains({ origins: [pattern] })) {
    hideGrant()
    return
  }
  showGrant(pattern)
  const message = el('message')
  message.className = 'warn'
  message.textContent = 'This endpoint needs a one-time host permission — click "Allow access".'
}

/** Populate the form with stored settings; called every time the view opens. */
export async function loadSettingsForm(): Promise<void> {
  const message = el('message')
  message.className = ''
  message.textContent = ''
  hideGrant()
  try {
    const settings = await getSettings()
    el<HTMLInputElement>('endpoint').value = settings.endpoint
    el<HTMLInputElement>('apiKey').value = settings.apiKey
    el<HTMLInputElement>('sourceLang').value = settings.sourceLang
    el<HTMLInputElement>('targetLang').value = settings.targetLang
    el<HTMLInputElement>('maxSegments').value = String(settings.maxSegments)
    el<HTMLInputElement>('maxChars').value = String(settings.maxChars)
    el<HTMLTextAreaElement>('promptTemplate').value = settings.promptTemplate
    el<HTMLTextAreaElement>('extraParams').value = settings.extraParams
    await syncGrantState(settings.endpoint)
    await refreshModels(settings.model)
  } catch (err) {
    console.debug('[llmt] settings load failed', err)
    message.className = 'error'
    message.textContent = 'Failed to load settings — reopen the popup.'
  }
}

async function onGrantClick(): Promise<void> {
  const message = el('message')
  try {
    if (!grantPattern) return
    const currentTab = await browser.tabs.getCurrent()
    if (currentTab === undefined) {
      // Action popup: the native permission dialog would close this popup and
      // kill the request mid-flight — continue in a full tab, which survives it.
      await browser.tabs.create({ url: browser.runtime.getURL('/popup.html#settings') })
      return
    }
    const granted = await browser.permissions.request({ origins: [grantPattern] })
    if (granted) {
      hideGrant()
      message.className = 'ok'
      message.textContent = 'Access granted.'
      await refreshModels(el<HTMLInputElement>('model').value || null)
    } else {
      message.className = 'error'
      message.textContent = 'Permission declined — translations to this endpoint will fail until granted.'
    }
  } catch (err) {
    console.debug('[llmt] grant failed', err)
    message.className = 'error'
    message.textContent = 'Something went wrong — please try again.'
  }
}

/** Attach the submit and grant handlers; called once at popup startup. */
export function initSettingsForm(): void {
  el<HTMLButtonElement>('grant').addEventListener('click', () => void onGrantClick())
  el<HTMLButtonElement>('reset-prompt').addEventListener('click', () => {
    el<HTMLTextAreaElement>('promptTemplate').value = DEFAULT_PROMPT_TEMPLATE
  })
  el<HTMLFormElement>('form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const message = el('message')
    try {
      const result = await saveOptions(
        {
          endpoint: el<HTMLInputElement>('endpoint').value,
          apiKey: el<HTMLInputElement>('apiKey').value,
          // Select may still be empty while /v1/models loads — keep the stored model.
          model: el<HTMLInputElement>('model').value || (await getSettings()).model,
          sourceLang: el<HTMLInputElement>('sourceLang').value,
          targetLang: el<HTMLInputElement>('targetLang').value,
          maxSegments: Number(el<HTMLInputElement>('maxSegments').value) || 10,
          maxChars: Number(el<HTMLInputElement>('maxChars').value) || 1500,
          promptTemplate: el<HTMLTextAreaElement>('promptTemplate').value,
          extraParams: el<HTMLTextAreaElement>('extraParams').value,
        },
        (pattern) => browser.permissions.contains({ origins: [pattern] }),
      )
      if (!result.ok) {
        message.className = 'error'
        message.textContent = result.error
        return
      }
      if (result.needsGrant) {
        showGrant(result.pattern)
        message.className = 'warn'
        message.textContent = 'Saved. Allow access to this endpoint to start translating — click "Allow access".'
      } else {
        hideGrant()
        message.className = 'ok'
        message.textContent = 'Saved.'
      }
      await refreshModels(el<HTMLInputElement>('model').value || null) // reflect new endpoint
    } catch (err) {
      console.debug('[llmt] settings save failed', err)
      message.className = 'error'
      message.textContent = 'Something went wrong — please try again.'
    }
  })
}
