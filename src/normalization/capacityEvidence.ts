const MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  mm: 1_000_000,
  million: 1_000_000,
  b: 1_000_000_000,
  billion: 1_000_000_000,
};

export interface CapacityEvidence {
  annualUnitsCapacity?: number;
  productPortfolioCount?: number;
  evidence: string[];
}

function quantity(number: string, multiplier: string | undefined): number {
  const numeric = Number(number.replaceAll(",", ""));
  return Math.round(numeric * (MULTIPLIERS[multiplier?.toLowerCase() ?? ""] ?? 1));
}

export function extractCapacityEvidence(text: string): CapacityEvidence {
  const evidence = text.split(/\n+|(?<=[.!?])\s+/)
    .map((chunk) => chunk.replace(/\s+/g, " ").trim())
    .filter((chunk) => /\b(?:products?|units?|capacity|output|throughput|MOQ|batch)\b/i.test(chunk));

  let annualUnitsCapacity: number | undefined;
  let productPortfolioCount: number | undefined;

  for (const chunk of evidence) {
    const portfolio = chunk.match(/\b(?:manufactur(?:e|es|ing)|offer(?:s|ing)?|portfolio(?:\s+of)?)\s+(?:over\s+)?([\d,.]+)\s*\+?\s*(products?|SKUs?)\b/i);
    if (portfolio?.[1]) {
      productPortfolioCount = Math.max(productPortfolioCount ?? 0, quantity(portfolio[1], undefined));
    }

    const output = chunk.match(/\b(?:produc(?:e|es|ing)|capacity(?:\s+of)?|output(?:\s+of)?)\s+(?:over\s+|up\s+to\s+)?([\d,.]+)\s*(k|m|mm|b|thousand|million|billion)?\s+units?\s+per\s+(month|year|annum)\b/i);
    if (output?.[1] && output[3]) {
      const units = quantity(output[1], output[2]);
      const annualized = output[3].toLowerCase() === "month" ? units * 12 : units;
      annualUnitsCapacity = Math.max(annualUnitsCapacity ?? 0, annualized);
    }
  }

  return {
    ...(annualUnitsCapacity === undefined ? {} : { annualUnitsCapacity }),
    ...(productPortfolioCount === undefined ? {} : { productPortfolioCount }),
    evidence: evidence.slice(0, 20),
  };
}

export function applyCapacityEvidence(
  normalized: Record<string, unknown>,
  capacity: CapacityEvidence,
): Record<string, unknown> {
  const result = { ...normalized };

  if (capacity.annualUnitsCapacity !== undefined) {
    result.annual_units_capacity = capacity.annualUnitsCapacity;
  }

  if (capacity.productPortfolioCount !== undefined) {
    const claim = `Website states a portfolio of ${capacity.productPortfolioCount.toLocaleString("en-US")}+ products; this is not MOQ or batch size.`;
    const existingNotes = typeof result.notes === "string" ? result.notes.trim() : "";
    if (!existingNotes.includes(claim)) result.notes = existingNotes ? `${existingNotes}\n${claim}` : claim;
  }

  return result;
}
