/** Where to go after login. Only paths inside this app are followed, never another website. */
export function safeNextPath(next: string | null, origin: string): string {
  if (!next || !URL.canParse(next, origin)) return "/";
  const url = new URL(next, origin);
  return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : "/";
}
