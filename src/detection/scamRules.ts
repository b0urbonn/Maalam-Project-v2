/**
 * scamRules.ts
 * Deterministic glass-box scam scorer ported from scam_rules.json
 * (generated alongside the ScrollShield Stage-2 model). Pure TypeScript,
 * zero model cost, runs fully offline in ~0ms. Used as a fast supplement
 * to the TFLite Stage-2 text classifier — catches obvious scam/phishing
 * phrasing instantly and explains itself via matched rule categories.
 */
import type { DetectedRegion, MonitorFinding, OcrBlock } from '@/monitor/native';

const RULES_JSON = require('../assets/models/scam_rules.json') as {
  regex_flags?: string;
  thresholds?: { warn?: number; high_risk?: number };
  rules: {
    id: string;
    pattern_regex: string;
    weight: number;
    category: string;
    lang: string;
    example?: string;
  }[];
};

export const SCAM_WARN_THRESHOLD = RULES_JSON.thresholds?.warn ?? 0.35;
export const SCAM_FLAG_THRESHOLD = RULES_JSON.thresholds?.high_risk ?? 0.55;

interface CompiledRule {
  id: string;
  re: RegExp;
  weight: number;
  category: string;
}

const RULES: CompiledRule[] = RULES_JSON.rules.map((r) => ({
  id: r.id,
  re: new RegExp(r.pattern_regex, RULES_JSON.regex_flags ?? 'i'),
  weight: r.weight,
  category: r.category,
}));

const CATEGORY_META: Record<string, { label: string; description: string }> = {
  financial_scam: {
    label: 'Scam / Financial Fraud',
    description:
      'Rule engine matched financial scam markers (investment lures, guaranteed returns, prize/giveaway hooks).',
  },
  phishing_link: {
    label: 'Phishing / Malicious Link',
    description:
      'Rule engine matched phishing markers (credential harvesting, suspicious URLs, fake login lures).',
  },
  urgency_pressure: {
    label: 'Urgency / Pressure Tactic',
    description:
      'Rule engine matched urgency or pressure language typical of scam scripts.',
  },
  impersonation_authority: {
    label: 'Authority / Impersonation',
    description:
      'Rule engine matched impersonation of banks, government, family, or authority figures.',
  },
  credential_request: {
    label: 'Credential / OTP Request',
    description:
      'Rule engine matched requests for passwords, OTPs, PINs, or account credentials.',
  },
  tagalog_scam_marker: {
    label: 'Tagalog Scam Marker',
    description:
      'Rule engine matched known Tagalog/Taglish scam phrasing.',
  },
  social_engineering: {
    label: 'Social Engineering',
    description:
      'Rule engine matched manipulation or impersonation-via-story patterns.',
  },
  platform_ai_label: {
    label: 'Platform AI Label',
    description:
      'The platform itself labels this content as AI-generated or synthetic.',
  },
};

/** Rules in this category are informational platform labels, not scam
 *  signals — they must never contribute to the scam flag score. */
const INFORMATIONAL_CATEGORIES = new Set(['platform_ai_label']);

export interface ScamRuleResult {
  /** 0..1 clamped sum of matched rule weights. */
  score: number;
  /** Per-category summed weights (only categories with >=1 hit). */
  categoryScores: Map<string, number>;
  /** Matched rule ids (for debugging / explanation). */
  hits: string[];
}

/** Scores free text (OCR + transcript + URLs) against the rule dictionary. */
export function scoreScamRules(text: string): ScamRuleResult {
  const categoryScores = new Map<string, number>();
  const hits: string[] = [];
  let total = 0;
  const trimmed = (text || '').trim();
  if (!trimmed) return { score: 0, categoryScores, hits };

  for (const rule of RULES) {
    if (INFORMATIONAL_CATEGORIES.has(rule.category)) continue;
    if (!rule.re.test(trimmed)) continue;
    hits.push(rule.id);
    total += rule.weight;
    categoryScores.set(
      rule.category,
      (categoryScores.get(rule.category) ?? 0) + rule.weight
    );
  }
  return { score: Math.min(1, total), categoryScores, hits };
}

function clampPct(prob: number): number {
  if (!Number.isFinite(prob)) return 1;
  return Math.max(1, Math.min(99, Math.round(prob * 100)));
}

function truncateEvidence(s: string, max = 160): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Returns the exact text that triggered a rule category: prefers the
 *  matching OCR block (localized on screen), falls back to the matching
 *  line/substring in the full extracted text. */
function evidenceForCategory(
  category: string,
  blocks: OcrBlock[] | undefined,
  text: string
): string | undefined {
  const rules = RULES.filter((r) => r.category === category);
  if (!rules.length) return undefined;
  for (const block of blocks ?? []) {
    const t = block.text.trim();
    if (t && rules.some((r) => r.re.test(t))) return truncateEvidence(t);
  }
  for (const line of (text || '').split('\n')) {
    const t = line.trim();
    if (t && rules.some((r) => r.re.test(t))) return truncateEvidence(t);
  }
  for (const rule of rules) {
    const m = (text || '').match(rule.re);
    if (m?.[0]) return truncateEvidence(m[0]);
  }
  return undefined;
}

/** Finds the first OCR block matching any rule in a category so the
 *  finding can point at the exact on-screen text that triggered it. */
function regionForCategory(
  category: string,
  blocks: OcrBlock[] | undefined
): DetectedRegion | undefined {
  if (!blocks?.length) return undefined;
  const rules = RULES.filter((r) => r.category === category);
  for (const block of blocks) {
    const text = block.text.trim();
    if (!text) continue;
    if (rules.some((r) => r.re.test(text))) {
      const region: DetectedRegion = {
        x: Math.max(0, Math.min(1, block.x)),
        y: Math.max(0, Math.min(1, block.y)),
        width: Math.max(0.01, Math.min(1, block.width)),
        height: Math.max(0.01, Math.min(1, block.height)),
      };
      region.x = Math.min(region.x, 1 - region.width);
      region.y = Math.min(region.y, 1 - region.height);
      return region;
    }
  }
  return undefined;
}

/**
 * Returns MonitorFindings for scam-rule categories scoring at/above the
 * warn threshold. Empty array when the text looks benign. When OCR blocks
 * with bounds are provided, each finding gets the region of the text that
 * triggered it so the UI can highlight/crop the flagged area.
 */
export function scamRuleFindings(
  text: string,
  blocks?: OcrBlock[]
): MonitorFinding[] {
  const { categoryScores } = scoreScamRules(text);
  const findings: MonitorFinding[] = [];
  for (const [category, weight] of categoryScores) {
    if (weight < SCAM_WARN_THRESHOLD) continue;
    const meta = CATEGORY_META[category] ?? {
      label: 'Suspicious Pattern',
      description: 'Rule engine matched a suspicious text pattern.',
    };
    findings.push({
      category: 'harmful',
      label: meta.label,
      confidence: clampPct(Math.min(1, weight)),
      description: meta.description,
      evidence: evidenceForCategory(category, blocks, text),
      region: regionForCategory(category, blocks),
    });
  }
  return findings;
}

/**
 * Detects platform-applied AI labels ("Made with AI", "AI info", etc.).
 * Returns an informational ai_generated finding — a warning, never a
 * harmful flag on its own.
 */
export function platformAiLabelFinding(
  text: string,
  blocks?: OcrBlock[]
): MonitorFinding | null {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;
  const hit = RULES.find(
    (r) => r.category === 'platform_ai_label' && r.re.test(trimmed)
  );
  if (!hit) return null;
  return {
    category: 'ai_generated',
    label: 'Platform AI Label',
    confidence: 80,
    description:
      'The platform itself labels this content as AI-generated. This is an official platform disclosure — treat as a content warning, not a scam alert.',
    evidence: evidenceForCategory('platform_ai_label', blocks, trimmed),
    region: regionForCategory('platform_ai_label', blocks),
  };
}
