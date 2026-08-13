export type SocialPlatform =
  | "facebook"
  | "instagram"
  | "linkedin"
  | "pinterest"
  | "tiktok"
  | "twitter"
  | "youtube";

const SOCIAL_HOSTS: Record<SocialPlatform, string[]> = {
  facebook: ["facebook.com"],
  instagram: ["instagram.com"],
  linkedin: ["linkedin.com"],
  pinterest: ["pinterest.com"],
  tiktok: ["tiktok.com"],
  twitter: ["twitter.com", "x.com"],
  youtube: ["youtube.com", "youtu.be"],
};

export function getSocialPlatform(value: string): SocialPlatform | undefined {
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^www\./, "");

    return (Object.entries(SOCIAL_HOSTS) as Array<[SocialPlatform, string[]]>).find(([, hosts]) =>
      hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`)),
    )?.[0];
  } catch {
    return undefined;
  }
}

export function collectSocialLinks(values: readonly string[]): Partial<Record<SocialPlatform, string[]>> {
  const profiles: Partial<Record<SocialPlatform, string[]>> = {};

  for (const value of values) {
    const platform = getSocialPlatform(value);
    if (!platform) continue;

    const links = profiles[platform] ??= [];
    if (!links.includes(value)) links.push(value);
  }

  return profiles;
}
