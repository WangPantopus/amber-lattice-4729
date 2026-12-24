// Pictures for the made-up screens.
export const FIELDS = (
  <svg viewBox="0 0 600 170" preserveAspectRatio="xMidYMid slice" className="block h-36 w-full sm:h-44">
    <defs><linearGradient id="dev-sky" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#0B5FA5" /><stop offset=".6" stopColor="#1D8FD8" /><stop offset="1" stopColor="#7CC8F2" /></linearGradient></defs>
    <path fill="url(#dev-sky)" d="M0 0h600v170H0z" /><circle cx="370" cy="48" r="24" fill="#FFE08A" />
    <path fill="#5FA877" d="M0 128c120-28 250 10 370-10s170-6 230 4v48H0z" /><path fill="#3F8F5E" d="M0 150c150-14 300 8 600-6v26H0z" />
  </svg>
);
export const LOOP = (
  <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" role="img" aria-label="A map: the loop runs along the river and back">
    <path fill="#EDEFEA" d="M0 0h400v300H0z" /><path stroke="#fff" strokeWidth="9" d="M60 0l14 190M150 0l8 190M240 0l10 190M330 0l8 190M0 60l400-16M0 130l400-12" />
    <path fill="#CFE5CB" d="M0 190c90-22 170 34 400-10v40c-200 34-300-10-400 14z" /><path fill="#A9D2EA" d="M0 226c120-24 220 28 400-8v82H0z" />
    <path fill="none" stroke="#0369A1" strokeWidth="5" strokeLinejoin="round" d="M150 125l176-8c8 60-30 100-90 96-40-3-62-18-78-32z" /><circle cx="150" cy="125" r="9" fill="#0369A1" stroke="#fff" strokeWidth="3" />
  </svg>
);
export const FLOWER = (
  <svg viewBox="0 0 80 104" className="block w-full bg-[#FBE3D6]">
    <path stroke="#2F7550" strokeWidth="4" d="M40 50v42" /><path fill="#3F8F5E" d="M40 78c-14-2-18-10-18-14 10 0 18 6 18 14zm0-6c12-2 16-8 16-12-9 0-16 5-16 12z" />
    {[0, 60, 120, 180, 240, 300].map((turn) => <ellipse key={turn} cx="40" cy="24" rx="9" ry="13" fill="#DC4B35" transform={`rotate(${turn} 40 40)`} />)}<circle cx="40" cy="40" r="8" fill="#F6B93B" />
  </svg>
);
