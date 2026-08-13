const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12,
};

export interface FacilityEvidence {
  explicitCount?: number;
  squareFootages: number[];
  evidence: string[];
  headquartersMentioned: boolean;
}

function parseCount(value: string): number | undefined {
  const numeric = Number(value.replaceAll(",", ""));
  if (Number.isInteger(numeric) && numeric > 0) return numeric;
  return NUMBER_WORDS[value.toLowerCase()];
}

function evidenceChunks(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((chunk) => chunk.replace(/\s+/g, " ").trim())
    .filter((chunk) => /\b(?:facilit(?:y|ies)|plants?|manufacturing sites?|locations?|headquarters|HQ)\b/i.test(chunk));
}

export function extractFacilityEvidence(text: string): FacilityEvidence {
  const chunks = evidenceChunks(text);
  const countCandidates: number[] = [];
  const squareFootages = new Set<number>();
  const countPattern = /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:separate\s+)?(?:manufacturing\s+)?(?:facilities|plants|sites|locations)\b/gi;
  const squareFeetPattern = /\b(\d[\d,]*(?:\.\d+)?)\s*(?:sq\.?\s*ft\.?|square\s+feet|ft²)\b/gi;

  for (const chunk of chunks) {
    for (const match of chunk.matchAll(countPattern)) {
      const count = match[1] ? parseCount(match[1]) : undefined;
      if (count) countCandidates.push(count);
    }

  }

  for (const match of text.matchAll(squareFeetPattern)) {
    const squareFeet = Number(match[1]?.replaceAll(",", ""));
    if (Number.isFinite(squareFeet) && squareFeet >= 100) squareFootages.add(Math.round(squareFeet));
  }

  // Phrases such as "a facility ... and a separate ... facility" explicitly describe two sites.
  if (/\ba\b[^.!?]{0,180}\bfacility\b[^.!?]{0,220}\band\s+a\s+separate\b[^.!?]{0,180}\bfacility\b/i.test(text)) {
    countCandidates.push(2);
  }

  const explicitCount = countCandidates.length > 0 ? Math.max(...countCandidates) : undefined;

  return {
    ...(explicitCount === undefined ? {} : { explicitCount }),
    squareFootages: [...squareFootages],
    evidence: chunks.slice(0, 20),
    headquartersMentioned: chunks.some((chunk) => /\b(?:headquarters|HQ|corporate headquarters)\b/i.test(chunk)),
  };
}

export function applyFacilityEvidence(
  normalized: Record<string, unknown>,
  facilityEvidence: FacilityEvidence,
): Record<string, unknown> {
  const result = { ...normalized };

  if (facilityEvidence.explicitCount !== undefined) {
    const modelCount = typeof result.facility_count === "number" ? result.facility_count : 0;
    result.facility_count = Math.max(modelCount, facilityEvidence.explicitCount);
  }

  if (facilityEvidence.headquartersMentioned && result.is_headquarters === "") {
    result.is_headquarters = true;
  }

  return result;
}
