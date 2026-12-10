import assert from 'node:assert/strict';
import { AiGateway } from '../src/services/ai/aiGateway.ts';
import {
  AgnesApiProvider,
  DEFAULT_AGNES_API_BASE_URL,
  DEFAULT_AGNES_MODEL,
  validateAgnesApiBaseUrl,
} from '../src/services/ai/agnesApiProvider.ts';
import {
  AiServiceError,
  sanitizeAiErrorMessage,
  type AiGenerateRequest,
  type AiGenerateResponse,
  type AiProvider,
  type AiProviderId,
} from '../src/services/ai/types.ts';
import { executeAgnesReadOnlyTool } from '../src/services/agnesTools.ts';
import {
  askAgnesAssistant,
  getAgnesProviderStatus,
  runAgnesModeration,
  setAgnesGatewayForTest,
  streamAgnesAssistant,
} from '../src/services/agnesService.ts';

function createMockProvider(params: {
  id: AiProviderId;
  configured?: boolean;
  defaultModel?: string;
  onGenerate?: (req: AiGenerateRequest, callCount: number) => Promise<AiGenerateResponse>;
  onStream?: (req: AiGenerateRequest) => AsyncGenerator<string, { model: string }, void>;
}): AiProvider & { calls: AiGenerateRequest[] } {
  const calls: AiGenerateRequest[] = [];
  let count = 0;
  const configured = params.configured ?? true;
  const defaultModel = params.defaultModel || DEFAULT_AGNES_MODEL;

  return {
    id: params.id,
    calls,
    isConfigured: () => configured,
    getDefaultModel: () => defaultModel,
    supportsVision: () => true,
    supportsTools: () => true,
    getStatus: () => ({
      id: params.id,
      configured,
      defaultModel: configured ? defaultModel : null,
      supportsStreaming: true,
      supportsTools: true,
      supportsVision: true,
    }),
    async generate(req: AiGenerateRequest): Promise<AiGenerateResponse> {
      calls.push(req);
      count += 1;
      if (params.onGenerate) {
        return params.onGenerate(req, count);
      }
      return {
        text: `Reply from ${params.id}`,
        model: req.model || defaultModel,
        provider: params.id,
        toolCalls: [],
      };
    },
    async *generateStream(req: AiGenerateRequest) {
      calls.push(req);
      if (params.onStream) {
        return yield* params.onStream(req);
      }
      yield 'Hello ';
      yield `from ${params.id}`;
      return { model: req.model || defaultModel };
    },
  };
}

async function run() {
  console.log('Running Agnes AI official API integration & orchestration test suite...\n');

  // 1. Default gateway uses official Agnes AI provider (never Gemini or FreeLLMAPI)
  const defaultStatus = getAgnesProviderStatus();
  assert.equal(defaultStatus.primaryProvider, 'agnes');
  assert.deepEqual(
    defaultStatus.providers.map((p) => p.id),
    ['agnes'],
  );
  console.log('✓ Test 1: Default Agnes gateway routes exclusively through official Agnes AI provider');

  // 2. Secret & error sanitization
  const dirtyError =
    'Upstream failed with agnes_live_1234567890abcdef and Bearer eyJhbGciOi.payload.sig and sk-secret99999999999';
  const clean = sanitizeAiErrorMessage(dirtyError);
  assert.equal(clean.includes('agnes_live_'), false, 'Agnes API key must be redacted');
  assert.equal(clean.includes('eyJhbGciOi'), false, 'Bearer token must be redacted');
  assert.equal(clean.includes('sk-secret'), false, 'OpenAI-style key must be redacted');
  console.log('✓ Test 2: Error sanitization strips Agnes API keys and Bearer tokens');

  // 3. AgnesApiProvider refuses missing AGNES_API_KEY and blocks unsafe endpoints
  const unconfiguredAgnes = new AgnesApiProvider({
    apiKey: '',
  });
  assert.equal(unconfiguredAgnes.isConfigured(), false);
  assert.equal(unconfiguredAgnes.getDefaultModel(), DEFAULT_AGNES_MODEL);
  assert.equal(
    unconfiguredAgnes.getEndpointUrl(),
    `${DEFAULT_AGNES_API_BASE_URL}/chat/completions`,
  );
  await assert.rejects(
    () =>
      unconfiguredAgnes.generate({
        systemInstruction: 'sys',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    (err: unknown) => err instanceof AiServiceError && err.code === 'PROVIDER_NOT_CONFIGURED',
  );
  assert.equal(validateAgnesApiBaseUrl('http://apihub.agnes-ai.com/v1').valid, false);
  assert.equal(validateAgnesApiBaseUrl('https://127.0.0.1/v1').valid, false);
  assert.equal(validateAgnesApiBaseUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateAgnesApiBaseUrl('https://10.0.0.5/v1').valid, false);
  assert.equal(validateAgnesApiBaseUrl('https://apihub.agnes-ai.com/v1').valid, true);
  console.log('✓ Test 3: AgnesApiProvider rejects missing AGNES_API_KEY and blocks non-HTTPS/private endpoints');

  // 4. AgnesApiProvider sends OpenAI-compatible POST /chat/completions with Bearer auth, tools, JSON & SSE streaming
  const capturedRequests: { url: string; authHeader: string; body: Record<string, unknown> }[] = [];
  const configuredAgnes = new AgnesApiProvider({
    apiKey: 'agnes_test_sentinel_key',
    baseUrl: DEFAULT_AGNES_API_BASE_URL,
    defaultModel: DEFAULT_AGNES_MODEL,
    fetchImpl: (async (url, init) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      capturedRequests.push({
        url: String(url),
        authHeader: headers.Authorization || '',
        body,
      });

      if (body.stream) {
        const encoder = new TextEncoder();
        const ssePayload =
          'data: {"model":"agnes-2.5-flash","choices":[{"delta":{"content":"Namaste "}}]}\n\n' +
          'data: {"model":"agnes-2.5-flash","choices":[{"delta":{"content":"from Agnes AI."}}]}\n\n' +
          'data: [DONE]\n\n';
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(ssePayload));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(
        JSON.stringify({
          model: 'agnes-2.5-flash',
          choices: [
            {
              message: {
                content: 'Agnes official API response ok',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  assert.equal(configuredAgnes.isConfigured(), true);
  const agnesRes = await configuredAgnes.generate({
    systemInstruction: 'You are Agnes.',
    messages: [{ role: 'user', content: 'Check my shifts' }],
  });
  assert.equal(agnesRes.text, 'Agnes official API response ok');
  assert.equal(agnesRes.provider, 'agnes');
  assert.equal(agnesRes.model, 'agnes-2.5-flash');
  assert.equal(capturedRequests[0].url, 'https://apihub.agnes-ai.com/v1/chat/completions');
  assert.equal(capturedRequests[0].authHeader, 'Bearer agnes_test_sentinel_key');
  assert.equal(capturedRequests[0].body.model, 'agnes-2.5-flash');

  const streamChunks: string[] = [];
  for await (const chunk of configuredAgnes.generateStream({
    systemInstruction: 'You are Agnes.',
    messages: [{ role: 'user', content: 'Stream status' }],
  })) {
    streamChunks.push(chunk);
  }
  assert.equal(streamChunks.join(''), 'Namaste from Agnes AI.');
  console.log('✓ Test 4: AgnesApiProvider executes OpenAI-compatible Bearer auth, JSON, and SSE streaming cleanly');

  // 5. AgnesApiProvider handles 401 cleanly without leaking credentials and falls back when stream returns JSON
  const authRejectedAgnes = new AgnesApiProvider({
    apiKey: 'agnes_invalid_secret_token_999',
    fetchImpl: (async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch,
  });
  await assert.rejects(
    () =>
      authRejectedAgnes.generate({
        systemInstruction: 'sys',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    (err: unknown) =>
      err instanceof AiServiceError &&
      err.code === 'UPSTREAM_ERROR' &&
      !err.message.includes('agnes_invalid_secret_token_999'),
  );

  const jsonFallbackStreamAgnes = new AgnesApiProvider({
    apiKey: 'agnes_test_key',
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          model: 'agnes-2.5-flash',
          choices: [{ message: { content: 'Non-SSE JSON fallback reply' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch,
  });
  const fallbackChunks: string[] = [];
  for await (const chunk of jsonFallbackStreamAgnes.generateStream({
    systemInstruction: 'sys',
    messages: [{ role: 'user', content: 'hi' }],
  })) {
    fallbackChunks.push(chunk);
  }
  assert.equal(fallbackChunks.join(''), 'Non-SSE JSON fallback reply');
  console.log('✓ Test 5: AgnesApiProvider sanitizes 401 auth errors and supports JSON stream fallback');

  // 6. AiGateway retries retryable 429 cleanly
  let retryAttempts = 0;
  const flakyAgnes = createMockProvider({
    id: 'agnes',
    onGenerate: async () => {
      retryAttempts += 1;
      if (retryAttempts === 1) {
        throw new AiServiceError({
          code: 'RATE_LIMITED',
          publicMessage: 'Rate limited',
          statusCode: 429,
          retryable: true,
          provider: 'agnes',
        });
      }
      return {
        text: 'Recovered on retry',
        model: DEFAULT_AGNES_MODEL,
        provider: 'agnes',
        toolCalls: [],
      };
    },
  });
  const retryGateway = new AiGateway({
    providers: [flakyAgnes],
    primaryProvider: 'agnes',
    maxRetriesPerTarget: 1,
    retryBaseDelayMs: 10,
  });
  const recovered = await retryGateway.generate({
    systemInstruction: 'sys',
    messages: [{ role: 'user', content: 'status?' }],
  });
  assert.equal(retryAttempts, 2);
  assert.equal(recovered.provider, 'agnes');
  assert.equal(recovered.text, 'Recovered on retry');
  console.log('✓ Test 6: AiGateway retries transient 429 responses cleanly');

  // 7. AiGateway caller abort handling & per-user sliding window rate limiting
  const slowProvider = createMockProvider({
    id: 'agnes',
    onGenerate: async (req) =>
      new Promise((_resolve, reject) => {
        req.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  const timeoutGateway = new AiGateway({
    providers: [slowProvider],
    primaryProvider: 'agnes',
    timeoutMs: 2_000,
    maxRetriesPerTarget: 0,
    rateLimitMaxRequests: 2,
    rateLimitWindowMs: 60_000,
  });
  const callerAbort = new AbortController();
  setTimeout(() => callerAbort.abort(), 30);
  await assert.rejects(
    () =>
      timeoutGateway.generate({
        systemInstruction: 'sys',
        messages: [{ role: 'user', content: 'cancel me' }],
        signal: callerAbort.signal,
      }),
    (err: unknown) => err instanceof AiServiceError && err.code === 'ABORTED',
  );
  assert.equal(timeoutGateway.checkUserRateLimit('uid-1').ok, true);
  assert.equal(timeoutGateway.checkUserRateLimit('uid-1').ok, true);
  assert.equal(timeoutGateway.checkUserRateLimit('uid-1').ok, false);
  assert.equal(timeoutGateway.checkUserRateLimit('uid-2').ok, true);
  console.log('✓ Test 7: AiGateway propagates AbortSignal cancellation and isolates per-user rate limits');

  // 8. Controlled read-only Agnes tools
  const consistency = executeAgnesReadOnlyTool(
    'analyze_wage_and_attendance_consistency',
    { includeRecommendations: true },
    {
      uid: 'worker-42',
      role: 'worker',
      userName: 'Asha',
      contextSummary: {
        openDisputesCount: 1,
        unverifiedShiftsCount: 2,
        pendingWagesInr: 1600,
      },
    },
  );
  assert.equal(consistency.data.findingsCount, 3);
  assert.equal(consistency.data.requiresHumanReviewForChanges, true);

  const guide = executeAgnesReadOnlyTool(
    'get_workflow_guide',
    { workflow: 'attendance_otp' },
    { uid: 'worker-42', role: 'worker', userName: 'Asha', contextSummary: {} },
  );
  assert.equal(Array.isArray(guide.data.steps), true);

  const unknownTool = executeAgnesReadOnlyTool(
    'delete_all_users',
    {},
    { uid: 'worker-42', role: 'worker', userName: 'Asha', contextSummary: {} },
  );
  assert.equal(typeof unknownTool.data.error, 'string');
  console.log('✓ Test 8: Controlled read-only Agnes tools validate inputs and reject unknown tools');

  // 9. Multi-turn context retention + tool loop + streaming + moderation guardrails via AgnesService
  const toolLoopProvider = createMockProvider({
    id: 'agnes',
    onGenerate: async (req) => {
      if (!req.toolExchange || req.toolExchange.length === 0) {
        return {
          text: '',
          model: DEFAULT_AGNES_MODEL,
          provider: 'agnes',
          toolCalls: [
            {
              id: 'tc_1',
              name: 'analyze_wage_and_attendance_consistency',
              args: { includeRecommendations: true },
            },
          ],
        };
      }
      assert.equal(req.toolExchange.length, 1, 'Tool exchange should be forwarded on round 2');
      assert.equal(req.messages.length, 3, 'Prior user + assistant + current user turns retained');
      return {
        text: 'Asha, I checked your summary: you have 2 shifts awaiting OTP lock and ₹1,600 pending.',
        model: DEFAULT_AGNES_MODEL,
        provider: 'agnes',
        toolCalls: [],
      };
    },
    onStream: async function* (req) {
      assert.equal((req.toolExchange || []).length, 1, 'Stream synthesis receives tool results');
      yield 'Checked your summary: ';
      yield '2 shifts await SMS OTP confirmation.';
      return { model: DEFAULT_AGNES_MODEL };
    },
  });

  setAgnesGatewayForTest(
    new AiGateway({
      providers: [toolLoopProvider],
      primaryProvider: 'agnes',
    }),
  );

  try {
    const assistRes = await askAgnesAssistant({
      uid: 'worker-42',
      role: 'worker',
      userName: 'Asha',
      message: 'Check my pending wages and shifts',
      history: [
        { sender: 'agnes', text: 'Welcome!' },
        { sender: 'user', text: 'Hi Agnes' },
        { sender: 'agnes', text: 'Hi Asha! How can I help today?' },
        { sender: 'user', text: 'Check my pending wages and shifts' },
      ],
      contextSummary: { unverifiedShiftsCount: 2, pendingWagesInr: 1600 },
    });
    assert.equal(assistRes.provider, 'agnes');
    assert.deepEqual(assistRes.toolsUsed, ['analyze_wage_and_attendance_consistency']);
    assert.equal(assistRes.reply.includes('₹1,600'), true);

    const streamEvents: string[] = [];
    for await (const ev of streamAgnesAssistant({
      uid: 'worker-42',
      role: 'worker',
      userName: 'Asha',
      message: 'Check my pending wages',
      history: [],
      contextSummary: { unverifiedShiftsCount: 2, pendingWagesInr: 1600 },
    })) {
      streamEvents.push(ev.type);
    }
    assert.equal(streamEvents.includes('delta'), true);
    assert.equal(streamEvents[streamEvents.length - 1], 'done');

    const modMockProvider = createMockProvider({
      id: 'agnes',
      onGenerate: async () => ({
        text: JSON.stringify({
          riskLevel: 'Low',
          category: 'Wage Discrepancy',
          summary: 'Minor wage gap detected in payment record.',
          contradictions: ['Expected 800 INR, paid 600 INR'],
          recommendedAction: 'Verify shift OTP and reconcile.',
          requiresHumanReview: false,
        }),
        model: DEFAULT_AGNES_MODEL,
        provider: 'agnes',
        toolCalls: [],
      }),
    });
    setAgnesGatewayForTest(
      new AiGateway({ providers: [modMockProvider], primaryProvider: 'agnes' }),
    );
    const modRes = await runAgnesModeration({
      scope: 'Wage Check',
      role: 'builder',
      records: { sample: true },
    });
    assert.equal(
      modRes.requiresHumanReview,
      true,
      'Hard server guardrail must enforce requiresHumanReview on wage/payment findings',
    );
  } finally {
    setAgnesGatewayForTest(null);
  }
  console.log('✓ Test 9: Multi-turn context, tool execution loop, SSE streaming, and moderation guardrails verified');

  console.log('\nAll 9 Agnes AI official API integration tests PASSED.');
}

run().catch((err) => {
  console.error('Agnes AI orchestration test suite failed:', err);
  process.exit(1);
});
