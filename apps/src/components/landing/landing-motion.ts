import Lenis from "lenis";

export function mountLandingMotion(root: HTMLDivElement) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let cleanup: (() => void) | undefined;
  function setup() {
    cleanup?.();
    cleanup = undefined;
    if (reduced.matches) return;
    const lenis = new Lenis({
      autoRaf: true, syncTouch: false,
      prevent: (node) => node instanceof HTMLInputElement || node instanceof HTMLDialogElement,
    });
    function navigate(event: MouseEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
      const target = link?.hash ? document.getElementById(link.hash.slice(1)) : null;
      if (!link || !target || !root.contains(target)) return;
      event.preventDefault();
      lenis.scrollTo(target, {
        offset: 0,
        onComplete: () => {
          history.replaceState(null, "", link.hash);
          if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
          target.focus({ preventScroll: true });
        },
      });
    }
    root.addEventListener("click", navigate);
    cleanup = () => {
      root.removeEventListener("click", navigate);
      lenis.destroy();
    };

  }
  setup();
  reduced.addEventListener("change", setup);
  return () => {
    reduced.removeEventListener("change", setup);
    cleanup?.();
  };
}
