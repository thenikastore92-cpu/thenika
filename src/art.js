// Product artwork: a faceless woman wearing the churidar set (kurta, churidar, dupatta) on a soft floral arch.
// Used whenever a product has no photo yet; colours come from the product.
// Fashion-illustration figure: faceless woman in kurta + churidar + dupatta, on an artwork background.
function shade(hex, f) {
  const c = hex.replace('#','').match(/../g).map(x=>parseInt(x,16));
  const r = c.map(v=>Math.max(0,Math.min(255,Math.round(f>0? v+(255-v)*f : v*(1+f)))));
  return '#'+r.map(v=>v.toString(16).padStart(2,'0')).join('');
}
let n=0;
// (ported from the approved worn-style sample)
function woman(o){
  const bg = o.bg !== false;
  const i=++n, K=o.kurta, D=o.dupatta, C=o.churidar||shade(o.kurta,-0.25), M=o.motif||'#E9C46A', BG1=o.bg1||'#FBEFE9', BG2=o.bg2||'#F3D3C8', skin=o.skin||'#C98B6B', hair='#2A1A17';
  const kLo=shade(K,-0.18), kHi=shade(K,0.22), dLo=shade(D,-0.15);
  // butti motifs on kurta
  let butti='';
  const pts=[[188,250],[212,262],[176,292],[200,300],[224,292],[168,336],[192,344],[216,340],[236,332],[160,384],[184,392],[208,388],[232,384],[252,376],[156,432],[180,440],[204,436],[228,432],[252,428],[272,420]];
  for(const [x,y] of pts) butti+=`<g transform="translate(${x} ${y})"><circle r="2.6" fill="${M}"/><circle cx="-4" r="1.5" fill="${M}" opacity=".8"/><circle cx="4" r="1.5" fill="${M}" opacity=".8"/><circle cy="-4" r="1.5" fill="${M}" opacity=".8"/><circle cy="4" r="1.5" fill="${M}" opacity=".8"/></g>`;
  // floral background sprigs
  const sprig=(x,y,s,rot,col)=>`<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" opacity=".55"><path d="M0 0 C 10 -30, 8 -60, 0 -90" stroke="${col}" stroke-width="2.2" fill="none"/>${[[-20,-25],[18,-40],[-16,-58],[14,-72]].map(([lx,ly])=>`<ellipse cx="${lx/2}" cy="${ly}" rx="9" ry="4" transform="rotate(${lx>0?-35:35} ${lx/2} ${ly})" fill="${col}"/>`).join('')}<circle cy="-94" r="7" fill="${shade(col,0.35)}"/><circle cy="-94" r="3" fill="#fff" opacity=".7"/></g>`;
  return `<svg viewBox="${bg ? '0 0 400 520' : '90 40 240 475'}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" preserveAspectRatio="xMidYMid ${bg ? 'slice' : 'meet'}" style="${bg ? 'position:absolute;inset:0;width:100%;height:100%' : 'height:' + (o.h || '90%') + ';max-width:96%;position:relative;z-index:1'}">
<defs>
 <radialGradient id="bg${i}" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${shade(BG1,0.5)}"/><stop offset=".6" stop-color="${BG1}"/><stop offset="1" stop-color="${BG2}"/></radialGradient>
 <linearGradient id="k${i}" x1="0" x2="1"><stop offset="0" stop-color="${kLo}"/><stop offset=".45" stop-color="${kHi}"/><stop offset="1" stop-color="${kLo}"/></linearGradient>
 <linearGradient id="d${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${D}" stop-opacity=".85"/><stop offset="1" stop-color="${dLo}" stop-opacity=".6"/></linearGradient>
 <linearGradient id="c${i}" x1="0" x2="1"><stop offset="0" stop-color="${shade(C,-0.15)}"/><stop offset=".5" stop-color="${shade(C,0.15)}"/><stop offset="1" stop-color="${shade(C,-0.15)}"/></linearGradient>
 <filter id="soft${i}"><feGaussianBlur stdDeviation="18"/></filter>
</defs>
${bg ? `<rect width="400" height="520" fill="url(#bg${i})"/>
<g filter="url(#soft${i})" opacity=".6"><circle cx="70" cy="120" r="70" fill="${BG2}"/><circle cx="340" cy="90" r="60" fill="${shade(D,0.55)}"/><circle cx="330" cy="420" r="90" fill="${BG2}"/><circle cx="60" cy="440" r="60" fill="${shade(K,0.6)}"/></g>
<!-- jharokha arch -->
<path d="M90 520 V200 Q90 120 150 95 Q200 60 250 95 Q310 120 310 200 V520" fill="${shade(BG1,0.6)}" stroke="${shade(BG2,-0.15)}" stroke-width="3" opacity=".9"/>
<path d="M104 520 V204 Q104 134 158 110 Q200 82 242 110 Q296 134 296 204 V520" fill="none" stroke="${shade(BG2,-0.1)}" stroke-width="1.2" stroke-dasharray="3 5" opacity=".8"/>
<circle cx="200" cy="80" r="5" fill="${M}"/>
${sprig(60,500,1.4,-12,shade(D,-0.1))}${sprig(345,505,1.3,14,shade(K,-0.05))}${sprig(30,330,0.9,-25,shade(BG2,-0.2))}${sprig(372,300,0.8,22,shade(BG2,-0.2))}
` : ''}<ellipse cx="200" cy="505" rx="95" ry="9" fill="#000" opacity=".08"/>
<!-- hair bun + head (faceless) -->
<circle cx="214" cy="66" r="16" fill="${hair}"/>
<ellipse cx="200" cy="82" rx="19" ry="23" fill="${skin}"/>
<path d="M181 80 Q182 56 202 56 Q220 57 220 76 Q212 66 196 68 Q186 71 181 80Z" fill="${hair}"/>
<circle cx="219" cy="64" r="3.2" fill="${M}"/><circle cx="224" cy="70" r="2.4" fill="#fff"/><circle cx="213" cy="58" r="2.4" fill="#fff"/>
<circle cx="182" cy="92" r="2.2" fill="${M}"/>
<!-- neck -->
<path d="M193 100 Q200 112 207 100 L209 118 Q200 124 191 118Z" fill="${shade(skin,-0.08)}"/>
<!-- churidar legs (gathered at ankles) -->
<path d="M180 430 Q176 470 178 498 L192 498 Q194 470 198 430Z" fill="url(#c${i})"/>
<path d="M202 430 Q206 470 210 498 L224 498 Q222 470 220 430Z" fill="url(#c${i})"/>
${[0,1,2,3,4].map(k=>`<path d="M177 ${470+k*5} Q185 ${467+k*5} 193 ${470+k*5}" stroke="${shade(C,-0.3)}" stroke-width="1" fill="none"/><path d="M209 ${470+k*5} Q217 ${467+k*5} 225 ${470+k*5}" stroke="${shade(C,-0.3)}" stroke-width="1" fill="none"/>`).join('')}
<path d="M176 498 Q170 506 186 506 L194 500Z" fill="${skin}"/><path d="M208 500 Q224 508 230 504 L224 498Z" fill="${skin}"/>
<!-- arms -->
<path d="M163 130 Q146 190 150 250 Q154 290 166 316 L176 312 Q166 270 168 236 Q170 190 182 150Z" fill="${skin}"/>
<path d="M237 130 Q256 180 250 230 Q246 262 232 284 L224 278 Q234 250 234 222 Q232 180 220 150Z" fill="${skin}"/>
<!-- kurta: fitted bodice, flared anarkali -->
<path d="M200 112 Q178 114 164 126 L150 140 Q156 176 170 196 Q174 214 172 226 Q150 330 118 440 Q200 460 282 440 Q250 330 228 226 Q226 214 230 196 Q244 176 250 140 L236 126 Q222 114 200 112Z" fill="url(#k${i})"/>
<!-- sleeves -->
<path d="M164 126 Q150 160 150 212 L170 214 Q172 170 180 140Z" fill="${kLo}"/><path d="M236 126 Q252 160 250 206 L232 208 Q230 168 220 140Z" fill="${kLo}"/>
<path d="M150 208 L170 212" stroke="${M}" stroke-width="3"/><path d="M250 202 L232 206" stroke="${M}" stroke-width="3"/>
<!-- neckline + yoke embroidery -->
<path d="M188 116 Q200 140 212 116" stroke="${M}" stroke-width="3" fill="none"/>
<path d="M178 122 Q200 168 222 122" stroke="${M}" stroke-width="1.6" fill="none" stroke-dasharray="2 3"/>
<path d="M172 226 Q200 236 228 226" stroke="${M}" stroke-width="3" fill="none"/>
<!-- flare pleats -->
${[[176,236,140,436],[188,238,172,446],[200,238,200,450],[212,238,228,446],[224,236,260,436]].map(([a,b,c,d])=>`<path d="M${a} ${b} Q${(a+c)/2} ${(b+d)/2+10} ${c} ${d}" stroke="${kLo}" stroke-width="1.2" fill="none" opacity=".7"/>`).join('')}
${butti}
<path d="M118 440 Q200 462 282 440 L280 448 Q200 470 120 448Z" fill="${M}" opacity=".95"/>
<path d="M120 452 Q200 474 280 452" stroke="${shade(M,-0.2)}" stroke-width="1.5" stroke-dasharray="1 4" fill="none"/>
<!-- dupatta: over left shoulder, flowing down the back and across -->
<path d="M226 124 Q262 150 266 230 Q270 330 296 470 Q308 476 318 468 Q300 360 292 250 Q286 160 244 122Z" fill="url(#d${i})"/>
<path d="M226 124 Q190 150 168 210 Q150 270 112 330 Q120 340 132 336 Q170 270 196 212 Q214 168 240 140Z" fill="url(#d${i})" opacity=".85"/>
<path d="M296 470 Q308 478 318 468" stroke="${M}" stroke-width="3" fill="none"/><path d="M112 330 Q122 342 132 336" stroke="${M}" stroke-width="3" fill="none"/>
${[0,1,2,3,4,5].map(k=>`<circle cx="${298+k*4}" cy="${474-k*1.2}" r="1.6" fill="${M}"/>`).join('')}
<!-- hand + bangles -->
<ellipse cx="171" cy="318" rx="7" ry="9" fill="${skin}"/><path d="M164 306 L176 302" stroke="${M}" stroke-width="2.5"/><path d="M165 310 L177 306" stroke="${M}" stroke-width="2"/>
<ellipse cx="228" cy="284" rx="7" ry="9" fill="${skin}"/><path d="M222 272 L234 276" stroke="${M}" stroke-width="2.5"/>
</svg>`;
}
module.exports = { woman };
