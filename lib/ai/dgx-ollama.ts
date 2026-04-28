type DgxMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

function getDgxRootUrl() {
  return (process.env.DGX_BASE_URL || 'https://tunnel-ollama-dgx-u49619.vm.elestio.app/v1')
    .replace(/\/v1\/?$/, '')
    .replace(/\/+$/, '');
}

function getDgxHeaders() {
  return {
    'Authorization': `Bearer ${process.env.DGX_API_KEY || 'ollama'}`,
    'Content-Type': 'application/json',
  };
}

function getDgxTimeoutMs() {
  return Number(process.env.DGX_REQUEST_TIMEOUT_MS || 120000);
}

export function isDgxTimeoutError(error: unknown) {
  return error instanceof Error && (
    error.name === 'AbortError' ||
    error.message.includes('did not start responding')
  );
}

function getDgxTimeoutError(model: string) {
  return new Error(`DGX model ${model} did not start responding within ${getDgxTimeoutMs() / 1000}s`);
}

export async function streamDgxOllamaText({
  model,
  messages,
  temperature,
  maxTokens,
}: {
  model: string;
  messages: DgxMessage[];
  temperature?: number;
  maxTokens?: number;
}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), getDgxTimeoutMs());

  let response: Response;

  try {
    response = await fetch(`${getDgxRootUrl()}/api/chat`, {
      method: 'POST',
      headers: getDgxHeaders(),
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        options: {
          temperature: temperature ?? 0.7,
          num_predict: maxTokens ?? 8192,
        },
      }),
    });
  } catch (error) {
    if (isDgxTimeoutError(error)) {
      throw getDgxTimeoutError(model);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok || !response.body) {
    const errorText = await response.text();
    throw new Error(`DGX Ollama error ${response.status}: ${errorText}`);
  }

  const textStream = (async function* () {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;
        const chunk = JSON.parse(line);
        const content = chunk.message?.content;
        if (content) yield content;
      }
    }

    if (buffer.trim()) {
      const chunk = JSON.parse(buffer);
      const content = chunk.message?.content;
      if (content) yield content;
    }
  })();

  return { textStream };
}

export async function generateDgxOllamaJson<T>({
  model,
  messages,
  temperature = 0,
}: {
  model: string;
  messages: DgxMessage[];
  temperature?: number;
}): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), getDgxTimeoutMs());

  let response: Response;

  try {
    response = await fetch(`${getDgxRootUrl()}/api/chat`, {
      method: 'POST',
      headers: getDgxHeaders(),
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        format: 'json',
        options: { temperature },
      }),
    });
  } catch (error) {
    if (isDgxTimeoutError(error)) {
      throw getDgxTimeoutError(model);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`DGX Ollama error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const content = data.message?.content || '{}';
  return JSON.parse(content) as T;
}
