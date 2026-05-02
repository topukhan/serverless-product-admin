import { escapeHtml } from '../lib/dom.js';

const AUTOPLAY_MS = 5500;

export function BannerCarousel(slides) {
  if (!slides || slides.length === 0) return null;

  let current = 0;
  let timer = null;
  let progressTimer = null;

  // Outer wrapper provides container padding and breathing room from the
  // viewport edges. The actual carousel sits inside as a rounded card.
  const wrap = document.createElement('section');
  wrap.className = 'container-x pt-4 sm:pt-6';

  const el = document.createElement('div');
  el.className = 'relative overflow-hidden rounded-2xl w-full';
  el.style.background = 'var(--color-surface)';
  el.style.boxShadow = '0 1px 2px rgb(0 0 0 / 0.04), 0 8px 24px rgb(0 0 0 / 0.06)';
  // Mobile: compact 280px. Desktop: scales up to a cinematic max.
  // clamp() avoids the aspect-ratio + min-height conflict that made the
  // box grow wider than its container on narrow viewports.
  el.style.height = 'clamp(280px, 38vw, 540px)';
  wrap.appendChild(el);

  const track = document.createElement('div');
  track.className = 'flex h-full';
  track.style.transition = 'transform 600ms cubic-bezier(0.22, 0.61, 0.36, 1)';
  slides.forEach((slide) => track.appendChild(buildSlide(slide)));
  el.appendChild(track);

  // Progress-bar indicators — thin pills that fill on the active slide.
  const indicators = document.createElement('div');
  indicators.className = 'absolute bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2 flex gap-1.5 z-10';
  slides.forEach((_, i) => {
    const dot = document.createElement('button');
    dot.setAttribute('aria-label', `Go to slide ${i + 1}`);
    dot.className = 'group relative overflow-hidden rounded-full transition-all duration-300';
    dot.style.cssText = `
      width: 28px; height: 4px;
      background: rgb(255 255 255 / 0.35);
      border: none; cursor: pointer; padding: 0;
    `;
    const fill = document.createElement('span');
    fill.className = 'block absolute inset-y-0 left-0';
    fill.style.cssText = `
      width: 0%; background: #fff;
      transition: width 0ms linear;
    `;
    dot.appendChild(fill);
    dot.addEventListener('click', () => { resetAuto(); goTo(i); });
    indicators.appendChild(dot);
  });
  el.appendChild(indicators);

  if (slides.length > 1) {
    const prev = arrowBtn('left');
    const next = arrowBtn('right');
    prev.addEventListener('click', () => { resetAuto(); goTo(current - 1); });
    next.addEventListener('click', () => { resetAuto(); goTo(current + 1); });
    el.append(prev, next);
  }

  function paintIndicators() {
    indicators.querySelectorAll('button').forEach((dot, i) => {
      const fill = dot.querySelector('span');
      if (i === current) {
        dot.style.width = '40px';
        // Reset then animate fill across AUTOPLAY_MS while autoplay runs.
        fill.style.transition = 'width 0ms linear';
        fill.style.width = '0%';
        // Force reflow so the transition restarts cleanly.
        fill.offsetWidth;
        if (timer) {
          fill.style.transition = `width ${AUTOPLAY_MS}ms linear`;
          fill.style.width = '100%';
        } else {
          fill.style.transition = 'width 200ms ease';
          fill.style.width = '100%';
        }
      } else {
        dot.style.width = '28px';
        fill.style.transition = 'width 200ms ease';
        fill.style.width = '0%';
      }
    });
  }

  function goTo(n) {
    current = ((n % slides.length) + slides.length) % slides.length;
    track.style.transform = `translateX(-${current * 100}%)`;
    paintIndicators();
  }

  function startAuto() {
    if (slides.length < 2) return;
    timer = setInterval(() => goTo(current + 1), AUTOPLAY_MS);
    paintIndicators();
  }
  function stopAuto() {
    clearInterval(timer); timer = null;
    clearInterval(progressTimer); progressTimer = null;
  }
  function resetAuto() { stopAuto(); startAuto(); }

  el.addEventListener('mouseenter', stopAuto);
  el.addEventListener('mouseleave', startAuto);

  // Swipe support — works on touch devices, respects momentum.
  let touchX = null;
  el.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) < 40) return;
    resetAuto();
    goTo(dx < 0 ? current + 1 : current - 1);
  }, { passive: true });

  goTo(0);
  startAuto();
  return wrap;
}

function resolveHref(slide) {
  if (slide.cta_type === 'product'  && slide.cta_product_id)  return `#/product/${slide.cta_product_id}`;
  if (slide.cta_type === 'category' && slide.cta_category_id) return `#/products?cat=${slide.cta_category_id}`;
  return escapeHtml(slide.cta_url || '#/products');
}

function buildSlide(slide) {
  const align = slide.text_align || 'left';
  const alignWrap = align === 'center'
    ? 'items-center text-center mx-auto'
    : align === 'right' ? 'items-end text-right ml-auto' : 'items-start text-left';
  const href = resolveHref(slide);

  const el = document.createElement('div');
  el.className = 'w-full h-full shrink-0 relative flex items-center';

  if (slide.image_url) {
    const img = document.createElement('img');
    img.src = slide.image_url;
    img.alt = '';
    img.loading = 'lazy';
    img.className = 'absolute inset-0 w-full h-full object-cover';
    el.appendChild(img);

    // Two-layer overlay: a directional gradient for legibility on the
    // text side, plus a subtle bottom vignette for cinematic depth.
    const overlay = document.createElement('div');
    overlay.className = 'absolute inset-0 pointer-events-none';
    const gradDir = align === 'right' ? 'to left'
                  : align === 'center' ? 'to top'
                  : 'to right';
    overlay.style.background = `
      linear-gradient(${gradDir},
        rgb(15 17 13 / 0.78) 0%,
        rgb(15 17 13 / 0.42) 45%,
        rgb(15 17 13 / 0.08) 75%,
        rgb(15 17 13 / 0) 100%),
      linear-gradient(to top,
        rgb(0 0 0 / 0.25) 0%,
        rgb(0 0 0 / 0) 35%)
    `;
    el.appendChild(overlay);
  } else {
    // Themed gradient fallback when no image is uploaded.
    el.style.background = `
      radial-gradient(120% 80% at 0% 0%, color-mix(in srgb, var(--color-primary) 22%, transparent) 0%, transparent 60%),
      linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-hover) 100%)
    `;
  }

  const inner = document.createElement('div');
  // Outer wrap already supplies container-x; here we use explicit padding
  // that scales up on sm+ to leave clear room for the prev/next arrow
  // buttons (40px arrow + 16px edge inset = ~56px). Without this, long
  // titles can sit behind the arrows on large screens.
  inner.className = `relative z-10 px-5 sm:px-16 lg:px-20 py-12 sm:py-16 w-full h-full flex flex-col justify-center`;

  const block = document.createElement('div');
  block.className = `flex flex-col gap-3 sm:gap-4 max-w-xl ${alignWrap}`;

  const title = document.createElement('h2');
  title.className = 'text-3xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.05]';
  title.style.color = '#fff';
  title.style.textShadow = '0 1px 2px rgb(0 0 0 / 0.25)';
  title.textContent = slide.title;
  block.appendChild(title);

  if (slide.subtitle) {
    const sub = document.createElement('p');
    sub.className = 'text-sm sm:text-base lg:text-lg leading-relaxed';
    sub.style.color = 'rgb(255 255 255 / 0.88)';
    // Cap the subtitle to 3 lines so a long body never crashes the layout.
    sub.style.display = '-webkit-box';
    sub.style.webkitLineClamp = '3';
    sub.style.webkitBoxOrient = 'vertical';
    sub.style.overflow = 'hidden';
    sub.textContent = slide.subtitle;
    block.appendChild(sub);
  }

  if (slide.cta_text) {
    const cta = document.createElement('a');
    cta.href = href;
    cta.className = 'mt-2 sm:mt-3 inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 rounded-full text-sm sm:text-[15px] font-semibold transition self-start';
    cta.style.background = '#fff';
    cta.style.color = 'var(--color-primary)';
    cta.style.boxShadow = '0 4px 12px rgb(0 0 0 / 0.15)';
    if (align === 'center') cta.classList.add('self-center');
    if (align === 'right')  cta.classList.add('self-end');
    cta.innerHTML = `
      <span>${escapeHtml(slide.cta_text)}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"
           class="transition-transform duration-300 group-hover:translate-x-0.5">
        <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
      </svg>
    `;
    cta.addEventListener('mouseenter', () => {
      cta.style.transform = 'translateY(-1px)';
      cta.style.boxShadow = '0 8px 20px rgb(0 0 0 / 0.18)';
    });
    cta.addEventListener('mouseleave', () => {
      cta.style.transform = '';
      cta.style.boxShadow = '0 4px 12px rgb(0 0 0 / 0.15)';
    });
    block.appendChild(cta);
  }

  inner.appendChild(block);
  el.appendChild(inner);
  return el;
}

function arrowBtn(side) {
  const btn = document.createElement('button');
  btn.className = 'absolute top-1/2 -translate-y-1/2 z-10 hidden sm:flex items-center justify-center rounded-full transition-all duration-200';
  btn.style.cssText = `
    width: 40px; height: 40px;
    background: rgb(255 255 255 / 0.18);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    color: #fff;
    border: 1px solid rgb(255 255 255 / 0.18);
    cursor: pointer;
    ${side === 'left' ? 'left: 1rem' : 'right: 1rem'};
  `;
  btn.setAttribute('aria-label', side === 'left' ? 'Previous slide' : 'Next slide');
  btn.innerHTML = side === 'left'
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>`;
  btn.addEventListener('mouseenter', () => {
    btn.style.background = 'rgb(255 255 255 / 0.32)';
    btn.style.transform = 'translateY(-50%) scale(1.06)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.background = 'rgb(255 255 255 / 0.18)';
    btn.style.transform = 'translateY(-50%) scale(1)';
  });
  return btn;
}
