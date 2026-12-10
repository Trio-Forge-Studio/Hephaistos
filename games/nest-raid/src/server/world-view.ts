import { OnStart, Service } from "@flamework/core";
import { subscribe } from "@rbxts/charm";
import { Lighting, Players, Workspace } from "@rbxts/services";
import { eggColor, nestCenter, nestOrientation, slotPosition, stallPosition } from "shared/layout";
import { EGG_KINDS, Egg, NESTS, NestId, SLOTS, STALLS, StallId, World, playerId } from "shared/world";
import { livingRoot } from "./characters";
import { StoreService, world } from "./store";

const PALETTE = {
	ground: Color3.fromRGB(48, 69, 58),
	deck: Color3.fromRGB(71, 52, 45),
	trim: Color3.fromRGB(183, 135, 85),
	pad: Color3.fromRGB(105, 78, 60),
	vacant: Color3.fromRGB(120, 132, 118),
	cream: Color3.fromRGB(255, 234, 194),
	lock: Color3.fromRGB(107, 215, 223),
};

const PROMPT_RANGE = 10;

function block(parent: Instance, name: string, size: Vector3, position: Vector3, color: Color3) {
	const part = new Instance("Part");
	part.Name = name;
	part.Size = size;
	part.Position = position;
	part.Color = color;
	part.Anchored = true;
	part.Material = Enum.Material.SmoothPlastic;
	part.TopSurface = Enum.SurfaceType.Smooth;
	part.BottomSurface = Enum.SurfaceType.Smooth;
	part.Parent = parent;
	return part;
}

function disc(parent: Instance, name: string, height: number, diameter: number, position: Vector3, color: Color3) {
	const part = block(parent, name, new Vector3(height, diameter, diameter), position, color);
	part.Shape = Enum.PartType.Cylinder;
	part.Orientation = new Vector3(0, 0, 90);
	return part;
}

function sign(part: BasePart, text: string, offset: number, width: number, range: number) {
	const display = new Instance("BillboardGui");
	display.Name = "Sign";
	display.Size = UDim2.fromOffset(width, 30);
	display.StudsOffsetWorldSpace = new Vector3(0, offset, 0);
	display.MaxDistance = range;
	display.AlwaysOnTop = true;
	display.Parent = part;

	const label = new Instance("TextLabel");
	label.Size = UDim2.fromScale(1, 1);
	label.Font = Enum.Font.GothamBold;
	label.TextSize = 14;
	label.Text = text;
	label.TextColor3 = PALETTE.cream;
	label.BackgroundColor3 = PALETTE.deck;
	label.BackgroundTransparency = 0.1;
	label.Parent = display;
	const corners = new Instance("UICorner");
	corners.CornerRadius = new UDim(0, 7);
	corners.Parent = label;
	return label;
}

function prompt(parent: BasePart, name: string, action: string, hold: number) {
	const item = new Instance("ProximityPrompt");
	item.Name = name;
	item.ActionText = action;
	item.HoldDuration = hold;
	item.MaxActivationDistance = PROMPT_RANGE;
	item.RequiresLineOfSight = false;
	item.KeyboardKeyCode = Enum.KeyCode.E;
	item.Parent = parent;
	return item;
}

function withinReach(player: Player, part: BasePart) {
	const root = livingRoot(player);
	return root !== undefined && root.Position.sub(part.Position).Magnitude <= PROMPT_RANGE;
}

function eggPart(parent: Instance, name: string, position: Vector3, color: Color3) {
	const egg = block(parent, name, new Vector3(1.65, 2.2, 1.65), position, color);
	egg.Shape = Enum.PartType.Ball;
	egg.CanCollide = false;
	egg.CanQuery = false;
	egg.CanTouch = false;
	egg.CastShadow = true;
	return egg;
}

function prepareWorld(root: Folder) {
	Lighting.ClockTime = 15.5;
	Lighting.Brightness = 2.1;
	Lighting.Ambient = Color3.fromRGB(106, 106, 112);
	Lighting.OutdoorAmbient = Color3.fromRGB(147, 153, 143);
	block(root, "Meadow", new Vector3(250, 4, 250), new Vector3(0, -2, 0), PALETTE.ground).Material = Enum.Material.Grass;

	const spawn = new Instance("SpawnLocation");
	spawn.Name = "Arrival";
	spawn.Anchored = true;
	spawn.Transparency = 1;
	spawn.CanCollide = false;
	spawn.Duration = 0;
	spawn.Size = new Vector3(6, 1, 6);
	spawn.Position = new Vector3(0, 0.5, 23);
	spawn.Parent = root;

	disc(root, "HatcheryTrim", 0.45, 37, new Vector3(0, 0.225, 0), PALETTE.trim);
	disc(root, "Hatchery", 0.6, 35, new Vector3(0, 0.3, 0), PALETTE.deck);
	const marker = block(root, "HatcheryMarker", new Vector3(2, 4.5, 2), new Vector3(0, 2.45, -9), PALETTE.pad);
	sign(marker, "HATCHERY", 1.6, 140, 80);
}

function buildNest(parent: Folder, id: NestId) {
	const folder = new Instance("Folder");
	folder.Name = `Nest${id}`;
	folder.Parent = parent;
	const center = nestCenter(id);
	const orientation = nestOrientation(id);
	const road = block(parent, `Path${id}`, new Vector3(4.5, 0.08, 23), center.mul(0.55), PALETTE.pad);
	road.CFrame = CFrame.lookAt(new Vector3(road.Position.X, 0.04, road.Position.Z), Vector3.zero);
	disc(folder, "Rim", 0.5, 24, new Vector3(center.X, 0.25, center.Z), PALETTE.trim);
	const deck = disc(folder, "Center", 0.6, 22.8, new Vector3(center.X, 0.3, center.Z), PALETTE.deck);
	const slots = SLOTS.map((slot) => disc(folder, `Slot${slot}`, 0.5, 3.8, slotPosition(id, slot), PALETTE.pad));
	const pole = block(folder, "Marker", new Vector3(1.2, 3.4, 1.2),
		orientation.PointToWorldSpace(new Vector3(0, 1.7, 8.5)), PALETTE.trim);
	const label = sign(pole, "", 2.15, 142, 70);
	const dome = block(folder, "LockDome", new Vector3(23.8, 12, 23.8), center, PALETTE.lock);
	dome.Shape = Enum.PartType.Ball;
	dome.Transparency = 1;
	dome.CanCollide = false;
	dome.CanQuery = false;
	dome.CanTouch = false;
	dome.CastShadow = false;
	dome.Material = Enum.Material.Glass;
	return { deck, slots, label, dome };
}

function buildStall(parent: Folder, id: StallId, onBuy: (player: Player) => void) {
	const position = stallPosition(id);
	const counter = block(parent, `Stall${id}`, new Vector3(5.5, 2.1, 4.5), position, PALETTE.pad);
	block(counter, "Top", new Vector3(6, 0.3, 5), position.add(new Vector3(0, 1.1, 0)), PALETTE.trim);
	const egg = eggPart(counter, "Offer", position.add(new Vector3(0, 2.35, 0)), PALETTE.cream);
	egg.Transparency = 1;
	const buy = prompt(counter, "Buy", "Buy", 0);
	buy.Enabled = false;
	buy.Triggered.Connect((player) => { if (withinReach(player, counter)) onBuy(player); });
	return { egg, buy, label: sign(counter, "", 4.35, 154, 38) };
}

@Service({})
export class WorldViewService implements OnStart {
	constructor(private readonly store: StoreService) {}

	onStart() {
		const root = new Instance("Folder");
		root.Name = "NestRaidWorld";
		root.Parent = Workspace;
		prepareWorld(root);
		const nests = NESTS.map((id) => buildNest(root, id));
		const stalls = STALLS.map((id) => buildStall(root, id, (player) => {
			this.store.dispatch({ type: "buy", player: playerId(player.UserId), stall: id });
		}));
		const models = new Map<number, Part>();

		const render = (state: World) => {
			for (const { id, owner } of state.nests) {
				const view = nests[id - 1];
				view.deck.Color = owner.kind === "vacant" ? PALETTE.vacant : PALETTE.deck;
				view.label.Text = owner.kind === "vacant" ? `FREE NEST ${id}` : owner.kind === "bot" ? `BOT NEST ${id}` : `NEST ${id}  •  OWNED`;
				view.dome.Transparency = owner.kind === "player" && owner.lockUntil > 0 ? 0.62 : 1;
			}
			for (const { id, stock } of state.stalls) {
				const { egg, buy, label } = stalls[id - 1];
				buy.Enabled = stock.kind === "offer";
				egg.Transparency = stock.kind === "offer" ? 0 : 1;
				if (stock.kind === "empty") {
					label.Text = "RESTOCKING";
				} else {
					const kind = EGG_KINDS[stock.egg];
					egg.Color = eggColor(stock.egg);
					label.Text = `${kind.label}  •  ${kind.price} coins`;
					buy.ObjectText = `${kind.label} egg  •  ${kind.price} coins`;
				}
			}
			for (const egg of state.eggs) {
				const location = egg.location;
				if (location.at === "slot") {
					const { slots } = nests[location.nest - 1];
					const pad = slots[location.slot - 1];
					const part = this.renderEgg(models, egg, pad, pad.Position.add(new Vector3(0, 1.3, 0)));
					const steal = part.FindFirstChildOfClass("ProximityPrompt");
					const owner = state.nests[location.nest - 1].owner;
					if (steal) steal.Enabled = owner.kind !== "player" || owner.lockUntil === 0;
				} else {
					const player = Players.GetPlayers().find((candidate) => playerId(candidate.UserId) === location.by);
					const head = player?.Character?.FindFirstChild("Head");
					if (head?.IsA("BasePart")) this.renderEgg(models, egg, head, head.Position.add(new Vector3(0, 1.9, 0)));
				}
			}
			for (const [id, part] of models) {
				if (!state.eggs.some((egg) => egg.id === id)) {
					part.Destroy();
					models.delete(id);
				}
			}
		};

		render(world());
		subscribe(world, render);
	}

	private renderEgg(models: Map<number, Part>, egg: Egg, parent: BasePart, position: Vector3) {
		const current = models.get(egg.id);
		if (current?.Parent === parent) return current;
		current?.Destroy();
		const part = eggPart(parent, `Egg${egg.id}`, position, eggColor(egg.kind));
		models.set(egg.id, part);
		if (egg.location.at === "carried") {
			part.Massless = true;
			const weld = new Instance("WeldConstraint");
			weld.Part0 = parent;
			weld.Part1 = part;
			weld.Parent = part;
			part.Anchored = false;
		} else {
			const steal = prompt(part, "Steal", "Steal", 1);
			steal.ObjectText = `${EGG_KINDS[egg.kind].label} egg`;
			steal.Triggered.Connect((player) => {
				if (withinReach(player, part)) this.store.dispatch({ type: "steal", player: playerId(player.UserId), egg: egg.id });
			});
		}
		return part;
	}
}
