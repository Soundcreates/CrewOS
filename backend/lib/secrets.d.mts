export function getSecret(orgId: string, provider: string): Promise<string | null | undefined>;
export function replaceSecret(orgId: string, provider: string, secret: string): Promise<void>;
