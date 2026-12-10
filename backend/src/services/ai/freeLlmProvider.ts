import {
  AiServiceError,
  sanitizeAiErrorMessage,
  type AiGenerateRequest,
  type AiGenerateResponse,
  type AiProvider,
  type AiProviderStatus,
  type AiToolCall,
} from './types.ts';

export interface FreeLlmProviderOptions {
  /**
   * Explicit endpoint URL provided via server-side environment configuration
   * (e.g., FREELLMAPI_ENDPOINT_URL). Never defaulted or invented in code.
   */
  endpointUrl: string;
  apiKey: string;
  defaultModel: string;
  authHeaderName?: string;
  authScheme?: string;
  /**
   * Optional custom fetch transport (primarily for unit tests).
   */
  fetchImpl?: typeof fetch;
  /**
   * Internal flag only for unit tests using a mock fetch transport.
   */
  allowUnverifiedHostForTest?: boolean;
}

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // RFC1918 & link-local IPv4 ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function validateExternalHttpsEndpoint(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  reason?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Endpoint URL is empty.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'FreeLLMAPI endpoint URL must use HTTPS.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, reason: 'Endpoint URL must not embed credentials.' };
    }
    if (isBlockedPrivateHost(parsed.hostname)) {
      return { valid: false, reason: 'Private or local network hosts are not allowed.' };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, reason: 'Endpoint URL is malformed.' };
  }
}

interface OpenAiCompatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }[];
}

function buildOpenAiCompatMessages(request: AiGenerateRequest): OpenAiCompatMessage[] {
  const messages: OpenAiCompatMessage[] = [
    { role: 'system', content: request.systemInstruction },
  ];

  for (const turn of request.messages) {
    messages.push({
      role: turn.role === 'assistant' ? 'assistant' : 'user',
      content: turn.content,
    });
  }

  if (request.toolExchange && request.toolExchange.length > 0) {
    for (const ex of request.toolExchange) {
      messages.push({
        role: 'assistant',
        content: null,
        tool_calls: ex.assistantToolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments: JSON.stringify(call.args || {}),
          },
        })),
      });
      for (const result of ex.toolResults) {
        messages.push({
          role: 'tool',
          tool_call_id: result.callId,
          name: result.name,
          content: JSON.stringify(result.response),
        });
      }
    }
  }

  return messages;
}

function toJsonSchemaLowercase(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = toJsonSchemaLowercase(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Provider adapter prepared for a FreeLLMAPI multi-provider gateway.
 *
 * Strictly requires explicit server-side configuration (FREELLMAPI_ENDPOINT_URL,
 * FREELLMAPI_API_KEY, FREELLMAPI_MODEL). Never invents endpoints, default URLs,
 * or credentials.
 */
export class FreeLlmApiProvider implements AiProvider {
  readonly id = 'freellmapi' as const;
  private readonly endpointUrl: string;
  private readonly apiKey: string;
  private readonly defaultModel: string;
  private readonly authHeaderName: string;
  private readonly authScheme: string;
  private readonly fetchImpl: typeof fetch;
  private readonly endpointValid: boolean;
  private readonly endpointError: string;

  constructor(options: FreeLlmProviderOptions) {
    this.apiKey = (options.apiKey || '').trim();
    this.defaultModel = (options.defaultModel || '').trim();
    this.authHeaderName = (options.authHeaderName || 'Authorization').trim() || 'Authorization';
    this.authScheme =
      options.authScheme !== undefined ? options.authScheme.trim() : 'Bearer';
    this.fetchImpl = options.fetchImpl || fetch;

    const rawUrl = (options.endpointUrl || '').trim();
    if (!rawUrl) {
      this.endpointUrl = '';
      this.endpointValid = false;
      this.endpointError = 'FREELLMAPI_ENDPOINT_URL is not configured.';
    } else if (options.allowUnverifiedHostForTest) {
      this.endpointUrl = rawUrl;
      this.endpointValid = true;
      this.endpointError = '';
    } else {
      const check = validateExternalHttpsEndpoint(rawUrl);
      this.endpointUrl = check.normalizedUrl || '';
      this.endpointValid = check.valid;
      this.endpointError = check.reason || '';
    }
  }

  isConfigured(): boolean {
    return Boolean(this.endpointValid && this.endpointUrl && this.apiKey && this.defaultModel);
  }

  getDefaultModel(): string {
    return this.defaultModel;
  }

  supportsVision(): boolean {
    return false;
  }

  supportsTools(): boolean {
    return true;
  }

  getStatus(): AiProviderStatus {
    return {
      id: this.id,
      configured: this.isConfigured(),
      defaultModel: this.isConfigured() ? this.defaultModel : null,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: false,
    };
  }

  private assertConfigured(): void {
    if (!this.isConfigured()) {
      const reason = this.endpointError || 'FreeLLMAPI server environment variables are not configured.';
      throw new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage: `FreeLLMAPI provider is not configured (${reason})`,
        statusCode: 503,
        retryable: false,
        provider: this.id,
      });
    }
  }

  private buildHeaders(): Record<string, string> {
    const authValue = this.authScheme ? `${this.authScheme} ${this.apiKey}` : this.apiKey;
    return {
      'Content-Type': 'application/json',
      [this.authHeaderName]: authValue,
    };
  }

  private mapHttpError(status: number, rawBody: string): AiServiceError {
    if (status === 429) {
      return new AiServiceError({
        code: 'RATE_LIMITED',
        publicMessage: 'The FreeLLMAPI provider is currently rate-limited. Please retry shortly.',
        statusCode: 429,
        retryable: true,
        provider: this.id,
      });
    }
    if (status === 401 || status === 403) {
      return new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage: 'FreeLLMAPI authentication failed. Check server-side credentials.',
        statusCode: 503,
        retryable: false,
        provider: this.id,
      });
    }
    if (status >= 500) {
      return new AiServiceError({
        code: status === 504 ? 'TIMEOUT' : 'UPSTREAM_ERROR',
        publicMessage: 'FreeLLMAPI experienced a temporary upstream error.',
        statusCode: status === 504 ? 504 : 502,
        retryable: true,
        provider: this.id,
      });
    }
    return new AiServiceError({
      code: 'UPSTREAM_ERROR',
      publicMessage: sanitizeAiErrorMessage(
        rawBody,
        `FreeLLMAPI rejected the request (HTTP ${status}).`,
      ),
      statusCode: 502,
      retryable: false,
      provider: this.id,
    });
  }

  async generate(request: AiGenerateRequest): Promise<AiGenerateResponse> {
    this.assertConfigured();
    if (request.inlineImage) {
      throw new AiServiceError({
        code: 'INVALID_REQUEST',
        publicMessage: 'Image inspection is not supported by the FreeLLMAPI adapter.',
        statusCode: 400,
        retryable: false,
        provider: this.id,
      });
    }

    const model = (request.model || this.defaultModel).trim();
    const payload: Record<string, unknown> = {
      model,
      messages: buildOpenAiCompatMessages(request),
      stream: false,
    };

    if (request.jsonSchema) {
      payload.response_format = { type: 'json_object' };
    } else if (request.tools && request.tools.length > 0) {
      payload.tools = request.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: toJsonSchemaLowercase(t.parameters as unknown as Record<string, unknown>),
        },
      }));
    }

    let res: Response;
    try {
      res = await this.fetchImpl(this.endpointUrl, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
        signal: request.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiServiceError({
          code: 'ABORTED',
          publicMessage: 'Request was cancelled before completion.',
          statusCode: 499,
          retryable: false,
          provider: this.id,
          cause: err,
        });
      }
      throw new AiServiceError({
        code: 'UPSTREAM_ERROR',
        publicMessage: 'Unable to reach FreeLLMAPI provider endpoint.',
        statusCode: 502,
        retryable: true,
        provider: this.id,
        cause: err,
      });
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw this.mapHttpError(res.status, bodyText);
    }

    const data = (await res.json()) as {
      model?: string;
      choices?: {
        message?: {
          content?: string | null;
          tool_calls?: {
            id?: string;
            function?: { name?: string; arguments?: string };
          }[];
        };
      }[];
    };

    const choice = data.choices?.[0]?.message;
    const toolCalls: AiToolCall[] = (choice?.tool_calls || [])
      .filter((tc) => Boolean(tc.function?.name))
      .map((tc, idx) => {
        let parsedArgs: Record<string, unknown> = {};
        try {
          const raw = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            parsedArgs = raw as Record<string, unknown>;
          }
        } catch {
          parsedArgs = {};
        }
        return {
          id: tc.id || `flm_call_${Date.now()}_${idx}`,
          name: tc.function!.name!,
          args: parsedArgs,
        };
      });

    return {
      text: (choice?.content || '').trim(),
      model: data.model || model,
      provider: this.id,
      toolCalls,
    };
  }

  async *generateStream(
    request: AiGenerateRequest,
  ): AsyncGenerator<string, { model: string }, void> {
    this.assertConfigured();
    const model = (request.model || this.defaultModel).trim();
    const payload = {
      model,
      messages: buildOpenAiCompatMessages(request),
      stream: true,
    };

    let res: Response;
    try {
      res = await this.fetchImpl(this.endpointUrl, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
        signal: request.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiServiceError({
          code: 'ABORTED',
          publicMessage: 'Response stream was cancelled.',
          statusCode: 499,
          retryable: false,
          provider: this.id,
          cause: err,
        });
      }
      throw new AiServiceError({
        code: 'UPSTREAM_ERROR',
        publicMessage: 'Unable to reach FreeLLMAPI provider endpoint.',
        statusCode: 502,
        retryable: true,
        provider: this.id,
        cause: err,
      });
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw this.mapHttpError(res.status, bodyText);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      // Graceful non-SSE JSON fallback if the configured gateway returns a full completion
      const data = (await res.json()) as {
        model?: string;
        choices?: { message?: { content?: string } }[];
      };
      const fullText = data.choices?.[0]?.message?.content || '';
      if (fullText) yield fullText;
      return { model: data.model || model };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let resolvedModel = model;

    try {
      while (true) {
        if (request.signal?.aborted) {
          await reader.cancel();
          throw new AiServiceError({
            code: 'ABORTED',
            publicMessage: 'Response stream was cancelled.',
            statusCode: 499,
            retryable: false,
            provider: this.id,
          });
        }

        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr || payloadStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(payloadStr) as {
              model?: string;
              choices?: { delta?: { content?: string } }[];
            };
            if (parsed.model) resolvedModel = parsed.model;
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) yield delta;
          } catch {
            // Skip partial/non-JSON SSE frames
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return { model: resolvedModel };
  }
}
