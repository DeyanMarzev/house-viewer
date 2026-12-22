import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, call } from '../src/api';
import { tidyUrl, typeKey, useDocs } from '../src/useDocs';

afterEach(() => vi.unstubAllGlobals());
const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
const reason = (p: Promise<unknown>) => p.then(() => 'none', (e: ApiError) => [e.reason, e.message]);

describe('documents', () => {
  it('completes a web address without hiding a bad one', () => {
    expect(tidyUrl(' example.com/a ')).toBe('https://example.com/a');
    expect(tidyUrl('http://x.y')).toBe('http://x.y');
    expect(tidyUrl('javascript:alert(1)')).toBe('javascript:alert(1)');
  });
  it('explains failures in words', async () => {
    answer(422, { detail: 'Add the web address' });
    expect(await reason(call('POST', '/items', {}))).toEqual(['refused', 'Add the web address']);
    answer(422, { detail: [{ loc: ['x'] }] });
    expect((await reason(call('POST', '/items', {})))[1]).toMatch(/couldn’t be saved/);
    answer(502, {});
    expect((await reason(call('GET', '/items')))[0]).toBe('offline');
    answer(401, {});
    expect((await reason(call('GET', '/items')))[0]).toBe('signedOut');
  });
  it('counts what is attached to an object and to its type', async () => {
    const e = { uid: 'u', category: 'Doors', family: 'D', type: '1' };
    const items = [{ id: '1', target_kind: 'object', target_key: 'u' }, { id: '2', target_kind: 'type', target_key: typeKey(e) }, { id: '3', target_kind: 'object', target_key: 'other' }];
    vi.stubGlobal('fetch', async (u: string) => Response.json(u.endsWith('/me') ? { email: 'a@b.c', role: 'viewer' } : items));
    const d = useDocs();
    await d.load();
    expect(d.count(e as never)).toBe(2);
    expect(d.canEdit.value).toBe(false);
  });
});
