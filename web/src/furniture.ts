/** Whether this device wants the scanned rooms shown when the viewer opens. Off at first: they take a while to download. */
export function wantsFurniture(): boolean {
  try { return localStorage.getItem('furniture') === 'on'; } catch { return false; }
}

export function rememberFurniture(on: boolean): void {
  try { localStorage.setItem('furniture', on ? 'on' : 'off'); } catch { /* storage is switched off: lasts until the page closes */ }
}
