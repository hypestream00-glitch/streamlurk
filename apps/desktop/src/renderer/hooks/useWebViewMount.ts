import { useEffect, useRef, type RefObject } from 'react';

const HIDDEN_BOUNDS = { x: 0, y: 0, width: 0, height: 0 };
const BOUNDS_SYNC_MIN_INTERVAL_MS = 33;

interface BoundsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WebViewInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

function isScrollableNode(node: HTMLElement): boolean {
  const style = window.getComputedStyle(node);
  const overflowY = style.overflowY;
  const overflowX = style.overflowX;
  const canScrollY = (overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight;
  const canScrollX = (overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth;
  return canScrollY || canScrollX;
}

function findScrollContainer(start: HTMLElement): HTMLElement | null {
  let current = start.parentElement;
  while (current) {
    if (isScrollableNode(current)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function intersectRects(a: DOMRect | BoundsRect, b: DOMRect | BoundsRect): BoundsRect {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);

  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top)
  };
}

function areBoundsEqual(left: BoundsRect, right: BoundsRect): boolean {
  return left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
}

/**
 * Mantém a WebContentsView do main process alinhada com a posição real do
 * elemento retornado por este hook. Só ativa a sincronização quando
 * `isActive` é true (ou seja, quando aquele slot está de fato carregado) —
 * evita qualquer custo quando não há view para posicionar.
 *
 * Otimização extra: se o card sair completamente da área visível (scroll),
 * os bounds são zerados em vez de recalculados — a Electron para de
 * compositar aquela view, economizando CPU sem precisar destruí-la.
 */
export function useWebViewMount(slot: number, isActive: boolean, insets?: WebViewInsets): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isActive) return undefined;

    const element = ref.current;
    if (!element) return undefined;

    const scrollContainer = findScrollContainer(element);

    let frameId: number | null = null;
    let flushTimeoutId: number | null = null;
    let lastSentAt = 0;
    let pendingBounds: BoundsRect | null = null;
    let lastSentBounds: BoundsRect | null = null;

    const commitBounds = (nextBounds: BoundsRect): void => {
      const isDuplicate = lastSentBounds !== null && areBoundsEqual(lastSentBounds, nextBounds);
      if (isDuplicate) return;

      window.streamlurk.lives.setBounds(slot, nextBounds);
      lastSentBounds = nextBounds;
      lastSentAt = Date.now();
    };

    const flushBounds = (): void => {
      flushTimeoutId = null;
      if (!pendingBounds) return;
      commitBounds(pendingBounds);
      pendingBounds = null;
    };

    const queueBounds = (nextBounds: BoundsRect): void => {
      const now = Date.now();
      const elapsedSinceLastSend = now - lastSentAt;

      if (elapsedSinceLastSend >= BOUNDS_SYNC_MIN_INTERVAL_MS) {
        commitBounds(nextBounds);
        pendingBounds = null;
        if (flushTimeoutId !== null) {
          window.clearTimeout(flushTimeoutId);
          flushTimeoutId = null;
        }
        return;
      }

      pendingBounds = nextBounds;
      if (flushTimeoutId !== null) return;

      const waitMs = BOUNDS_SYNC_MIN_INTERVAL_MS - elapsedSinceLastSend;
      flushTimeoutId = window.setTimeout(flushBounds, Math.max(0, waitMs));
    };

    const updateBounds = (): void => {
      const rect = element.getBoundingClientRect();

      const topInset = Math.max(0, Math.round(insets?.top ?? 0));
      const rightInset = Math.max(0, Math.round(insets?.right ?? 0));
      const bottomInset = Math.max(0, Math.round(insets?.bottom ?? 0));
      const leftInset = Math.max(0, Math.round(insets?.left ?? 0));

      const adjustedLeft = rect.left + leftInset;
      const adjustedTop = rect.top + topInset;
      const adjustedRight = rect.right - rightInset;
      const adjustedBottom = rect.bottom - bottomInset;

      const sourceRect: BoundsRect = {
        x: adjustedLeft,
        y: adjustedTop,
        width: Math.max(0, adjustedRight - adjustedLeft),
        height: Math.max(0, adjustedBottom - adjustedTop)
      };

      // Limite do viewport da janela.
      const viewportRect: BoundsRect = {
        x: 0,
        y: 0,
        width: window.innerWidth,
        height: window.innerHeight
      };

      // Limite do container que rola (ex.: main-content). Isso impede a live
      // de aparecer sobre o topbar sticky enquanto o card cruza essa fronteira.
      const containerRect: BoundsRect = scrollContainer
        ? {
            x: scrollContainer.getBoundingClientRect().left,
            y: scrollContainer.getBoundingClientRect().top,
            width: scrollContainer.getBoundingClientRect().width,
            height: scrollContainer.getBoundingClientRect().height
          }
        : viewportRect;

      const viewportClipped = intersectRects(sourceRect, viewportRect);
      const fullyClipped = intersectRects(viewportClipped, containerRect);

      const boundedX = Math.round(fullyClipped.x);
      const boundedY = Math.round(fullyClipped.y);
      const boundedWidth = Math.max(0, Math.round(fullyClipped.width));
      const boundedHeight = Math.max(0, Math.round(fullyClipped.height));

      const hasVisibleArea = boundedWidth > 0 && boundedHeight > 0;
      queueBounds(
        !hasVisibleArea
          ? HIDDEN_BOUNDS
          : {
              x: boundedX,
              y: boundedY,
              width: boundedWidth,
              height: boundedHeight
            }
      );
    };

    const scheduleUpdate = (): void => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        updateBounds();
      });
    };

    updateBounds();

    const resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(element);
    if (scrollContainer) {
      resizeObserver.observe(scrollContainer);
    }

    window.addEventListener('resize', scheduleUpdate);
    // capture:true — 'scroll' não faz bubble, mas a fase de captura ainda
    // alcança este listener quando um ancestral (ex: <main> com overflow) rola.
    window.addEventListener('scroll', scheduleUpdate, true);
    if (scrollContainer) {
      scrollContainer.addEventListener('scroll', scheduleUpdate, { passive: true });
    }

    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      if (flushTimeoutId !== null) {
        window.clearTimeout(flushTimeoutId);
      }
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('scroll', scheduleUpdate, true);
      if (scrollContainer) {
        scrollContainer.removeEventListener('scroll', scheduleUpdate);
      }
      // Ao desmontar (ex: navegou para o Dashboard), esconde a view sem
      // destruí-la — a live continua carregada, só não é mais desenhada aqui.
      window.streamlurk.lives.setBounds(slot, HIDDEN_BOUNDS);
    };
  }, [slot, isActive, insets?.bottom, insets?.left, insets?.right, insets?.top]);

  return ref;
}



