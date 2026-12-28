import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';

interface PinchZoomContainerProps {
  minWidth: number;
  compactHint?: boolean;
  onScaleChange?: (scale: number) => void;
  children: React.ReactNode;
}

const MIN_SCALE = 0.35;
const MAX_SCALE = 1.5;

function clampScale(val: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(val.toFixed(2))));
}

export const PinchZoomContainer: React.FC<PinchZoomContainerProps> = ({
  minWidth,
  compactHint = false,
  onScaleChange,
  children,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sizerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);

  const [scale, setScale] = useState<number>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      return clampScale((window.innerWidth - 34) / minWidth);
    }
    return 1;
  });
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: minWidth,
    height: 320,
  });

  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  const naturalSizeRef = useRef(naturalSize);
  naturalSizeRef.current = naturalSize;

  useEffect(() => {
    onScaleChange?.(scale);
  }, [scale, onScaleChange]);

  const measure = useCallback(() => {
    const contentEl = contentRef.current;
    const viewportEl = viewportRef.current;
    if (!contentEl) return;
    const vw = viewportEl ? viewportEl.clientWidth : minWidth;
    const targetW = Math.max(minWidth, vw);
    const h = contentEl.offsetHeight || 320;
    setNaturalSize((prev) =>
      prev.width === targetW && prev.height === h ? prev : { width: targetW, height: h }
    );
  }, [minWidth]);

  useLayoutEffect(() => {
    measure();
  }, [measure, children, scale]);

  useEffect(() => {
    const contentEl = contentRef.current;
    const viewportEl = viewportRef.current;
    if (!contentEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(contentEl);
    if (viewportEl) observer.observe(viewportEl);
    return () => observer.disconnect();
  }, [measure]);

  const applyLiveDomScale = (nextScale: number) => {
    const sizerEl = sizerRef.current;
    const contentEl = contentRef.current;
    const labelEl = labelRef.current;
    const { width, height } = naturalSizeRef.current;

    if (contentEl) {
      if (nextScale === 1) {
        contentEl.style.transform = '';
        contentEl.style.position = '';
        contentEl.style.width = '100%';
      } else {
        contentEl.style.position = 'absolute';
        contentEl.style.top = '0';
        contentEl.style.left = '0';
        contentEl.style.width = `${width}px`;
        contentEl.style.transformOrigin = 'top left';
        contentEl.style.transform = `scale(${nextScale})`;
      }
    }
    if (sizerEl) {
      if (nextScale === 1) {
        sizerEl.style.width = '';
        sizerEl.style.height = '';
        sizerEl.style.position = '';
      } else {
        sizerEl.style.position = 'relative';
        sizerEl.style.width = `${Math.ceil(width * nextScale)}px`;
        sizerEl.style.height = `${Math.ceil(height * nextScale)}px`;
      }
    }
    if (labelEl) {
      labelEl.textContent = `${Math.round(nextScale * 100)}%`;
    }
  };

  useEffect(() => {
    const viewportEl = viewportRef.current;
    if (!viewportEl) return;

    let pinchStartDist: number | null = null;
    let pinchBaseScale = scaleRef.current;
    let liveScale = scaleRef.current;

    const getTouchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinchStartDist = getTouchDist(e.touches[0], e.touches[1]);
        pinchBaseScale = scaleRef.current;
        liveScale = pinchBaseScale;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist && pinchStartDist > 0) {
        e.preventDefault();
        const currentDist = getTouchDist(e.touches[0], e.touches[1]);
        liveScale = clampScale(pinchBaseScale * (currentDist / pinchStartDist));
        applyLiveDomScale(liveScale);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchStartDist !== null && e.touches.length < 2) {
        pinchStartDist = null;
        setScale(liveScale);
      }
    };

    viewportEl.addEventListener('touchstart', onTouchStart, { passive: true });
    viewportEl.addEventListener('touchmove', onTouchMove, { passive: false });
    viewportEl.addEventListener('touchend', onTouchEnd, { passive: true });
    viewportEl.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      viewportEl.removeEventListener('touchstart', onTouchStart);
      viewportEl.removeEventListener('touchmove', onTouchMove);
      viewportEl.removeEventListener('touchend', onTouchEnd);
      viewportEl.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  const handleFitScreen = () => {
    const vw = viewportRef.current?.clientWidth || window.innerWidth - 34;
    setScale(clampScale(vw / minWidth));
  };

  const isScaled = scale !== 1;

  return (
    <div className="min-w-0">
      {/* Compact Mobile Zoom Controls (hidden on large desktop) */}
      <div className="lg:hidden flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
        <span className={compactHint ? 'hidden sm:inline' : ''}>
          Pellizca con 2 dedos para achicar o agrandar
        </span>
        {compactHint && <span className="sm:hidden font-medium text-slate-500">Zoom</span>}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => clampScale(s - 0.12))}
            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-700 active:bg-slate-100"
            aria-label="Achicar cuadrante"
            title="Achicar"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span
            ref={labelRef}
            className="font-mono-tabular font-semibold text-slate-800 w-10 text-center"
          >
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => clampScale(s + 0.12))}
            className="p-1.5 rounded-md border border-slate-200 bg-white text-slate-700 active:bg-slate-100"
            aria-label="Agrandar cuadrante"
            title="Agrandar"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitScreen}
            className="px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-700 font-medium flex items-center gap-1 active:bg-slate-100"
            title="Encajar toda la semana en pantalla"
          >
            <Minimize2 className="w-3 h-3" />
            <span>Encajar</span>
          </button>
          <button
            type="button"
            onClick={() => setScale(1)}
            className="px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-700 font-medium flex items-center gap-1 active:bg-slate-100"
            title="Tamaño original 100%"
          >
            <Maximize2 className="w-3 h-3" />
            <span>100%</span>
          </button>
        </div>
      </div>

      {/* Pinchable Scroll Viewport */}
      <div
        ref={viewportRef}
        className="overflow-x-auto"
        style={{ touchAction: 'pan-x pan-y' }}
      >
        <div
          ref={sizerRef}
          style={
            isScaled
              ? {
                  position: 'relative',
                  width: `${Math.ceil(naturalSize.width * scale)}px`,
                  height: `${Math.ceil(naturalSize.height * scale)}px`,
                }
              : undefined
          }
        >
          <div
            ref={contentRef}
            style={
              isScaled
                ? {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: `${naturalSize.width}px`,
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                  }
                : { width: '100%', minWidth: `${minWidth}px` }
            }
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
