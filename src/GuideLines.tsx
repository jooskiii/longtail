// Four dashed guide lines that slide in from the edges of the window and close
// on whatever control the pointer (or keyboard focus) is on, then slide back
// out when it leaves. One set for the whole page, so moving from one button to
// the next glides the lines across. Styles in styles.css (.gl).
import { useEffect, useRef, useState } from "react";
import { onSoundChange, pingFor, setSound, soundAvailable, soundOn } from "./sound";

/** What the lines frame: enabled buttons, dial positions, text inputs and boxes, and disclosure summaries. */
const TARGETS = 'button:not(:disabled), a.button, .dial label, summary, input:not([type="checkbox"]):not([type="radio"]), textarea';

export function GuideLines() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const [top, bottom, left, right] = Array.from(root.children) as HTMLElement[];
    let target: Element | null = null;

    const open = (el: Element) => {
      target = el;
      const box = el.getBoundingClientRect();
      top.style.top = `${box.top - 1}px`;
      bottom.style.top = `${box.bottom}px`;
      left.style.left = `${box.left - 1}px`;
      right.style.left = `${box.right}px`;
      root.classList.add("on");
    };
    const close = () => {
      if (!target) return;
      target = null;
      for (const line of [top, bottom, left, right]) line.removeAttribute("style");
      root.classList.remove("on");
    };
    const targetOf = (node: EventTarget | null) => (node instanceof Element ? node.closest(TARGETS) : null);

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return; // no hover on touch screens: lines would linger after a tap
      const el = targetOf(e.target);
      if (el) {
        if (el !== target) {
          open(el);
          pingFor(el);
        }
      } else close();
    };
    const onLeaveWindow = (e: PointerEvent) => {
      if (!e.relatedTarget) close();
    };
    const onFocus = (e: FocusEvent) => {
      const el = targetOf(e.target);
      if (el && e.target instanceof Element && e.target.matches(":focus-visible")) open(el);
    };
    const onBlur = (e: FocusEvent) => {
      if (targetOf(e.target) === target && !targetOf(e.relatedTarget)) close();
    };

    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onLeaveWindow);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onLeaveWindow);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      window.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  return (
    <div ref={ref} className="guides" aria-hidden="true">
      <div className="gl h t" />
      <div className="gl h b" />
      <div className="gl v l" />
      <div className="gl v r" />
    </div>
  );
}

/** A small text button, top right, that turns the hover sounds on and off. */
export function SoundToggle() {
  const [on, setOn] = useState(soundOn());
  useEffect(() => onSoundChange(setOn), []);
  if (!soundAvailable()) return null;
  return (
    <button type="button" className="sound-toggle" aria-pressed={on} onClick={() => setSound(!on)}>
      {on ? "Sound on" : "Sound off"}
    </button>
  );
}
