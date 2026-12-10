export type AiProviderId = 'agnes' | 'gemini' | 'freellmapi';

export type AiErrorCode =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'INVALID_REQUEST'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'UPSTREAM_ERROR';

export class AiServiceError extends Error {
  readonly code: AiErrorCode;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly provider?: AiProviderId;

  constructor(params: {
    code: AiErrorCode;
    publicMessage: string;
    statusCode: number;
    retryable?: boolean;
    provider?: AiProviderId;
    cause?: unknown;
  }) {
    super(params.publicMessage);
    this.name = 'AiServiceError';
    this.code = params.code;
    this.statusCode = params.statusCode;
    this.retryable = Boolean(params.retryable);
    this.provider = params.provider;
    if (params.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = params.cause;
    }
  }
}

export interface AiChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiInlineImage {
  mimeType: string;
  dataBase64: string;
}

export interface AiJsonSchemaProperty {
  type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';
  description?: string;
  enum?: string[];
  items?: AiJsonSchemaProperty;
  properties?: Record<string, AiJsonSchemaProperty>;
  required?: string[];
}

export interface AiJsonSchema {
  type: 'OBJECT';
  properties: Record<string, AiJsonSchemaProperty>;
  required?: string[];
}

export interface AiToolDeclaration {
  name: string;
  description: string;
  parameters: AiJsonSchema;
}

export interface AiToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AiToolResultTurn {
  callId: string;
  name: string;
  response: Record<string, unknown>;
}

export interface AiGenerateRequest {
  systemInstruction: string;
  messages: AiChatTurn[];
  model?: string;
  inlineImage?: AiInlineImage;
  jsonSchema?: AiJsonSchema;
  tools?: AiToolDeclaration[];
  /**
   * Optional prior tool call/result exchange for multi-step tool loops.
   */
  toolExchange?: {
    assistantToolCalls: AiToolCall[];
    rawAssistantContent?: unknown;
    toolResults: AiToolResultTurn[];
  }[];
  signal?: AbortSignal;
}

export interface AiGenerateResponse {
  text: string;
  model: string;
  provider: AiProviderId;
  toolCalls: AiToolCall[];
  rawAssistantContent?: unknown;
}

export type AiStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; toolName: string; summary: string }
  | {
      type: 'done';
      fullText: string;
      model: string;
      provider: AiProviderId;
      timestamp: string;
      toolsUsed: string[];
    };

export interface AiProviderStatus {
  id: AiProviderId;
  configured: boolean;
  defaultModel: string | null;
  supportsStreaming: boolean;
  supportsTools: boolean;
  supportsVision: boolean;
}

export interface AiProvider {
  readonly id: AiProviderId;
  isConfigured(): boolean;
  getDefaultModel(): string;
  getStatus(): AiProviderStatus;
  supportsVision(): boolean;
  supportsTools(): boolean;
  generate(request: AiGenerateRequest): Promise<AiGenerateResponse>;
  generateStream(request: AiGenerateRequest): AsyncGenerator<string, { model: string }, void>;
}

/**
 * Strips potential API keys, bearer tokens, URLs with credentials, and raw transport noise
 * before returning an error message to clients.
 */
export function sanitizeAiErrorMessage(raw: unknown, fallback = 'Agnes AI is temporarily unavailable. Please try again.'): string {
  const msg = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '';
  if (!msg.trim()) return fallback;

  const redacted = msg
    .replace(/AIza[0-9A-Za-z_\-]{10,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z_\-]{10,}/g, '[REDACTED_KEY]')
    .replace(/agnes[_-][0-9A-Za-z_\-]{10,}/gi, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/api[_-]?key\s*[:=]\s*\S+/gi, 'api_key=[REDACTED]')
    .replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@[^\s]+/gi, '[REDACTED_URL]')
    .trim();

  if (redacted.length > 260) {
    return `${redacted.slice(0, 257)}...`;
  }
  return redacted || fallback;
}
