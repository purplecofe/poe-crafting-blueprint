import { useCallback, useEffect, useRef, useState } from 'react';

/** Height of `#top`, which covers the top of the view on wide screens. */
export const TOP_BAR = 48;
/** Space `#bar` takes at the bottom of the view; it wraps to more lines on long routes. */
const bottomBar = () => (document.getElementById('bar')?.offsetHeight ?? 56) + 34;
const NARROW = '(max-width: 760px)';

export function useNarrow() {
  const [narrow, set] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => set(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** Animate the next camera move. */
function glide(world: HTMLElement) {
  world.classList.add('glide');
  setTimeout(() => world.classList.remove('glide'), 460);
}

/**
 * Pan/zoom camera plus wires drawn from the DOM shape `.row > .n-wrap > .n` and `.row > .kids`.
 * On narrow screens the same DOM is a normal scrolling outline, so the camera stays idle.
 */
export function useCanvas(narrow: boolean) {
  const view = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const wire = useRef<SVGSVGElement>(null);
  const cam = useRef({ x: 0, y: 0, z: 0.8 });
  const held = useRef<{ el: Element; left: number; top: number } | null>(null);
  const heroAt = useRef<{ l: number; t: number } | null>(null);

  const apply = () => {
    const { x, y, z } = cam.current;
    if (world.current) world.current.style.transform = `translate(${x}px,${y}px) scale(${z})`;
  };
  const box = (el: Element) => {
    const a = el.getBoundingClientRect();
    const w = world.current!.getBoundingClientRect();
    const z = w.width / world.current!.offsetWidth || 1;
    return { l: (a.left - w.left) / z, t: (a.top - w.top) / z, w: a.width / z, h: a.height / z };
  };

  /** Put the held node back where it was, now that everything around it has changed size. */
  const settle = () => {
    const h = held.current;
    held.current = null;
    if (!h?.el.isConnected) return;
    const r = h.el.getBoundingClientRect();
    if (narrow) {
      scrollBy({ top: r.top - h.top, behavior: 'instant' });
      return;
    }
    cam.current.x -= r.left - h.left;
    cam.current.y -= r.top - h.top;
    apply();
  };

  const draw = useCallback(() => {
    const w = world.current;
    if (!w || !wire.current) return;
    if (narrow) {
      w.style.transform = '';
      wire.current.replaceChildren();
      heroAt.current = null;
      settle();
      return;
    }
    const hero = w.querySelector('#hero');
    if (!hero) return;
    const h = box(hero);
    // Branches grow to the left too, so hold the weapon still on screen.
    if (heroAt.current) {
      cam.current.x -= (h.l - heroAt.current.l) * cam.current.z;
      cam.current.y -= (h.t - heroAt.current.t) * cam.current.z;
    }
    heroAt.current = { l: h.l, t: h.t };
    apply();
    settle();

    const parts: string[] = [];
    const wireTo = (from: Element, target: Element, left: boolean) => {
      const a = box(from);
      const y1 = a.t + Math.min(a.h / 2, 160);
      const b = box(target);
      const [x1, x2] = left ? [a.l, b.l + b.w] : [a.l + a.w, b.l];
      const y2 = b.t + Math.min(b.h / 2, 160);
      const dir = left ? -1 : 1;
      const m = x1 + 26 * dir;
      const r = Math.min(12, Math.abs(y2 - y1) / 2);
      const s = Math.sign(y2 - y1);
      parts.push(
        r < 1
          ? `M${x1} ${y1}H${x2}`
          : `M${x1} ${y1}H${m - r * dir}Q${m} ${y1} ${m} ${y1 + s * r}V${y2 - s * r}Q${m} ${y2} ${m + r * dir} ${y2}H${x2}`
      );
    };
    const link = (from: Element, kids: Element, left: boolean) => {
      for (const kid of kids.children) {
        const target = kid.querySelector('.n');
        if (target) wireTo(from, target, left);
      }
    };
    w.querySelectorAll('.row').forEach((row) => {
      const kids = row.querySelector(':scope > .kids');
      const from = row.querySelector(':scope > .n-wrap > .n');
      if (kids && from) link(from, kids, !!row.closest('.choices'));
    });
    for (const cls of ['choices', 'route']) {
      const kids = w.querySelector(`:scope > .${cls}`);
      if (kids) link(hero, kids, cls === 'choices');
    }
    // In the step-by-step view the chosen outcome leads around the right side and down to the step below.
    w.querySelectorAll('.path > .situation').forEach((step) => {
      const from = step.querySelector('.out.chosen');
      const to = step.nextElementSibling?.querySelector('.n');
      if (!from || !to) return;
      const a = box(from);
      const b = box(to);
      const [x1, y1] = [a.l + a.w, a.t + a.h / 2];
      const [lane, x2, turn, r] = [x1 + 30, b.l + b.w / 2, b.t - 40, 12];
      parts.push(
        `M${x1} ${y1}H${lane - r}Q${lane} ${y1} ${lane} ${y1 + r}V${turn - r}Q${lane} ${turn} ${lane - r} ${turn}` +
          `H${x2 + r}Q${x2} ${turn} ${x2} ${turn + r}V${b.t}`
      );
    });
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', parts.join(''));
    wire.current.replaceChildren(path);
  }, [narrow]);

  const focus = useCallback(
    (el: Element | null, opts: { z?: number; fx?: number; top?: number; instant?: boolean } = {}) => {
      if (!el) return;
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (narrow) {
        el.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
        return;
      }
      const b = box(el);
      const room = innerHeight - bottomBar() - TOP_BAR;
      const z = opts.z ?? Math.min(0.95, (innerWidth * 0.94) / b.w, (room * 0.94) / b.h);
      cam.current = {
        z,
        x: innerWidth * (opts.fx ?? 0.5) - (b.l + b.w / 2) * z,
        y: opts.top !== undefined ? TOP_BAR + opts.top - b.t * z : TOP_BAR + room / 2 - (b.t + b.h / 2) * z,
      };
      if (!calm && !opts.instant) glide(world.current!);
      apply();
    },
    [narrow]
  );

  /** Nudge the camera just enough to show `el` with the node it hangs from, and the top of the hero if both fit. */
  const reveal = useCallback(
    (el: Element | null, instant = false) => {
      if (!el || narrow) return;
      const b = box(el);
      const c = cam.current;
      const z = Math.min(c.z, (innerWidth - 40) / (b.w + 250));
      const left = Math.max(20, c.x + b.l * c.z);
      const lowest = Math.max(TOP_BAR + 20, innerHeight - bottomBar() - 10 - b.h * z);
      let top = Math.min(Math.max(TOP_BAR + 20, c.y + b.t * c.z), lowest);
      // A long panel pushes the hero under the top bar, where its starting item cannot be clicked.
      const hero = world.current!.querySelector('#hero');
      if (hero) top = Math.min(Math.max(top, TOP_BAR + 20 + (b.t - box(hero).t) * z), lowest);
      const x = Math.min(left, innerWidth - 20 - (b.w + 250) * z) - b.l * z;
      const y = top - b.t * z;
      if (Math.abs(x - c.x) + Math.abs(y - c.y) < 1 && z === c.z) return;
      cam.current = { x, y, z };
      if (!instant) glide(world.current!);
      apply();
    },
    [narrow]
  );

  /** Call before a change that resizes every node. Keeps `el` in place, or the node nearest the middle if it is off screen. */
  const hold = (el: Element | null) => {
    const onScreen = (r: DOMRect) => r.bottom > TOP_BAR && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    const distance = (r: DOMRect) =>
      Math.hypot(Math.max(r.left - innerWidth / 2, innerWidth / 2 - r.right, 0), Math.max(r.top - innerHeight / 2, innerHeight / 2 - r.bottom, 0));
    const nodes = el && onScreen(el.getBoundingClientRect()) ? [el] : [...world.current!.querySelectorAll('.n')];
    const [nearest] = nodes.map((n) => ({ el: n, r: n.getBoundingClientRect() })).sort((a, b) => distance(a.r) - distance(b.r));
    held.current = nearest && { el: nearest.el, left: nearest.r.left, top: nearest.r.top };
  };

  const zoom = (f: number, cx = innerWidth / 2, cy = innerHeight / 2) => {
    const c = cam.current;
    const z = Math.min(1.6, Math.max(0.06, c.z * f));
    cam.current = { z, x: cx - ((cx - c.x) * z) / c.z, y: cy - ((cy - c.y) * z) / c.z };
    apply();
  };

  useEffect(() => {
    const v = view.current;
    if (!v || narrow) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || (!e.shiftKey && Math.abs(e.deltaX) < 1)) {
        zoom(Math.exp(-e.deltaY * 0.0014), e.clientX, e.clientY);
      } else {
        cam.current.x -= e.deltaX || e.deltaY;
        apply();
      }
    };
    const pts = new Map<number, [number, number]>();
    let moved = 0;
    let spread = 0;
    const down = (e: PointerEvent) => {
      moved = 0;
      spread = 0;
      if (!(e.target as Element).closest('input')) pts.set(e.pointerId, [e.clientX, e.clientY]);
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p[0];
      const dy = e.clientY - p[1];
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      moved += Math.abs(dx) + Math.abs(dy);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (spread) zoom(d / spread, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        spread = d;
        return;
      }
      cam.current.x += dx;
      cam.current.y += dy;
      apply();
    };
    const up = (e: PointerEvent) => pts.delete(e.pointerId);
    // A drag that ends on a button must not press it.
    const click = (e: MouseEvent) => {
      if (moved > 6 && e.detail > 0) {
        e.stopPropagation();
        e.preventDefault();
      }
      moved = 0;
    };
    // Keyboard focus scrolls the clipped view; turn that into camera movement.
    const unscroll = () => {
      const { scrollLeft, scrollTop } = v;
      if (!scrollLeft && !scrollTop) return;
      v.scrollTo(0, 0);
      cam.current.x -= scrollLeft;
      cam.current.y -= scrollTop;
      apply();
    };
    v.addEventListener('wheel', wheel, { passive: false });
    v.addEventListener('pointerdown', down);
    v.addEventListener('click', click, true);
    v.addEventListener('scroll', unscroll);
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    return () => {
      v.removeEventListener('wheel', wheel);
      v.removeEventListener('pointerdown', down);
      v.removeEventListener('click', click, true);
      v.removeEventListener('scroll', unscroll);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
  }, [narrow]);

  return { view, world, wire, draw, focus, reveal, hold, zoom };
}
