// The house was rendered once in 3D, one picture per kind of light (sky, indoors, porch lamps, lantern) plus its shape
// (distance, outline, what faces up). This draws the weather live: it mixes the lights, then adds the sky, rain, ripples,
// drips, haze and chimney smoke at their true distances, so rain falls in front of the porch and behind the mailbox.
{
const cam = {eye:[-11.95362,3.50000,27.37138],f:[0.46947,0.00000,-0.88295],r:[0.88295,0.00000,0.46947],F:455,cx:262,cy:190}; // bake.sh writes the real numbers here
const frag = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o;
uniform sampler2D sky,indoors,lamps,lantern,sky_wet,indoors_wet,lamps_wet,lantern_wet,shape,glow,glow_lantern,near_by;
uniform float t,px; uniform vec2 look; uniform vec3 eye,fw,rt; uniform vec3 lens; uniform vec4 eaveA,eaveB; uniform vec2 flue;
const vec3 AMB = vec3(0.066,0.092,0.140);
float h1(vec2 p){ uvec2 q = uvec2(ivec2(floor(p))); uint h = q.x*374761393u + q.y*668265263u; h = (h^(h>>13))*1274126177u; return float((h^(h>>16))&0xffffffu)/16777215.0; }
vec2 h2(vec2 p){ return vec2(h1(p),h1(p+vec2(71.0,113.0))); }
float vn(vec2 p){ vec2 i = floor(p), f = p-i; f = f*f*(3.0-2.0*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a*vn(p); p = mat2(1.6,1.2,-1.2,1.6)*p+7.3; a *= 0.5; } return s; }
vec3 lit(sampler2D s, vec2 u){ vec3 y = pow(min(texture(s,u).rgb,vec3(0.985)),vec3(2.2)); return y/(1.0-y); }
vec3 litL(sampler2D s, vec2 u, float l){ vec3 y = pow(min(textureLod(s,u,l).rgb,vec3(0.985)),vec3(2.2)); return y/(1.0-y); }
vec2 uvOf(vec2 p){ return clamp(p/vec2(370.0,320.0),0.001,0.999); }

// low rain cloud, lit from below by the town
vec3 clouds(vec2 p){ vec3 d = normalize(fw + rt*(p.x-lens.y)/lens.x + vec3(0,1,0)*(lens.z-p.y)/lens.x); float up = max(d.y,0.0);
  vec2 q = d.xz/(up+0.16)*1.25 + vec2(t*0.012,t*0.006); vec2 w = vec2(fbm(q*0.9+3.1),fbm(q*0.9+vec2(8.2,1.7+t*0.008))); vec2 r = q+w*1.5; float a = fbm(r), b = fbm(r+vec2(0.16,-0.12)); float rel = clamp((a-b)*3.2+0.5,0.0,1.0); float body = smoothstep(0.22,0.78,a);
  vec3 dark = vec3(0.0085,0.0125,0.0215), mid = vec3(0.040,0.050,0.074), rim = vec3(0.092,0.103,0.132); vec3 c = mix(dark,mid,body); c = mix(c,rim,rel*rel*body*0.62);
  float low = exp(-up*8.5); c += vec3(0.050,0.047,0.052)*low*(0.65+0.5*a); c += vec3(0.030,0.018,0.008)*low*exp(-pow((p.x-60.0)/110.0,2.0)); return c; }

// rings where drops land on standing water
vec3 rings(vec2 w){ vec3 n = vec3(0.0); for (int i = 0; i < 4; i++) { float s = 0.42+0.17*float(i); vec2 g = w/s+vec2(float(i)*7.31,float(i)*3.77); vec2 id = floor(g); float ph = h1(id+float(i)*17.0), T = 0.75+0.5*ph; float k = t/T+ph*9.0; float ep = floor(k), age = k-ep; vec2 c = 0.36+0.28*h2(id+ep*3.0+float(i)*29.0); vec2 d = g-floor(g)-c; float l = length(d), r = age*0.36; float e = (l-r)*24.0; float amp = (1.0-age)*(1.0-age); n.xy += d/max(l,0.02)*sin(e*1.4)*exp(-e*e*0.22)*amp; n.z += exp(-l*l*900.0)*smoothstep(0.10,0.0,age); } return n; }

// one sheet of rain at a distance: streaks as long as a drop falls in a frame
float sheet(vec2 p, float z, float wide, float seed, float many){ float m = lens.x/z; float v0 = 8.2*m, len = max(v0*0.028,4.0), cw = wide, ch = max(len*2.6,24.0); float x = p.x - p.y*0.11 + seed*13.0; float c = floor(x/cw); float r = h1(vec2(c,seed)); float y = p.y/ch - t*v0*(0.9+0.2*r)/ch + r*17.0; float j = floor(y); vec2 q = h2(vec2(c*1.7+seed*5.0,j)); if (q.x > many) return 0.0; float xc = (0.15+0.7*q.y)*cw; float w = max(0.0024*m,0.85*px); float dx = abs(x-c*cw-xc); float fy = (y-j)*ch; float a = smoothstep(w,0.0,dx)*smoothstep(0.0,len*0.35,fy)*smoothstep(len,len*0.8,fy); return a*min(1.25,0.0024*m/w+0.62); }

void main(){
  vec2 p0 = vec2(v.x*370.0,(1.0-v.y)*320.0); vec2 p = p0;
  // look around: near things move more than far ones
  for (int i = 0; i < 5; i++) { float iz = texture(near_by,uvOf(p)).r*0.1; p = p0 + look*lens.x*(iz-1.0/30.0); }
  vec2 u = uvOf(p); vec3 sh = texture(shape,u).rgb; float iz = max(sh.r*0.1,0.0005), z = 1.0/iz, cover = sh.g; float ground = smoothstep(0.60,0.95,sh.b), top = smoothstep(0.12,0.40,sh.b);
  float flick = 1.0+0.035*sin(t*7.3)*sin(t*3.1+1.0)+0.02*sin(t*17.0);
  vec3 halo = lit(glow,u)*0.5, haloL = lit(glow_lantern,u)*0.5*flick;
  vec3 c = lit(sky,u)*AMB*1.75 + lit(indoors,u)*0.78 + lit(lamps,u)*0.95 + lit(lantern,u)*1.05*flick;
  // the wet ground gives the lights back, broken by the rings
  if (ground > 0.01) { vec3 d = fw + rt*(p.x-lens.y)/lens.x + vec3(0,1,0)*(lens.z-p.y)/lens.x; vec3 w = eye + d*((-0.1-eye.y)/min(d.y,-0.01)); vec3 r = rings(w.xz); float near = lens.x/z*smoothstep(25.0,15.0,z); vec2 off = vec2(r.x*0.085,r.y*0.20)*near*0.62 + vec2(sin(w.x*5.0+t*1.3),cos(w.z*4.0+t*1.7))*0.25; vec2 ur = uvOf(p+off); float lod = 0.7; vec3 wet = litL(sky_wet,ur,lod)*AMB*2.1 + litL(indoors_wet,ur,lod)*0.85 + litL(lamps_wet,ur,lod)*0.80 + litL(lantern_wet,ur,lod)*0.46*flick; c += wet*ground*(1.0+dot(r.xy,vec2(0.5,-0.85))*1.05); c += r.z*ground*(AMB*1.7+(halo+haloL)*0.9)*smoothstep(24.0,13.0,z); }
  // drops bursting on roofs, steps and leaves
  { vec2 g = p/vec2(1.5,1.1); vec2 id = floor(g); float ph = h1(id); float k = t*(1.6+ph)+ph*31.0; float on = step(0.90,h1(id+floor(k)*7.0)); vec2 e = g-id-0.5; c += on*exp(-dot(e,e)*11.0)*pow(1.0-fract(k),3.0)*top*(1.0-ground)*(AMB*0.55+halo*0.35+haloL*0.25)*smoothstep(60.0,22.0,z); }
  vec3 s = clouds(p0+look*lens.x*(-1.0/30.0)); 
  // wet air: distance fades into the sky, and every lamp has a halo in it
  float air = 1.0-exp(-max(z-14.0,0.0)*0.0072); vec3 mist = vec3(0.034,0.043,0.062); c = mix(c,mist,air*0.80); c = mix(s,c,smoothstep(0.02,0.98,cover));
  float drift = 0.72+0.56*fbm(p0*0.018+vec2(t*0.07,-t*0.02)); c += (halo*mix(0.17,0.055,cover*smoothstep(60.0,34.0,z))+haloL*0.17)*drift;
  // smoke from the chimney, bent by the wind and held down by the rain
  { vec2 f = flue + look*lens.x*(1.0/30.0-1.0/33.9); float up = f.y-p0.y; if (up > -3.0 && up < 104.0) { float a = max(up,0.0)/100.0; float xc = f.x + 30.0*a + 66.0*a*a + 3.0*sin(up*0.05-t*0.6)*a; float w = 3.2+34.0*pow(a,0.85); float dx = (p0.x-xc)/w; float s = pow(a,0.62)*4.6; vec2 q = vec2(dx*1.15+4.0,s-t*0.42); vec2 wv = vec2(vn(q*1.4+t*0.10),vn(q*1.4+vec2(5.2,1.3)))-0.5; vec2 qq = q+wv*0.9; float n = 0.58*vn(qq*1.5)+0.28*vn(qq*3.1+3.0)+0.14*vn(qq*6.3+7.0); float n2 = 0.58*vn(qq*1.5+vec2(0.25,-0.2))+0.28*vn(qq*3.1+vec2(3.4,2.7)); float body = smoothstep(-0.05,1.25,1.0-dx*dx+(n-0.5)*1.5)*smoothstep(0.22,0.72,n+0.20*(1.0-a))*exp(-a*3.0)*smoothstep(-2.0,2.5,up)*smoothstep(104.0,60.0,up); float side = clamp(0.78+(n-n2)*1.5-dx*0.16,0.4,1.25); c = mix(c,vec3(0.092,0.103,0.130)*side,clamp(body*1.05,0.0,0.74)*(cover > 0.5 && z < 33.0 ? 0.0 : 1.0)); } }
  // drips off the porch gutter
  { float k = (p.x-eaveA.x)/(eaveB.x-eaveA.x); if (k > 0.0 && k < 1.0) { float N = 30.0, i = floor(k*N); float r = h1(vec2(i,5.0)); float T = 0.9+1.6*r; float q = t/T+r*7.0; float e = floor(q); float tau = (q-e)*T; float kx = (i+0.2+0.6*h1(vec2(i,e)))/N; vec2 A = mix(eaveA.xy,eaveB.xy,kx); float m = lens.x/mix(eaveA.z,eaveB.z,kx); float y = A.y+4.9*tau*tau*m; float ln = max(9.8*tau*0.026*m,1.6); float a = smoothstep(1.0*max(px,0.33),0.0,abs(p.x-A.x))*smoothstep(0.0,ln*0.3,p.y-(y-ln))*smoothstep(0.6,0.0,p.y-y); if (y-A.y < 2.9*m) c += a*(AMB*1.3+halo*0.9)*0.75; } }
  // rain, far to near
  { vec3 amb = vec3(0.105,0.125,0.165); vec3 L = halo*0.95+haloL*1.35; float cz = cover > 0.5 ? z : 900.0; float r = 0.0;
    r += sheet(p0,44.0,2.6,1.0,0.80)*step(44.0,cz)*0.40; r += sheet(p0,31.0,3.6,2.0,0.76)*step(31.0,cz)*0.50; r += sheet(p0,23.0,4.8,3.0,0.70)*step(23.0,cz)*0.60; r += sheet(p0+look*4.0,16.5,6.6,4.0,0.62)*step(16.5,cz)*0.70; r += sheet(p0+look*14.0,10.5,10.5,5.0,0.52)*0.78; r += sheet(p0+look*34.0,6.0,21.0,6.0,0.42)*0.72;
    float veil = vn(vec2((p0.x-p0.y*0.11)*0.9,p0.y*0.028-t*5.0))*vn(vec2((p0.x-p0.y*0.11)*0.33+9.0,p0.y*0.016-t*3.6)); float sweep = fbm(vec2(p0.x*0.010-t*0.16,p0.y*0.004+t*0.05)); c += veil*(0.35+sweep*1.3)*(amb*0.115+L*0.13)*smoothstep(16.0,60.0,cz);
    c += r*(0.66+0.6*sweep)*(amb*0.92+L*1.0);
    vec2 pn = p0+look*80.0; float n = 0.0; for (int i = 0; i < 2; i++) { float m = lens.x/(3.6-float(i)*1.1), v0 = 8.2*m, len = 46.0+22.0*float(i), cw = 62.0+40.0*float(i), ch = len*4.6; float x = pn.x-pn.y*0.11+float(i)*31.0, cc = floor(x/cw), rr = h1(vec2(cc,40.0+float(i))); float y = pn.y/ch-t*v0*0.75/ch+rr*17.0, jj = floor(y); vec2 q2 = h2(vec2(cc*3.1,jj+float(i)*50.0)); if (q2.x < 0.34) { float d = abs(x-cc*cw-(0.15+0.7*q2.y)*cw), fy = (y-jj)*ch; n += smoothstep(1.5+0.7*float(i),0.0,d)*smoothstep(0.0,len*0.6,fy)*smoothstep(len,len*0.6,fy); } } c += n*(amb*0.26+L*0.07); }
  // the reading's side of the sky stays quiet
  c *= mix(0.70,1.0,smoothstep(40.0,190.0,p0.x+max(p0.y-150.0,0.0)*1.6)); vec2 q = p0/vec2(370.0,320.0)-0.5; c *= 1.0-dot(q,q)*0.42;
  c = max(mix(vec3(dot(c,vec3(0.2126,0.7152,0.0722))),c,1.14),0.0);
  c *= 1.42; c = c*(2.51*c+0.03)/(c*(2.43*c+0.59)+0.14); c = pow(clamp(c,0.0,1.0),vec3(1.0/2.2)); c += (h1(gl_FragCoord.xy+fract(t)*91.0)-0.5)*0.011; o = vec4(c,1.0);
}`;
const card = document.getElementById('card'), cv = document.getElementById('sky'), gl = cv.getContext('webgl2',{antialias:false,alpha:false,preserveDrawingBuffer:true});
const project = (p,d=p.map((v,i)=>v-cam.eye[i]),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],z=dot(d,cam.f)) => [cam.cx+dot(d,cam.r)/z*cam.F, cam.cy-d[1]/z*cam.F, z];
const plain = () => { const im = Object.assign(new Image(),{src:'still.jpg',alt:''}); im.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover'; cv.replaceWith(im); };
if (!gl) plain();
else {
  const make = (type,src) => { const s = gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
  const pr = gl.createProgram(); gl.attachShader(pr,make(gl.VERTEX_SHADER,`#version 300 es
  out vec2 v; void main(){ vec2 p = vec2((gl_VertexID<<1)&2,gl_VertexID&2); v = p; gl_Position = vec4(p*2.0-1.0,0,1); }`)); gl.attachShader(pr,make(gl.FRAGMENT_SHADER,frag)); gl.linkProgram(pr); gl.useProgram(pr); gl.bindVertexArray(gl.createVertexArray());
  const at = n => gl.getUniformLocation(pr,n), names = ['sky','indoors','lamps','lantern','sky_wet','indoors_wet','lamps_wet','lantern_wet','shape','glow','glow_lantern','near_by'];
  const load = async (n,i) => { const im = new Image(); im.src = 'light/'+(n === 'near_by' ? 'near' : n)+'.webp'; await im.decode(); const b = await createImageBitmap(im,{colorSpaceConversion:'none',premultiplyAlpha:'none'}).catch(() => im); gl.activeTexture(gl.TEXTURE0+i); gl.bindTexture(gl.TEXTURE_2D,gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,b); const mip = n.endsWith('_wet'); if (mip) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); gl.uniform1i(at(n),i); };
  const size = () => { const r = card.getBoundingClientRect(), d = Math.min(devicePixelRatio||1,3); const w = Math.round(r.width*d), h = Math.round(r.height*d); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } };
  const draw = (t,x,y) => { size(); gl.viewport(0,0,cv.width,cv.height); gl.uniform1f(at('t'),t); gl.uniform1f(at('px'),370/cv.width); gl.uniform2f(at('look'),x,y); gl.drawArrays(gl.TRIANGLES,0,3); };
  gl.uniform3fv(at('eye'),cam.eye); gl.uniform3fv(at('fw'),cam.f); gl.uniform3fv(at('rt'),cam.r); gl.uniform3f(at('lens'),cam.F,cam.cx,cam.cy);
  gl.uniform4f(at('eaveA'),...project([-4.75,2.96,2.96]),0); gl.uniform4f(at('eaveB'),...project([4.75,2.96,2.96]),0); gl.uniform2f(at('flue'),...project([2.35,10.2,-3.4]).slice(0,2));
  const still = matchMedia('(prefers-reduced-motion: reduce)'); let seen = true, held = false, aim = [0,0], now = [0,0], from = null, last = 0, clock = 40;
  new IntersectionObserver(e => { seen = e[0].isIntersecting; }).observe(card);
  card.addEventListener('pointerdown',e => { held = true; from = [e.clientX,e.clientY,...aim]; card.setPointerCapture(e.pointerId); });
  card.addEventListener('pointermove',e => { if (!held) return; const w = card.clientWidth; aim = [Math.max(-1,Math.min(1,from[2]-(e.clientX-from[0])/w*1.8)),Math.max(-1,Math.min(1,from[3]-(e.clientY-from[1])/w*1.6))]; if (still.matches) draw(clock,aim[0]*0.36,aim[1]*0.10); });
  for (const n of ['pointerup','pointercancel']) card.addEventListener(n,() => { held = false; aim = [0,0]; });
  const frame = ms => { requestAnimationFrame(frame); if (!seen || document.hidden || window.HOLD) { last = ms; return; } const dt = Math.min((ms-last)/1000,0.05); last = ms; if (still.matches) return; clock += dt; const k = 1-Math.exp(-dt*(held ? 10 : 2.2)); const s = held ? [0,0] : [Math.sin(clock*0.21)*0.5,Math.sin(clock*0.17+1)*0.35]; now = now.map((v,i) => v+(aim[i]+s[i]-v)*k); draw(clock,now[0]*0.36,now[1]*0.10); };
  Promise.all(names.map(load)).then(() => { draw(clock,0,0); window.READY = true; requestAnimationFrame(frame); }).catch(plain);
  window.shot = (t,x=0,y=0) => { window.HOLD = true; draw(t,x*0.36,y*0.10); };
}
}
