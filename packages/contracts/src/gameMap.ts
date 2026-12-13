import * as Schema from "effect/Schema";

const Feature = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  group: Schema.String,
  description: Schema.String,
});
const Link = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
});

export const GameMap = Schema.Struct({
  features: Schema.Array(Feature),
  links: Schema.Array(Link),
  incomplete: Schema.Boolean,
});
export type GameMap = typeof GameMap.Type;
