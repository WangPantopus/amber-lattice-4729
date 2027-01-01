/**
 * The street a Crew Day's invitation opens on: a drawing of homes and a van, from the product prototype. It is the same for
 * every day: it never shows which homes booked, and it isn't a picture of the street.
 */
export default function StreetPicture({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 840 250" preserveAspectRatio="xMidYMax slice" className={className} aria-hidden="true">
      <defs>
      <linearGradient id="cds-sky" x2="0" y2="1"><stop stopColor="#a4dbf4"/><stop offset="1" stopColor="#fcf3db"/></linearGradient>
      <linearGradient id="cds-hill" x2=".3" y2="1"><stop stopColor="#69b0be"/><stop offset="1" stopColor="#acd6c9"/></linearGradient>
      <g id="cds-pine"><path d="M0 0v-53" stroke="#334d53" strokeWidth="6"/><path d="M0-162l-23 64h8l-19 41h12l-20 37h84L23-57h11L15-98h8Z" fill="currentColor"/><path d="M0-162v142h42L23-57h11L15-98h8Z" fill="#152e4c" opacity=".16"/></g>
      <g id="cds-glass"><rect width="28" height="37" fill="#366384" stroke="#fffbea" strokeWidth="5"/><path d="M0 30L28 4v20L14 37H0" fill="#6094ae"/><path d="M0 16h28M14 0v37" stroke="#fffbea" strokeWidth="2.5"/></g>
      <g id="cds-cottage"><path fill="currentColor" d="M0 0v-104l79-69 77 69V0Z"/><path d="M156 0v-106h144V0Z" fill="currentColor"/><path d="M156 0v-106h144V0Z" opacity=".18" fill="#3b4a76"/><path d="M0-81v-26l80-66 77 72v14L79-148Z" fill="#402939" opacity=".13"/>
      <path d="M79-173h158l78 69H156Z" fill="#335271"/><path d="M82-167h156m-133 19h157m-135 19h156" stroke="#416988" strokeWidth="3"/>
      <path d="M-11-95l90-79 82 70h154" stroke="#fff9e4" strokeWidth="10" fill="none"/><path d="M-16-101l95-82 85 73h151" stroke="#243f5c" fill="none" strokeWidth="6"/>
      <use href="#cds-glass" x="64" y="-124"/><use href="#cds-glass" x="19" y="-60"/><use href="#cds-glass" x="110" y="-60"/>
      <rect x="61" y="-67" width="35" height="67" fill="#315576" stroke="#fff5df" strokeWidth="6"/><circle cx="89" cy="-29" r="2.5" fill="#ffd67d"/>
      <path d="M172 0v-76h113V0Z" fill="#f9f2dc" stroke="#fff" strokeWidth="6"/>
      <path stroke="#cbcabc" strokeWidth="2" d="M173-50h110M173-34h110M173-18h110"/><path stroke="#608299" strokeDasharray="21 6" strokeWidth="10" d="M178-63h104"/>
      <path d="M159-101v101" stroke="#fff" strokeWidth="5"/>
      </g>
      <g id="cds-bush"><path d="M-57 0a21 21 0 0 1 24-20 29 29 0 0 1 55-3A23 23 0 0 1 48 0Z" fill="currentColor"/><path d="M-57 0a21 21 0 0 1 24-20Q0-12 3 0Z" fill="#124e60" opacity=".36"/></g>
      </defs>
      <path fill="url(#cds-sky)" d="M0 0h840v250H0z"/><circle cx="575" cy="54" r="36" fill="#fff2bb"/>
      <path d="M0 115L101 56l84 50 90-44 40 13L418 12 541 91l47-7 75-37 177 75v60H0Z" fill="#82bacf"/>
      <path d="M342 59L418 12l91 58-49-17-15 3-27-17-19 14-10-6Z" fill="#f4fdff"/>
      <path d="M0 115Q94 89 182 106T424 84Q493 70 555 101T840 60v130H0" fill="url(#cds-hill)"/>
      <path fill="#fff" opacity=".85" d="M192 46q2-10 17-9 19-33 43 0 24-4 30 9Zm465-16q7-10 16-8 18-26 34 1 12-2 18 7Z"/>
      <path d="M310 39q8-2 13 5 4-9 13-9m-7 22q6-2 9 2 3-6 9-6" stroke="#497595" strokeWidth="3" fill="none" strokeLinecap="round"/>
      <g color="#3c8c88"><use href="#cds-pine" transform="translate(414 195) scale(.64)"/><use href="#cds-pine" x="31" y="180"/><use href="#cds-pine" x="795" y="179"/><use href="#cds-pine" transform="translate(635 194) scale(.76)"/></g>
      <path fill="#83b485" d="M0 177h840v65H0z"/><path fill="#e3d7ba" d="M0 211h840v21H0z"/><path fill="#668798" d="M0 222h840v28H0z"/><path d="M0 218h840" stroke="#fff8dc" strokeWidth="5"/>
      <use href="#cds-cottage" transform="translate(-46 200) scale(.77)" color="#eea079"/>
      <use href="#cds-cottage" transform="translate(236 195) scale(.59)" color="#fff0ce"/>
      <use href="#cds-cottage" transform="translate(461 194) scale(.5)" color="#93c6d3"/>
      <use href="#cds-cottage" transform="translate(663 198) scale(.8)" color="#f5cb7c"/>
      <g color="#1f6769"><use href="#cds-pine" x="206" y="198"/><use href="#cds-pine" transform="translate(433 193) scale(.67)"/><use href="#cds-pine" x="617" y="199"/><use href="#cds-pine" transform="translate(647 191) scale(.72)"/></g>
      <g color="#468c73"><use href="#cds-bush" x="44" y="206"/><use href="#cds-bush" x="222" y="203"/><use href="#cds-bush" x="618" y="207"/><use href="#cds-bush" x="808" y="208"/></g>
      <g transform="translate(330 141)">
      <ellipse cx="106" cy="94" rx="131" ry="7" fill="#335b6c" opacity=".6"/>
      <path d="M26-1v-12m97 12v-12" stroke="#183d58" strokeWidth="5"/><path d="M-9-18h167v9H-9Z" fill="#ffb84c" stroke="#ae6331" strokeWidth="2"/><path d="M-3-13h158" stroke="#fff3c0" strokeWidth="5" strokeDasharray="13 5"/>
      <path d="M0 68V10Q0 0 14 0h133q11 0 19 12l21 27 26 9q6 2 6 11v18H0" fill="#fffcf0" stroke="#234864" strokeWidth="3"/>
      <path fill="#234964" d="M134 10h16q6 0 10 7l18 24h-44Z"/><path d="M138 14h13l16 23h-29" fill="#568ba1"/>
      <path d="M0 54h218v23H0z" fill="#167db1"/><path d="M-3 74h226" stroke="#243e53" strokeWidth="9"/><path d="M204 55h14" stroke="#ffd384" strokeWidth="8"/>
      <path d="M38 34l18-16 18 16m-29-4v12h22V30" stroke="#1a716f" strokeWidth="6" fill="none"/><path d="M82 24h32m-32 10h24" stroke="#1a716f" strokeWidth="6"/>
      <g fill="#bbd0d8" stroke="#17364d" strokeWidth="10"><circle cx="41" cy="75" r="15"/><circle cx="176" cy="75" r="15"/></g></g>
    </svg>
  );
}
