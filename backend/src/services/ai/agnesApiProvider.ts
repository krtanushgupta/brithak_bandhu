import {
  AiServiceError,
  sanitizeAiErrorMessage,
  type AiGenerateRequest,
  type AiGenerateResponse,
  type AiJsonSchemaProperty,
  type AiProvider,
  type AiProviderStatus,
  type AiToolCall,
  type AiToolDeclaration,
} from './types.ts';

export const DEFAULT_AGNES_API_BASE_URL = 'https://apihub.agnes-ai.com/v1';
export const DEFAULT_AGNES_MODEL = 'agnes-2.5-flash';

export interface AgnesApiProviderOptions {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Validates that the configured Agnes API base URL uses HTTPS and targets a public host.
 * Blocks loopback, private RFC1918, and link-local cloud metadata addresses.
 */
export function validateAgnesApiBaseUrl(rawUrl: string): {
  valid: boolean;
  chatCompletionsUrl?: string;
  reason?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Agnes AI base URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Agnes AI base URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Agnes AI base URL must use https://.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isBlockedHost =
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal');

  if (isBlockedHost) {
    return { valid: false, reason: 'Agnes AI base URL cannot point to a private or loopback host.' };
  }

  const normalizedBase = parsed.toString().replace(/\/+$/, '');
  const chatCompletionsUrl = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  return { valid: true, chatCompletionsUrl };
}

function toOpenAiSchema(prop: AiJsonSchemaProperty): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: prop.type.toLowerCase(),
  };
  if (prop.description) out.description = prop.description;
  if (prop.enum && prop.enum.length > 0) out.enum = prop.enum;
  if (prop.items) out.items = toOpenAiSchema(prop.items);
  if (prop.properties) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(prop.properties)) {
      props[k] = toOpenAiSchema(v);
    }
    out.properties = props;
  }
  if (prop.required && prop.required.length > 0) {
    out.required = prop.required;
  }
  return out;
}

function toOpenAiTools(tools: AiToolDeclaration[]) {
  return tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: toOpenAiSchema(tool.parameters),
    },
  }));
}

type OpenAiMessage = Record<string, unknown>;

function buildOpenAiMessages(request: AiGenerateRequest): OpenAiMessage[] {
  const systemText = request.jsonSchema
    ? `${request.systemInstruction}\n\nRespond ONLY with a valid JSON object matching this schema:\n${JSON.stringify(toOpenAiSchema(request.jsonSchema))}`
    : request.systemInstruction;

  const messages: OpenAiMessage[] = [{ role: 'system', content: systemText }];

  for (let i = 0; i < request.messages.length; i += 1) {
    const turn = request.messages[i];
    const isLast = i === request.messages.length - 1;

    if (isLast && turn.role === 'user' && request.inlineImage) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: turn.content },
          {
            type: 'image_url',
            image_url: {
              url: `data:${request.inlineImage.mimeType};base64,${request.inlineImage.dataBase64}`,
            },
          },
        ],
      });
    } else {
      messages.push({
        role: turn.role,
        content: turn.content,
      });
    }
  }

  if (request.toolExchange && request.toolExchange.length > 0) {
    for (const exchange of request.toolExchange) {
      messages.push({
        role: 'assistant',
        content: null,
        tool_calls: exchange.assistantToolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments: JSON.stringify(call.args || {}),
          },
        })),
      });

      for (const tr of exchange.toolResults) {
        messages.push({
          role: 'tool',
          tool_call_id: tr.callId,
          name: tr.name,
          content: JSON.stringify(tr.response),
        });
      }
    }
  }

  return messages;
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

function parseOpenAiToolCalls(rawToolCalls: unknown): AiToolCall[] {
  if (!Array.isArray(rawToolCalls)) return [];
  const calls: AiToolCall[] = [];
  for (let i = 0; i < rawToolCalls.length; i += 1) {
    const item = rawToolCalls[i] as {
      id?: string;
      function?: { name?: string; arguments?: string | Record<string, unknown> };
    };
    const name = item?.function?.name;
    if (!name || typeof name !== 'string') continue;

    let args: Record<string, unknown> = {};
    const rawArgs = item.function?.arguments;
    if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try {
        const parsed = JSON.parse(rawArgs);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        args = {};
      }
    } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
      args = rawArgs as Record<string, unknown>;
    }

    calls.push({
      id: typeof item.id === 'string' && item.id ? item.id : `agnes_tc_${i}`,
      name,
      args,
    });
  }
  return calls;
}

function mapHttpError(status: number, rawBodyText: string): AiServiceError {
  let detail = '';
  try {
    const parsed = JSON.parse(rawBodyText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') {
      detail = parsed.error;
    } else if (parsed.error && typeof parsed.error.message === 'string') {
      detail = parsed.error.message;
    } else if (typeof parsed.message === 'string') {
      detail = parsed.message;
    }
  } catch {
    detail = rawBodyText.slice(0, 200);
  }

  if (status === 401 || status === 403) {
    const cleanDetail = sanitizeAiErrorMessage(detail, '');
    return new AiServiceError({
      code: 'UPSTREAM_ERROR',
      publicMessage: cleanDetail
        ? `Agnes AI authentication failed (HTTP ${status}): ${cleanDetail}`
        : `Agnes AI authentication failed (HTTP ${status}). Verify AGNES_API_KEY in server environment settings.`,
      statusCode: 502,
      retryable: false,
      provider: 'agnes',
    });
  }

  if (status === 429) {
    return new AiServiceError({
      code: 'RATE_LIMITED',
      publicMessage: 'Agnes AI is currently rate-limited. Please retry in a moment.',
      statusCode: 429,
      retryable: true,
      provider: 'agnes',
    });
  }

  if (status >= 500) {
    return new AiServiceError({
      code: 'UPSTREAM_ERROR',
      publicMessage: 'Agnes AI upstream service is temporarily unavailable. Please try again.',
      statusCode: 502,
      retryable: true,
      provider: 'agnes',
    });
  }

  return new AiServiceError({
    code: 'UPSTREAM_ERROR',
    publicMessage: sanitizeAiErrorMessage(
      detail,
      `Agnes AI returned an error (${status}). Please try again.`,
    ),
    statusCode: 502,
    retryable: false,
    provider: 'agnes',
  });
}

function mapFetchException(err: unknown): AiServiceError {
  if (err instanceof AiServiceError) return err;
  const e = err as { name?: string; message?: string };
  if (e?.name === 'AbortError') {
    return new AiServiceError({
      code: 'ABORTED',
      publicMessage: 'Agnes AI request was cancelled.',
      statusCode: 499,
      retryable: false,
      provider: 'agnes',
      cause: err,
    });
  }
  return new AiServiceError({
    code: 'UPSTREAM_ERROR',
    publicMessage: sanitizeAiErrorMessage(
      err,
      'Could not reach the Agnes AI API. Please try again shortly.',
    ),
    statusCode: 502,
    retryable: true,
    provider: 'agnes',
    cause: err,
  });
}

export class AgnesApiProvider implements AiProvider {
  readonly id = 'agnes' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly fetchImpl: typeof fetch;
  private readonly endpointValidation: { valid: boolean; chatCompletionsUrl?: string; reason?: string };

  constructor(options: AgnesApiProviderOptions) {
    this.apiKey = (options.apiKey || '').trim();
    this.baseUrl = (options.baseUrl || DEFAULT_AGNES_API_BASE_URL).trim();
    this.defaultModel = (options.defaultModel || DEFAULT_AGNES_MODEL).trim() || DEFAULT_AGNES_MODEL;
    this.fetchImpl = options.fetchImpl || fetch;
    this.endpointValidation = validateAgnesApiBaseUrl(this.baseUrl);
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.endpointValidation.valid && this.endpointValidation.chatCompletionsUrl);
  }

  getDefaultModel(): string {
    return this.defaultModel;
  }

  getEndpointUrl(): string {
    return this.endpointValidation.chatCompletionsUrl || '';
  }

  supportsVision(): boolean {
    return true;
  }

  supportsTools(): boolean {
    return true;
  }

  getStatus(): AiProviderStatus {
    const configured = this.isConfigured();
    return {
      id: this.id,
      configured,
      defaultModel: configured ? this.defaultModel : null,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: true,
    };
  }

  private ensureReady(): string {
    if (!this.apiKey) {
      throw new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage: 'AGNES_API_KEY is not configured on the server.',
        statusCode: 503,
        retryable: false,
        provider: 'agnes',
      });
    }
    if (!this.endpointValidation.valid || !this.endpointValidation.chatCompletionsUrl) {
      throw new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage:
          this.endpointValidation.reason || 'Agnes AI API endpoint configuration is invalid.',
        statusCode: 503,
        retryable: false,
        provider: 'agnes',
      });
    }
    return this.endpointValidation.chatCompletionsUrl;
  }

  private async postChatCompletion(
    url: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
    accept = 'application/json',
  ): Promise<Response> {
    return this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: accept,
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  async generate(request: AiGenerateRequest): Promise<AiGenerateResponse> {
    const url = this.ensureReady();
    const model = (request.model || this.defaultModel).trim() || this.defaultModel;
    const messages = buildOpenAiMessages(request);

    const payload: Record<string, unknown> = {
      model,
      messages,
      stream: false,
    };

    const hasTools = Boolean(request.tools && request.tools.length > 0);
    if (hasTools && request.tools) {
      payload.tools = toOpenAiTools(request.tools);
      payload.tool_choice = 'auto';
    }
    if (request.jsonSchema) {
      payload.response_format = { type: 'json_object' };
    }

    try {
      let res = await this.postChatCompletion(url, payload, request.signal);

      // Compatibility retry: if upstream rejects optional tools or response_format with 400/422,
      // retry once with the clean base OpenAI-compatible payload.
      if ((res.status === 400 || res.status === 422) && (hasTools || Boolean(request.jsonSchema))) {
        const retryPayload: Record<string, unknown> = {
          model,
          messages,
          stream: false,
        };
        res = await this.postChatCompletion(url, retryPayload, request.signal);
      }

      const rawText = await res.text();
      if (!res.ok) {
        throw mapHttpError(res.status, rawText);
      }

      let data: {
        model?: string;
        choices?: {
          message?: {
            content?: unknown;
            tool_calls?: unknown;
          };
        }[];
      };
      try {
        data = JSON.parse(rawText) as typeof data;
      } catch {
        throw new AiServiceError({
          code: 'UPSTREAM_ERROR',
          publicMessage: 'Agnes AI returned an unexpected non-JSON response.',
          statusCode: 502,
          retryable: true,
          provider: 'agnes',
        });
      }

      const firstMessage = data.choices?.[0]?.message;
      const text = extractTextContent(firstMessage?.content).trim();
      const toolCalls = parseOpenAiToolCalls(firstMessage?.tool_calls);

      return {
        text,
        model: data.model || model,
        provider: 'agnes',
        toolCalls,
        rawAssistantContent: firstMessage,
      };
    } catch (err) {
      throw mapFetchException(err);
    }
  }

  async *generateStream(
    request: AiGenerateRequest,
  ): AsyncGenerator<string, { model: string }, void> {
    const url = this.ensureReady();
    const model = (request.model || this.defaultModel).trim() || this.defaultModel;
    const messages = buildOpenAiMessages(request);

    const payload: Record<string, unknown> = {
      model,
      messages,
      stream: true,
    };

    let res: Response;
    try {
      res = await this.postChatCompletion(url, payload, request.signal, 'text/event-stream');
    } catch (err) {
      throw mapFetchException(err);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw mapHttpError(res.status, errText);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    // Graceful fallback if upstream ignores stream:true and replies with standard JSON
    if (contentType.includes('application/json')) {
      const rawText = await res.text();
      let data: { model?: string; choices?: { message?: { content?: unknown } }[] };
      try {
        data = JSON.parse(rawText) as typeof data;
      } catch {
        throw new AiServiceError({
          code: 'UPSTREAM_ERROR',
          publicMessage: 'Agnes AI returned an unreadable JSON stream fallback.',
          statusCode: 502,
          retryable: true,
          provider: 'agnes',
        });
      }
      const text = extractTextContent(data.choices?.[0]?.message?.content);
      if (text) yield text;
      return { model: data.model || model };
    }

    if (!res.body) {
      throw new AiServiceError({
        code: 'UPSTREAM_ERROR',
        publicMessage: 'Agnes AI did not return a readable response stream.',
        statusCode: 502,
        retryable: true,
        provider: 'agnes',
      });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let resolvedModel = model;

    const parseSseLine = (line: string): { done?: boolean; delta?: string } => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) return {};
      const payloadStr = trimmed.slice(5).trim();
      if (!payloadStr) return {};
      if (payloadStr === '[DONE]') return { done: true };

      try {
        const parsed = JSON.parse(payloadStr) as {
          model?: string;
          choices?: {
            delta?: { content?: unknown };
            message?: { content?: unknown };
          }[];
        };
        if (parsed.model) resolvedModel = parsed.model;
        const deltaText =
          extractTextContent(parsed.choices?.[0]?.delta?.content) ||
          extractTextContent(parsed.choices?.[0]?.message?.content);
        return deltaText ? { delta: deltaText } : {};
      } catch {
        return {};
      }
    };

    try {
      while (true) {
        if (request.signal?.aborted) {
          throw new AiServiceError({
            code: 'ABORTED',
            publicMessage: 'Agnes AI response stream was cancelled.',
            statusCode: 499,
            retryable: false,
            provider: 'agnes',
          });
        }

        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const parsed = parseSseLine(line);
          if (parsed.done) {
            return { model: resolvedModel };
          }
          if (parsed.delta) {
            yield parsed.delta;
          }
        }
      }

      const trailing = buffer + decoder.decode();
      if (trailing.trim()) {
        for (const line of trailing.split(/\r?\n/)) {
          const parsed = parseSseLine(line);
          if (parsed.done) break;
          if (parsed.delta) yield parsed.delta;
        }
      }

      return { model: resolvedModel };
    } catch (err) {
      throw mapFetchException(err);
    } finally {
      reader.releaseLock();
    }
  }
}
