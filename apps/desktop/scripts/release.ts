const component = "(?:0|[1-9]\\d*)";
const release = new RegExp(
  `^(${component}\\.${component}\\.${component})(?:-canary\\.([1-9]\\d{7})\\.(${component}))?$`,
);

function utcDay(now: Date) {
  return now.toISOString().slice(0, 10).replaceAll("-", "");
}

export function parseVersion(version: string) {
  const match = release.exec(version);
  if (!match?.[1]) return undefined;
  const [, base, date, sequence] = match;
  if (date) {
    const day = new Date(date.replace(/(....)(..)(..)/, "$1-$2-$3"));
    if (!Number.isFinite(day.getTime()) || utcDay(day) !== date) return undefined;
  }
  return { version, base, date, sequence: BigInt(sequence ?? 0) };
}

type Version = NonNullable<ReturnType<typeof parseVersion>>;

// Only the numeric fields vary within each channel.
const numeric = new Intl.Collator("en", { numeric: true });

/** Orders versions of one channel, oldest first. */
export const compareVersions = (a: string, b: string) => numeric.compare(a, b);

export function latestTags(tags: string[]) {
  let stable: Version | undefined;
  let canary: Version | undefined;
  for (const tag of tags) {
    if (!tag.startsWith("v")) continue;
    const parsed = parseVersion(tag.slice(1));
    if (!parsed) continue;
    if (parsed.date) {
      if (!canary || numeric.compare(parsed.version, canary.version) > 0) canary = parsed;
    } else if (!stable || numeric.compare(parsed.version, stable.version) > 0) {
      stable = parsed;
    }
  }
  return { stable, canary };
}

// A canary named after a released version would sort below that release.
export function needsBump(base: string, { stable }: ReturnType<typeof latestTags>) {
  return stable !== undefined && numeric.compare(base, stable.base) <= 0;
}

export function nextCanary(base: string, tags: ReturnType<typeof latestTags>, now: Date) {
  const { stable, canary } = tags;
  if (parseVersion(base)?.base !== base)
    throw new Error("Expected X.Y.Z in apps/desktop/package.json.");
  if (stable && needsBump(base, tags)) {
    throw new Error(
      `Bump apps/desktop/package.json on main above stable v${stable.base} before building a canary.`,
    );
  }
  const date = utcDay(now);
  const sameDay = canary?.base === base && canary.date === date;
  const version = `${base}-canary.${date}.${sameDay ? canary.sequence + 1n : 1}`;
  if (canary && numeric.compare(version, canary.version) <= 0) {
    throw new Error(`Canary ${version} must be higher than ${canary.version}.`);
  }
  return version;
}

const sixHours = 6 * 60 * 60 * 1000;

export function canaryDue(input: {
  manual: boolean;
  paused: boolean;
  bumped: boolean;
  changed: boolean;
  publishedAt: Date | undefined;
  now: Date;
}) {
  if (input.manual) return true;
  return (
    !input.paused &&
    input.bumped &&
    input.changed &&
    (!input.publishedAt || input.now.getTime() - input.publishedAt.getTime() >= sixHours)
  );
}

export function promote({ stable, canary }: ReturnType<typeof latestTags>, published: boolean) {
  if (!canary || !published)
    throw new Error(
      "Publish a canary before promoting it. The newest tag must have a public prerelease.",
    );
  if (stable && numeric.compare(canary.base, stable.base) <= 0) {
    throw new Error(`v${canary.base} is already stable or older. Publish a newer canary first.`);
  }
  return canary.base;
}
