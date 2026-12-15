/** M-32 - Router por hash (sin dependencias, compatible con navegacion del navegador). */
import { routeFromHash, type RouteDefinition } from './routes.js';

export class HashRouter {
  private listener?: (route: RouteDefinition) => void;

  constructor() {
    window.addEventListener('hashchange', () => this.listener?.(this.current()));
  }

  current(): RouteDefinition {
    return routeFromHash(window.location.hash);
  }

  navigate(id: string): void {
    const hash = `#/${id}`;
    if (window.location.hash === hash) {
      this.listener?.(this.current());
      return;
    }
    window.location.hash = hash;
  }

  onChange(listener: (route: RouteDefinition) => void): void {
    this.listener = listener;
  }
}
