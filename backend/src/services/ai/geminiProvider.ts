import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
  type Schema,
} from '@google/genai';
import {
  AiServiceError,
  sanitizeAiErrorMessage,
  type AiGenerateRequest,
  type AiGenerateResponse,
  type AiJsonSchema,
  type AiJsonSchemaProperty,
  type AiProvider,
  type AiProviderStatus,
  type AiToolCall,
  type AiToolDeclaration,
} from './types.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export function resolveSafeGeminiModel(candidate?: string): string {
  const trimmed = (candidate || '').trim();
  if (!trimmed || DEPRECATED_GEMINI_MODELS.has(trimmed.toLowerCase())) {
    return DEFAULT_GEMINI_MODEL;
  }
  return trimmed;
}

function mapSchemaType(type: AiJsonSchemaProperty['type']): Type {
  switch (type) {
    case 'STRING':
      return Type.STRING;
    case 'NUMBER':
      return Type.NUMBER;
    case 'INTEGER':
      return Type.INTEGER;
    case 'BOOLEAN':
      return Type.BOOLEAN;
    case 'ARRAY':
      return Type.ARRAY;
    case 'OBJECT':
      return Type.OBJECT;
  }
}

function toGeminiSchema(prop: AiJsonSchemaProperty): Schema {
  const schema: Schema = {
    type: mapSchemaType(prop.type),
    description: prop.description,
  };
  if (prop.enum && prop.enum.length > 0) {
    schema.enum = prop.enum;
  }
  if (prop.items) {
    schema.items = toGeminiSchema(prop.items);
  }
  if (prop.properties) {
    const mappedProps: Record<string, Schema> = {};
    for (const [key, val] of Object.entries(prop.properties)) {
      mappedProps[key] = toGeminiSchema(val);
    }
    schema.properties = mappedProps;
  }
  if (prop.required && prop.required.length > 0) {
    schema.required = prop.required;
  }
  return schema;
}

function toGeminiFunctionDeclarations(tools: AiToolDeclaration[]): FunctionDeclaration[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: toGeminiSchema(tool.parameters as AiJsonSchema),
  }));
}

function buildGeminiContents(request: AiGenerateRequest): Content[] {
  const contents: Content[] = [];

  for (let i = 0; i < request.messages.length; i += 1) {
    const turn = request.messages[i];
    const parts: Part[] = [];

    const isLastMessage = i === request.messages.length - 1;
    if (isLastMessage && turn.role === 'user' && request.inlineImage) {
      parts.push({
        inlineData: {
          mimeType: request.inlineImage.mimeType,
          data: request.inlineImage.dataBase64,
        },
      });
    }
    parts.push({ text: turn.content });

    contents.push({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts,
    });
  }

  if (request.toolExchange && request.toolExchange.length > 0) {
    for (const exchange of request.toolExchange) {
      if (exchange.rawAssistantContent && typeof exchange.rawAssistantContent === 'object') {
        contents.push(exchange.rawAssistantContent as Content);
      } else {
        contents.push({
          role: 'model',
          parts: exchange.assistantToolCalls.map((call) => ({
            functionCall: {
              id: call.id,
              name: call.name,
              args: call.args,
            },
          })),
        });
      }

      contents.push({
        role: 'user',
        parts: exchange.toolResults.map((res) => ({
          functionResponse: {
            id: res.callId,
            name: res.name,
            response: res.response,
          },
        })),
      });
    }
  }

  return contents;
}

function mapGeminiError(err: unknown): AiServiceError {
  if (err instanceof AiServiceError) return err;
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const statusMatch = rawMessage.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 502;

  if (err instanceof Error && err.name === 'AbortError') {
    return new AiServiceError({
      code: 'ABORTED',
      publicMessage: 'Request was cancelled before completion.',
      statusCode: 499,
      retryable: false,
      provider: 'gemini',
      cause: err,
    });
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return new AiServiceError({
      code: 'RATE_LIMITED',
      publicMessage: 'Agnes AI is currently rate-limited by the model provider. Please retry shortly.',
      statusCode: 429,
      retryable: true,
      provider: 'gemini',
      cause: err,
    });
  }

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMessage)) {
    return new AiServiceError({
      code: 'PROVIDER_NOT_CONFIGURED',
      publicMessage: 'Agnes AI provider credentials are invalid or missing server-side permissions.',
      statusCode: 503,
      retryable: false,
      provider: 'gemini',
      cause: err,
    });
  }

  if (status >= 500 || /UNAVAILABLE|DEADLINE_EXCEEDED|timeout|ECONNRESET|fetch failed/i.test(rawMessage)) {
    return new AiServiceError({
      code: status === 504 || /DEADLINE_EXCEEDED|timeout/i.test(rawMessage) ? 'TIMEOUT' : 'UPSTREAM_ERROR',
      publicMessage: 'Agnes AI experienced a temporary upstream delay. Please try again.',
      statusCode: status === 504 ? 504 : 502,
      retryable: true,
      provider: 'gemini',
      cause: err,
    });
  }

  return new AiServiceError({
    code: 'UPSTREAM_ERROR',
    publicMessage: sanitizeAiErrorMessage(
      rawMessage,
      'Agnes AI could not complete the request right now.',
    ),
    statusCode: 502,
    retryable: false,
    provider: 'gemini',
    cause: err,
  });
}

export interface GeminiProviderOptions {
  apiKey: string;
  defaultModel?: string;
  clientFactory?: (apiKey: string) => GoogleGenAI;
}

export class GeminiAiProvider implements AiProvider {
  readonly id = 'gemini' as const;
  private readonly apiKey: string;
  private readonly defaultModel: string;
  private readonly clientFactory: (apiKey: string) => GoogleGenAI;
  private client: GoogleGenAI | null = null;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = (options.apiKey || '').trim();
    this.defaultModel = resolveSafeGeminiModel(options.defaultModel);
    this.clientFactory =
      options.clientFactory ||
      ((apiKey) =>
        new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        }));
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  getDefaultModel(): string {
    return this.defaultModel;
  }

  supportsVision(): boolean {
    return true;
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
      supportsVision: true,
    };
  }

  private getClient(): GoogleGenAI {
    if (!this.isConfigured()) {
      throw new AiServiceError({
        code: 'PROVIDER_NOT_CONFIGURED',
        publicMessage: 'GEMINI_API_KEY is not configured on the server.',
        statusCode: 503,
        retryable: false,
        provider: this.id,
      });
    }
    if (!this.client) {
      this.client = this.clientFactory(this.apiKey);
    }
    return this.client;
  }

  async generate(request: AiGenerateRequest): Promise<AiGenerateResponse> {
    if (request.signal?.aborted) {
      throw new AiServiceError({
        code: 'ABORTED',
        publicMessage: 'Request was cancelled before model execution.',
        statusCode: 499,
        retryable: false,
        provider: this.id,
      });
    }

    const ai = this.getClient();
    const model = resolveSafeGeminiModel(request.model || this.defaultModel);
    const contents = buildGeminiContents(request);

    const config: Record<string, unknown> = {
      systemInstruction: request.systemInstruction,
      abortSignal: request.signal,
    };

    if (request.jsonSchema) {
      config.responseMimeType = 'application/json';
      config.responseSchema = toGeminiSchema(request.jsonSchema);
    }

    if (request.tools && request.tools.length > 0 && !request.jsonSchema) {
      config.tools = [{ functionDeclarations: toGeminiFunctionDeclarations(request.tools) }];
    }

    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });

      const rawToolCalls = response.functionCalls || [];
      const toolCalls: AiToolCall[] = rawToolCalls
        .filter((fc): fc is NonNullable<typeof fc> & { name: string } => Boolean(fc && fc.name))
        .map((fc, idx) => ({
          id: fc.id || `call_${Date.now()}_${idx}`,
          name: fc.name,
          args:
            fc.args && typeof fc.args === 'object'
              ? (fc.args as Record<string, unknown>)
              : {},
        }));

      const rawAssistantContent = response.candidates?.[0]?.content;

      return {
        text: (response.text || '').trim(),
        model,
        provider: this.id,
        toolCalls,
        rawAssistantContent,
      };
    } catch (err) {
      throw mapGeminiError(err);
    }
  }

  async *generateStream(
    request: AiGenerateRequest,
  ): AsyncGenerator<string, { model: string }, void> {
    if (request.signal?.aborted) {
      throw new AiServiceError({
        code: 'ABORTED',
        publicMessage: 'Request was cancelled before streaming started.',
        statusCode: 499,
        retryable: false,
        provider: this.id,
      });
    }

    const ai = this.getClient();
    const model = resolveSafeGeminiModel(request.model || this.defaultModel);
    const contents = buildGeminiContents(request);

    const config: Record<string, unknown> = {
      systemInstruction: request.systemInstruction,
      abortSignal: request.signal,
    };

    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config,
      });

      for await (const chunk of stream) {
        if (request.signal?.aborted) {
          throw new AiServiceError({
            code: 'ABORTED',
            publicMessage: 'Response stream was cancelled.',
            statusCode: 499,
            retryable: false,
            provider: this.id,
          });
        }
        const delta = chunk.text || '';
        if (delta) {
          yield delta;
        }
      }

      return { model };
    } catch (err) {
      throw mapGeminiError(err);
    }
  }
}
