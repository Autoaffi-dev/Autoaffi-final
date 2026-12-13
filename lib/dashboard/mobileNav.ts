type Listener = (open: boolean) => void;

const listeners = new Set<Listener>();
let open = false;

export function subscribeMobileNav(listener: Listener) {
  listener(open);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setMobileNav(next: boolean) {
  open = next;
  for (const listener of listeners) listener(open);
}

export function toggleMobileNav() {
  setMobileNav(!open);
}
