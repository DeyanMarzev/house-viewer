export type Role = 'viewer' | 'editor' | 'admin';
export interface Me { email: string; role: Role }
export type TargetKind = 'object' | 'type';
export interface Target { target_kind: TargetKind; target_key: string }
export interface Item extends Target {
  id: string;
  kind: 'link' | 'file' | 'note';
  title: string;
  url: string | null;
  body: string | null;
  mime: string | null;
  size: number | null;
  version: number;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
  deleted_by: string | null;
}

/** A scanned room: a layer of real objects over the house. `file` changes with every new version. */
export interface Room {
  id: string;
  name: string;
  objects: { uid: string; name: string; category: string }[];
  file: string;
  size: number;
  updated_at: string;
  updated_by: string;
}

/** `signedOut`: the page must be reloaded to sign in again. `offline`: the Pi didn't answer. */
export class ApiError extends Error {
  constructor(message: string, readonly reason: 'signedOut' | 'offline' | 'refused') { super(message); }
}

async function send(method: string, path: string, body: unknown, timeout: number): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      // An expired sign-in answers with a redirect to the sign-in page, which fetch can't follow usefully.
      redirect: 'manual',
      headers: { accept: 'application/json', ...(body && !(body instanceof Blob) ? { 'content-type': 'application/json' } : {}) },
      body: body instanceof Blob ? body : body ? JSON.stringify(body) : null,
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new ApiError('The Pi can’t be reached right now', 'offline');
  }
  if (res.type === 'opaqueredirect' || res.status === 401) throw new ApiError('Your sign-in has expired', 'signedOut');
  return res;
}

export async function call<T>(method: string, path: string, body?: unknown, timeout = 15_000): Promise<T> {
  const res = await send(method, path, body, timeout);
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (res.ok && data !== null) return data as T;
  const detail = (data as { detail?: unknown } | null)?.detail;
  if (res.status >= 500 && res.status !== 507) throw new ApiError('The Pi can’t be reached right now', 'offline');
  throw new ApiError(typeof detail === 'string' ? detail : 'That couldn’t be saved. Check what you entered', 'refused');
}

export const upload = (file: File, t: Target) =>
  call<Item>('POST', `/files?${new URLSearchParams({ ...t, name: file.name })}`, file, 10 * 60_000);

export const uploadRoom = (file: File) => call<Room>('POST', '/rooms', file, 10 * 60_000);

export async function download(path: string): Promise<ArrayBuffer> {
  const res = await send('GET', path, undefined, 10 * 60_000);
  if (!res.ok) throw new ApiError(res.status === 404 ? 'It’s no longer on the Pi' : 'The Pi can’t be reached right now', 'refused');
  try {
    return await res.arrayBuffer();
  } catch {
    throw new ApiError('The connection dropped while loading', 'offline');
  }
}
