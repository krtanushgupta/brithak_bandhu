import { GoogleGenAI, Type } from '@google/genai';
import { envConfig } from '../config/env.ts';

const AGNES_MODEL = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI | null {
  if (!envConfig.geminiApiKey) return null;
  return new GoogleGenAI({
    apiKey: envConfig.geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface AgnesAssistInput {
  role: 'builder' | 'contractor' | 'worker';
  userName: string;
  message: string;
  history: { sender: 'user' | 'agnes'; text: string }[];
  contextSummary: Record<string, unknown>;
}

export async function askAgnesAssistant(input: AgnesAssistInput) {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const roleGuidance =
    input.role === 'worker'
      ? 'Speak in very simple, warm, clear everyday language suitable for a worker on a mobile screen. Keep answers short, reassuring, and easy to act on.'
      : input.role === 'contractor'
        ? 'Speak clearly and operationally for a construction contractor managing daily crews, attendance OTPs, work proofs, and Razorpay wage payments.'
        : 'Speak concisely and analytically for a construction builder/project owner auditing sites, contractor compliance, attendance discrepancies, and payment trails.';

  const systemInstruction = `You are Agnes, the Hybrid Moderator and Mediator for Bhritak Bandhu — a transparent construction workforce and wage accountability platform connecting Builders, Contractors, and Workers.

Core rules you MUST obey:
1. ${roleGuidance}
2. Remain strictly neutral between Builders, Contractors, and Workers.
3. NEVER fabricate evidence, transaction IDs, or claim a payment has succeeded unless the provided verified context explicitly shows status "Successful" with a verified payment reference.
4. For consequential actions (account suspension, disputed wages, payment restrictions, rejecting identity verification), ALWAYS clarify that human review is required.
5. Only reference the authorized context provided for this authenticated user (${input.userName}, role: ${input.role}). Keep responses concise (3-6 sentences or short plain bullet points).`;

  const conversationLines = input.history
    .slice(-8)
    .map((m) => `${m.sender === 'user' ? input.userName : 'Agnes'}: ${m.text}`)
    .join('\n');

  const prompt = `Authorized User Context (JSON):
${JSON.stringify(input.contextSummary)}

Recent Conversation:
${conversationLines || '(New conversation)'}

Current Question from ${input.userName} (${input.role}):
${input.message}`;

  const response = await ai.models.generateContent({
    model: AGNES_MODEL,
    contents: prompt,
    config: {
      systemInstruction,
    },
  });

  return {
    reply: response.text?.trim() || 'I could not generate a response right now. Please try again.',
    model: AGNES_MODEL,
    timestamp: new Date().toISOString(),
  };
}

export interface AgnesModerationInput {
  scope: string;
  role: 'builder' | 'contractor' | 'worker';
  records: Record<string, unknown>;
}

export async function runAgnesModeration(input: AgnesModerationInput) {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const response = await ai.models.generateContent({
    model: AGNES_MODEL,
    contents: `Analyze the following authorized Bhritak Bandhu site records for scope "${input.scope}" (requested by ${input.role}).
Identify suspicious attendance patterns, conflicting work records, wage discrepancies, repeated payment failures, or potential exploitation.
Never invent facts not present in the records.

Records:
${JSON.stringify(input.records)}`,
    config: {
      systemInstruction:
        'You are Agnes, Hybrid Background Moderator for Bhritak Bandhu. Be strictly factual, neutral, and conservative. Any wage dispute, serious allegation, payment restriction, or identity rejection MUST set requiresHumanReview to true.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          riskLevel: {
            type: Type.STRING,
            description: 'One of Low, Medium, High, Critical',
          },
          category: {
            type: Type.STRING,
            description: 'Short category such as Attendance Anomaly, Wage Discrepancy, Payment Failure, Nominal',
          },
          summary: {
            type: Type.STRING,
            description: 'Clear 2-3 sentence factual explanation.',
          },
          contradictions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Specific contradictions or discrepancies detected in records.',
          },
          recommendedAction: {
            type: Type.STRING,
            description: 'Concrete next step for the parties or human reviewer.',
          },
          requiresHumanReview: {
            type: Type.BOOLEAN,
            description: 'True if consequential or unresolved.',
          },
        },
        required: [
          'riskLevel',
          'category',
          'summary',
          'contradictions',
          'recommendedAction',
          'requiresHumanReview',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    riskLevel?: string;
    category?: string;
    summary?: string;
    contradictions?: string[];
    recommendedAction?: string;
    requiresHumanReview?: boolean;
  };

  const normalizedRisk = ['Low', 'Medium', 'High', 'Critical'].includes(parsed.riskLevel || '')
    ? (parsed.riskLevel as 'Low' | 'Medium' | 'High' | 'Critical')
    : 'Medium';

  // Hard server-side moderation guardrail: High/Critical or wage/verification issues ALWAYS require human review
  const forceHumanReview =
    normalizedRisk === 'High' ||
    normalizedRisk === 'Critical' ||
    /wage|payment|exploit|suspend|verif|dispute/i.test(
      `${parsed.category || ''} ${parsed.summary || ''}`,
    );

  return {
    riskLevel: normalizedRisk,
    category: parsed.category || 'Site Compliance Audit',
    summary: parsed.summary || 'Records reviewed with no critical anomalies identified.',
    contradictions: Array.isArray(parsed.contradictions) ? parsed.contradictions.slice(0, 8) : [],
    recommendedAction:
      parsed.recommendedAction || 'Continue standard attendance and wage verification logging.',
    requiresHumanReview: Boolean(parsed.requiresHumanReview || forceHumanReview),
    auditedAt: new Date().toISOString(),
  };
}

export interface AgnesMediationInput {
  disputeTitle: string;
  disputeCategory: string;
  claimDescription: string;
  disputedAmountInr?: number;
  attendanceRecords: unknown[];
  workRecords: unknown[];
  paymentRecords: unknown[];
}

export async function runAgnesMediation(input: AgnesMediationInput) {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const response = await ai.models.generateContent({
    model: AGNES_MODEL,
    contents: `Mediate this Bhritak Bandhu dispute neutrally using ONLY the provided records.

Dispute:
- Title: ${input.disputeTitle}
- Category: ${input.disputeCategory}
- Claim: ${input.claimDescription}
- Disputed Amount (INR): ${input.disputedAmountInr ?? 0}

Authorized Evidence:
- Attendance Records: ${JSON.stringify(input.attendanceRecords)}
- Work Records: ${JSON.stringify(input.workRecords)}
- Payment Records: ${JSON.stringify(input.paymentRecords)}`,
    config: {
      systemInstruction:
        'You are Agnes, Hybrid Mediator for Bhritak Bandhu. Remain strictly impartial between Worker, Contractor, and Builder. Never claim a payment succeeded without a verified payment record. Disputed wages always require human confirmation before final enforcement.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          neutralSummary: { type: Type.STRING },
          identifiedContradictions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          requestedEvidence: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          recommendedResolution: { type: Type.STRING },
          escalateToHuman: { type: Type.BOOLEAN },
        },
        required: [
          'neutralSummary',
          'identifiedContradictions',
          'requestedEvidence',
          'recommendedResolution',
          'escalateToHuman',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    neutralSummary?: string;
    identifiedContradictions?: string[];
    requestedEvidence?: string[];
    recommendedResolution?: string;
    escalateToHuman?: boolean;
  };

  const hasWageImpact =
    (input.disputedAmountInr || 0) > 0 || /wage|pay/i.test(input.disputeCategory);

  return {
    neutralSummary: parsed.neutralSummary || 'Dispute claims and site logs have been summarized.',
    identifiedContradictions: Array.isArray(parsed.identifiedContradictions)
      ? parsed.identifiedContradictions.slice(0, 6)
      : [],
    requestedEvidence: Array.isArray(parsed.requestedEvidence)
      ? parsed.requestedEvidence.slice(0, 6)
      : [],
    recommendedResolution:
      parsed.recommendedResolution ||
      'Review verified attendance OTP records alongside payment gateway receipts.',
    escalateToHuman: Boolean(parsed.escalateToHuman || hasWageImpact),
    mediatedAt: new Date().toISOString(),
  };
}

export interface AgnesVisionInput {
  inspectionType: 'work_proof' | 'identity_document_assist';
  imageBase64: string;
  mimeType: string;
  claimNote: string;
}

export async function runAgnesVision(input: AgnesVisionInput) {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(input.mimeType)) {
    throw new Error('Unsupported image format. Please upload JPEG, PNG, or WebP.');
  }

  const cleanBase64 = input.imageBase64.replace(/^data:image\/[a-z]+;base64,/, '');
  if (cleanBase64.length > 6_000_000) {
    throw new Error('Image exceeds maximum upload limit (~4.5 MB).');
  }

  const promptText =
    input.inspectionType === 'identity_document_assist'
      ? `Examine this submitted verification image purely for visual quality, legibility, and obvious tampering/discrepancy cues. Note from submitter: "${input.claimNote}". Do NOT transcribe or repeat sensitive government ID numbers. Never claim authoritative identity verification — always recommend human/authorized provider review.`
      : `Examine this construction site work-proof photograph against the submitted claim: "${input.claimNote}". Describe visible construction progress, safety/site cues, and any inconsistencies or missing proof.`;

  const response = await ai.models.generateContent({
    model: AGNES_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: input.mimeType,
            data: cleanBase64,
          },
        },
        { text: promptText },
      ],
    },
    config: {
      systemInstruction:
        'You are Agnes Vision for Bhritak Bandhu. Provide objective, concise visual inspection notes. Never claim AI visual analysis constitutes authoritative legal identity verification, and never echo full ID numbers.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          observations: { type: Type.STRING },
          discrepancyFlags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          qualityAssessment: { type: Type.STRING },
          recommendedStatus: {
            type: Type.STRING,
            description: 'Must be Under Review or Pending',
          },
        },
        required: ['observations', 'discrepancyFlags', 'qualityAssessment', 'recommendedStatus'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    observations?: string;
    discrepancyFlags?: string[];
    qualityAssessment?: string;
    recommendedStatus?: string;
  };

  return {
    inspectionType: input.inspectionType,
    observations: parsed.observations || 'Visual evidence inspected.',
    discrepancyFlags: Array.isArray(parsed.discrepancyFlags)
      ? parsed.discrepancyFlags.slice(0, 6)
      : [],
    qualityAssessment: parsed.qualityAssessment || 'Standard visual clarity',
    recommendedStatus:
      parsed.recommendedStatus === 'Pending' ? ('Pending' as const) : ('Under Review' as const),
    requiresHumanReview: true,
    disclaimer:
      'Agnes Vision provides AI-assisted visual inspection only and does not constitute authoritative identity verification or legal proof.',
    inspectedAt: new Date().toISOString(),
  };
}
