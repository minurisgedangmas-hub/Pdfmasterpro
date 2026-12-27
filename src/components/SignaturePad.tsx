import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Eraser, Undo2 } from 'lucide-react';
import { type RenderedGraphic, trimTransparentCanvas } from '../utils/stampRenderer';

interface Point {
  x: number;
  y: number;
}

interface Stroke {
  color: string;
  width: number;
  points: Point[];
}

export interface SignaturePadHandle {
  exportPng: () => RenderedGraphic | null;
  clear: () => void;
  isEmpty: () => boolean;
}

interface SignaturePadProps {
  color: string;
  strokeWidth: number;
  onChange?: (hasInk: boolean) => void;
}

export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(
  ({ color, strokeWidth, onChange }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const strokesRef = useRef<Stroke[]>([]);
    const activeStrokeRef = useRef<Stroke | null>(null);
    const [strokeCount, setStrokeCount] = useState(0);

    const redraw = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const all = activeStrokeRef.current
        ? [...strokesRef.current, activeStrokeRef.current]
        : strokesRef.current;

      for (const stroke of all) {
        if (stroke.points.length === 0) continue;
        ctx.strokeStyle = stroke.color;
        ctx.fillStyle = stroke.color;
        ctx.lineWidth = stroke.width * 2; // canvas is 2x internal resolution
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (stroke.points.length === 1) {
          ctx.beginPath();
          ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.width, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length - 1; i++) {
          const midX = (stroke.points[i].x + stroke.points[i + 1].x) / 2;
          const midY = (stroke.points[i].y + stroke.points[i + 1].y) / 2;
          ctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, midX, midY);
        }
        const last = stroke.points[stroke.points.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
    }, []);

    useEffect(() => {
      onChange?.(strokeCount > 0);
    }, [strokeCount, onChange]);

    useImperativeHandle(
      ref,
      () => ({
        exportPng: () => {
          const canvas = canvasRef.current;
          if (!canvas || strokesRef.current.length === 0) return null;
          redraw();
          return trimTransparentCanvas(canvas, 14);
        },
        clear: () => {
          strokesRef.current = [];
          activeStrokeRef.current = null;
          setStrokeCount(0);
          redraw();
        },
        isEmpty: () => strokesRef.current.length === 0,
      }),
      [redraw]
    );

    const getPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
      const canvas = canvasRef.current!;
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * canvas.width,
        y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activeStrokeRef.current = {
        color,
        width: strokeWidth,
        points: [getPoint(e)],
      };
      redraw();
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!activeStrokeRef.current) return;
      e.preventDefault();
      activeStrokeRef.current.points.push(getPoint(e));
      redraw();
    };

    const finishStroke = () => {
      if (!activeStrokeRef.current) return;
      strokesRef.current.push(activeStrokeRef.current);
      activeStrokeRef.current = null;
      setStrokeCount(strokesRef.current.length);
      redraw();
    };

    const handleUndo = () => {
      if (strokesRef.current.length === 0) return;
      strokesRef.current.pop();
      setStrokeCount(strokesRef.current.length);
      redraw();
    };

    const handleClear = () => {
      strokesRef.current = [];
      activeStrokeRef.current = null;
      setStrokeCount(0);
      redraw();
    };

    return (
      <div className="space-y-2">
        <div className="relative rounded-lg border border-[#CBD5E1] bg-white overflow-hidden">
          <canvas
            ref={canvasRef}
            width={640}
            height={280}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className="w-full h-[140px] block touch-none cursor-crosshair"
            aria-label="Area menggambar tanda tangan"
          />
          {strokeCount === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="text-[13px] text-[#94A3B8]">Gambar tanda tangan di sini</span>
            </div>
          )}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-5 bottom-6 border-b border-dashed border-[#E2E8F0]"
          />
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={strokeCount === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F0F2F5] disabled:opacity-40 rounded-md transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Urungkan
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={strokeCount === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-[#475569] hover:text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-40 rounded-md transition-colors"
          >
            <Eraser className="w-3.5 h-3.5" />
            Bersihkan
          </button>
        </div>
      </div>
    );
  }
);

SignaturePad.displayName = 'SignaturePad';
