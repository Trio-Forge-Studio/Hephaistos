import { GuiService } from "@rbxts/services";
import Vide, { effect } from "@rbxts/vide";
import { useAtom } from "@rbxts/vide-charm";
import { useSpring } from "@rbxts/vide-ripple";
import { config } from "shared/config";
import type { Score } from "shared/network";
import { text, type TextKey } from "shared/text";

export interface HudState {
  readonly score: Score;
  readonly hint: TextKey;
  readonly seconds: number;
  readonly toast: TextKey;
}

const ink = Color3.fromHex("422940");
const cream = Color3.fromHex("FFF4D8");
const coral = Color3.fromHex("F74764");
const gold = Color3.fromHex("FFDB65");
const mint = Color3.fromHex("81F3CF");
const round = Enum.Font.FredokaOne;
const middle = new Vector2(0.5, 0.5);

function outline() {
  return (
    <>
      <uicorner CornerRadius={new UDim(0, 18)} />
      <uistroke Color={ink} Thickness={3} ApplyStrokeMode={Enum.ApplyStrokeMode.Border} />
    </>
  );
}

function berry() {
  return (
    <frame
      Name="Berry"
      AnchorPoint={middle}
      Position={new UDim2(0, 24, 0.5, 0)}
      Size={UDim2.fromOffset(23, 25)}
      BackgroundColor3={coral}
      Rotation={12}
    >
      <uicorner CornerRadius={new UDim(1, 0)} />
      <uistroke Color={ink} Thickness={2} />
      <frame
        Name="Leaf"
        Position={UDim2.fromOffset(8, -5)}
        Size={UDim2.fromOffset(15, 8)}
        BackgroundColor3={Color3.fromHex("84D94D")}
        Rotation={-36}
      >
        <uicorner CornerRadius={new UDim(1, 0)} />
        <uistroke Color={ink} Thickness={2} />
      </frame>
      <frame
        Name="Shine"
        Position={UDim2.fromOffset(4, 6)}
        Size={UDim2.fromOffset(5, 7)}
        BackgroundColor3={cream}
        Rotation={21}
      >
        <uicorner CornerRadius={new UDim(1, 0)} />
      </frame>
    </frame>
  );
}

export function Hud(state: () => HudState) {
  const read = useAtom(state);
  const score = () => read().score;
  const bonded = () => score().trust >= config.trustGoal && score().eggs > 0;
  const open = () => score().charges >= config.nestCost;
  const [bar, spring] = useSpring(0, { frequency: 6, dampingRatio: 1 });
  const fraction = () => math.min(1, score().trust / config.trustGoal);
  effect(() => spring.setGoal(fraction()));
  const large = GuiService.PreferredTextSize !== Enum.PreferredTextSize.Medium;
  const font = large ? 19 : 17;

  return (
    <screengui
      Name="BrambleBay"
      ResetOnSpawn={false}
      ScreenInsets={Enum.ScreenInsets.CoreUISafeInsets}
      ZIndexBehavior={Enum.ZIndexBehavior.Sibling}
    >
      <frame
        Name="Hud"
        Position={UDim2.fromOffset(10, 9)}
        Size={new UDim2(0.53, -14, 0, 59)}
        BackgroundColor3={cream}
      >
        <uisizeconstraint MaxSize={new Vector2(227, 59)} />
        {outline()}
        <textlabel
          Name="Name"
          Position={UDim2.fromOffset(12, 4)}
          Size={new UDim2(0.56, -13, 0, 27)}
          Font={round}
          TextSize={font + 1}
          TextColor3={ink}
          TextXAlignment={Enum.TextXAlignment.Left}
          BackgroundTransparency={1}
          Text={() => text(bonded() ? "bonded" : "Pippin")}
        />
        <textlabel
          Name="Trust"
          Position={new UDim2(0.5, 0, 0, 4)}
          Size={new UDim2(0.5, -12, 0, 27)}
          Font={round}
          TextSize={font}
          TextColor3={ink}
          TextXAlignment={Enum.TextXAlignment.Right}
          BackgroundTransparency={1}
          Text={() =>
            read().hint === "loading"
              ? text("loading")
              : bonded()
                ? text("total", { amount: score().trust })
                : text("trust", { amount: score().trust, total: config.trustGoal })
          }
        />
        <frame
          Name="Track"
          Position={UDim2.fromOffset(13, 35)}
          Size={new UDim2(1, -26, 0, 13)}
          BackgroundColor3={Color3.fromHex("E9CAB0")}
        >
          <uicorner CornerRadius={new UDim(1, 0)} />
          <frame
            Name="Fill"
            BackgroundColor3={() => (bonded() ? Color3.fromHex("17B9A1") : coral)}
            Size={() => UDim2.fromScale(GuiService.ReducedMotionEnabled ? fraction() : bar(), 1)}
          >
            <uicorner CornerRadius={new UDim(1, 0)} />
          </frame>
        </frame>
      </frame>
      <frame
        Name="Nest"
        AnchorPoint={new Vector2(1, 0)}
        Position={new UDim2(1, -10, 0, 9)}
        Size={new UDim2(0.47, -14, 0, 59)}
        BackgroundColor3={ink}
      >
        <uisizeconstraint MaxSize={new Vector2(176, 59)} />
        <uicorner CornerRadius={new UDim(0, 18)} />
        <textlabel
          Name="Title"
          Position={UDim2.fromOffset(0, 3)}
          Size={new UDim2(1, 0, 0, 27)}
          BackgroundTransparency={1}
          Font={round}
          TextSize={font + 1}
          TextColor3={() => (open() ? mint : gold)}
          Text={() =>
            score().deadline > 0
              ? text("timer", { seconds: read().seconds })
              : open()
                ? text("open")
                : text("nest", { count: score().charges, max: config.nestCost })
          }
        />
        <textlabel
          Name="Streak"
          Position={UDim2.fromOffset(0, 28)}
          Size={new UDim2(1, 0, 0, 24)}
          BackgroundTransparency={1}
          Font={round}
          TextSize={font - 3}
          TextColor3={cream}
          Text={() =>
            text(score().eggs === 1 ? "single" : "score", {
              eggs: score().eggs,
              streak: score().streak,
            })
          }
        />
      </frame>
      <frame
        Name="Guide"
        AnchorPoint={new Vector2(0.5, 1)}
        Position={new UDim2(0.5, 0, 1, -14)}
        Size={new UDim2(0.82, -16, 0, 53)}
        BackgroundColor3={() => (score().deadline > 0 || read().hint === "golden" ? gold : cream)}
      >
        <uisizeconstraint MaxSize={new Vector2(373, 53)} />
        {outline()}
        {berry()}
        <textlabel
          Name="Hint"
          Position={UDim2.fromOffset(44, 1)}
          Size={new UDim2(1, -56, 1, -2)}
          BackgroundTransparency={1}
          TextColor3={ink}
          Font={round}
          TextSize={font}
          TextWrapped={true}
          Text={() => text(read().hint)}
        />
      </frame>
      <textlabel
        Name="Toast"
        AnchorPoint={new Vector2(0.5, 1)}
        Position={new UDim2(0.5, 0, 1, -78)}
        Size={new UDim2(0.9, 0, 0, 39)}
        Visible={() => read().toast !== "Ready"}
        Font={round}
        TextSize={font + 4}
        TextColor3={gold}
        BackgroundColor3={ink}
        BackgroundTransparency={0.05 * GuiService.PreferredTransparency}
        Text={() => text(read().toast, { amount: score().gain })}
      >
        <uisizeconstraint MaxSize={new Vector2(317, 39)} />
        <uicorner CornerRadius={new UDim(1, 0)} />
      </textlabel>
    </screengui>
  );
}
