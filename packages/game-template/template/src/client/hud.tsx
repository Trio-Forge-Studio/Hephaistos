// @game-feature score-display Interface | Score display | Players see their current score above the Add button.
// @game-feature animated-numbers Interface | Animated numbers | The number rolls up to the new score after each tap.
// @game-depends score-display -> saved-progress
// @game-depends animated-numbers -> score-display

import Vide, { effect } from "@rbxts/vide";
import { useAtom } from "@rbxts/vide-charm";
import { useSpring } from "@rbxts/vide-ripple";
import type { State } from "shared/state";
import { text } from "shared/text";

export function Hud(state: () => State, press: () => void) {
  const read = useAtom(state);
  const [count, spring] = useSpring(0, { frequency: 7, dampingRatio: 1 });
  effect(() => spring.setGoal(math.max(0, read().count)));

  return (
    <screengui
      Name="Counter"
      ResetOnSpawn={false}
      ScreenInsets={Enum.ScreenInsets.DeviceSafeInsets}
    >
      <frame
        Name="Panel"
        AnchorPoint={new Vector2(0.5, 0.5)}
        Position={UDim2.fromScale(0.5, 0.5)}
        Size={UDim2.fromOffset(220, 112)}
        BackgroundColor3={Color3.fromRGB(28, 33, 40)}
      >
        <uicorner CornerRadius={new UDim(0, 12)} />
        <textlabel
          Name="Count"
          Position={UDim2.fromOffset(12, 8)}
          Size={UDim2.fromOffset(196, 44)}
          BackgroundTransparency={1}
          TextColor3={Color3.fromRGB(249, 250, 251)}
          TextSize={24}
          Text={() =>
            read().count < 0 ? text("loading") : text("count", { count: math.round(count()) })
          }
        />
        <textbutton
          Name="Press"
          Position={UDim2.fromOffset(12, 56)}
          Size={UDim2.fromOffset(196, 44)}
          BackgroundColor3={Color3.fromRGB(161, 225, 190)}
          TextColor3={Color3.fromRGB(18, 38, 29)}
          TextSize={18}
          Text={text("press")}
          Activated={press}
        >
          <uicorner CornerRadius={new UDim(0, 8)} />
        </textbutton>
      </frame>
    </screengui>
  );
}
