import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { PageFlip } from 'page-flip/dist/js/page-flip.module.js';
import { createAnimationScope } from './animationScope';

export interface ReaderViewHandle {
  next: () => void;
  previous: () => void;
  goTo: (page: number) => void;
  scroll: (amount: number) => void;
  scrollHorizontal: (amount: number) => void;
}

type ViewProps = {
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
  ratio: number;
  onPageChange: (page: number) => void;
  onError: (message: string) => void;
};

function useContainerSize(element: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 900, height: 680 });
  useEffect(() => {
    if (!element.current) return;
    const observer = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) setSize(current => Math.abs(current.width - width) > 2 || Math.abs(current.height - height) > 2 ? { width, height } : current);
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

function cancelledRender(error: unknown) {
  return error instanceof Error && (error.name === 'RenderingCancelledException' || /destroyed|cancelled|Worker was terminated/i.test(error.message));
}

function useSettledZoom(zoom: number) {
  const [settled, setSettled] = useState(zoom);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(zoom), 180);
    return () => clearTimeout(timer);
  }, [zoom]);
  return settled;
}

export const BookView = forwardRef<ReaderViewHandle, ViewProps & { double: boolean }>(function BookView({ pdf, page, zoom, ratio, double, onPageChange, onError }, ref) {
  // Scale existing pages immediately while the hand moves; refine raster
  // resolution once it settles instead of rebuilding PageFlip every frame.
  const settledZoom = useSettledZoom(zoom);
  const viewportRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<PageFlip | null>(null);
  const pageRef = useRef(page);
  // Keep navigation intent separate from the last fully rendered page. A resize
  // may recreate StPageFlip before its completion event commits the new page.
  const requestedPage = useRef(page);
  const pageCount = useRef(pdf.numPages);
  const spreadRef = useRef(double);
  pageCount.current = pdf.numPages;
  spreadRef.current = double;
  const pendingTurns = useRef<number[]>([]);
  const pointerStart = useRef<{x:number;y:number} | null>(null);
  function turn(direction: number) {
    const flip = flipRef.current;
    if (!flip) return;
    if (flip.getState() !== 'read') {
      if (pendingTurns.current.length < 4) pendingTurns.current.push(direction);
      return;
    }
    const target = flip.getCurrentPageIndex() + direction * (spreadRef.current ? 2 : 1);
    if (target < 0 || target >= pageCount.current) return;
    requestedPage.current = target + 1;
    if (direction > 0) flip.flipNext(); else flip.flipPrev();
  }
  const pageChanged = useRef(onPageChange);
  const errorHandler = useRef(onError);
  const size = useContainerSize(viewportRef);
  pageRef.current = page;
  pageChanged.current = onPageChange;
  errorHandler.current = onError;
  const spread = double;
  const pageWidth = Math.max(120, Math.floor(Math.min((size.width - 72) / (spread ? 2 : 1), (size.height - 64) * ratio, 650)));
  const pageHeight = Math.round(pageWidth / ratio);

  useImperativeHandle(ref, () => ({
    next: () => turn(1),
    previous: () => turn(-1),
    goTo: target => {
      const flip = flipRef.current;
      if (!flip) return;
      // Direct navigation should not animate hundreds of intermediate pages.
      pendingTurns.current = [];
      flip.getRender().finishAnimation();
      requestedPage.current = target;
      flip.turnToPage(target - 1);
    },
    // These are streaming gesture deltas, not one-off page navigation. Native
    // smooth scrolling restarts on every call and loses small pending deltas.
    scroll: amount => viewportRef.current?.scrollBy({ top: amount, behavior: 'instant' }),
    scrollHorizontal: amount => viewportRef.current?.scrollBy({ left: amount, behavior: 'instant' }),
  }), []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let accumulated = 0, lastTurn = -Infinity, lastWheel = 0;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || zoom > 1) return;
      event.preventDefault();
      const now = performance.now();
      if (now - lastWheel > 200) accumulated = 0;
      lastWheel = now;
      if (now - lastTurn < 850) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      accumulated += delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
      if (Math.abs(accumulated) >= 70) { turn(accumulated > 0 ? 1 : -1); accumulated = 0; lastTurn = now; }
    };
    viewport.addEventListener('wheel', wheel, {passive:false});
    return () => viewport.removeEventListener('wheel', wheel);
  }, [zoom]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const rendered = new Set<number>();
    const requested = new Set<number>();
    const tasks = new Map<number, RenderTask>();
    let desired = new Set<number>();
    const animationScope = createAnimationScope();
    // StPageFlip owns this subtree, never the React-managed host.
    const engineRoot = document.createElement('div');
    engineRoot.className = 'reader-flip-engine';
    engineRoot.style.width = `${pageWidth * (spread ? 2 : 1)}px`;
    engineRoot.style.height = `${pageHeight}px`;
    host.append(engineRoot);
    const pages = Array.from({ length: pdf.numPages }, (_, index) => {
      const element = document.createElement('div');
      element.className = 'reader-paper-page';
      element.setAttribute('data-page', String(index + 1));
      element.setAttribute('aria-label', `Page ${index + 1}`);
      const surface = document.createElement('div');
      surface.className = 'reader-page-surface';
      const loading = document.createElement('span');
      loading.className = 'reader-page-wait';
      loading.textContent = 'Loading page…';
      surface.append(loading);
      element.append(surface);
      const pageNumber = document.createElement('span');
      pageNumber.className = 'reader-paper-number';
      pageNumber.textContent = String(index + 1);
      element.append(pageNumber);
      engineRoot.append(element);
      return element;
    });
    const flip = new PageFlip(engineRoot, {
      width: pageWidth,
      height: pageHeight,
      size: 'fixed',
      minWidth: 100,
      maxWidth: 1000,
      minHeight: 100,
      maxHeight: 1600,
      startPage: requestedPage.current - 1,
      drawShadow: true,
      flippingTime: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 750,
      usePortrait: !spread,
      autoSize: false,
      maxShadowOpacity: 0.28,
      showCover: false,
      mobileScrollSupport: true,
      useMouseEvents: false,
      clickEventForward: false,
      showPageCorners: false,
      disableFlipByClick: false,
      swipeDistance: 35,
      startZIndex: 1,
    });
    flipRef.current = flip;

    async function renderPage(index: number) {
      if (rendered.has(index) || requested.has(index) || disposed) return;
      requested.add(index);
      try {
        const pdfPage = await pdf.getPage(index + 1);
        if (disposed || !desired.has(index)) return;
        const original = pdfPage.getViewport({ scale: 1 });
        const pixelRatio = Math.min(Math.max(window.devicePixelRatio || 1, 2) * Math.max(1, settledZoom), 5);
        const scale = Math.min(pageWidth / original.width, pageHeight / original.height) * pixelRatio;
        const viewport = pdfPage.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.style.width = `${viewport.width / pixelRatio}px`;
        canvas.style.height = `${viewport.height / pixelRatio}px`;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Your browser could not create a PDF rendering surface.');
        const task = pdfPage.render({ canvas, canvasContext: context, viewport, background: 'rgba(0,0,0,0)' });
        tasks.set(index, task);
        await task.promise;
        if (disposed || !desired.has(index)) { canvas.width = 0; canvas.height = 0; return; }
        const surface = pages[index].querySelector('.reader-page-surface');
        surface?.replaceChildren(canvas);
        rendered.add(index);
      } catch (cause) {
        if (!disposed && !cancelledRender(cause)) {
          const surface = pages[index].querySelector('.reader-page-surface');
          if (surface) surface.textContent = 'This page could not be rendered.';
          errorHandler.current(`Page ${index + 1} could not be rendered. Try reopening the PDF.`);
        }
      } finally { tasks.delete(index); requested.delete(index); }
    }

    function renderAround(index: number) {
      if (disposed) return;
      desired = new Set(Array.from({ length: 9 }, (_, offset) => index - 3 + offset).filter(i => i >= 0 && i < pdf.numPages));
      for (const [number, task] of tasks) if (!desired.has(number)) task.cancel();
      for (const number of rendered) {
        if (desired.has(number)) continue;
        const surface = pages[number].querySelector('.reader-page-surface');
        const canvas = surface?.querySelector('canvas');
        if (canvas) { canvas.width = 0; canvas.height = 0; }
        if (surface) {
          const waiting = document.createElement('span');
          waiting.className = 'reader-page-wait'; waiting.textContent = 'Loading page…';
          surface.replaceChildren(waiting);
        }
        rendered.delete(number);
      }
      // Prioritize the visible spread before pre-rendering the next turns.
      void (async () => {
        const ordered = [...desired].sort((a, b) => Math.abs(a - index) - Math.abs(b - index));
        for (const number of ordered) { if (disposed) return; await renderPage(number); }
      })();
    }

    let turnTimer: ReturnType<typeof setTimeout> | undefined;
    flip.on('changeState', event => {
      if (event.data === 'read' && pendingTurns.current.length && !disposed) {
        clearTimeout(turnTimer);
        turnTimer = setTimeout(() => { if (!disposed) { const direction = pendingTurns.current.shift(); if (direction) turn(direction); } }, 0);
      }
    });
    flip.on('flip', event => {
      if (disposed) return;
      const index = Number(event.data);
      requestedPage.current = index + 1;
      pageChanged.current(index + 1);
      renderAround(index);
    });
    flip.on('init', () => renderAround(flip.getCurrentPageIndex()));
    animationScope.run(() => flip.loadFromHTML(pages));
    renderAround(pageRef.current - 1);

    return () => {
      disposed = true;
      clearTimeout(turnTimer); pendingTurns.current = [];
      animationScope.dispose();
      for (const task of tasks.values()) task.cancel();
      for (const element of pages) for (const canvas of element.querySelectorAll('canvas')) { canvas.width = 0; canvas.height = 0; }
      flipRef.current = null;
      flip.destroy();
      if (host.contains(engineRoot)) engineRoot.remove();
    };
  }, [pdf, pageWidth, pageHeight, spread, settledZoom]);

  return <div className="reader-book-viewport" ref={viewportRef} style={{overflow:zoom > 1 ? 'scroll' : 'hidden'}}
            onPointerDown={event => { if (event.button !== 0) return; pointerStart.current = {x:event.clientX,y:event.clientY}; event.currentTarget.setPointerCapture(event.pointerId); }}
            onPointerCancel={() => { pointerStart.current = null; }}
            onPointerUp={event => {
              const start = pointerStart.current; pointerStart.current = null;
              if (!start) return;
              const dx = event.clientX - start.x, dy = event.clientY - start.y;
              if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1);
              else if (Math.hypot(dx,dy) < 10) {
                const bounds = hostRef.current?.getBoundingClientRect();
                if (!bounds || event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return;
                turn(event.clientX - bounds.left > bounds.width / 2 ? 1 : -1);
              }
            }}>
    <div className="reader-book-center" style={{ minWidth: `${pageWidth * (spread ? 2 : 1) * zoom + 64}px`, minHeight: `${pageHeight * zoom + 64}px` }}>
      <div className={`reader-book-scale ${spread ? 'is-spread' : ''}`} style={{ width: pageWidth * (spread ? 2 : 1) * zoom, height: pageHeight * zoom }}>
        <div className="reader-book-inner" style={{ width: pageWidth * (spread ? 2 : 1), height: pageHeight, transform: `scale(${zoom})` }}>
          <div className="reader-flip-host" ref={hostRef} style={{touchAction:'pan-y'}}
 />
          {spread && <div className="reader-book-spine" aria-hidden="true" />}
        </div>
      </div>
    </div>
  </div>;
});

function ScrollPage({ pdf, number, width, height, renderWidth, renderHeight, root, onError }: { pdf: PDFDocumentProxy; number: number; width: number; height: number; renderWidth: number; renderHeight: number; root: React.RefObject<HTMLDivElement | null>; onError: (message: string) => void }) {
  const element = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [nearby, setNearby] = useState(false);
  const [ready, setReady] = useState(false);
  const errorHandler = useRef(onError);
  errorHandler.current = onError;

  useEffect(() => {
    if (!element.current) return;
    const observer = new IntersectionObserver(entries => setNearby(entries[0].isIntersecting), { root: root.current, rootMargin: '900px' });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !nearby) return;
    let disposed = false;
    let task: RenderTask | undefined;
    setReady(false);
    void (async () => {
      try {
        const pdfPage = await pdf.getPage(number);
        if (disposed) return;
        const original = pdfPage.getViewport({ scale: 1 });
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: Math.min(renderWidth / original.width, renderHeight / original.height) * pixelRatio });
        surface.width = Math.ceil(viewport.width); surface.height = Math.ceil(viewport.height);
        const context = surface.getContext('2d');
        if (!context) throw new Error('No canvas rendering context available.');
        task = pdfPage.render({ canvas: surface, canvasContext: context, viewport, background: 'rgba(0,0,0,0)' });
        await task.promise;
        if (!disposed) setReady(true);
      } catch (cause) { if (!disposed && !cancelledRender(cause)) errorHandler.current(`Page ${number} could not be rendered.`); }
    })();
    return () => { disposed = true; task?.cancel(); surface.width = 0; surface.height = 0; };
  }, [pdf, number, nearby, renderWidth, renderHeight]);

  return <div className="reader-scroll-paper reader-paper-page" ref={element} data-page={number} aria-label={`Page ${number}`} style={{ width, height }}>
    <div className="reader-page-surface"><canvas ref={canvas} style={{ width, height, objectFit: 'contain', opacity: ready && nearby ? 1 : 0 }} />{(!ready || !nearby) && <span className="reader-page-wait">Page {number}</span>}</div><span className="reader-paper-number">{number}</span>
  </div>;
}

export const ScrollView = forwardRef<ReaderViewHandle, ViewProps>(function ScrollView({ pdf, page, zoom, ratio, onPageChange, onError }, ref) {
  const settledZoom = useSettledZoom(zoom);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef(page);
  const size = useContainerSize(viewportRef);
  const width = Math.round(Math.min(Math.max(160, size.width - 72), 820) * zoom);
  const height = Math.round(width / ratio);
  const renderWidth = Math.round(Math.min(Math.max(160, size.width - 72), 820) * settledZoom);
  const renderHeight = Math.round(renderWidth / ratio);
  const onPageChanged = useRef(onPageChange);
  pageRef.current = page; onPageChanged.current = onPageChange;

  const goTo = (target: number, smooth = true) => {
    const viewport = viewportRef.current;
    const element = viewport?.querySelector<HTMLElement>(`[data-page="${target}"]`);
    if (!viewport || !element) return;
    viewport.scrollTo({ top: viewport.scrollTop + element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 24, behavior: smooth ? 'smooth' : 'instant' });
  };

  useImperativeHandle(ref, () => ({
    next: () => goTo(Math.min(pdf.numPages, pageRef.current + 1)),
    previous: () => goTo(Math.max(1, pageRef.current - 1)),
    goTo,
    scroll: amount => viewportRef.current?.scrollBy({ top: amount, behavior: 'instant' }),
    scrollHorizontal: amount => viewportRef.current?.scrollBy({ left: amount, behavior: 'instant' }),
  }));

  useEffect(() => {
    goTo(pageRef.current, false);
  }, [width, height, pdf]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let timer = 0;
    const track = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const current = Math.min(pdf.numPages, Math.max(1, Math.floor((viewport.scrollTop + Math.min(size.height * 0.3, height / 2)) / (height + 28)) + 1));
        if (current !== pageRef.current) onPageChanged.current(current);
      }, 100);
    };
    viewport.addEventListener('scroll', track, { passive: true });
    return () => { viewport.removeEventListener('scroll', track); clearTimeout(timer); };
  }, [pdf, height, size.height]);

  return <div className="reader-scroll-viewport" ref={viewportRef}><div className="reader-scroll-pages" style={{ minWidth: width + 48 }}>
    {Array.from({ length: pdf.numPages }, (_, index) => <ScrollPage key={index} pdf={pdf} number={index + 1} width={width} height={height} renderWidth={renderWidth} renderHeight={renderHeight} root={viewportRef} onError={onError} />)}
  </div></div>;
});
