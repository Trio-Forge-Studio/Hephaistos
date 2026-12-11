export function StarterBrick() {
  return (
    <svg viewBox="0 0 460 244" width="460" className="mb-3 max-h-[28vh] max-w-full" aria-hidden>
      <defs>
        <pattern id="grid" width="56" height="28" patternUnits="userSpaceOnUse" x="6" y="12">
          <path d="M0 0 56 28M56 0 0 28" stroke="#484a53" strokeWidth=".8" />
        </pattern>
        <radialGradient id="fade">
          <stop offset=".35" stopColor="white" />
          <stop offset="1" />
        </radialGradient>
        <mask id="plate">
          <rect y="36" width="460" height="208" fill="url(#fade)" />
        </mask>
        <radialGradient id="heat">
          <stop stopColor="#ff6d21" stopOpacity=".55" />
          <stop offset="1" stopColor="#ff6d21" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="top" x2="0" y2="1">
          <stop stopColor="#ffe2a8" />
          <stop offset="1" stopColor="#ff9a4f" />
        </linearGradient>
        <linearGradient id="face" x2=".2" y2="1">
          <stop stopColor="#ff9d49" />
          <stop offset="1" stopColor="#fc5d21" />
        </linearGradient>
        <linearGradient id="side" x2="1" y2=".5">
          <stop stopColor="#ff712b" />
          <stop offset="1" stopColor="#b53612" />
        </linearGradient>
        <linearGradient id="stud">
          <stop stopColor="#f48c39" />
          <stop offset=".3" stopColor="#ffa854" />
          <stop offset="1" stopColor="#d94b19" />
        </linearGradient>
        <g id="peg">
          <path d="M-12-7v7a12 6 0 0 0 24 0v-7Z" fill="url(#stud)" />
          <ellipse cy="-7" rx="12" ry="6" fill="url(#top)" stroke="#ffe2a8" />
        </g>
      </defs>
      <rect width="460" height="244" fill="url(#grid)" mask="url(#plate)" />
      <ellipse cx="230" cy="99" rx="158" ry="100" fill="url(#heat)" opacity=".28" />
      <g strokeLinejoin="round">
        <path d="M118 152v13l112 56 112-56v-13" fill="#1e2025" stroke="#505159" />
        <path d="M118 152v13l112 56v-13" fill="#2c2d33" stroke="#52545a" />
        <path d="M118 152 230 96 342 152 230 208Z" fill="#292a30" stroke="#66656a" />
        <path
          d="M146 138 258 194M174 124 286 180M202 110 314 166M146 166 258 110M174 180 286 124M202 194 314 138"
          stroke="#4b4c53"
        />
        <path
          d="M174 152 230 124 286 152 230 180Z"
          fill="#fa7024"
          fillOpacity=".08"
          stroke="#f98546"
        />
        <ellipse cx="230" cy="150" rx="91" ry="46" fill="url(#heat)" />
        <path d="M174 109v43M286 109v43M230 138v42" stroke="#ffa66b" strokeDasharray="3 4" />
        <path d="M174 76 230 48 286 76 230 104Z" fill="url(#top)" stroke="#ffcb86" />
        <path d="M174 76v36l56 28v-36Z" fill="url(#face)" stroke="#ff9243" />
        <path d="M230 104v36l56-28V76Z" fill="url(#side)" stroke="#f77529" />
        <path d="M174 76 230 104 286 76M230 104v36" fill="none" stroke="#ffd28a" />
      </g>
      <use href="#peg" x="230" y="62" />
      <use href="#peg" x="202" y="76" />
      <use href="#peg" x="258" y="76" />
      <use href="#peg" x="230" y="90" />
      <path
        d="M90 105h8m-4-4v8m217-16h10m-5-5v10M152 63h6m-3-3v6m204 75h6m-3-3v6"
        stroke="#84858c"
      />
      <path
        d="m174 35 5 8m107 6 4-9m-155 73 5 2m159-1 5-2m-42-78 2-5"
        stroke="#ff934c"
        strokeWidth="2"
      />
      <path d="m129 164 15 7m172 0 15-7" stroke="#ff904d" strokeWidth="2" />
    </svg>
  );
}
