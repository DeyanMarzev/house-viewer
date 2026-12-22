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

/** `signedOut`: the page must be reloaded to sign in again. `offline`: the Pi didn't answer. */
export class ApiError extends Error {
  constructor(message: string, readonly reason: 'signedOut' | 'offline' | 'refused') { super(message); }
}

export async function call<T>(method: string, path: string, body?: unknown, timeout = 15_000): Promise<T> {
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
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (res.ok && data !== null) return data as T;
  const detail = (data as { detail?: unknown } | null)?.detail;
  if (res.status >= 500 && res.status !== 507) throw new ApiError('The Pi can’t be reached right now', 'offline');
  throw new ApiError(typeof detail === 'string' ? detail : 'That couldn’t be saved. Check what you entered', 'refused');
}

export const upload = (file: File, t: Target) =>
  call<Item>('POST', `/files?${new URLSearchParams({ ...t, name: file.name })}`, file, 10 * 60_000);
