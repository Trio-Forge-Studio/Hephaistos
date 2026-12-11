const TEXTS = {
  count: "Count {count}",
  press: "Add",
  loading: "Loading...",
  unavailable: "Your save is unavailable. Please rejoin.",
};

export type TextKey = keyof typeof TEXTS;

export function text(key: TextKey, values?: Record<string, string | number>): string {
  const [result] = TEXTS[key].gsub("{([%w_]+)}", (name) => {
    const value = values?.[name];
    return value === undefined ? undefined : tostring(value);
  });
  return result;
}
