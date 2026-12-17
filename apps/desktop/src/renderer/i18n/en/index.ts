import { locales } from "../locales.ts";
export const en = { tag: locales.en.tag };
type Widen<T> = T extends string
  ? string
  : T extends (...args: never[]) => unknown
    ? T
    : { readonly [K in keyof T]: Widen<T[K]> };
export type Messages = Widen<typeof en>;
