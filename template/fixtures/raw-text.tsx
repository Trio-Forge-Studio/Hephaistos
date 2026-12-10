import Vide from "@rbxts/vide";
import { text } from "shared/text";

export function RawText(prompt: ProximityPrompt, label: TextLabel, count: number) {
	prompt.ActionText = "Open";
	prompt["ObjectText"] = "Door";
	label.Text = text("press");
	return (
		<>
			<textlabel Text="Hello" />
			<textlabel Text={() => `Count ${count}`} />
			<textbox PlaceholderText="Type here" />
			<textlabel Text={text("count", { count })} />
			<textlabel Text="42!" />
		</>
	);
}
