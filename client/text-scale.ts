import { createContext, useContext } from "react";
import { textScaleFor } from "../shared/preferences.ts";

export type ScaleSize = (designSize: number) => number;

export const TextScaleContext = createContext<number>(textScaleFor("standard"));

export function makeScaleSize(scale: number): ScaleSize {
  return (designSize) => Math.round(designSize * scale);
}

/** Scales a size designed for the 13px body to the user's chosen text size. */
export function useScaleSize(): ScaleSize {
  return makeScaleSize(useContext(TextScaleContext));
}
