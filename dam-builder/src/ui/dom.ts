type Child = Node | string | null | undefined | false;
/** Tiny element builder. Strings become text nodes, never markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'value') (e as unknown as { value: unknown }).value = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((c): c is Node | string => !!c));
  return e;
}
/** Size a canvas for the display and return a context in CSS pixels. */
export function context(c: HTMLCanvasElement, height: number): [CanvasRenderingContext2D, number] {
  const w = c.clientWidth || 340, r = Math.min(3, devicePixelRatio);
  c.width = Math.round(w * r); c.height = Math.round(height * r); c.style.height = `${height}px`;
  const g = c.getContext('2d')!; g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, height);
  g.font = '12px "Segoe UI", system-ui, sans-serif';
  return [g, w];
}
