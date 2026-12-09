// Hover-to-play hero videos that rewind on hover out (Home hero, 2026-12).
//
// Desktop (hover + fine pointer): pointer enters the trigger → the video
// plays forward from wherever it is; pointer leaves → it pauses and steps
// backwards to frame 0 from wherever it got to. Re-entering mid-rewind
// cancels the rewind and plays forward from that frame. The video holds its
// last frame at the end (no loop).
// Touch / no hover: the video plays forward while at least half of it is
// on screen and rewinds when it leaves; a tap on the trigger pauses or
// resumes it (the visitor's pause wins until they tap again), and a tap at
// the end replays it from the start.
// Reduced motion: nothing starts by itself (no hover, no in-view play);
// the first frame stays, and a tap or click still plays it.
//
// Markup contract (Webflow):
//   <div data-hover-video data-src="…hosted mp4…"></div>   (a plain Div Block)
//   The script puts a <video> inside the div, sized to fill it (cover). A
//   <video data-hover-video> also works. Don't use Webflow's Video element
//   (w-video w-embed): it is for YouTube/Vimeo and renders nothing for an mp4.
//   Webflow reserves src, muted, playsinline and preload on custom elements,
//   so the script sets them: src from data-src (a plain src also works),
//   muted and playsInline always.
//   Optional on the video: data-hover-video-trigger="<selector>" names the
//   hover area: the closest ancestor matching it, else the first match on
//   the page (e.g. "[data-hover-trigger=left]" on a column that overlays
//   the panel), or "area" when nothing sits on top that could listen: hover
//   is then the pointer being inside the host's own box. Default is the
//   host itself (or a <video> host's parent). data-hover-video-rate="1.5" sets the rewind speed
//   (seconds of video per second, default 1.5).
//   data-hover-video-loop: no hover at all. The video loads once it nears
//   the screen, then loops muted while at least half of it is on screen and
//   pauses when it leaves (the Home phone card). A tap pauses / resumes;
//   reduced motion keeps the first frame until a tap.
//   data-hover-video-loop="(max-width: 991px)": a media query. While it
//   matches, the hover panel behaves like the loop card (autoplays on a
//   loop in view, on mouse or touch); otherwise it is the usual hover
//   video. Home's tablet cards use this.
// lazy-videos.ts skips [data-hover-video], so it never autoplays these.
//
// Reverse playback: browsers can't play backwards, so the rewind sets
// currentTime once per animation frame, and only after the previous seek
// has finished, so seeks never pile up on slower machines.

const SELECTOR = '[data-hover-video]';
const DEFAULT_REWIND_RATE = 1.5;

type Controller = {
  forward(): void;
  rewind(): void;
  stop(): void;
};

function attach(video: HTMLVideoElement): Controller {
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.loop = false;
  video.autoplay = false;

  const rate = parseFloat(video.dataset.hoverVideoRate || '') || DEFAULT_REWIND_RATE;
  let raf = 0;
  let last = 0;

  const cancelRewind = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  const step = (now: number) => {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    if (!video.seeking) {
      const next = Math.max(0, video.currentTime - dt * rate);
      video.currentTime = next;
      if (next <= 0) {
        raf = 0;
        return;
      }
    }
    raf = requestAnimationFrame(step);
  };

  return {
    forward() {
      cancelRewind();
      if (video.ended || video.currentTime >= (video.duration || Infinity)) return;
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    },
    rewind() {
      video.pause();
      cancelRewind();
      if (video.currentTime <= 0) return;
      last = 0;
      raf = requestAnimationFrame(step);
    },
    stop() {
      cancelRewind();
      video.pause();
    },
  };
}

// The trigger may sit outside the video's ancestors: on Home the panels are
// pointer-events: none under the copy columns, so the hover lands on
// .home-hero-left / .home-hero-right, not on the panel.
function triggerFor(host: HTMLElement): HTMLElement | null {
  const sel = host.dataset.hoverVideoTrigger?.trim();
  if (!sel) return host instanceof HTMLVideoElement ? host.parentElement : host;
  try {
    return host.closest<HTMLElement>(sel) || document.querySelector<HTMLElement>(sel);
  } catch {
    return null;
  }
}

// The <video> to drive: the host itself, a <video> already inside it, or a
// new one filling the host. A created video carries data-hover-video too, so
// lazy-videos.ts skips it.
function videoFor(host: HTMLElement): HTMLVideoElement | null {
  if (host instanceof HTMLVideoElement) return host;
  const existing = host.querySelector('video');
  if (existing) return existing;
  if (!host.getAttribute('data-src')) return null;
  const video = document.createElement('video');
  video.setAttribute('data-hover-video', '');
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;';
  host.appendChild(video);
  return video;
}

export function initHoverVideo() {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR));
  if (!hosts.length) return;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');

  hosts.forEach((host) => {
    const loopAttr = host.getAttribute('data-hover-video-loop');
    if (loopAttr !== null && !loopAttr.trim()) {
      initLoop(host, reduce);
      return;
    }
    let loopMq: MediaQueryList | null = null;
    try {
      loopMq = loopAttr ? window.matchMedia(loopAttr) : null;
    } catch {
      loopMq = null;
    }
    const looping = () => !!loopMq?.matches;
    const video = videoFor(host);
    if (!video) return;
    // data-hover-video-trigger="area": no element to listen on (something
    // else covers the panel), so hover is the pointer being inside the
    // host's own box, checked on pointermove and scroll.
    const areaMode = host.dataset.hoverVideoTrigger?.trim() === 'area';
    const trigger = areaMode ? null : triggerFor(host);
    if (!areaMode && !trigger) return;
    const ctl = attach(video);
    video.loop = looping();
    let inView = false;
    let visitorPaused = false;

    // muted + playsInline before any src, so iOS treats play() as allowed
    // inline autoplay. Load enough to paint the first frame; Safari shows
    // nothing at preload="metadata" until data arrives.
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    if (video.preload !== 'auto') video.preload = 'auto';
    // src only once the host nears the screen: a panel hidden at this
    // breakpoint (display: none never intersects) downloads nothing, so
    // phones skip the desktop panel videos.
    const dataSrc = host.getAttribute('data-src');
    const load = () => {
      if (dataSrc && !video.getAttribute('src')) {
        video.src = dataSrc;
        host.removeAttribute('data-src');
      }
    };
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) load();
        },
        { rootMargin: '300px 0px' },
      ).observe(host);
    } else load();

    const enter = () => {
      if (!canHover.matches || looping() || reduce.matches) return;
      ctl.forward();
    };
    const leave = () => {
      if (!canHover.matches || looping()) return;
      ctl.rewind();
    };
    // Touch: tap pauses / resumes. A tap that lands on a link or button
    // is left alone.
    const tap = (e: Event) => {
      if (canHover.matches && !looping()) return;
      if ((e.target as Element).closest('a, button')) return;
      if (video.paused) {
        visitorPaused = false;
        // At the end, a tap replays from the start.
        if (video.ended || video.currentTime >= video.duration - 0.05) video.currentTime = 0;
        ctl.forward();
      } else {
        visitorPaused = true;
        ctl.stop();
      }
    };

    if (trigger) {
      trigger.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') enter();
      });
      trigger.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') leave();
      });
      trigger.addEventListener('click', tap);
    } else {
      const inside = (x: number, y: number) => {
        const r = host.getBoundingClientRect();
        return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
      };
      let over = false;
      let lastX = -1;
      let lastY = -1;
      const check = () => {
        const now = lastX >= 0 && inside(lastX, lastY);
        if (now === over) return;
        over = now;
        if (now) enter();
        else leave();
      };
      window.addEventListener(
        'pointermove',
        (e) => {
          if (e.pointerType !== 'mouse') return;
          lastX = e.clientX;
          lastY = e.clientY;
          check();
        },
        { passive: true },
      );
      window.addEventListener('scroll', check, { passive: true });
      document.documentElement.addEventListener('pointerleave', () => {
        lastX = lastY = -1;
        check();
      });
      document.addEventListener('click', (e) => {
        if (inside(e.clientX, e.clientY)) tap(e);
      });
    }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
            if (canHover.matches && !looping()) {
              if (!inView) ctl.stop();
              return;
            }
            if (inView) {
              if (!visitorPaused && !reduce.matches) ctl.forward();
            } else {
              visitorPaused = false;
              if (looping()) ctl.stop();
              else ctl.rewind();
            }
          });
        },
        { threshold: [0, 0.5] },
      ).observe(video);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) ctl.stop();
      else if (inView && (!canHover.matches || looping()) && !visitorPaused && !reduce.matches) ctl.forward();
    });

    // play() can run before the src is set or any data has arrived (it
    // then rejects and the video stays paused), so retry once it can play.
    video.addEventListener('canplay', () => {
      if (!video.paused || visitorPaused || reduce.matches || document.hidden) return;
      if (inView && (!canHover.matches || looping())) ctl.forward();
    });

    // Crossing the breakpoint (resize, rotation) switches between the two.
    loopMq?.addEventListener('change', () => {
      visitorPaused = false;
      video.loop = looping();
      if (looping()) {
        if (video.ended) video.currentTime = 0;
        if (inView && !reduce.matches) ctl.forward();
      } else {
        ctl.stop();
        video.currentTime = 0;
      }
    });
  });
}

// data-hover-video-loop: autoplay on a loop while in view, no hover. The src
// is set only when the host first nears the screen, so a card hidden at this
// breakpoint (display: none never intersects) downloads nothing.
function initLoop(host: HTMLElement, reduce: MediaQueryList) {
  const video = videoFor(host);
  if (!video) return;
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.loop = true;
  video.autoplay = false;
  video.preload = 'auto';
  const dataSrc = host.getAttribute('data-src');
  let inView = false;
  let visitorPaused = false;

  const play = () => {
    if (visitorPaused || reduce.matches || !inView || document.hidden) return;
    const p = video.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  };
  const load = () => {
    if (dataSrc && !video.getAttribute('src')) {
      video.src = dataSrc;
      host.removeAttribute('data-src');
    }
  };

  host.addEventListener('click', (e) => {
    if ((e.target as Element).closest('a, button')) return;
    if (video.paused) {
      visitorPaused = false;
      load();
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else {
      visitorPaused = true;
      video.pause();
    }
  });

  if (!('IntersectionObserver' in window)) {
    load();
    inView = true;
    play();
    return;
  }
  new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) load();
    },
    { rootMargin: '300px 0px' },
  ).observe(host);
  new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        if (inView) play();
        else video.pause();
      });
    },
    { threshold: [0, 0.5] },
  ).observe(host);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause();
    else play();
  });
  video.addEventListener('canplay', () => {
    if (video.paused) play();
  });
}
