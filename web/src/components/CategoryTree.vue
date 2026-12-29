<script setup lang="ts">
import type { Docs } from '../useDocs';
import { shownOf } from '../viewer/groups';
import { elementName, type Category } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';
import { fold, isOpen } from './folds';
import TreeRow from './TreeRow.vue';

const props = defineProps<{ cats: Category[]; depth: number; viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const add = (e: MouseEvent) => e.ctrlKey || e.metaKey || v.multi.value;
</script>

<template>
  <template v-for="c in cats" :key="c.key">
    <TreeRow
      :name="c.name" :depth="depth" :count="c.items.length" :open="isOpen(c.key)" :shown="shownOf(c.items, v.view.hidden)"
      @name="fold(c.key)" @tick="v.toggleShown(c.items)"
    >
      <button v-if="v.selecting.value" class="link" :aria-label="`Select all ${c.name}`" @click="v.selectMany(c.items)">Select</button>
    </TreeRow>
    <template v-if="isOpen(c.key)">
      <TreeRow
        v-for="e in c.items" :key="e.uid" :name="elementName(e)" :depth="depth + 1" :count="e.revitId ?? ''" :open="null"
        :shown="v.view.hidden.has(e.uid) ? 'off' : 'on'" :picked="v.selection.value.has(e.uid)"
        @name="v.goTo(e.uid, add($event))" @tick="v.toggleShown([e])"
      >
        <template v-if="docs.count(e)" #mark><span class="has" :title="`${docs.count(e)} attached`">{{ docs.count(e) }}</span></template>
      </TreeRow>
    </template>
  </template>
</template>

<style scoped>
.has { flex: none; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--nav-bg); color: var(--text); font-size: 12px; text-align: center; }
</style>
