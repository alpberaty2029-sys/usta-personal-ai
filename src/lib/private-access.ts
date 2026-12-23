export interface UstaAccountIdentity {
  id?: string | null;
  email?: string | null;
  email_confirmed_at?: string | null;
}

export function normalizeOwnerEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAuthorizedUstaAccount(
  user: UstaAccountIdentity | null | undefined,
  configuredOwnerEmail: string | undefined,
): boolean {
  if (!user?.id || !user.email || !user.email_confirmed_at || !configuredOwnerEmail?.trim()) {
    return false;
  }

  return normalizeOwnerEmail(user.email) === normalizeOwnerEmail(configuredOwnerEmail);
}

export function isSameOrigin(origin: string | null, requestUrl: string): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(requestUrl).host;
  } catch {
    return false;
  }
}
