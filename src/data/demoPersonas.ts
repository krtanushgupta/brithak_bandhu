import type { AccountRole, DemoPersonaId } from '../types';

export interface DemoPersonaProfile {
  id: DemoPersonaId;
  role: AccountRole;
  shortLabel: string;
  title: string;
  sampleName: string;
  organization: string;
  trade: string;
  dailyWageInr?: number;
  experienceYears?: number;
  skills?: string[];
  workProfileSummary?: string;
  profileMode: 'standard' | 'skilled' | 'profileless_dihadi';
  badgeText: string;
  summary: string;
  hoverExplanation: string;
  highlights: string[];
}

export const DEMO_PERSONAS: Record<DemoPersonaId, DemoPersonaProfile> = {
  builder: {
    id: 'builder',
    role: 'builder',
    shortLabel: 'Builder',
    title: 'Builder · Site Owner',
    sampleName: 'Rajeshwar Kulkarni',
    organization: 'Apex Infrastructure Group',
    trade: 'Project Management',
    profileMode: 'standard',
    badgeText: 'Site Owner & Wage-Lock Authority',
    summary:
      'Oversees construction projects, audits contractor crews, permanently locks verified shift wages, and reviews escalated disputes.',
    hoverExplanation:
      'Switch to the Builder command desk to inspect projects, permanently lock verified attendance wages, and review Agnes audit logs.',
    highlights: [
      'Creates construction sites with wage benchmarks',
      'Verifies and permanently locks shifts against tampering',
      'Reviews Agnes moderation alerts and escalated disputes',
    ],
  },
  contractor: {
    id: 'contractor',
    role: 'contractor',
    shortLabel: 'Contractor',
    title: 'Contractor · Crew Lead',
    sampleName: 'Vikram Deshmukh',
    organization: 'Deshmukh Civil Works LLP',
    trade: 'RCC & Structural Framing',
    profileMode: 'standard',
    badgeText: 'Crew Supervisor & OTP Issuer',
    summary:
      'Manages both skilled trades and daily-wage dihadi crews, marks shifts, dispatches 6-digit Attendance OTPs, and reconciles wage payouts.',
    hoverExplanation:
      'Switch to the Contractor desk to manage Skilled and Dihadi workers, dispatch single-use Attendance OTPs, and track wage settlements.',
    highlights: [
      'Onboards both Skilled and Profile-Less Dihadi workers',
      'Dispatches single-use 6-digit Attendance OTPs',
      'Submits work logs and initiates reconciled wage payouts',
    ],
  },
  skilled_worker: {
    id: 'skilled_worker',
    role: 'worker',
    shortLabel: 'Skilled',
    title: 'Skilled Worker · Verified Trade',
    sampleName: 'Ramesh Kumar Yadav',
    organization: 'Independent Skilled Worker',
    trade: 'Structural Steel & Bar Bending',
    dailyWageInr: 950,
    experienceYears: 7,
    skills: ['Rebar Tying', 'Stirrup Bending', 'Blueprint Reading', 'Column Alignment'],
    workProfileSummary:
      '7+ years structural steel & RCC bar-bending specialist across Bengaluru high-rise and metro pier sites.',
    profileMode: 'skilled',
    badgeText: 'Verified Trade · 7 yrs · ₹950/day',
    summary:
      'Registered skilled tradesperson with structured skills, 7 years experience, masked identity verification, GPS + OTP shift check-ins, and locked wage receipts.',
    hoverExplanation:
      'Switch to the Skilled Worker portal (light theme) to view structured trade skills, experience, OTP check-ins, masked ID verification, and wage receipts.',
    highlights: [
      'Structured trade profile with verified skills & 7 yrs experience',
      'Confirms shifts with GPS + 6-digit single-use Attendance OTP',
      'Protected by permanent wage-lock and neutral Agnes mediation',
    ],
  },
  dihadi_worker: {
    id: 'dihadi_worker',
    role: 'worker',
    shortLabel: 'Dihadi',
    title: 'Profile-Less Dihadi Worker',
    sampleName: 'Sunil Paswan',
    organization: 'Daily-Wage Dihadi (Zero-Profile Instant Entry)',
    trade: 'Daily-Wage Dihadi Helper (Zero-Profile)',
    dailyWageInr: 650,
    profileMode: 'profileless_dihadi',
    badgeText: 'Zero-Profile Dihadi · ₹650/day',
    summary:
      'Day-laborer mode built for workers without resumes, trade certificates, or formal onboarding profiles — instant one-tap shift entry, locked ₹650/day wage, and plain-language Agnes help.',
    hoverExplanation:
      'Switch to Profile-Less Dihadi Worker mode to demonstrate zero-profile instant shift check-in, ₹650/day locked wage protection, and plain-language Agnes support.',
    highlights: [
      'Zero CV, zero trade certificate, zero lengthy form needed',
      'Daily ₹650 wage locked on site check-in so payouts cannot be cut later',
      'Plain-language Agnes guidance for shift OTPs and unpaid wage disputes',
    ],
  },
};

export const DEMO_PERSONA_LIST: DemoPersonaProfile[] = [
  DEMO_PERSONAS.builder,
  DEMO_PERSONAS.contractor,
  DEMO_PERSONAS.skilled_worker,
  DEMO_PERSONAS.dihadi_worker,
];

export function defaultPersonaForAccount(
  accountType?: AccountRole | null,
  organization?: string | null,
  trade?: string | null,
): DemoPersonaId {
  if (accountType === 'builder') return 'builder';
  if (accountType === 'contractor') return 'contractor';
  const orgLower = (organization || '').toLowerCase();
  const tradeLower = (trade || '').toLowerCase();
  if (orgLower.includes('dihadi') || tradeLower.includes('dihadi')) {
    return 'dihadi_worker';
  }
  return 'skilled_worker';
}

export function roleForPersona(persona: DemoPersonaId): AccountRole {
  return DEMO_PERSONAS[persona].role;
}
