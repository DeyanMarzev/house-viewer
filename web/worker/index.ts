// Runs on Cloudflare in front of the Pi. Everything except /api/* is served as static files.
export interface Env {
  /** The API's own address behind the tunnel, e.g. https://house-api.deyan.uk */
  API_ORIGIN: string;
  /** Service token that lets this Worker, and nothing else, through to the API. Secrets. */
  API_CLIENT_ID: string;
  API_CLIENT_SECRET: string;
}

const PASS_ON = ['accept', 'content-type', 'content-length', 'if-none-match', 'range'];
const PASS_BACK = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'etag', 'cache-control'];

const reply = (status: number, detail: string) =>
  Response.json({ detail }, { status, headers: { 'cache-control': 'no-store' } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return reply(404, 'Not found');

    const person = request.headers.get('cf-access-jwt-assertion');
    if (!person) return reply(401, 'Sign-in required');

    // Another website open in the same browser must not be able to change anything here.
    const changes = !['GET', 'HEAD'].includes(request.method);
    if (changes && request.headers.get('origin') !== url.origin) return reply(403, 'Not allowed');

    // Only known headers go on: cookies stay here, and callers can't set the trusted ones.
    const headers = new Headers();
    for (const h of PASS_ON) {
      const value = request.headers.get(h);
      if (value) headers.set(h, value);
    }
    headers.set('x-house-user', person);
    headers.set('cf-access-client-id', env.API_CLIENT_ID);
    headers.set('cf-access-client-secret', env.API_CLIENT_SECRET);

    let res: Response;
    try {
      res = await fetch(new URL(url.pathname + url.search, env.API_ORIGIN), {
        method: request.method, headers, body: changes ? request.body : null, redirect: 'manual',
      });
    } catch {
      return reply(502, "The Pi can't be reached");
    }
    // A redirect here is Access refusing the service token, not an answer from the Pi.
    if (res.status >= 300 && res.status < 400 && res.status !== 304) return reply(502, "The Pi can't be reached");

    const back = new Headers({ 'x-content-type-options': 'nosniff' });
    for (const h of PASS_BACK) {
      const value = res.headers.get(h);
      if (value) back.set(h, value);
    }
    return new Response(res.body, { status: res.status, headers: back });
  },
};
