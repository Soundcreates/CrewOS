export function useSecureCookie(req) {
  if (process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return Boolean(req?.socket?.encrypted);
}
