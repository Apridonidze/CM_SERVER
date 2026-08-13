import { parse } from "tldts";

const TRASH_HOST_PATTERNS = [
  /(^|\.)doubleclick\.net$/,
  /(^|\.)googlesyndication\.com$/,
  /(^|\.)googleadservices\.com$/,
  /(^|\.)google-analytics\.com$/,
  /(^|\.)googletagmanager\.com$/,
  /(^|\.)facebook\.com$/,
  /(^|\.)instagram\.com$/,
  /(^|\.)linkedin\.com$/,
  /(^|\.)pinterest\.com$/,
  /(^|\.)tiktok\.com$/,
  /(^|\.)twitter\.com$/,
  /(^|\.)x\.com$/,
  /(^|\.)youtube\.com$/,
];

export function registrableDomain(value: string): string | undefined {
  try {
    const input = value.includes("://") ? value : `https://${value}`;
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol)) return undefined;

    const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if (TRASH_HOST_PATTERNS.some((pattern) => pattern.test(hostname))) return undefined;

    const parsed = parse(hostname, { allowPrivateDomains: false });
    return parsed.isIcann ? parsed.domain ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

export function verifiedCompanyDomains(sourceUrl: string, observedUrls: readonly string[]): string[] {
  const sourceDomain = registrableDomain(sourceUrl);
  const domains = new Set<string>();

  if (sourceDomain) domains.add(sourceDomain);

  for (const value of observedUrls) {
    const domain = registrableDomain(value);
    if (domain) domains.add(domain);
  }

  return [...domains];
}
