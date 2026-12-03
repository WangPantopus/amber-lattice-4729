// Server only: the visitor's own address, for a read the web's server makes on their behalf (it reaches the API, with
// the edge secret, only in X-Forwarded-For; backend/middleware/edgeClientIp.js).
//
// On Vercel, where the web runs, that is x-real-ip: Vercel writes it from the connection on every request, and it is
// the header Vercel's own ipAddress() helper (@vercel/functions) reads. It stays right even if a proxy is ever put in
// front of Vercel and passes on a client's X-Forwarded-For. Without it (local development, a container) the first
// X-Forwarded-For address is used, as before.
export function visitorAddress(requestHeaders: Pick<Headers, 'get'>): string | null {
  const forwarded = requestHeaders.get('x-real-ip') || requestHeaders.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || null;
}
