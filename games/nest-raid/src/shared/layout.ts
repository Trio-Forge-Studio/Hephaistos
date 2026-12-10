import { EggKind, EGG_KINDS, NestId, SlotId, StallId } from "./world";

export function nestCenter(id: NestId) {
	const angle = (id - 1) * math.pi / 3;
	return new Vector3(52 * math.sin(angle), 0.6, -52 * math.cos(angle));
}

export function nestOrientation(id: NestId) {
	const center = nestCenter(id);
	return CFrame.lookAt(center, new Vector3(0, center.Y, 0));
}

export function slotPosition(nest: NestId, slot: SlotId) {
	const column = (slot - 1) % 3;
	const row = math.floor((slot - 1) / 3);
	return nestOrientation(nest).PointToWorldSpace(new Vector3((column - 1) * 5, 0.25, (row - 0.5) * 5));
}

export function stallPosition(id: StallId) {
	return new Vector3((id - 2.5) * 8, 1.65, -1.5);
}

export function eggColor(kind: EggKind) {
	const [r, g, b] = EGG_KINDS[kind].color;
	return Color3.fromRGB(r, g, b);
}
