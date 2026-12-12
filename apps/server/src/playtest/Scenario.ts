import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Transformation from "effect/SchemaTransformation";
import { parse } from "smol-toml";

const slug = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  Schema.makeFilter((name) => !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name)),
);
export const isSlug = Schema.is(slug);
const line = Schema.String.check(
  Schema.isPattern(/\S/),
  Schema.isPattern(/^[^\r\n\u0085\u2028\u2029]+$/),
);
const code = Schema.String.check(Schema.isPattern(/\S/));
const side = Schema.Union([Schema.Struct({ server: code }), Schema.Struct({ client: code })]);
const instancePath = Schema.String.check(
  Schema.makeFilter((value) =>
    value.split(".").every((part) => part.length > 0 && part.trim() === part),
  ),
);
const integer = Schema.BigInt.check(
  Schema.isBetweenBigInt({ minimum: -(2n ** 53n), maximum: 2n ** 53n }),
).pipe(
  Schema.decodeTo(
    Schema.Finite,
    Transformation.transform<number, bigint>({ decode: Number, encode: BigInt }),
  ),
);
const number = Schema.Union([integer, Schema.Finite]);
const duration = number.check(Schema.isGreaterThanOrEqualTo(1e-9), Schema.isLessThanOrEqualTo(60));
const keyName = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9]+$/));
const identifier = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z_][a-zA-Z_0-9]*$/),
  Schema.makeFilter(
    (name) =>
      !/^(?:and|break|do|else|elseif|end|false|for|function|if|in|local|nil|not|or|repeat|return|then|true|until|while)$/.test(
        name,
      ),
  ),
);
type Value = boolean | number | string | readonly Value[] | { readonly [key: string]: Value };
const value: Schema.Codec<Value, unknown> = Schema.suspend(() =>
  Schema.Union([
    Schema.Boolean,
    number,
    Schema.String,
    Schema.NonEmptyArray(value),
    Schema.Record(Schema.String, value).check(Schema.isMinProperties(1)),
  ]),
);
const equals = Schema.optionalKey(value);
const at = instancePath.pipe(Schema.withDecodingDefaultKey(Effect.succeed("PlayerGui")));
const expectation = Schema.Union([
  Schema.Struct({ server: code, equals }),
  Schema.Struct({ client: code, equals }),
  Schema.Struct({ text: Schema.String, at }),
  Schema.Struct({ text_contains: Schema.String, at }),
]);
const wait = Schema.Union([expectation, Schema.Struct({ server: code, client: code })]);
export type Check = typeof wait.Type;
const actions = ["goto", "click", "press", "prompt", "arrange", "screenshot", "film"] as const;
const playerNumber = Schema.Union([Schema.Literal(1n), Schema.Literal(2n)]);
const Step = Schema.Struct({
  id: slug,
  player: Schema.optionalKey(playerNumber),
  timeout: Schema.optionalKey(duration),
  wait_for: Schema.optionalKey(
    Schema.Array(wait).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
  ),
  expect: Schema.optionalKey(
    Schema.Array(expectation).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
  ),
  save: Schema.optionalKey(Schema.Record(identifier, side).check(Schema.isMinProperties(1))),
  goto: Schema.optionalKey(
    Schema.Struct({
      to: instancePath,
      offset: Schema.Tuple([number, number, number]).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed([0, 3, 0] as const)),
      ),
    }),
  ),
  click: Schema.optionalKey(instancePath),
  press: Schema.optionalKey(
    Schema.Union([keyName, Schema.Struct({ key: keyName, hold: Schema.optionalKey(duration) })]),
  ),
  prompt: Schema.optionalKey(instancePath),
  arrange: Schema.optionalKey(side),
  screenshot: Schema.optionalKey(slug),
  film: Schema.optionalKey(
    Schema.Struct({
      seconds: number.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
    }),
  ),
});
const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    format: Schema.Literal(1n),
    summary: line,
    settings: Schema.optionalKey(Schema.Struct({ players: playerNumber })),
    luau: Schema.optionalKey(
      Schema.Struct({ server: Schema.optionalKey(code), client: Schema.optionalKey(code) }).check(
        Schema.isMinProperties(1),
      ),
    ),
    step: Schema.NonEmptyArray(Step).check(Schema.isMaxLength(32)),
  }),
  { onExcessProperty: "error" },
);

export type Scenario = Awaited<ReturnType<typeof readScenario>>;

class InvalidScenario extends Schema.TaggedError<InvalidScenario>()("InvalidScenario", {
  message: Schema.String,
}) {}

function normalizePress(press: NonNullable<typeof Step.Type.press>, timeout: number, id: string) {
  const { key, hold = 0.1 } = typeof press === "string" ? { key: press } : press;
  if (hold >= timeout)
    throw new InvalidScenario({
      message: `Step ${id} must release the key before its timeout.`,
    });
  return { key, hold };
}

function normalize(step: typeof Step.Type) {
  const {
    timeout = step.film ? step.film.seconds + 10 : 10,
    wait_for = [],
    expect = [],
    press,
    player,
    ...rest
  } = step;
  const count = actions.filter((action) => step[action] !== undefined).length;
  if (count > 1)
    throw new InvalidScenario({ message: `Step ${step.id} must have at most one action.` });
  if (!count && !wait_for.length && !expect.length && !step.save)
    throw new InvalidScenario({ message: `Step ${step.id} has no action, check or save.` });
  if (step.film && (wait_for.length || expect.length || step.save || timeout <= step.film.seconds))
    throw new InvalidScenario({
      message: `Step ${step.id} must film alone and finish before its timeout.`,
    });
  return {
    ...rest,
    ...(player === undefined ? {} : { player: player === 2n ? (2 as const) : (1 as const) }),
    timeout,
    wait_for,
    expect,
    ...(press ? { press: normalizePress(press, timeout, step.id) } : {}),
  };
}

const maxBytes = 64 * 1024;
export async function readScenario(folder: string, name: string) {
  if (!isSlug(name))
    throw new InvalidScenario({ message: "Expected a scenario slug without an extension." });
  const directory = join(folder, "scenarios");
  const path = join(directory, name + ".toml");
  if (!(await lstat(directory)).isDirectory()) {
    throw new InvalidScenario({
      message: "Expected a scenarios directory without symbolic links.",
    });
  }
  const entry = await lstat(path);
  if (!entry.isFile() || entry.nlink !== 1) {
    throw new InvalidScenario({
      message: "Expected a regular scenario file without symbolic links.",
    });
  }
  const file = await open(path, "r");
  const source = Buffer.alloc(maxBytes + 1);
  let length = 0;
  try {
    const stat = await file.stat();
    if (stat.size > maxBytes) {
      throw new InvalidScenario({ message: "Scenario exceeds 64 KiB." });
    }
    if (entry.dev !== stat.dev || entry.ino !== stat.ino) {
      throw new InvalidScenario({ message: "Scenario replaced while opening it." });
    }
    length = (await file.read(source)).bytesRead;
    if (length !== stat.size)
      throw new InvalidScenario({ message: "Scenario changed while reading it." });
  } finally {
    await file.close();
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(source.subarray(0, length));
  const { step, summary, luau, settings } = decode(
    parse(text, { integersAsBigInt: true, unsafeKeyBehaviour: "throw" }),
  );
  if (new Set(step.map(({ id }) => id)).size !== step.length) {
    throw new InvalidScenario({ message: "Step IDs must be unique." });
  }
  const captures = step.flatMap(({ screenshot }) => (screenshot ? [screenshot] : []));
  if (new Set(captures).size !== captures.length) {
    throw new InvalidScenario({ message: "Screenshot names must be unique." });
  }
  const multiplayer = settings?.players === 2n;
  if (multiplayer && (!captures.length || captures.some((capture) => !isSlug("p1-" + capture))))
    throw new InvalidScenario({
      message: "Two-player scenarios require screenshots with names up to 61 characters.",
    });
  if (!multiplayer && step.some((item) => item.player === 2n))
    throw new InvalidScenario({ message: "Player 2 requires settings.players = 2." });
  if (step.filter((item) => item.film).length > 1)
    throw new InvalidScenario({ message: "Only one film step is allowed per scenario." });
  const steps = step.map(normalize);
  if (steps.reduce((seconds, item) => seconds + item.timeout, 0) > 300) {
    throw new InvalidScenario({ message: "Combined step timeouts exceed 300 seconds." });
  }
  return {
    format: 1 as const,
    summary,
    ...(settings ? { settings: { players: multiplayer ? (2 as const) : (1 as const) } } : {}),
    ...(multiplayer ? { players: 2 as const } : {}),
    ...(luau ? { luau } : {}),
    step: steps,
  };
}
