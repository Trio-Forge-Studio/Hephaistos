const copy = {
  title: "Bramble Bay",
  Pippin: "Pippin",
  trust: "{amount} / {total}",
  bonded: "Best pals",
  nest: "Nest  {count} / {max}",
  open: "Nest open!",
  score: "{eggs} eggs   •   {streak} streak",
  single: "1 egg   •   {streak} streak",
  total: "{amount} trust",
  timer: "Egg run   {seconds}s",
  loading: "Arriving…",
  mouse: "Click Pippin to toss a berry",
  tap: "Tap Pippin to toss a berry",
  pad: "Aim with the right stick  •  RT to toss",
  release: "Release to toss!",
  second: "Aim just ahead for a perfect catch",
  golden: "Golden berry!  Double trust",
  raid: "Jump right to steal the egg!",
  return: "Carry it left to the sun on the pier",
  bridge: "Jump back across the gold steps",
  dock: "Head to the berry pier to feed Pippin",
  retry: "Try again! Aim at Pippin's mouth",
  win: "Best pals! Keep your streak going",
  Catch: "Yum!  +{amount} trust",
  Perfect: "Perfect!  +{amount} trust",
  Miss: "Just missed!",
  Splash: "Splash! Back to the pier",
  Taken: "Egg snatched!",
  Expired: "The egg rolled away!",
  Banked: "Egg home!  +{amount} trust",
  buddy: "Hatched a friend!  +{amount} trust",
  crown: "Best pals!  Pippin got a crown",
  Ready: "",
};

export type TextKey = keyof typeof copy;

export function text(key: TextKey, values?: Record<string, number>) {
  const [line] = copy[key].gsub("{([%w_]+)}", (name) => {
    const value = values?.[name];
    return value === undefined ? undefined : tostring(value);
  });
  return line;
}
