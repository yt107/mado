"use client";

import { useCallback, useState } from "react";

type BoxSize = { width: number; height: number };

// 要素の内側の大きさを、その要素の文字の大きさ（em）で測る。
// 見本は縮めて描くが（transform）、縮める前の大きさを測るので、見本でも同じ値になる
export function useBoxSize<T extends HTMLElement>() {
  const [size, setSize] = useState<BoxSize | null>(null);
  const ref = useCallback((element: T) => {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const em = parseFloat(getComputedStyle(element).fontSize) || 16;
      setSize({
        width: entry.contentRect.width / em,
        height: entry.contentRect.height / em,
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}
