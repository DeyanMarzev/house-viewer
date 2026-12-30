import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue';
import { HouseScene } from './HouseScene';
import { rememberFurniture, wantsFurniture } from '../furniture';
import { renderStyle } from '../renderStyle';
import { theme } from '../theme';
import { everything, floorRegion, grow, intersect, overlaps, union, type Region } from './region';
import { download, type Room } from '../api';
import { levelFromName, levelOf, shownOf, type Shown } from './groups';
import { forget, undoStep, type HideStep } from './hides';
import { elementName, levelAt, type HouseElement, type Manifest } from './types';
import { lookOf, replacedBy, type Visibility } from './visibility';

const MODELS = '/models';
/** Where a floor is cut, in metres above it: the usual height for a floor plan. */
const CUT = 1.2;
/** How long the offer to undo stays, in milliseconds. Ctrl+Z works after that too. */
const OFFER = 8000;
/** Cut just under the chosen height, or a sill at exactly that height shows as a paper-thin slab. */
const SKIM = 0.005;
const uidFromHash = () => decodeURIComponent(location.hash.match(/^#object=(.+)$/)?.[1] ?? '');

export function useViewer() {
  let scene: HouseScene | null = null;
  const manifest = shallowRef<Manifest | null>(null);
  const status = ref<'loading' | 'ready' | 'failed'>('loading');
  const error = ref('');
  const progress = ref(0);

  const byUid = computed(() => new Map(manifest.value?.elements.map((e) => [e.uid, e])));
  const selection = shallowRef<ReadonlySet<string>>(new Set());
  const hovered = shallowRef<{ el: HouseElement; x: number; y: number } | null>(null);
  /** Off: the model is only looked at. On: objects can be pointed at and picked. */
  const selecting = ref(false);
  const multi = ref(false);
  const view = reactive({
    hidden: new Set<string>(),
    isolated: null as Set<string> | null,
    ghost: false,
  });
  const floor = ref<string | null>(null);
  /** `placing`: waiting for a click on the spot to start from. */
  const walk = ref<'off' | 'placing' | 'on'>('off');
  const walkHint = ref('');
  const cut = ref(0);
  const box = shallowRef<Region | null>(null);

  const wide = matchMedia('(min-width: 900px)');
  const listOpen = ref(wide.matches);

  const selected = computed(() => [...selection.value].flatMap((u) => byUid.value.get(u) ?? []));
  const level = computed(() => manifest.value?.levels.find((l) => l.id === floor.value) ?? null);
  const region = computed(() => {
    const f = level.value ? floorRegion(cut.value - SKIM) : everything();
    return box.value ? intersect(f, box.value) : f;
  });
  const changed = computed(() => !!(view.isolated || floor.value || box.value || [...view.hidden].some((u) => !furnitureOff.value.has(u))));

  const houseBounds = (): Region =>
    union(manifest.value!.elements.filter((e) => e.layer === 'structure')) ?? { min: [-5, 0, -5], max: [5, 9, 5] };

  function refreshSelection() {
    scene?.setSelection(selection.value);
  }

  async function start(canvas: HTMLCanvasElement) {
    try {
      scene = new HouseScene(canvas, {
        pick: (uid, add, x, y) => {
          if (walk.value === 'placing') walkFrom(x, y);
          else if (selecting.value) pick(uid, add || multi.value);
        },
        walkEnded: () => { walk.value = 'off'; selecting.value = false; },
        hover: (uid, x, y) => {
          const el = uid ? byUid.value.get(uid) : undefined;
          if (hovered.value?.el !== el) scene?.setHover(el && !selection.value.has(el.uid) ? el.uid : null);
          hovered.value = el ? { el, x, y } : null;
        },
        box: (r) => { box.value = r; },
        covered: () => {
          if (wide.matches) return { left: listOpen.value ? 302 : 0, right: selection.value.size ? 342 : 0, bottom: 0 };
          return { left: 0, right: 0, bottom: selection.value.size || listOpen.value ? innerHeight * 0.44 : 0 };
        },
      });
      applyTheme();
      scene.setStyle(renderStyle.value);
      const res = await fetch(`${MODELS}/manifest.json`);
      if (!res.ok) throw new Error(`The model list could not be loaded (${res.status})`);
      const m = (await res.json()) as Manifest;
      await scene.load(m, MODELS, (d, t) => { progress.value = d / t; });
      manifest.value = m;
      status.value = 'ready';
      home(false);
      openHash();
      addEventListener('hashchange', openHash);
    } catch (e) {
      status.value = 'failed';
      error.value = e instanceof Error ? e.message : String(e);
    }
  }

  function applyTheme() {
    const css = getComputedStyle(document.documentElement);
    const c = (name: string) => css.getPropertyValue(name).trim();
    scene?.setColors(c('--canvas'), c('--accent'), c('--heat'));
  }
  watch(theme, applyTheme);
  watch(renderStyle, (s) => scene?.setStyle(s));

  function applyLooks() {
    const now: Visibility = { ...(view as Omit<Visibility, 'cutAway' | 'replaced'>), cutAway: cutAway.value, replaced: replaced.value };
    scene?.setLooks((e) => lookOf(e, now));
  }

  const cutAway = computed(() => new Set(
    floor.value || box.value ? manifest.value?.layers.filter((l) => l.hideWhenCut).map((l) => l.id) : [],
  ));
  // One that is selected still shows, so it can be found from the list or a link.
  const replaced = computed(() => new Set(
    [...replacedBy(manifest.value?.elements ?? [], view.hidden)].filter((u) => !selection.value.has(u)),
  ));
  watch([view, () => [...cutAway.value].join(), () => [...replaced.value].join()], () => {
    applyLooks();
    refreshSelection();
  });
  watch([region, box], () => scene?.setSection(region.value, box.value));
  watch(selection, () => {
    refreshSelection();
    scene?.setHover(null);
    const only = selection.value.size === 1 ? [...selection.value][0]! : null;
    history.replaceState(null, '', only ? `#object=${encodeURIComponent(only)}` : location.pathname);
  });

  watch(selecting, (on) => scene?.setPicking(on));
  function setSelecting(on: boolean) {
    selecting.value = on;
    if (on) return;
    multi.value = false;
    selection.value = new Set();
  }

  function openHash() {
    const uid = uidFromHash();
    if (uid && !selection.value.has(uid)) void goTo(uid);
  }

  function pick(uid: string | null, add = false) {
    if (!uid) {
      if (!add) selection.value = new Set();
      return;
    }
    const next = new Set(add ? selection.value : []);
    if (add && next.has(uid)) next.delete(uid);
    else next.add(uid);
    selection.value = next;
  }

  const layerItems = (id: string) => manifest.value?.elements.filter((e) => e.layer === id) ?? [];
  function setShown(els: readonly HouseElement[], on: boolean) {
    const next = new Set(view.hidden);
    for (const e of els) if (on) next.delete(e.uid); else next.add(e.uid);
    view.hidden = next;
  }
  /** A tick in the list: all of it off if all of it was on, or else all of it on. */
  const toggleShown = (els: readonly HouseElement[]) => setShown(els, shownOf(els, view.hidden) !== 'on');

  /** Makes sure objects chosen from a list can be seen, undoing only what hides them. */
  function reveal(els: HouseElement[]) {
    // One object from a layer or room that is switched off brings the rest with it.
    for (const id of new Set(els.map((e) => e.layer))) {
      const all = layerItems(id);
      if (shownOf(all, view.hidden) === 'off') setShown(all, true);
    }
    setShown(els, true);
    if (view.isolated && els.some((e) => !view.isolated!.has(e.uid))) view.isolated = null;
    if (els.some((e) => !overlaps(region.value, e.min, e.max))) {
      floor.value = null;
      box.value = null;
    }
  }

  // ---- Scanned rooms: only loaded when someone wants to see one ----
  const rooms = shallowRef<Room[]>([]);
  const roomState = reactive(new Map<string, 'loading' | string>());
  const roomLayer = (r: Pick<Room, 'id'>) => `room:${r.id}`;
  const roomLoaded = (r: Room) => !!manifest.value?.layers.some((l) => l.id === roomLayer(r));
  const loading = new Map<string, Promise<void>>();

  function openRoom(r: Room): Promise<void> {
    if (roomLoaded(r)) return Promise.resolve();
    let job = loading.get(r.file);
    if (!job) {
      job = fetchRoom(r).finally(() => loading.delete(r.file));
      loading.set(r.file, job);
    }
    return job;
  }

  async function fetchRoom(r: Room) {
    roomState.set(r.id, 'loading');
    try {
      const [{ readRoom }, data] = await Promise.all([import('./room'), download(`/rooms/${r.id}/${r.file}`)]);
      const m = manifest.value;
      if (!m || !scene) return;
      const { parts, layer } = await readRoom(data, r, roomLayer(r), m);
      // Closed, removed or replaced while it was loading.
      if (!scene || !rooms.value.some((x) => x.file === r.file)) return;
      scene.addRoom(parts);
      const now = manifest.value!;
      manifest.value = { ...now, layers: [...now.layers, layer], elements: [...now.elements, ...parts.map((p) => p.el)] };
      applyLooks();
      roomState.delete(r.id);
    } catch (e) {
      roomState.set(r.id, e instanceof Error ? e.message : String(e));
    } finally {
      if (roomState.get(r.id) === 'loading') roomState.delete(r.id);
    }
  }

  function closeRoom(id: string) {
    const layer = roomLayer({ id });
    const m = manifest.value;
    if (!m?.layers.some((l) => l.id === layer)) return;
    wanted.delete(id);
    const gone = new Set(m.elements.filter((e) => e.layer === layer).map((e) => e.uid));
    selection.value = new Set([...selection.value].filter((u) => !gone.has(u)));
    view.hidden = new Set([...view.hidden].filter((u) => !gone.has(u)));
    if (hovered.value && gone.has(hovered.value.el.uid)) hovered.value = null;
    if (view.isolated && [...view.isolated].every((u) => gone.has(u))) view.isolated = null;
    scene?.setHover(null);
    scene?.removeLayer(layer);
    manifest.value = { ...m, layers: m.layers.filter((l) => l.id !== layer), elements: m.elements.filter((e) => e.layer !== layer) };
    applyLooks();
  }

  /** Called whenever the list from the Pi changes. A replaced room that was open is opened again. */
  function setRooms(list: Room[]) {
    const before = rooms.value;
    rooms.value = list;
    for (const old of before) {
      const now = list.find((r) => r.id === old.id);
      if (now?.file === old.file) continue;
      const open = roomShown(old) !== 'off';
      closeRoom(old.id);
      if (now && open) void showRooms([now]);
    }
    if (status.value === 'ready') openHash();
    if (list.length && !restored) {
      restored = true;
      if (wantsFurniture()) void showRooms(list);
    }
  }
  let restored = false;

  const roomOf = (uid: string) => rooms.value.find((r) => r.objects.some((o) => o.uid === uid));

  /** Rooms asked for, loaded or not. Taking one out stops it from appearing once it has loaded. */
  const wanted = reactive(new Set<string>());
  const waiting = (r: Room) => wanted.has(r.id) && !roomLoaded(r);
  const roomShown = (r: Room): Shown => (roomLoaded(r) ? shownOf(layerItems(roomLayer(r)), view.hidden) : wanted.has(r.id) ? 'on' : 'off');
  const roomLevel = (r: Room) => (roomLoaded(r) ? levelOf(layerItems(roomLayer(r))) : levelFromName(r.name, manifest.value?.levels ?? []));

  /** Shows rooms without moving the camera, those on the floor being looked at first. */
  async function showRooms(list: Room[]) {
    for (const r of list) wanted.add(r.id);
    setShown(list.flatMap((r) => layerItems(roomLayer(r))), true);
    const levels = manifest.value?.levels.map((l) => l.id) ?? [];
    const height = scene?.standing ?? null;
    const here = levels.indexOf((height === null ? floor.value : levelAt(height + 0.1, manifest.value!.levels)) ?? levels[0]!);
    const away = (r: Room) => Math.abs(levels.indexOf(roomLevel(r) ?? '') - here);
    const order = list.filter((r) => !roomLoaded(r)).sort((a, b) => away(a) - away(b));
    for (const r of order) {
      if (!wanted.has(r.id)) continue;
      await openRoom(r);
      if (!roomLoaded(r)) wanted.delete(r.id);
      else if (!wanted.has(r.id)) setShown(layerItems(roomLayer(r)), false);
    }
  }
  function hideRooms(list: Room[]) {
    for (const r of list) {
      wanted.delete(r.id);
      if (roomState.get(r.id) !== 'loading') roomState.delete(r.id);
    }
    const items = list.flatMap((r) => layerItems(roomLayer(r)));
    // Undo must not bring back a single chair from a room that is switched off.
    steps = forget(steps, new Set(items.map((e) => e.uid)));
    setShown(items, false);
  }
  const toggleRooms = (list: Room[]) => (list.every((r) => roomShown(r) === 'on') ? hideRooms(list) : void showRooms(list));

  /** All scanned rooms at once. */
  const furniture = computed(() => ({
    on: rooms.value.some((r) => roomShown(r) !== 'off'),
    waiting: rooms.value.filter(waiting).length,
    failed: rooms.value.filter((r) => (roomState.get(r.id) ?? 'loading') !== 'loading').length,
  }));
  /** Everything in rooms that are switched off as a whole: that is a choice of its own, which "Show all" leaves alone. */
  const furnitureOff = computed(() => new Set(
    rooms.value.filter((r) => roomLoaded(r) && roomShown(r) === 'off').flatMap((r) => layerItems(roomLayer(r)).map((e) => e.uid)),
  ));
  function toggleFurniture() {
    const on = !furniture.value.on;
    rememberFurniture(on);
    if (on) void showRooms(rooms.value);
    else hideRooms(rooms.value);
  }

  /** Goes to look at one room, with the house cut open at its floor. */
  async function showRoom(r: Room) {
    await showRooms([r]);
    const around = union(layerItems(roomLayer(r)));
    if (!around) return;
    view.isolated = null;
    box.value = null;
    showFloor(roomLevel(r));
    scene?.fitRegion({ min: around.min, max: [around.max[0], cut.value, around.max[2]] });
  }

  /** Cuts the house open at a floor, unless it is already cut: a room can't be seen from outside. */
  function openUp(id: string | null, height = 0): boolean {
    if (!id || floor.value || box.value || view.isolated || walk.value === 'on') return false;
    showFloor(id);
    if (level.value) cut.value = Math.min(level.value.to, Math.max(cut.value, height + 0.05));
    return true;
  }

  async function goTo(uid: string, add = false) {
    const room = byUid.value.has(uid) ? undefined : roomOf(uid);
    if (room && status.value === 'ready') await openRoom(room);
    const el = byUid.value.get(uid);
    if (!el) return;
    if (walk.value === 'on' && !add) stopWalk();
    if (el.layer.startsWith('room:')) openUp(el.level, el.max[1]);
    reveal([el]);
    pick(uid, add);
    if (!add) scene?.fit([uid]);
  }

  function selectMany(els: HouseElement[]) {
    reveal(els);
    selection.value = new Set(els.map((e) => e.uid));
    scene?.fit([...selection.value]);
  }

  function isolate(uids = [...selection.value]) {
    if (!uids.length) return;
    view.hidden = new Set([...view.hidden].filter((u) => !uids.includes(u)));
    view.isolated = new Set(uids);
    const els = uids.flatMap((u) => byUid.value.get(u) ?? []);
    if (els.some((e) => !overlaps(region.value, e.min, e.max))) { floor.value = null; box.value = null; }
    scene?.fit(uids);
  }

  let steps: HideStep[] = [];
  /** Says what was just hidden, with a button to undo it. */
  const justHid = ref('');
  let offer = 0;
  function hide() {
    const els = selected.value;
    if (!els.length) return;
    steps = [...steps, els.map((e) => e.uid)];
    view.hidden = new Set([...view.hidden, ...selection.value]);
    selection.value = new Set();
    justHid.value = els.length === 1 ? elementName(els[0]!) : `${els.length} objects`;
    clearTimeout(offer);
    offer = window.setTimeout(() => { justHid.value = ''; }, OFFER);
  }

  function undoHide() {
    const { back, left } = undoStep(steps, view.hidden);
    steps = left;
    justHid.value = '';
    show(back.flatMap((u) => byUid.value.get(u) ?? []));
  }

  /** Everything hidden, the latest first, apart from rooms that are switched off. */
  const hiddenNow = computed(() => [...view.hidden].reverse().filter((u) => !furnitureOff.value.has(u)).flatMap((u) => byUid.value.get(u) ?? []));
  function show(els: readonly HouseElement[]) {
    setShown(els, true);
    justHid.value = '';
  }

  function showFloor(id: string | null) {
    floor.value = id;
    const l = level.value;
    if (l) {
      cut.value = l.elevation + CUT;
      const b = houseBounds();
      scene?.turnTo(0.5, 0.55);
      scene?.fitRegion({ min: b.min, max: [b.max[0], cut.value, b.max[2]] });
    }
  }

  function toggleBox() {
    if (box.value) { box.value = null; return; }
    const around = union(selected.value);
    box.value = around ? grow(around, 0.4) : grow(houseBounds(), 0.1);
    if (around) scene?.fitRegion(box.value);
  }

  function showAll() {
    view.hidden = new Set(furnitureOff.value);
    justHid.value = '';
    view.isolated = null;
    floor.value = null;
    box.value = null;
  }

  function home(animate = true) {
    scene?.turnTo(0.75, 1.1, animate);
    scene?.fitRegion(houseBounds(), animate);
  }

  function top() {
    scene?.turnTo(0, 0);
    scene?.fitRegion(houseBounds());
  }

  // ---- Walking ----
  let listWas = false;
  watch(walk, (now) => { if (now === 'off' && listWas) listOpen.value = true; });
  function startWalk() {
    walk.value = 'placing';
    walkHint.value = '';
    setSelecting(false);
    listWas = listOpen.value && wide.matches;
    listOpen.value = false;
    // From outside, the only place to stand would be the roof.
    if (!floor.value) showFloor(manifest.value!.levels[0]!.id);
  }

  function walkFrom(x: number, y: number) {
    const spot = scene?.spotAt(x, y);
    if (!spot) return;
    // Walls cut open for the plan must be whole again before anyone walks among them.
    view.isolated = null;
    floor.value = null;
    box.value = null;
    void nextTick(() => {
      if (scene?.startWalk(spot)) walk.value = 'on';
      else {
        showFloor(levelAt(spot.y, manifest.value!.levels));
        walkHint.value = 'There’s no floor there. ';
      }
    });
  }

  function stopWalk() {
    setSelecting(false);
    if (walk.value === 'placing') { walk.value = 'off'; return; }
    const height = scene?.stopWalk();
    walk.value = 'off';
    if (height == null) return;
    const id = levelAt(height + 0.1, manifest.value!.levels);
    floor.value = id;
    if (level.value) cut.value = level.value.elevation + CUT;
  }

  function dispose() {
    removeEventListener('hashchange', openHash);
    clearTimeout(offer);
    scene?.dispose();
    scene = null;
  }

  return {
    manifest, status, error, progress, selection, selected, hovered, selecting, setSelecting, multi, view, floor, cut, level, box, changed, byUid, listOpen,
    rooms, roomState, roomLoaded, roomLayer, roomOf, roomShown, roomLevel, setRooms, toggleRooms, showRoom, furniture, toggleFurniture,
    layerItems, toggleShown,
    walk, walkHint, startWalk, stopWalk, steer: (i: Parameters<HouseScene['steer']>[0]) => scene?.steer(i),
    start, dispose, pick, goTo, selectMany, isolate, hide, undoHide, justHid, hiddenNow, show, showFloor, toggleBox, showAll, home, top,
    fitSelection: () => scene?.fit([...selection.value]),
    name: elementName,
  };
}
export type Viewer = ReturnType<typeof useViewer>;
