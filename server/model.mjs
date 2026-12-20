import { jsonrepair } from 'jsonrepair'

export function parseModelResult(raw) {
  try {
    return JSON.parse(raw)
  } catch (error) {
    // A quoting or comma mistake is recoverable. Never finish a truncated answer by guessing.
    if (!raw.trimEnd().endsWith('}')) throw error
    return JSON.parse(jsonrepair(raw))
  }
}

export async function generate(config, input, signal, system, onText, budget, temperature = 0.45) {
  const {
    MODEL_API_KEY: key,
    MODEL_BASE_URL: base = 'https://api.deepseek.com',
    MODEL_ID: model = 'deepseek-flash',
  } = config
  const r = await fetch(base.replace(/\/$/, '') + '/chat/completions', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(44000)]),
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      temperature,
      max_tokens: budget ?? (onText ? 4200 : 700),
      ...(new URL(base).hostname === 'api.deepseek.com' ? { thinking: { type: 'disabled' } } : {}),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(input) },
      ],
      response_format: { type: 'json_object' },
    }),
  })
  if (!r.ok) {
    await r.body?.cancel()
    throw Error('model ' + r.status)
  }
  let raw = '',
    buf = '',
    last = 0
  const decoder = new TextDecoder()
  for await (const chunk of r.body) {
    const lines = (buf + decoder.decode(chunk, { stream: true })).split('\n')
    buf = lines.pop()
    for (const line of lines) {
      const value = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!value || value === '[DONE]') continue
      raw += JSON.parse(value).choices?.[0]?.delta?.content || ''
    }
    if (onText && Date.now() - last > 180) {
      onText(raw)
      last = Date.now()
    }
  }
  return parseModelResult(raw)
}
