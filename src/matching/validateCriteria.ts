import type { MatchingCriteria } from "./types.js";

function stringArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 50 ||
      value.some((item) => typeof item !== "string" || item.trim() === "" || item.length > 200)) {
    throw new Error(`Field "matchingCriteria.${field}" must contain 1 to 50 strings of at most 200 characters`);
  }
  return [...new Set(value.map((item) => (item as string).trim()))];
}

export function parseMatchingCriteria(value: unknown): MatchingCriteria | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error('Field "matchingCriteria" must be an object');
  }

  const input = value as Record<string, unknown>;
  const allowedFields = new Set([
    "geography", "categories", "otcRequired", "moqBands",
    "certifications", "formats", "requiredAnnualCapacity",
  ]);
  const unknownFields = Object.keys(input).filter((field) => !allowedFields.has(field));
  if (unknownFields.length > 0) {
    throw new Error(`Unsupported matching criteria: ${unknownFields.join(", ")}`);
  }
  const geography = stringArray(input.geography, "geography");
  const categories = stringArray(input.categories, "categories");
  const moqBands = stringArray(input.moqBands, "moqBands");
  const certifications = stringArray(input.certifications, "certifications");
  const formats = stringArray(input.formats, "formats");

  if (input.otcRequired !== undefined && typeof input.otcRequired !== "boolean") {
    throw new Error('Field "matchingCriteria.otcRequired" must be a boolean');
  }
  if (
    input.requiredAnnualCapacity !== undefined &&
    (typeof input.requiredAnnualCapacity !== "number" ||
      !Number.isFinite(input.requiredAnnualCapacity) || input.requiredAnnualCapacity <= 0)
  ) {
    throw new Error('Field "matchingCriteria.requiredAnnualCapacity" must be a positive number');
  }
  return {
    ...(geography === undefined ? {} : { geography }),
    ...(categories === undefined ? {} : { categories }),
    ...(input.otcRequired === undefined ? {} : { otcRequired: input.otcRequired as boolean }),
    ...(moqBands === undefined ? {} : { moqBands }),
    ...(certifications === undefined ? {} : { certifications }),
    ...(formats === undefined ? {} : { formats }),
    ...(input.requiredAnnualCapacity === undefined
      ? {}
      : { requiredAnnualCapacity: input.requiredAnnualCapacity as number }),
  };
}
