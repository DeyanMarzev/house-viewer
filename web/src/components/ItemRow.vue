<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Item } from '../api';
import { tidyUrl, type Docs } from '../useDocs';

const props = defineProps<{ item: Item; docs: Docs }>();
const editing = ref(false);
const busy = ref(false);
const error = ref('');
const title = ref('');
const text = ref('');

const href = computed(() => (props.item.kind === 'file' ? `/api/files/${props.item.id}` : props.item.url));
const about = computed(() => {
  const i = props.item;
  if (i.kind === 'link') return new URL(i.url!).hostname.replace(/^www\./, '');
  if (i.kind === 'note') return '';
  const kb = (i.size ?? 0) / 1024;
  return `${i.mime === 'application/pdf' ? 'PDF' : 'Photo'}, ${kb < 1000 ? `${Math.max(1, Math.round(kb))} KB` : `${(kb / 1024).toFixed(1)} MB`}`;
});

function edit() {
  title.value = props.item.title;
  text.value = props.item.url ?? props.item.body ?? '';
  error.value = '';
  editing.value = true;
}
async function run(job: () => Promise<unknown>) {
  busy.value = true;
  error.value = '';
  try { await job(); editing.value = false; } catch (e) { error.value = (e as Error).message; }
  busy.value = false;
}
const save = () => run(() => props.docs.change(props.item, {
  title: title.value,
  ...(props.item.kind === 'link' && { url: tidyUrl(text.value) }),
  ...(props.item.kind === 'note' && { body: text.value }),
}));
</script>

<template>
  <li>
    <form v-if="editing" @submit.prevent="save">
      <label>Name<input v-model="title" required maxlength="200" /></label>
      <label v-if="item.kind === 'link'">Web address<input v-model="text" required inputmode="url" /></label>
      <label v-if="item.kind === 'note'">Note<textarea v-model="text" required rows="4" /></label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="ends">
        <button type="button" class="link danger" :disabled="busy" @click="run(() => docs.remove(item))">Move to bin</button>
        <span />
        <button type="button" class="btn" @click="editing = false">Cancel</button>
        <button class="btn primary" :disabled="busy">Save</button>
      </div>
    </form>
    <div v-else class="show">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path v-if="item.kind === 'link'" d="M6.5 9.5l3-3M7 4.5l1.3-1.3a2.8 2.8 0 0 1 4 4L11 8.5M9 11.5l-1.3 1.3a2.8 2.8 0 0 1-4-4L5 7.5" />
        <path v-else-if="item.kind === 'file'" d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13" />
        <path v-else d="M3 4h10M3 8h10M3 12h6" />
      </svg>
      <div class="text">
        <a v-if="href" :href="href" target="_blank" rel="noopener noreferrer">{{ item.title }}</a>
        <strong v-else>{{ item.title }}</strong>
        <p v-if="item.body">{{ item.body }}</p>
        <small v-if="about">{{ about }}</small>
      </div>
      <button v-if="docs.canEdit.value" class="link" :aria-label="`Edit ${item.title}`" @click="edit">Edit</button>
    </div>
  </li>
</template>

<style scoped>
li { list-style: none; padding: 9px 0; border-bottom: 1px solid var(--row-border); }
.show { display: flex; gap: 10px; align-items: flex-start; }
svg { width: 16px; flex: none; margin-top: 2px; fill: none; stroke: var(--text-muted); stroke-width: 1.4; stroke-linejoin: round; stroke-linecap: round; }
.text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
a { color: var(--link); font-weight: 500; text-decoration: none; }
a:hover { text-decoration: underline; }
strong { font-weight: 500; }
p { margin: 2px 0 0; white-space: pre-line; color: var(--text-secondary); }
small { display: block; color: var(--text-muted); }
</style>
