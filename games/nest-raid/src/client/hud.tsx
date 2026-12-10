import { Players, RunService, Workspace } from "@rbxts/services";
import Vide, { cleanup, derive, effect, For, source } from "@rbxts/vide";
import { useAtom } from "@rbxts/vide-charm";
import { useSpring, useTween } from "@rbxts/vide-ripple";
import { eggColor } from "shared/layout";
import { Message, network } from "shared/network";
import { EGG_KINDS, LOCK_COOLDOWN, SLOTS, SlotId, World, carriedBy, eggAt, incomeAt, nestFor, playerId, reservedSlot } from "shared/world";
import { theme } from "./theme";

function PanelOutline() {
	return <uistroke Color={theme.border} Thickness={1} Transparency={0.25} />;
}

function Wallet({ balance, income }: { balance: () => number; income: () => number }) {
	const [displayed, spring] = useSpring(0, { frequency: 7, dampingRatio: 1 });
	effect(() => spring.setGoal(balance()));
	return (
		<frame Name="Wallet" Position={UDim2.fromOffset(24, 64)} Size={UDim2.fromOffset(236, 112)} BackgroundColor3={theme.panel}>
			<uicorner CornerRadius={theme.radius} />
			<PanelOutline />
			<textlabel
				Position={UDim2.fromOffset(16, 11)} Size={UDim2.fromOffset(204, 20)} BackgroundTransparency={1}
				Font={theme.strong} TextSize={14} TextColor3={theme.amber} TextXAlignment={Enum.TextXAlignment.Left}
				Text="NEST RAID"
			/>
			<textlabel
				Name="Coins" Position={UDim2.fromOffset(16, 33)} Size={UDim2.fromOffset(204, 36)} BackgroundTransparency={1}
				Font={theme.strong} TextSize={27} TextColor3={theme.text} TextXAlignment={Enum.TextXAlignment.Left}
				Text={() => `Coins ${math.round(displayed() * 2) / 2}`}
			/>
			<textlabel
				Name="Income" Position={UDim2.fromOffset(16, 76)} Size={UDim2.fromOffset(204, 20)} BackgroundTransparency={1}
				Font={theme.regular} TextSize={15} TextColor3={theme.mint} TextXAlignment={Enum.TextXAlignment.Left}
				Text={() => `+${income()} coins / sec`}
			/>
		</frame>
	);
}

function CarryBadge({ kind }: { kind: () => keyof typeof EGG_KINDS | undefined }) {
	return (
		<frame
			Name="CarryBadge" AnchorPoint={new Vector2(0.5, 0)} Position={new UDim2(0.5, 0, 0, 64)}
			Size={UDim2.fromOffset(268, 60)} BackgroundColor3={theme.panel} Visible={() => kind() !== undefined}
		>
			<uicorner CornerRadius={theme.radius} />
			<PanelOutline />
			<frame Name="Egg" Position={UDim2.fromOffset(13, 14)} Size={UDim2.fromOffset(24, 31)}
				BackgroundColor3={() => eggColor(kind() ?? "plain")}>
				<uicorner CornerRadius={new UDim(1, 0)} />
			</frame>
			<textlabel
				Position={UDim2.fromOffset(49, 9)} Size={UDim2.fromOffset(204, 22)} BackgroundTransparency={1}
				Font={theme.strong} TextSize={15} TextColor3={theme.text} TextXAlignment={Enum.TextXAlignment.Left}
				Text={() => `Carrying ${EGG_KINDS[kind() ?? "plain"].label} egg`}
			/>
			<textlabel
				Position={UDim2.fromOffset(49, 32)} Size={UDim2.fromOffset(204, 18)} BackgroundTransparency={1}
				Font={theme.regular} TextSize={13} TextColor3={theme.muted} TextXAlignment={Enum.TextXAlignment.Left}
				Text="Return to your nest to deposit"
			/>
		</frame>
	);
}

function SlotRow({ slot, read, nest }: { slot: SlotId; read: () => World | undefined; nest: () => ReturnType<typeof nestFor> }) {
	const entry = derive(() => {
		const state = read();
		const place = nest();
		return state && place ? eggAt(state, place.id, slot) : undefined;
	});
	const reserved = () => {
		const state = read();
		const place = nest();
		return state && place && reservedSlot(state, place.id, slot);
	};
	return (
		<frame Name={`Slot${slot}`} Position={UDim2.fromOffset(14, 53 + (slot - 1) * 47)} Size={UDim2.fromOffset(254, 41)}
			BackgroundColor3={theme.row}>
			<uicorner CornerRadius={theme.smallRadius} />
			<frame Position={UDim2.fromOffset(10, 9)} Size={UDim2.fromOffset(16, 22)}
				BackgroundColor3={() => eggColor(entry()?.kind ?? "plain")} Visible={() => entry() !== undefined}>
				<uicorner CornerRadius={new UDim(1, 0)} />
			</frame>
			<textlabel
				Name="Kind" Position={UDim2.fromOffset(35, 0)} Size={UDim2.fromOffset(135, 41)} BackgroundTransparency={1}
				Font={theme.regular} TextSize={14} TextXAlignment={Enum.TextXAlignment.Left}
				TextColor3={() => entry() ? theme.text : theme.muted}
				Text={() => {
					const egg = entry();
					return egg ? `${EGG_KINDS[egg.kind].label}  +${EGG_KINDS[egg.kind].income}/s` : reserved() ? "Raid in progress" : `Slot ${slot} · Empty`;
				}}
			/>
			<textbutton
				Name={`Sell${slot}`} Position={UDim2.fromOffset(174, 6)} Size={UDim2.fromOffset(73, 29)}
				Font={theme.strong} TextSize={13} TextColor3={() => entry() ? theme.amberInk : theme.muted}
				BackgroundColor3={() => entry() ? theme.amber : theme.button} AutoButtonColor={() => entry() !== undefined}
				Active={() => entry() !== undefined} Text="Sell"
				Activated={() => { if (entry()) network.server.emit(Message.Sell, { slot }); }}
			>
				<uicorner CornerRadius={theme.smallRadius} />
			</textbutton>
		</frame>
	);
}

function LockButton({ nest }: { nest: () => ReturnType<typeof nestFor> }) {
	const now = source(Workspace.GetServerTimeNow());
	cleanup(RunService.Heartbeat.Connect(() => now(Workspace.GetServerTimeNow())));
	const owner = () => {
		const value = nest()?.owner;
		return value?.kind === "player" ? value : undefined;
	};
	const remaining = () => math.max(0, (owner()?.lockReadyAt ?? 0) - now());
	const ready = () => owner() !== undefined && remaining() === 0;
	return (
		<textbutton
			Name="Lock" Position={UDim2.fromOffset(14, 343)} Size={UDim2.fromOffset(254, 42)} Text=""
			AutoButtonColor={false} Active={ready} BackgroundColor3={theme.button} ClipsDescendants={true}
			Activated={() => { if (ready()) network.server.emit(Message.Lock, { lock: true }); }}
		>
			<uicorner CornerRadius={theme.smallRadius} />
			<frame Name="CooldownFill" Size={() => UDim2.fromScale(1 - math.clamp(remaining() / LOCK_COOLDOWN, 0, 1), 1)}
				BackgroundColor3={() => ready() ? theme.mint : theme.teal} BorderSizePixel={0}>
				<uicorner CornerRadius={theme.smallRadius} />
			</frame>
			<textlabel
				Name="LockStatus" Size={UDim2.fromScale(1, 1)} BackgroundTransparency={1} Font={theme.strong}
				TextSize={15} TextColor3={() => ready() ? theme.amberInk : theme.text} ZIndex={2}
				Text={() => {
					const locked = (owner()?.lockUntil ?? 0) - now();
					if (locked > 0) return `Locked · ${math.ceil(locked)}s`;
					const cooldown = remaining();
					return cooldown > 0 ? `Lock in ${math.ceil(cooldown)}s` : "Lock nest";
				}}
			/>
		</textbutton>
	);
}

function Toast({ text }: { text: string }) {
	const [offset, slide] = useTween(300, { duration: 0.3, easing: "quadOut" });
	slide.setGoal(0);
	return (
		<frame Name="ToastRow" Size={UDim2.fromOffset(282, 46)} BackgroundTransparency={1}>
			<textlabel Name="Toast" Position={() => UDim2.fromOffset(offset(), 0)} Size={UDim2.fromScale(1, 1)}
				Font={theme.strong} TextSize={14} TextColor3={theme.mint} BackgroundColor3={theme.panel} Text={text}>
				<uicorner CornerRadius={theme.radius} />
				<PanelOutline />
			</textlabel>
		</frame>
	);
}

export function Hud(state: () => World | undefined, alerts: () => readonly { text: string }[]) {
	const read = useAtom(state);
	const toasts = useAtom(alerts);
	const id = playerId(Players.LocalPlayer.UserId);
	const nest = derive(() => {
		const value = read();
		return value && nestFor(value, id);
	});
	const balance = () => {
		const owner = nest()?.owner;
		return owner?.kind === "player" ? owner.coins : 0;
	};
	const income = () => {
		const value = read();
		const place = nest();
		return value && place ? incomeAt(value, place.id) : 0;
	};
	const carrying = derive(() => {
		const value = read();
		return value && carriedBy(value, id)?.kind;
	});

	return (
		<screengui Name="NestRaid" ResetOnSpawn={false} ScreenInsets={Enum.ScreenInsets.DeviceSafeInsets}>
			<Wallet balance={balance} income={income} />
			<CarryBadge kind={carrying} />
			<frame
				Name="NestPanel" AnchorPoint={new Vector2(1, 0)} Position={new UDim2(1, -24, 0, 64)}
				Size={UDim2.fromOffset(282, 399)} BackgroundColor3={theme.panel} Visible={() => nest() !== undefined}
			>
				<uicorner CornerRadius={theme.radius} />
				<PanelOutline />
				<textlabel
					Position={UDim2.fromOffset(14, 10)} Size={UDim2.fromOffset(254, 34)} BackgroundTransparency={1}
					Font={theme.strong} TextSize={20} TextColor3={theme.text} TextXAlignment={Enum.TextXAlignment.Left}
					Text={() => `Your nest ${nest()?.id ?? ""}`}
				/>
				{SLOTS.map((slot) => <SlotRow slot={slot} read={read} nest={nest} />)}
				<LockButton nest={nest} />
			</frame>
			<frame Name="Toasts" AnchorPoint={new Vector2(1, 1)} Position={new UDim2(1, -24, 1, -22)}
				Size={UDim2.fromOffset(282, 160)} BackgroundTransparency={1}>
				<uilistlayout Padding={new UDim(0, 8)} VerticalAlignment={Enum.VerticalAlignment.Bottom} />
				<For each={toasts}>{(entry) => <Toast text={entry.text} />}</For>
			</frame>
		</screengui>
	);
}
