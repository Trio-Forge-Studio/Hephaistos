import * as Schema from "effect/Schema";

export const StoryBundle = Schema.Struct({ id: Schema.String });
export type StoryBundle = typeof StoryBundle.Type;
export const StoryControl = Schema.Struct({
  path: Schema.Array(Schema.String),
  value: Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]),
});
export type StoryControl = typeof StoryControl.Type;

const rect = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]);
export const StoryNode = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  class: Schema.String,
  path: Schema.String,
  rect,
  clip: Schema.optionalKey(rect),
  rotation: Schema.Finite,
  visible: Schema.Boolean,
  corner: Schema.optionalKey(Schema.Finite),
  props: Schema.optionalKey(Schema.Struct({ text: Schema.optionalKey(Schema.String) })),
});
export type StoryNode = typeof StoryNode.Type;
export const storyTools = ".hephaistos-tools/rur-0.20.0";
