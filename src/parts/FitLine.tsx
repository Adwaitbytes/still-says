import { useLayoutEffect, useRef } from "react";

/** Sets a line to fill its measure, the way wood type was chosen to fill a poster's width. */
export function FitLine({ text, max }: { text: string; max: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const line = ref.current;
    const box = line?.parentElement;
    if (!line || !box) return;
    const fit = () => {
      line.style.fontSize = "100px";
      line.style.fontSize = `${Math.min(max, (box.clientWidth / line.offsetWidth) * 99)}px`;
    };
    fit();
    void document.fonts.ready.then(fit);
    const watcher = new ResizeObserver(fit);
    watcher.observe(box);
    return () => watcher.disconnect();
  }, [text, max]);
  return <span className="fit"><span ref={ref}>{text}</span></span>;
}
