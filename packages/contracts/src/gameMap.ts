import * as Schema from "effect/Schema";

const Source = Schema.Struct({ path: Schema.String, line: Schema.Int });
const System = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  sources: Schema.Array(Source),
});
const Dependency = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  sources: Schema.Array(Source),
});

export const GameMap = Schema.Struct({
  systems: Schema.Array(System),
  dependencies: Schema.Array(Dependency),
  incomplete: Schema.Boolean,
});
export type GameMap = typeof GameMap.Type;
