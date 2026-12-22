<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Target } from '../api';
import { objectTarget, tidyUrl, typeTarget, type Docs } from '../useDocs';
import type { HouseElement } from '../viewer/types';
import ItemRow from './ItemRow.vue';

const props = defineProps<{ element: HouseElement; sameType: number; docs: Docs }>();
const own = computed(() => props.docs.on(objectTarget(props.element)));
const shared = computed(() => props.docs.on(typeTarget(props.element)));

const adding = ref<'link' | 'file' | 'note' | null>(null);
const forType = ref(false);
const title = ref('');
const text = ref('');
const files = ref<File[]>([]);
const busy = ref(false);
const error = ref('');

function open(kind: 'link' | 'file' | 'note' | null) {
  adding.value = kind;
  title.value = text.value = error.value = '';
  files.value = [];
  forType.value = false;
}
// A half-written form must never end up on a different object.
watch(() => props.element.uid, () => open(null));

async function save() {
  const target: Target = forType.value ? typeTarget(props.element) : objectTarget(props.element);
  busy.value = true;
  error.value = '';
  try {
    if (adding.value === 'file') {
      // One at a time, dropping each when saved, so "Add" again only retries what is left.
      while (files.value.length) {
        await props.docs.addFile(target, files.value[0]!);
        files.value = files.value.slice(1);
      }
    } else if (adding.value === 'link') {
      const url = tidyUrl(text.value);
      const host = (URL.canParse(url) && new URL(url).hostname.replace(/^www\./, '')) || url.slice(0, 200);
      await props.docs.add(target, { kind: 'link', title: title.value.trim() || host, url });
    } else await props.docs.add(target, { kind: 'note', title: title.value, body: text.value });
    open(null);
  } catch (e) {
    error.value = (e as Error).message;
  }
  busy.value = false;
}
const choose = (e: Event) => { files.value = [...((e.target as HTMLInputElement).files ?? [])]; };
const reload = () => location.reload();
</script>

<template>
  <section>
    <h3>Links, documents and notes</h3>
    <p v-if="docs.state.value === 'loading'" class="quiet">Loading</p>
    <p v-else-if="docs.state.value === 'offline'" class="quiet">
      The Pi can’t be reached, so these can’t be shown. <button class="link" @click="docs.load()">Try again</button>
    </p>
    <p v-else-if="docs.state.value === 'signedOut'" class="quiet">
      Your sign-in has expired. <button class="link" @click="reload">Sign in again</button>
    </p>
    <template v-else>
      <ul v-if="own.length"><ItemRow v-for="i in own" :key="i.id" :item="i" :docs="docs" /></ul>
      <template v-if="shared.length">
        <h4>For all {{ sameType }} of this type</h4>
        <ul><ItemRow v-for="i in shared" :key="i.id" :item="i" :docs="docs" /></ul>
      </template>
      <p v-if="!own.length && !shared.length && !adding" class="quiet">Nothing attached yet.</p>

      <div v-if="docs.canEdit.value && !adding" class="add">
        <button class="btn" @click="open('link')">Add link</button>
        <button class="btn" @click="open('file')">Add file</button>
        <button class="btn" @click="open('note')">Add note</button>
      </div>
      <form v-if="adding" @submit.prevent="save">
        <template v-if="adding === 'link'">
          <label>Web address<input v-model="text" required inputmode="url" autocomplete="off" placeholder="example.com/boiler" /></label>
          <label>Name (optional)<input v-model="title" maxlength="200" placeholder="Product sheet" /></label>
        </template>
        <label v-else-if="adding === 'file'">PDF or photos, up to 25 MB each
          <input type="file" multiple required accept="application/pdf,image/jpeg,image/png,image/webp" @change="choose" />
        </label>
        <template v-else>
          <label>Name<input v-model="title" required maxlength="200" placeholder="Paint colour" /></label>
          <label>Note<textarea v-model="text" required rows="4" /></label>
        </template>
        <label v-if="sameType > 1" class="check"><input v-model="forType" type="checkbox" /> Attach to all {{ sameType }} of this type</label>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="ends">
          <span />
          <button type="button" class="btn" :disabled="busy" @click="open(null)">Cancel</button>
          <button class="btn primary" :disabled="busy">{{ busy ? 'Saving' : adding === 'file' && files.length > 1 ? `Add ${files.length} files` : 'Add' }}</button>
        </div>
      </form>
    </template>
  </section>
</template>

<style scoped>
section { margin: 4px 0 18px; }
h3 { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
h4 { margin: 12px 0 0; font-size: 13px; font-weight: 500; color: var(--text-muted); }
ul { margin: 0; padding: 0; }
.quiet { margin: 4px 0; color: var(--text-muted); }
.add { display: flex; gap: 6px; margin-top: 10px; }
.add .btn { flex: 1; padding: 0 4px; white-space: nowrap; }
form { margin-top: 10px; }
</style>
