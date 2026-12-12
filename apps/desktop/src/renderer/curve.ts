export function curve(values: readonly number[], step: number) {
  const first = values[0];
  if (first === undefined) return "";
  const slopes = values.map((y, i) => {
    const prev = values[i - 1];
    const next = values[i + 1];
    const left = y - (prev ?? y);
    const right = (next ?? y) - y;
    if (prev === undefined) return right;
    if (next === undefined) return left;
    return left * right <= 0 ? 0 : (2 * left * right) / (left + right);
  });
  let path = "M0 " + first;
  for (const [i, y] of values.entries()) {
    const prev = values[i - 1];
    if (prev === undefined) continue;
    const x = step * i;
    const a = prev + (slopes[i - 1] ?? 0) / 3;
    const b = y - (slopes[i] ?? 0) / 3;
    path += ` C${x - (2 * step) / 3} ${a} ${x - step / 3} ${b} ${x} ${y}`;
  }
  return path;
}
