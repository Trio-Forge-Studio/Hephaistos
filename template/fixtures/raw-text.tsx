import Vide from "@rbxts/vide";
import { text } from "shared/text";

const NAMES: Record<string, string> = {};

export function RawText(prompt: ProximityPrompt, label: TextLabel, count: number, kind: string | undefined) {
	prompt.ActionText = "Open";
	prompt["ObjectText"] = "Door";
	label.Text = text("press");
	label.Text = kind === "bot" ? text("press") : text("count", { count });
	label.Text = NAMES[kind ?? "plain"] ?? text("press");
	label.Text = count > 0 ? "Many" : text("press");
	label.Text = "Total " + tostring(count);
	return (
		<>
			<textlabel Text="Hello" />
			<textlabel Text={() => `Count ${count}`} />
			<textbox PlaceholderText="Type here" />
			<textlabel Text={text("count", { count })} />
			<textlabel Text="42!" />
			<textlabel
				Text={() => {
					if (kind === "bot") return text("press");
					return "None";
				}}
			/>
		</>
	);
}
