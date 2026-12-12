import { config } from "./config";

export function targetAt(elapsed: number) {
  return new Vector3(
    config.currentWidth * math.sin(elapsed * config.currentSpeed),
    config.sea + config.mouthY + math.sin(elapsed * 2.2) * 0.23,
    config.mouthZ,
  );
}

export function fruitOrigin(position: Vector3) {
  return position.add(new Vector3(1.15, 1.85, -0.75));
}

export function arc(from: Vector3, to: Vector3, t: number) {
  const arch = 4 * t * (1 - t);
  return from.Lerp(to, t).add(new Vector3(config.drift * arch, config.arcHeight * arch, 0));
}
