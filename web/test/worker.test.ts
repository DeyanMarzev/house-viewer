import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/index';

const env = { API_ORIGIN: 'https://api.example', API_CLIENT_ID: 'id', API_CLIENT_SECRET: 'secret' };
const site = 'https://house.example';
const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(site + path, init), env);
const signedIn = { 'cf-access-jwt-assertion': 'person' };
const pi = (res = Response.json({ ok: 1 })) => {
  const f = vi.fn(async (_url: URL, _init: RequestInit) => res);
  vi.stubGlobal('fetch', f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe('worker', () => {
  it('passes the person on and adds its own key, but not cookies or forged headers', async () => {
    const f = pi();
    await call('/api/me?x=1', { headers: { ...signedIn, cookie: 'c=1', 'x-house-user': 'forged', 'cf-access-client-id': 'forged' } });
    const [url, init] = f.mock.calls[0]!;
    const h = init.headers as Headers;
    expect(String(url)).toBe('https://api.example/api/me?x=1');
    expect([h.get('x-house-user'), h.get('cf-access-client-id'), h.get('cookie')]).toEqual(['person', 'id', null]);
  });
  it('refuses anyone not signed in without contacting the Pi', async () => {
    const f = pi();
    expect((await call('/api/me')).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it('refuses changes sent from another website', async () => {
    const f = pi();
    const post = (origin?: string) => call('/api/x', { method: 'POST', body: '{}', headers: { ...signedIn, ...(origin && { origin }) } });
    expect((await post('https://evil.example')).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
    expect((await post(site)).status).toBe(200);
  });
  it('always talks to the Pi, whatever the path', async () => {
    const f = pi();
    await call('/api//evil.example/x', { headers: signedIn });
    expect((f.mock.calls[0]![0] as URL).host).toBe('api.example');
  });
  it('says so when the Pi is off or refuses the key, and hides its headers', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('down'); });
    expect((await call('/api/me', { headers: signedIn })).status).toBe(502);
    pi(new Response(null, { status: 302, headers: { location: 'https://login.example' } }));
    expect((await call('/api/me', { headers: signedIn })).status).toBe(502);
    pi(Response.json({}, { headers: { 'set-cookie': 'a=1', server: 'x' } }));
    expect((await call('/api/me', { headers: signedIn })).headers.get('set-cookie')).toBeNull();
  });
});
