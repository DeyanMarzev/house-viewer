import { computed, reactive, ref, shallowRef, watch } from 'vue';
import { HouseScene } from './HouseScene';
import { theme } from '../theme';
import { everything, floorRegion, grow, intersect, overlaps, union, type Region } from './region';
import { elementName, type HouseElement, type Manifest } from './types';
import { lookOf, type Visibility } from './visibility';

const MODELS = '/models';
/** Where a floor is cut, in metres above it: the usual height for a floor plan. */
const CUT = 1.2;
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
  const multi = ref(false);
  const view = reactive({
    layersOff: new Set<string>(),
    hidden: new Set<string>(),
    isolated: null as Set<string> | null,
    ghost: false,
  });
  const floor = ref<string | null>(null);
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
  const changed = computed(() => !!(view.isolated || view.hidden.size || floor.value || box.value || view.layersOff.size));

  const houseBounds = (): Region =>
    union(manifest.value!.elements.filter((e) => e.layer === 'structure')) ?? { min: [-5, 0, -5], max: [5, 9, 5] };

  function refreshSelection() {
    scene?.setSelection(selection.value);
  }

  async function start(canvas: HTMLCanvasElement) {
    try {
      scene = new HouseScene(canvas, {
        pick: (uid, add) => pick(uid, add || multi.value),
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

  const cutAway = computed(() => new Set(
    floor.value || box.value ? manifest.value?.layers.filter((l) => l.hideWhenCut).map((l) => l.id) : [],
  ));
  watch([view, () => [...cutAway.value].join()], () => {
    const now: Visibility = { ...(view as Omit<Visibility, 'cutAway'>), cutAway: cutAway.value };
    scene?.setLooks((e) => lookOf(e, now));
    refreshSelection();
  });
  watch([region, box], () => scene?.setSection(region.value, box.value));
  watch(selection, () => {
    refreshSelection();
    scene?.setHover(null);
    const only = selection.value.size === 1 ? [...selection.value][0]! : null;
    history.replaceState(null, '', only ? `#object=${encodeURIComponent(only)}` : location.pathname);
  });

  function openHash() {
    const uid = uidFromHash();
    if (uid && byUid.value.has(uid) && !selection.value.has(uid)) goTo(uid);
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

  /** Makes sure objects chosen from a list can be seen, undoing only what hides them. */
  function reveal(els: HouseElement[]) {
    for (const e of els) {
      view.hidden.delete(e.uid);
      if (view.isolated && !view.isolated.has(e.uid)) view.isolated = null;
      if (!view.isolated) view.layersOff.delete(e.layer);
    }
    if (els.some((e) => !overlaps(region.value, e.min, e.max))) {
      floor.value = null;
      box.value = null;
    }
  }

  function goTo(uid: string, add = false) {
    const el = byUid.value.get(uid);
    if (!el) return;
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

  function hide() {
    view.hidden = new Set([...view.hidden, ...selection.value]);
    selection.value = new Set();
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
    view.layersOff = new Set();
    view.hidden = new Set();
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

  function toggleLayer(id: string) {
    if (!view.layersOff.delete(id)) view.layersOff.add(id);
  }

  function dispose() {
    removeEventListener('hashchange', openHash);
    scene?.dispose();
    scene = null;
  }

  return {
    manifest, status, error, progress, selection, selected, hovered, multi, view, floor, cut, level, box, changed, byUid, listOpen,
    start, dispose, pick, goTo, selectMany, isolate, hide, showFloor, toggleBox, showAll, home, top, toggleLayer,
    fitSelection: () => scene?.fit([...selection.value]),
    name: elementName,
  };
}
export type Viewer = ReturnType<typeof useViewer>;
