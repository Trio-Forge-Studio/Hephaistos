import * as Schema from "effect/Schema";

export const storyViewport = { width: 960, height: 540 };
const value = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);
export const StoryControl = Schema.Struct({ path: Schema.Array(Schema.String), value });
export type StoryControl = typeof StoryControl.Type;

const point = { x: Schema.Finite, y: Schema.Finite };
const event = Schema.Union([
  Schema.Struct({ type: Schema.Literal("move"), ...point }),
  Schema.Struct({ type: Schema.Literal("leave") }),
  Schema.Struct({ type: Schema.Literals(["down", "up"]), ...point, button: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("wheel"), ...point, dx: Schema.Finite, dy: Schema.Finite }),
  Schema.Struct({ type: Schema.Literal("key"), key: Schema.String, down: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
]);
export type StoryEvent = typeof event.Type;
export const StoryCommand = Schema.Union([
  Schema.Struct({ cmd: Schema.Literal("control"), ...StoryControl.fields }),
  Schema.Struct({
    cmd: Schema.Literal("frame"),
    dt: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 0.25 })),
    events: Schema.Array(event).check(Schema.isMaxLength(256)),
  }),
]);
export type StoryCommand = typeof StoryCommand.Type;

const color = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]);
const paint = { color, transparency: Schema.Finite };
const rect = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]);
const pair = Schema.Tuple([Schema.Finite, Schema.Finite]);
const node = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  class: Schema.String,
  path: Schema.String,
  rect,
  clip: Schema.optionalKey(rect),
  border: Schema.optionalKey(Schema.Struct({ color, size: Schema.Finite })),
  rotation: Schema.Finite,
  visible: Schema.Boolean,
  bg: Schema.optionalKey(Schema.Struct(paint)),
  gradient: Schema.optionalKey(
    Schema.Struct({
      color: Schema.Array(rect),
      transparency: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
      rotation: Schema.Finite,
      offset: pair,
    }),
  ),
  image: Schema.optionalKey(
    Schema.Struct({
      uri: Schema.String,
      transparency: Schema.Finite,
      rectOffset: pair,
      rectSize: pair,
      scaleType: Schema.String,
    }),
  ),
  corner: Schema.optionalKey(Schema.Finite),
  strokes: Schema.optionalKey(Schema.Array(Schema.Struct({ ...paint, thickness: Schema.Finite }))),
  props: Schema.optionalKey(Schema.Struct({ text: Schema.optionalKey(Schema.String) })),
  text: Schema.optionalKey(
    Schema.Struct({
      ...paint,
      size: Schema.Finite,
      weight: Schema.Finite,
      xAlign: Schema.String,
      yAlign: Schema.String,
    }),
  ),
});
export type StoryNode = typeof node.Type;

export const StoryDelta = Schema.Struct({
  images: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  nodes: Schema.Array(node),
  removed: Schema.Array(Schema.Int),
  layers: Schema.optionalKey(Schema.Array(Schema.Struct({ draw: Schema.Array(Schema.Int) }))),
});
export type StoryDelta = typeof StoryDelta.Type;
export const StoryReady = Schema.Struct({
  sessionId: Schema.String,
  controls: Schema.Array(StoryControl),
  scene: StoryDelta,
});
export type StoryReady = typeof StoryReady.Type;
