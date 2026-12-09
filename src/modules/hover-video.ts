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
//   <video data-hover-video data-src="…hosted mp4…"></video>
//   Webflow reserves src, muted, playsinline and preload on custom elements,
//   so the script sets them: src from data-src (a plain src also works),
//   muted and playsInline always.
//   Optional on the video: data-hover-video-trigger="<selector>" names the
//   hover area: the closest ancestor matching it, else the first match on
//   the page (e.g. "[data-hover-trigger=left]" on a column that overlays
//   the panel). Default is the video's parent element. data-hover-video-rate="1.5" sets the rewind speed
//   (seconds of video per second, default 1.5).
// lazy-videos.ts skips [data-hover-video], so it never autoplays these.
//
// Reverse playback: browsers can't play backwards, so the rewind sets
// currentTime once per animation frame, and only after the previous seek
// has finished, so seeks never pile up on slower machines.

const SELECTOR = 'video[data-hover-video]';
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
function triggerFor(video: HTMLVideoElement): HTMLElement | null {
  const sel = video.dataset.hoverVideoTrigger?.trim();
  if (!sel) return video.parentElement;
  try {
    return video.closest<HTMLElement>(sel) || document.querySelector<HTMLElement>(sel);
  } catch {
    return null;
  }
}

export function initHoverVideo() {
  const videos = Array.from(document.querySelectorAll<HTMLVideoElement>(SELECTOR));
  if (!videos.length) return;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)');

  videos.forEach((video) => {
    const trigger = triggerFor(video);
    if (!trigger) return;
    const ctl = attach(video);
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
    const dataSrc = video.getAttribute('data-src');
    if (dataSrc && !video.getAttribute('src')) {
      video.src = dataSrc;
      video.removeAttribute('data-src');
    }

    trigger.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse' || !canHover.matches || reduce.matches) return;
      ctl.forward();
    });
    trigger.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse' || !canHover.matches) return;
      ctl.rewind();
    });

    // Touch: tap pauses / resumes. A tap that lands on a link or button
    // inside the trigger is left alone.
    trigger.addEventListener('click', (e) => {
      if (canHover.matches) return;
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
    });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
            if (canHover.matches) {
              if (!inView) ctl.stop();
              return;
            }
            if (inView) {
              if (!visitorPaused && !reduce.matches) ctl.forward();
            } else {
              visitorPaused = false;
              ctl.rewind();
            }
          });
        },
        { threshold: [0, 0.5] },
      ).observe(video);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) ctl.stop();
      else if (inView && !canHover.matches && !visitorPaused && !reduce.matches) ctl.forward();
    });
  });
}
