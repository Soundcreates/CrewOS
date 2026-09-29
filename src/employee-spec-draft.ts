import type { EmployeeProvenance } from './employee-spec.js';

type DraftSpec = {
  mission: string;
  responsibilities: string[];
  successMetrics: { name: string; target: number }[];
  capabilities: { name: string; description: string }[];
  evaluationPolicy: string;
};

type DraftSource = { name: string; text: string };

export function compileFallback(source: string, jobTitle: string, department: string) {
  const responsibilities = source.split(/\n+/)
    .map((line) => line.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
    .filter((line) => !/^\[Source:.*\]$/i.test(line) && normalizedEvidence(line) !== normalizedEvidence(jobTitle) && line.length > 20 && line.length < 260);
  return {
    mission: `Deliver reliable ${jobTitle.toLowerCase()} work for ${department}.`,
    responsibilities: [...new Set(responsibilities)].slice(0, 8),
    capabilities: [],
    successMetrics: [],
    tools: [],
    policies: [],
    coworkers: [],
    evaluationPolicy: 'Pass the assigned probation simulations at the configured threshold.',
  };
}

export function normalizedEvidence(value: unknown): string {
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function provenanceForDraft(spec: DraftSpec, sources: DraftSource[], proposed: unknown = []): EmployeeProvenance[] {
  const fields: (keyof DraftSpec)[] = ['mission', 'responsibilities', 'successMetrics', 'capabilities', 'evaluationPolicy'];
  const provenance: EmployeeProvenance[] = [];
  for (const value of (Array.isArray(proposed) ? proposed : []).slice(0, 50)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const citation = value as Record<string, unknown>;
    const fieldName = String(citation.field || '');
    if (!fields.includes(fieldName as keyof DraftSpec)) continue;
    const field = fieldName as keyof DraftSpec;
    const source = sources.find((item) => item.name === citation.source);
    const evidence = String(citation.evidence || '').trim().slice(0, 500);
    if (!source || evidence.length < 8 || !normalizedEvidence(source.text).includes(normalizedEvidence(evidence))) continue;
    if (provenance.some((item) => item.field === field)) continue;
    provenance.push({ field, source: source.name, evidence, confidence: 0.85 });
  }
  for (const field of fields) {
    const value = spec[field];
    if (value == null || value === '' || Array.isArray(value) && !value.length || provenance.some((item) => item.field === field)) continue;
    const values = (Array.isArray(value) ? value : [value])
      .flatMap((item) => item && typeof item === 'object' ? Object.values(item) : [item])
      .map(String);
    const exact = sources.flatMap((source) => values.map((text) => ({ source, text })))
      .find(({ source, text }) => text.length >= 8 && text.length <= 500 && normalizedEvidence(source.text).includes(normalizedEvidence(text)));
    provenance.push(exact
      ? { field, source: exact.source.name, evidence: exact.text, confidence: 0.95 }
      : { field, source: 'Unattributed draft inference', confidence: 0.25 });
  }
  return [
    ...['identity.name', 'identity.title', 'identity.departmentId', 'identity.managerId', 'identity.avatarId', 'profileId', 'tools', 'policies', 'coworkers'].map((field) => ({ field, source: 'Manager input', confidence: 1 })),
    ...provenance,
  ];
}
