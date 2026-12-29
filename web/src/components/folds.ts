import { ref } from 'vue';

/** What is unfolded in the list. Kept here, so it survives closing the list. */
const open = ref<ReadonlySet<string>>(new Set());
export const isOpen = (key: string) => open.value.has(key);
export function fold(key: string): void {
  const next = new Set(open.value);
  if (!next.delete(key)) next.add(key);
  open.value = next;
}
