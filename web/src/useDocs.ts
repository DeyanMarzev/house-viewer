import { computed, ref, shallowRef } from 'vue';
import { ApiError, call, upload, uploadRoom, type Item, type Me, type Room, type Target } from './api';
import type { HouseElement } from './viewer/types';

export const typeKey = (e: Pick<HouseElement, 'category' | 'family' | 'type'>) => [e.category, e.family ?? '', e.type ?? ''].join('|');
export const objectTarget = (e: HouseElement): Target => ({ target_kind: 'object', target_key: e.uid });
export const typeTarget = (e: HouseElement): Target => ({ target_kind: 'type', target_key: typeKey(e) });
const id = (t: Target) => `${t.target_kind}:${t.target_key}`;

/** Adds "https://" when someone types just "example.com". */
export const tidyUrl = (s: string) => (/^[a-z][a-z0-9+.-]*:/i.test(s.trim()) ? s.trim() : `https://${s.trim()}`);

/** Everything attached to the house. It is a small list, so it is loaded once and kept here. */
export function useDocs() {
  const me = ref<Me | null>(null);
  const items = shallowRef<Item[]>([]);
  const binned = shallowRef<Item[]>([]);
  /** Null while the Pi has no rooms service, e.g. before it has been updated. */
  const rooms = shallowRef<Room[] | null>(null);
  /** Rooms that were replaced or removed, newest first. Only loaded when an admin opens the list. */
  const earlier = shallowRef<Room[]>([]);
  const state = ref<'loading' | 'ready' | 'offline' | 'signedOut'>('loading');

  const byTarget = computed(() => {
    const m = new Map<string, Item[]>();
    for (const i of items.value) m.set(id(i), [...(m.get(id(i)) ?? []), i]);
    return m;
  });
  const canEdit = computed(() => state.value === 'ready' && !!me.value && me.value.role !== 'viewer');
  const isAdmin = computed(() => state.value === 'ready' && me.value?.role === 'admin');

  async function load() {
    try {
      const [who, all, scans] = await Promise.all([
        call<Me>('GET', '/me'), call<Item[]>('GET', '/items'), call<Room[]>('GET', '/rooms').catch(() => null),
      ]);
      me.value = who;
      items.value = all;
      rooms.value = scans;
      state.value = 'ready';
    } catch (e) {
      state.value = e instanceof ApiError && e.reason === 'signedOut' ? 'signedOut' : 'offline';
    }
  }

  const put = (i: Item) => {
    const at = items.value.findIndex((x) => x.id === i.id);
    items.value = at < 0 ? [...items.value, i] : items.value.with(at, i);
  };
  const putRoom = (r: Room) => {
    rooms.value = [...(rooms.value ?? []).filter((x) => x.id !== r.id), r].sort((a, b) => a.name.localeCompare(b.name));
    return r;
  };
  const drop = (i: Item) => { items.value = items.value.filter((x) => x.id !== i.id); };

  return {
    me, items, binned, rooms, earlier, state, canEdit, isAdmin, load,
    on: (t: Target) => byTarget.value.get(id(t)) ?? [],
    /** How many things are attached to an object, directly or through its type. */
    count: (e: HouseElement) => (byTarget.value.get(`object:${e.uid}`)?.length ?? 0) + (byTarget.value.get(`type:${typeKey(e)}`)?.length ?? 0),
    async add(t: Target, fields: { kind: 'link' | 'note'; title: string; url?: string; body?: string }) {
      put(await call<Item>('POST', '/items', { ...t, ...fields }));
    },
    async addFile(t: Target, file: File) { put(await upload(file, t)); },
    async change(i: Item, fields: Partial<Pick<Item, 'title' | 'url' | 'body'> & Target>) {
      put(await call<Item>('PATCH', `/items/${i.id}`, { version: i.version, ...fields }));
    },
    async remove(i: Item) { await call('DELETE', `/items/${i.id}`); drop(i); },
    async addRoom(file: File) { return putRoom(await uploadRoom(file)); },
    async removeRoom(r: Room) {
      await call('DELETE', `/rooms/${r.id}`);
      rooms.value = (rooms.value ?? []).filter((x) => x.id !== r.id);
    },
    async loadEarlier() {
      try {
        earlier.value = await call<Room[]>('GET', '/earlier-rooms');
      } catch (e) {
        if (e instanceof ApiError && e.reason === 'refused') throw new ApiError('The Pi needs updating before it can keep earlier versions', 'refused');
        throw e;
      }
    },
    /** The version it replaces becomes an earlier one, so this can be undone. */
    async restoreRoom(r: Room) { return putRoom(await call<Room>('POST', `/earlier-rooms/${r.id}/${r.file}/restore`)); },
    async purgeRoom(r: Room) { await call('DELETE', `/earlier-rooms/${r.id}/${r.file}`); },
    async loadBin() { binned.value = await call<Item[]>('GET', '/bin'); },
    async restore(i: Item) {
      put(await call<Item>('POST', `/bin/${i.id}/restore`));
      binned.value = binned.value.filter((x) => x.id !== i.id);
    },
    async purge(i: Item) {
      await call('DELETE', `/bin/${i.id}`);
      binned.value = binned.value.filter((x) => x.id !== i.id);
    },
  };
}
export type Docs = ReturnType<typeof useDocs>;
