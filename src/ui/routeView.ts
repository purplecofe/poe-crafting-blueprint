/** `steps` groups the route by method, every one growing out of the item; `path` shows one way through it, step after step. */
export type RouteView = 'steps' | 'path';

const VIEW_KEY = 'poe2_route_view_v1';

export function loadRouteView(): RouteView {
  try {
    if (localStorage.getItem(VIEW_KEY) === 'path') return 'path';
  } catch {}
  return 'steps';
}

export function saveRouteView(view: RouteView): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {}
}
