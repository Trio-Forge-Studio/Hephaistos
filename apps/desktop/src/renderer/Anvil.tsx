export function Anvil({ dev, size }: { dev: boolean; size: number }) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      fill="currentColor"
      className={dev ? "text-[#3061d9]" : "text-brand"}
      aria-hidden
    >
      <path d="M1 10h11V7h19v7l-6 2c-5 2-5 6-1 8l4 2v3H8v-3l4-2c3-2 3-5 1-7C8 17 4 15 1 10Z" />
      <path d="m6 2 4 4-1 1-5-3zm9-2-2 5h-1V0z" />
    </svg>
  );
}
