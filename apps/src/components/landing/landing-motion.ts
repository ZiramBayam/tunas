import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

const desktopTiles = [1, 3, 5, 7, 10];
const mobileTiles = [1, 2, 4, 5, 8, 11, 13, 14, 15, 17, 19, 21, 22, 24];

export function mountLandingMotion(root: HTMLDivElement) {
  const stage = root.querySelector<HTMLElement>(".stage");
  const split = root.querySelector<HTMLElement>("#split");
  const grid = root.querySelector<HTMLElement>(".tiles");
  const visual = stage?.parentElement;
  const experience = root.querySelector(".experience");
  const closing = root.querySelector(".close");
  if (!stage || !split || !grid || !visual || !experience || !closing) return;

  gsap.registerPlugin(ScrollTrigger);
  const media = gsap.matchMedia();
  media.add({
    mobile: "(max-width: 670px)",
    desktop: "(min-width: 671px)",
    reduce: "(prefers-reduced-motion: reduce)",
  }, ({ conditions }) => {
    const mobile = conditions?.mobile ?? false;
    const columns = mobile ? 5 : 6;
    const tiles = (mobile ? mobileTiles : desktopTiles).map((index) => {
      const tile = document.createElement("span");
      tile.style.gridColumn = String(index % columns + 1);
      tile.style.gridRow = String(Math.floor(index / columns) + 1);
      return tile;
    });
    grid.replaceChildren(...tiles);

    function alignReceipt() {
      if (!stage || !split || !visual) return;
      const progress = Number(stage.style.getPropertyValue("--transition"));
      const origin = visual.getBoundingClientRect().top;
      const section = split.getBoundingClientRect();
      const height = stage.offsetHeight;
      const held = Math.max(0, (mobile ? 7 : 22) - origin);
      // The final position belongs to the simulator, so it leaves with that section.
      const settled = mobile
        ? section.top - origin - height - 23
        : section.top - origin + (section.height - height) / 2;
      stage.style.setProperty("--stage-offset", gsap.utils.interpolate(held, settled, progress) + "px");
    }

    ScrollTrigger.create({
      trigger: experience, start: "top bottom", end: "bottom top",
      onUpdate: alignReceipt, onRefresh: alignReceipt,
    });
    const handoff = {
      id: "receipt-handoff", trigger: split,
      start: mobile ? "top 82%" : "top 97%",
      end: mobile ? "top 247px" : "top 32%",
      invalidateOnRefresh: true,
    };
    if (conditions?.reduce) {
      gsap.set(tiles, { scaleY: 0 });
      ScrollTrigger.create({
        ...handoff,
        onUpdate: (trigger) => {
          gsap.set(stage, { "--transition": Number(trigger.progress >= 0.72) });
          alignReceipt();
        },
      });
      return;
    }

    const lenis = new Lenis({
      autoRaf: false, syncTouch: false,
      prevent: (node) => node instanceof HTMLInputElement || node instanceof HTMLDialogElement,
    });
    const tick = (seconds: number) => lenis.raf(seconds * 1000);
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(tick);

    gsap.fromTo(root.querySelectorAll(".hero h1 > *"), { y: 24, opacity: 0.18 },
      { y: 0, opacity: 1, duration: 0.8, stagger: 0.1, ease: "power3.out" });
    gsap.timeline({
      scrollTrigger: { id: "tile-reveal", trigger: experience, start: "top top", end: "+=330", scrub: true },
    }).to(tiles, { scaleY: 0, duration: 1, stagger: { amount: 0.44, from: "center" }, ease: "power2.inOut" });
    gsap.fromTo(stage, { "--transition": 0 }, {
      "--transition": 1, ease: "power1.inOut", onUpdate: alignReceipt,
      scrollTrigger: { ...handoff, scrub: true },
    });
    root.querySelectorAll(".chapter").forEach((chapter, index) => {
      gsap.fromTo(chapter.querySelector("img"), { scale: 1.065, yPercent: index === 1 ? -3 : 3 }, {
        scale: 1, yPercent: 0, ease: "none",
        scrollTrigger: { id: `payout-${index + 1}`, trigger: chapter, start: "top 94%", end: "top 37%", scrub: true },
      });
    });
    gsap.fromTo(closing.querySelector(".example"), { y: 21 }, {
      y: 0, ease: "power2.out",
      scrollTrigger: { id: "bid-reveal", trigger: closing, start: "top 86%", end: "top 47%", scrub: true },
    });

    function navigate(event: MouseEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
      const target = link?.hash ? document.getElementById(link.hash.slice(1)) : null;
      if (!link || !target || !root.contains(target)) return;
      event.preventDefault();
      lenis.scrollTo(target, {
        offset: target === split ? (mobile ? -242 : -62) : 0,
        onComplete: () => {
          history.replaceState(null, "", link.hash);
          if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
          target.focus({ preventScroll: true });
        },
      });
    }
    root.addEventListener("click", navigate);
    return () => {
      root.removeEventListener("click", navigate);
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, root);
  let mounted = true;
  void document.fonts.ready.then(() => {
    if (mounted) ScrollTrigger.refresh();
  });
  return () => {
    mounted = false;
    media.revert();
  };
}
