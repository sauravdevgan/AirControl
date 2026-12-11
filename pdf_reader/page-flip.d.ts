declare module 'page-flip/dist/js/page-flip.module.js' {
  export interface FlipSettings {
    width: number;
    height: number;
    size?: 'fixed' | 'stretch';
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    maxHeight?: number;
    startPage?: number;
    drawShadow?: boolean;
    flippingTime?: number;
    usePortrait?: boolean;
    autoSize?: boolean;
    maxShadowOpacity?: number;
    showCover?: boolean;
    mobileScrollSupport?: boolean;
    useMouseEvents?: boolean;
    clickEventForward?: boolean;
    showPageCorners?: boolean;
    disableFlipByClick?: boolean;
    swipeDistance?: number;
    startZIndex?: number;
  }
  export class PageFlip {
    constructor(element: HTMLElement, settings: FlipSettings);
    loadFromHTML(items: HTMLElement[]): void;
    on(event: string, callback: (event: { data: unknown; object: PageFlip }) => void): PageFlip;
    flipNext(corner?: 'top' | 'bottom'): void;
    flipPrev(corner?: 'top' | 'bottom'): void;
    turnToPage(page: number): void;
    getCurrentPageIndex(): number;
    getState(): 'user_fold' | 'fold_corner' | 'flipping' | 'read';
    getRender(): { finishAnimation: () => void };
    destroy(): void;
  }
}
