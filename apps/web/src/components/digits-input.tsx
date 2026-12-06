"use client";

import { useLayoutEffect, useRef, type InputHTMLAttributes } from "react";

import { formatNumber } from "@/lib/format";

type DigitsInputProps = {
  /** Digits only, e.g. "5000000"; "" when empty. */
  value: string;
  onChange: (digits: string) => void;
  maxDigits: number;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "inputMode">;

/**
 * Whole number typed with its thousands grouped as you go ("5.000.000"). The caret stays
 * after the same digit when the dots move, and the text never changes on focus, so
 * selecting it and typing replaces it.
 */
export default function DigitsInput({ value, onChange, maxDigits, ...rest }: DigitsInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  /** Digits before the caret after the last edit; null when the caret needs no fixing. */
  const caretDigits = useRef<number | null>(null);
  const shown = value ? formatNumber(Number(value), 0) : "";

  // Every render: a rejected keystroke (a letter) also re-renders and would move the caret.
  useLayoutEffect(() => {
    const input = ref.current;
    const digits = caretDigits.current;
    caretDigits.current = null;
    if (!input || digits === null || document.activeElement !== input) return;
    let position = 0;
    for (let seen = 0; position < shown.length && seen < digits; position++) {
      if (/\d/.test(shown[position])) seen++;
    }
    input.setSelectionRange(position, position);
  });

  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode="numeric"
      value={shown}
      onChange={(event) => {
        const input = event.currentTarget;
        const caret = input.selectionStart ?? input.value.length;
        const digits = input.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, maxDigits);
        const before = input.value.slice(0, caret).replace(/\D/g, "").length;
        caretDigits.current = Math.min(before, digits.length);
        onChange(digits);
      }}
    />
  );
}
