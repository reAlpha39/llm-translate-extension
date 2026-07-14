import { browser } from 'wxt/browser'
import type { WorkerResponses } from '@/lib/messages'
import { saveOptions } from '@/lib/optionsSave'
import { getSettings } from '@/lib/settings'

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

async function refreshModels(selected: string | null): Promise<void> {
  const { models }: WorkerResponses['listModels'] = await browser.runtime.sendMessage({ type: 'listModels' })
  const select = el<HTMLSelectElement>('model')
  select.replaceChildren(
    ...models.map((name) => {
      const option = document.createElement('option')
      option.value = name
      option.textContent = name
      return option
    }),
  )
  el('model-hint').textContent = models.length
    ? 'Models come from /v1/models on the configured endpoint.'
    : 'No models found — is LM Studio or Ollama running on this endpoint?'
  if (selected && models.includes(selected)) select.value = selected
}

/** Populate the form with stored settings; called every time the view opens. */
export async function loadSettingsForm(): Promise<void> {
  const message = el('message')
  message.className = ''
  message.textContent = ''
  try {
    const settings = await getSettings()
    el<HTMLInputElement>('endpoint').value = settings.endpoint
    el<HTMLInputElement>('apiKey').value = settings.apiKey
    el<HTMLInputElement>('targetLang').value = settings.targetLang
    el<HTMLInputElement>('maxSegments').value = String(settings.maxSegments)
    el<HTMLInputElement>('maxChars').value = String(settings.maxChars)
    el<HTMLTextAreaElement>('customPrompt').value = settings.customPrompt
    await refreshModels(settings.model)
  } catch (err) {
    console.debug('[llmt] settings load failed', err)
    message.className = 'error'
    message.textContent = 'Failed to load settings — reopen the popup.'
  }
}

/** Attach the submit handler; called once at popup startup. */
export function initSettingsForm(): void {
  el<HTMLFormElement>('form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const message = el('message')
    try {
      const result = await saveOptions(
        {
          endpoint: el<HTMLInputElement>('endpoint').value,
          apiKey: el<HTMLInputElement>('apiKey').value,
          // Select may still be empty while /v1/models loads — keep the stored model.
          model: el<HTMLSelectElement>('model').value || (await getSettings()).model,
          targetLang: el<HTMLInputElement>('targetLang').value,
          maxSegments: Number(el<HTMLInputElement>('maxSegments').value) || 10,
          maxChars: Number(el<HTMLInputElement>('maxChars').value) || 1500,
          customPrompt: el<HTMLTextAreaElement>('customPrompt').value,
        },
        (pattern) => browser.permissions.request({ origins: [pattern] }),
      )
      message.className = result.ok ? 'ok' : 'error'
      message.textContent = result.ok ? 'Saved.' : result.error
      if (result.ok) await refreshModels(el<HTMLSelectElement>('model').value || null) // reflect new endpoint
    } catch (err) {
      console.debug('[llmt] settings save failed', err)
      message.className = 'error'
      message.textContent = 'Something went wrong — please try again.'
    }
  })
}
