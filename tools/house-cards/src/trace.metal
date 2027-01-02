#include <metal_stdlib>
#include <metal_raytracing>
using namespace metal; using namespace raytracing;
struct Tri { float4 n0,n1,n2,uvA,uvB; uint4 info; };
struct Light { float4 p,u,v,n,L; };
struct U { float4 eye, f, r; float4 k; uint4 size; float4 opt; float4 siding, door, up, trim, frame, accent, shutter, corner, gdoor, stone, drive, bed; float4 sun, sky, pal[24]; }; // k: F,cx,cy,ptscale ; size: w,h,frame,nlights ; opt: wet, aperture, focus, -
enum { SIDING=0, TRIM, SHINGLE, GLASS, DOOR, CONCRETE, ASPHALT, SOIL, NEEDLE, BARK, STONE, METAL, LAMP, GARAGE, GUTTER, PAPER, HILL, SHAKE, WOOD, LEAF, GRASS, DARKMETAL, INTERIOR, FARGLASS, FARWALL, CURB, MAILBOX, FLAG, CEILING, GLASSDARK, ACCENT, SHUTTER, FRAME, LEDGE, CAP, SPOUT, GDOOR, OLDWOOD, SOFFIT, GEN, GRAVEL };
static uint pcg(thread uint& s) { s = s*747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
static float rnd(thread uint& s) { return float(pcg(s) >> 8) * (1.0/16777216.0); }
static float h21(float2 p) { uint2 q = uint2(int2(floor(p))); uint h = q.x*374761393u + q.y*668265263u; h = (h^(h>>13))*1274126177u; return float((h^(h>>16)) & 0xffffff)/16777215.0; }
static float2 h22(float2 p) { return float2(h21(p), h21(p+float2(71.0,113.0))); }
static float vn(float2 p) { float2 i = floor(p), f = p-i; f = f*f*(3-2*f); return mix(mix(h21(i),h21(i+float2(1,0)),f.x), mix(h21(i+float2(0,1)),h21(i+float2(1,1)),f.x), f.y); }
static float fbm(float2 p) { float a = 0.5, s = 0; for (int i = 0; i < 5; i++) { s += a*vn(p); p = float2(p.x*1.6-p.y*1.2, p.x*1.2+p.y*1.6)+7.3; a *= 0.5; } return s; }
struct Surf { float3 alb; float rough; float f0; float coat; float3 n; bool ground; };
static void basis(float3 n, thread float3& t, thread float3& b) { float s = n.z >= 0 ? 1 : -1; float a = -1/(s+n.z), c = n.x*n.y*a; t = float3(1+s*n.x*n.x*a, s*c, -s*n.x); b = float3(c, s+n.y*n.y*a, -n.y); }
// two-edge cell distance for stones
static float3 stones(float2 p) { float2 i = floor(p), f = p-i; float d1 = 9, d2 = 9; float2 id = 0; for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) { float2 g = float2(x,y); float2 o = 0.5+0.38*(h22(i+g)-0.5)*2; float2 r = g+o-f; float d = max(abs(r.x)*0.85+abs(r.y)*0.25, abs(r.y)*0.95+abs(r.x)*0.2); if (d < d1) { d2 = d1; d1 = d; id = i+g; } else if (d < d2) d2 = d; } return float3(d2-d1, h21(id), h21(id+31)); }
static Surf surf(uint m, uint aux, float3 P, float3 N, float2 uv, float seed, float3 V, float wet, constant U& u) {
  Surf s; s.alb = 0.5; s.rough = 0.4; s.f0 = 0.04; s.coat = 1; s.n = N; s.ground = false; float3 T,B; basis(N,T,B);
  float vert = clamp(N.y,0.0,1.0);
  switch (m) {
  case SIDING: { float ex = 0.165; float y = P.y/ex; float fy = fract(y); float row = floor(y); float al = abs(N.x) > 0.5 ? P.z : P.x; float board = floor(al/3.4+h21(float2(row,3))*7.0); float v = h21(float2(row,board)); float seam = smoothstep(0.004,0.0,abs(fract(al/3.4+h21(float2(row,3))*7.0)-0.5)*0+1);
      float grain = fbm(float2(al*3.0+board*9.0,P.y*70.0)); s.alb = u.siding.rgb*(0.90+0.20*v)*(0.86+0.28*grain); s.alb *= mix(0.32,1.0,smoothstep(0.0,0.10,1-fy)*smoothstep(0.0,0.05,fy)); s.alb *= mix(1.0,0.78,smoothstep(1.6,0.4,P.y)*fbm(P.xz*2+P.y)); s.n = normalize(N+float3(0,0.10-0.5*smoothstep(0.86,1.0,1-fy)*0.8,0)); s.rough = 0.36; s.coat = 0.9*seam+0.9*(1-seam); break; }
  case SHAKE: { float ex = 0.17; float row = floor(uv.y/ex); float fy = fract(uv.y/ex); float x = uv.x/0.14+h21(float2(row,1))*13.0; float c = floor(x); float w = fract(x); float v = h21(float2(c,row)); float edge = smoothstep(0.0,0.07,w)*smoothstep(1.0,0.93,w)*smoothstep(0.0,0.10+0.05*v,fy); s.alb = mix(float3(0.215,0.150,0.098),float3(0.330,0.236,0.155),v)*(0.75+0.5*fbm(float2(uv.x*60,uv.y*6)))*mix(0.28,1.0,edge); s.n = normalize(N+T*(v-0.5)*0.12+float3(0,0.12,0)); s.rough = 0.45; break; }
  case TRIM: s.alb = u.trim.rgb*(0.90+0.15*fbm(P.xy*7+P.z*5)); s.rough = 0.30; break;
  case SHINGLE: { float ex = 0.145; float row = floor(uv.y/ex); float fy = fract(uv.y/ex); float x = uv.x/0.30+h21(float2(row,2))*9.0; float c = floor(x), w = fract(x); float v = h21(float2(c,row)), v2 = h21(float2(c,row)+50); float edge = smoothstep(0.0,0.05,w)*smoothstep(1.0,0.95,w); float lip = smoothstep(0.0,0.16,fy); s.alb = mix(float3(0.020,0.021,0.024),float3(0.060,0.059,0.060),v*v)*(0.7+0.6*vn(uv*90))*mix(0.35,1.0,edge*lip); float moss = smoothstep(0.62,0.8,fbm(uv*1.3+3))*0.35; s.alb = mix(s.alb,float3(0.035,0.050,0.020),moss);
      s.n = normalize(N+T*(v-0.5)*0.07+B*(v2-0.5)*0.07+(1-lip)*float3(0,-0.2,0)*0.4+ (T*(vn(uv*55)-0.5)+B*(vn(uv*55+40)-0.5))*0.06); s.rough = mix(0.58,0.25+0.07*v2,wet); s.coat = 1; break; }
  case STONE: { float2 q = abs(N.y) > 0.6 ? P.xz : (abs(N.x) > 0.5 ? P.zy : P.xy); float3 c = stones(q*float2(3.1,5.0)); float mort = smoothstep(0.03,0.12,c.x); float3 a = mix(float3(0.16,0.15,0.14),float3(0.34,0.31,0.27),c.y); a = mix(a,float3(0.25,0.20,0.15),step(0.7,c.z)*0.7); s.alb = mix(float3(0.09,0.088,0.085),a*(0.65+0.7*fbm(q*11)),mort); float e = 0.02; float dx = fbm((q+float2(e,0))*9)-fbm(q*9), dy = fbm((q+float2(0,e))*9)-fbm(q*9); s.n = normalize(N-(T*dx+B*dy)*2.4+T*(c.y-0.5)*0.22+float3(0,(c.z-0.5)*0.22,0)); s.rough = mix(0.6,0.3,wet); break; }
  case DOOR: { float x = uv.x-0.46, y = uv.y; float2 q = float2(abs(x)-0.23,0); float py = y < 0.98 ? abs(y-0.54)-0.36 : abs(y-1.52)-0.46; q.y = py; float d = max(abs(q.x)-0.155,py); float bev = smoothstep(0.022,0.0,abs(d)); s.alb = u.door.rgb*(0.80+0.35*fbm(float2(x*34+5,y*2.6)))*mix(1.0,0.42,bev); s.rough = 0.22; break; }
  case CONCRETE: { float2 cq = abs(N.y) > 0.6 ? P.xz : (abs(N.x) > 0.5 ? P.zy : P.xy); float dw = (u.drive.y-u.drive.x)*0.5; float jx = min(fract((P.x-u.drive.x)/dw),1-fract((P.x-u.drive.x)/dw)); bool dr = P.x > u.drive.x && P.x < u.drive.y; float jz = abs(fract(P.z/(dr ? 3.1 : 1.45)+0.18)-0.5); float jt = (1-smoothstep(0.0,0.012,0.5-jz)); float jl = dr ? 1-smoothstep(0.0,0.006,jx) : 0; float f = fbm(cq*1.7), g = vn(cq*45); s.alb = float3(0.255,0.25,0.24)*(0.62+0.5*f)*(0.70+0.6*g)*(0.72+0.56*vn(cq*120))*mix(1.0,0.45,wet); s.alb *= 1-0.6*max(jt,jl); float pud = smoothstep(0.50,0.60,fbm(P.xz*float2(0.75,1.0)+21))*wet; s.rough = mix(0.62,mix(0.20,0.045,pud),wet); s.alb *= mix(1.0,0.6,pud); s.n = normalize(N+(T*(vn(P.xz*26)-0.5)+B*(vn(P.xz*26+9)-0.5))*0.045*(1-pud*0.97)*wet); s.ground = vert > 0.7; break; }
  case CURB: s.alb = float3(0.30,0.29,0.28)*(0.6+0.5*fbm(P.xz*3))*mix(1.0,0.6,wet); s.rough = 0.25; s.ground = vert > 0.7; break;
  case ASPHALT: { float f = fbm(P.xz*0.9), g = vn(P.xz*70), g2 = vn(P.xz*150); s.alb = float3(0.050,0.051,0.054)*(0.55+0.7*f)*(0.55+0.9*g*g2*1.6); float pud = smoothstep(0.42,0.72,fbm(P.xz*float2(0.26,0.55)+float2(13.1,5.3)))*wet; pud = max(pud,smoothstep(10.6,9.05,P.z)*wet*0.8); s.rough = mix(0.8,mix(0.225,0.095,pud),wet); s.alb *= mix(1.0,0.5,pud); s.n = normalize(N+(T*(vn(P.xz*38)-0.5)+B*(vn(P.xz*38+17)-0.5))*0.05*(1-pud*0.97)*wet); s.f0 = 0.045; s.ground = vert > 0.7; break; }
  case SOIL: { float f = fbm(P.xz*2.2); s.alb = mix(float3(0.030,0.046,0.014),float3(0.052,0.070,0.022),f)*(0.6+0.8*vn(P.xz*30)); if (false) s.alb = float3(0.045,0.028,0.016)*(0.5+fbm(P.xz*14)); s.rough = 0.5; s.coat = 0.5; break; }
  case GRASS: s.alb = mix(float3(0.055,0.105,0.022),float3(0.125,0.170,0.045),seed)*(0.8+0.5*fbm(P.xz*0.8)); s.rough = 0.42; s.coat = 0.5; break;
  case NEEDLE: s.alb = mix(float3(0.026,0.058,0.034),float3(0.082,0.130,0.062),seed); s.rough = 0.38; s.coat = 0.7; break;
  case LEAF: { float kd = floor(seed), q = fract(seed); s.alb = kd < 0.5 ? mix(float3(0.040,0.075,0.014),float3(0.135,0.185,0.040),q) : kd < 1.5 ? mix(float3(0.014,0.030,0.012),float3(0.042,0.070,0.026),q) : mix(float3(0.060,0.032,0.026),float3(0.150,0.075,0.050),q); }  s.rough = 0.34; s.coat = 0.7; break;
  case BARK: s.alb = float3(0.085,0.066,0.052)*(0.6+0.8*fbm(float2(uv.x*20,uv.y*3))); s.rough = 0.35; s.coat = 0.8; break;
  case METAL: s.alb = float3(0.3); s.rough = 0.25; s.f0 = 0.5; break;
  case GUTTER: s.alb = u.trim.rgb; s.rough = 0.2; s.f0 = 0.06; break;
  case DARKMETAL: s.alb = 0.022; s.rough = 0.25; s.f0 = 0.07; break;
  case GARAGE: s.alb = float3(0.62,0.61,0.57)*(0.94+0.1*vn(P.xy*6)); s.rough = 0.28; break;
  case PAPER: s.alb = float3(0.95,0.95,0.93); { float2 q = uv-float2(0.21,0.155); if (abs(q.x) < 0.15 && q.y < 0.09 && q.y > -0.11 && fract((q.y+0.2)/0.056) < 0.24) s.alb = float3(0.22,0.24,0.32); } s.rough = 0.6; s.coat = 0.2; break;
  case HILL: s.alb = float3(0.030,0.045,0.024)*(0.6+0.8*fbm(P.xz*0.3)); s.coat = 0; break;
  case FARWALL: { float fy = fract(P.y/0.165); s.alb = float3(0.17,0.17,0.165)*(0.8+0.35*h21(float2(seed,3)))*mix(0.45,1.0,smoothstep(0.0,0.10,1-fy)); s.rough = 0.4; s.coat = 0.7; break; }
  case WOOD: s.alb = float3(0.215,0.135,0.082)*(0.6+0.7*fbm(float2(P.x*2.5+P.y*30,P.z*34)))*(abs(N.y) > 0.7 ? mix(0.35,1.0,smoothstep(0.0,0.06,fract(P.z/0.14))) : 1); s.rough = 0.24; break;
  case CEILING: s.alb = float3(0.36,0.245,0.150)*(0.75+0.45*fbm(float2(P.x*4,P.z*40)))*mix(0.5,1.0,smoothstep(0.0,0.06,fract(P.x/0.11))); s.rough = 0.5; s.coat = 0.4; break;
  case MAILBOX: s.alb = float3(0.34,0.36,0.38); s.rough = 0.24; s.f0 = 0.16; break;
  case FLAG: s.alb = float3(0.55,0.045,0.03); s.rough = 0.25; break;
  case ACCENT: s.alb = u.accent.rgb*(0.86+0.24*fbm(float2(P.x*5+P.z*3,P.y*22))); s.rough = 0.40; s.coat = 0.8; break;
  case SHUTTER: s.alb = u.shutter.rgb*(0.88+0.2*fbm(float2(P.x*30,P.y*3))); s.rough = 0.38; s.coat = 0.8; break;
  case FRAME: s.alb = u.frame.rgb; s.rough = 0.28; break;
  case CAP: s.alb = float3(0.33,0.285,0.235)*(0.72+0.5*fbm(P.xy*9+P.z*7+seed*3.0)); s.rough = 0.45; break;
  case SPOUT: s.alb = u.corner.rgb*(0.94+0.1*fbm(P.xy*7)); s.rough = 0.32; break;
  case GDOOR: s.alb = u.gdoor.rgb*(0.94+0.1*vn(P.xy*6)); s.rough = 0.30; break;
  case SOFFIT: s.alb = u.corner.rgb*0.8; s.rough = 0.5; s.coat = 0.3; break;
  case OLDWOOD: s.alb = float3(0.185,0.170,0.150)*(0.6+0.7*fbm(float2(P.x*24+seed*9,P.y*2.2))); s.rough = 0.42; break;
  case LEDGE: { // stacked ledge stone: low uneven courses, long thin pieces, brown to purple to tan
      float al = abs(N.y) > 0.6 ? P.x : (abs(N.x) > 0.5 ? P.z+11.0 : P.x); float y = abs(N.y) > 0.6 ? P.z : P.y; float big = floor(y/0.185); float cut = 0.35+0.30*h21(float2(big,7)); float fb = fract(y/0.185); float two = step(cut,fb); float rowH = two > 0.5 ? (1-cut)*0.185 : cut*0.185; float ry = (two > 0.5 ? (fb-cut)/(1-cut) : fb/cut); float row = big*2+two;
      float len = 0.24+0.34*h21(float2(row,11)); float x = al/len+h21(float2(row,5))*17.0; float c = floor(x), fx = fract(x); float sp = 0.30+0.4*h21(float2(c,row)); float hf = step(0.45,h21(float2(c+3,row))); if (hf > 0.5) { if (fx < sp) fx /= sp; else { fx = (fx-sp)/(1-sp); c += 0.5; } len *= 0.5; }
      float v = h21(float2(c*2,row)), v2 = h21(float2(c*2+31,row)), v3 = h21(float2(c*2,row+57)); float ex = min(fx,1-fx)*len, ey = min(ry,1-ry)*rowH; float gap = smoothstep(0.002,0.011,min(ex,ey)+0.004*(fbm(float2(al,y)*30)-0.5));
      float3 a = mix(u.stone.rgb*float3(0.36,0.33,0.36),u.stone.rgb*float3(1.75,1.74,1.62),v*v*0.55+v*0.45); a = mix(a,u.stone.rgb*float3(0.80,0.66,0.70),step(0.72,v2)*0.6); s.alb = mix(float3(0.060,0.052,0.045),a*(0.66+0.7*fbm(float2(al*13,y*34)+v3*20)),gap);
      float2 e = float2(0.012,0); float2 qq = float2(al,y)*15+v3*30; float dx = fbm(qq+e.xy*15)-fbm(qq), dy = fbm(qq+e.yx*15)-fbm(qq); s.n = normalize(N-(T*dx+B*dy)*1.7+T*(v3-0.5)*0.30+float3(0,(v2-0.5)*0.34+0.5*(smoothstep(0.75,1.0,ry)-smoothstep(0.25,0.0,ry)),0)); s.rough = mix(0.7,0.36,wet); s.coat = 0.8; break; }
  case GRAVEL: { float g1 = vn(P.xz*38), g2 = fbm(P.xz*1.2); s.alb = float3(0.30,0.265,0.215)*(0.55+0.6*g1)*(0.7+0.5*g2)*mix(1.0,0.55,wet); s.rough = mix(0.85,0.4,wet); s.ground = vert > 0.7; break; }
  case GEN: { float4 q4 = u.pal[min(aux,23u)]; int k = int(q4.w+0.5); float3 C = q4.rgb; float al = abs(N.x) > 0.6 ? P.z+13.0 : P.x; float y = abs(N.y) > 0.75 ? P.z : P.y; if (abs(N.y) > 0.75) al = P.x; s.rough = 0.4; s.alb = C;
      if (k == 0) { float ex = 0.16, row = floor(y/ex), fy = fract(y/ex); float grain = fbm(float2(al*3.0+row*9.0,y*70.0)); s.alb = C*(0.88+0.24*grain)*mix(0.38,1.0,smoothstep(0.0,0.10,1-fy)*smoothstep(0.0,0.05,fy)); s.n = normalize(N+float3(0,0.10-0.4*smoothstep(0.86,1.0,1-fy),0)); }
      else if (k == 1) { float fx = fract(al/0.40); float b = smoothstep(0.0,0.012,abs(fx-0.5)-0.055); s.alb = C*(0.9+0.2*fbm(float2(al*22,y*2)))*mix(1.0,mix(0.55,1.0,smoothstep(0.0,0.05,abs(abs(fx-0.5)-0.065))),1.0)*mix(1.05,1.0,b); }
      else if (k == 2) { float ex = 0.17, row = floor(y/ex), fy = fract(y/ex), x = al/0.14+h21(float2(row,1))*13.0, w = fract(x), v = h21(float2(floor(x),row)); s.alb = C*(0.72+0.5*v)*mix(0.35,1.0,smoothstep(0.0,0.07,w)*smoothstep(1.0,0.93,w)*smoothstep(0.0,0.12,fy)); }
      else if (k == 3) { s.alb = C*(0.90+0.14*fbm(float2(al,y)*1.3))*(0.94+0.1*vn(float2(al,y)*60)); s.n = normalize(N+(T*(vn(float2(al,y)*45)-0.5)+B*(vn(float2(al,y)*45+9)-0.5))*0.12); s.rough = 0.6; s.coat = 0.6; }
      else if (k == 4) { C = mix(float3(dot(C,float3(0.3,0.59,0.11))),C,0.86)*0.70; float ry = 0.075, row = floor(y/ry), fy = fract(y/ry), x = al/0.215+0.5*fmod(row,2.0), fx = fract(x), v = h21(float2(floor(x),row)), v2 = h21(float2(floor(x)+9,row+5)); float e = min(min(fx,1-fx)*0.215,min(fy,1-fy)*ry); float m = smoothstep(0.003,0.0075,e); s.alb = mix(mix(C,float3(0.45),0.45)*0.85,C*(0.66+0.62*v)*mix(float3(1),float3(1.05,0.88,0.82),v2),m)*(0.62+0.72*fbm(float2(al*0.55,y*0.9)))*(0.86+0.26*fbm(float2(al*2.6,y*0.45)+9)); s.n = normalize(N+(T*(v-0.5)+B*(v2-0.5))*0.05); s.rough = 0.55; s.coat = 0.7; }
      else if (k == 5) { float ry = 0.30, row = floor(y/ry), fy = fract(y/ry), len = 0.55+0.35*h21(float2(row,4)), x = al/len+h21(float2(row,8))*5.0, fx = fract(x), v = h21(float2(floor(x),row)); float e = min(min(fx,1-fx)*len,min(fy,1-fy)*ry), m = smoothstep(0.004,0.014,e); s.alb = C*(0.72+0.34*v)*(0.75+0.45*fbm(float2(al,y)*6))*mix(0.55,1.0,m); s.n = normalize(N+(T*(vn(float2(al,y)*22)-0.5)+B*(vn(float2(al,y)*22+5)-0.5))*0.22); s.rough = 0.6; }
      else if (k == 6) { s.alb = C*(0.72+0.5*fbm(float2(al,y)*2.0))*(0.88+0.24*vn(float2(al,y)*70))*(abs(N.y) > 0.7 ? mix(1.0,0.55,wet) : 1.0); s.rough = mix(0.65,0.25,wet*vert); }
      else if (k == 7) { s.alb = C*(0.6+0.75*fbm(float2(al*2.5,y*34)))*(abs(N.y) > 0.7 ? mix(0.4,1.0,smoothstep(0.0,0.06,fract(P.z/0.14))) : 1.0); }
      else if (k == 8) { s.alb = C*(0.93+0.1*fbm(float2(al,y)*7)); s.rough = 0.32; }
      else if (k == 9) { s.alb = C*(0.9+0.15*fbm(float2(al,y)*4)); s.rough = 0.22; s.f0 = 0.25; }
      else if (k == 10) { float ex = 0.145, row = floor(uv.y/ex), fy = fract(uv.y/ex), x = uv.x/0.30+h21(float2(row,2))*9.0, w = fract(x), v = h21(float2(floor(x),row)), v2 = h21(float2(floor(x),row)+50); s.alb = C*mix(0.62,1.42,v*v2+0.25*v)*(0.75+0.5*vn(uv*90))*mix(0.5,1.0,smoothstep(0.0,0.05,w)*smoothstep(1.0,0.95,w)*smoothstep(0.0,0.16,fy)); s.n = normalize(N+T*(v-0.5)*0.06+B*(v2-0.5)*0.06+(T*(vn(uv*55)-0.5)+B*(vn(uv*55+40)-0.5))*0.06); s.rough = mix(0.62,0.28+0.07*v2,wet); }
      else if (k == 11) { float px = 0.24, py = 0.36, fx = fract(uv.x/px)-0.5, row = floor(uv.y/py), fy = fract(uv.y/py), v = h21(float2(floor(uv.x/px),row)); float hgt = cos(fx*6.2832); s.alb = C*(0.62+0.7*v)*(0.62+0.38*smoothstep(-0.9,0.5,hgt))*mix(0.4,1.0,smoothstep(0.0,0.14,fy)); s.n = normalize(N-T*sin(fx*6.2832)*0.75); s.rough = 0.5; }
      else if (k == 12) { float fx = fract(uv.x/0.42); float r2 = smoothstep(0.035,0.0,abs(fx-0.5)); s.alb = C*(0.92+0.12*fbm(uv*2)); s.n = normalize(N+T*(fx > 0.5 ? 1.0 : -1.0)*r2*0.9); s.rough = 0.28; s.f0 = 0.10; }
      else if (k == 13) { s.alb = C*(0.75+0.4*fbm(P.xz*0.7)); s.rough = mix(0.7,0.2,wet); }
      else { s.alb = C*0.5; s.rough = 0.05; s.f0 = 0.12; }
      break; }
  default: break; }
  // snow lies on whatever faces up, thinner on steep roofs, broken at edges
  if (u.opt.w > 0 && N.y > 0.25 && m != GLASS && m != LAMP) { float lie = smoothstep(0.30,0.62,N.y+(fbm(P.xz*1.7)-0.5)*0.35); bool path = m == ASPHALT || (m == CONCRETE); if (path) lie *= 0.55+0.45*smoothstep(0.35,0.62,fbm(P.xz*float2(0.5,1.3)+4)); lie *= u.opt.w; float3 sn = float3(0.80,0.82,0.86)*(0.93+0.09*fbm(P.xz*3)); s.alb = mix(s.alb,sn,lie); s.rough = mix(s.rough,0.75,lie); s.coat = mix(s.coat,0.25,lie); s.n = normalize(mix(s.n,normalize(N+float3(fbm(P.xz*2.3)-0.5,0,fbm(P.xz*2.3+7)-0.5)*0.35),lie)); if (lie > 0.4) s.ground = false; }
  else if (u.opt.w > 0 && (m == NEEDLE || m == LEAF || m == BARK)) { float up2 = smoothstep(-0.1,0.5,N.y+0.25); s.alb = mix(s.alb,float3(0.78,0.80,0.84),up2*0.72*u.opt.w); }
  if (dot(s.n,V) < 0.02) s.n = normalize(s.n+V*(0.03-dot(s.n,V)));
  return s; }
// a furnished room seen through the glass: the ray goes on into a box behind the pane
static float3 room(float2 q, float w, float h, float3 d, float style, float3 L) { // q metres from the lower left of the glass; d: x right, y up, z into the room
  float id = floor(style); float r1 = h21(float2(id,1)), r2 = h21(float2(id,2)), r3 = h21(float2(id,3)); float side = 1.1+r1*0.8, dep = 3.4+r2, below = h > 1.45 ? 0.75 : 0.95, above = 0.55;
  // curtains hang just inside
  bool narrow = w < 0.6; float cur = narrow ? 0 : (0.19+0.05*r3); float2 c = q + d.xy/max(d.z,0.05)*0.10; float e = min(c.x,w-c.x)/w; float open = cur + 0.035*sin(c.y*2.2+r1*6) - 0.05*(1-c.y/h);
  float3 warm = L/max(L.x,1e-3);
  if (!narrow && id != 6 && id != 10 && id != 12 && e < open) { float fold = 0.62+0.38*sin(c.x*52.0+4.0*sin(c.x*13.0+id)); float glow = 0.42+0.30*(c.y/h); return L*float3(1.0,0.90,0.76)*fold*glow*0.9; }
  if (id == 12) { float yy = c.y+0.004*sin(c.x*3.0); if (c.y > h*0.10) { float sl = fract(yy/0.052); float shade = 0.70+0.30*smoothstep(0.0,0.35,sl)-0.25*smoothstep(0.88,1.0,sl); float lampy = 0.55+0.60*exp(-pow((c.x-w*(0.3+0.4*r1))/(0.55*w),2.0)-pow((c.y-h*0.62)/(0.75*h),2.0)); return L*float3(1.0,0.88,0.70)*0.62*shade*lampy; } }
  if (id == 3 || id == 0) { float bl = h*(id == 0 ? 0.72 : 0.80); if (c.y > bl) { float sl = 0.78+0.22*smoothstep(0.0,0.25,fract(c.y/0.05)); return L*float3(1,0.87,0.70)*0.62*sl; } }
  float3 o = float3(q,0.0); float3 lo = float3(-side,-below,0), hi = float3(w+side,h+above,dep); float3 t3 = float3((d.x > 0 ? hi.x-o.x : lo.x-o.x)/d.x, (d.y > 0 ? hi.y-o.y : lo.y-o.y)/d.y, dep/max(d.z,1e-3)); float t = min(t3.x,min(t3.y,t3.z)); float3 p = o+d*t; float3 a; float3 n;
  if (t == t3.z) { n = float3(0,0,-1); a = mix(float3(0.80,0.70,0.56),float3(0.66,0.68,0.60),r2); float2 f = p.xy-float2(w*(0.32+0.35*r1),h*0.62); float2 fs = float2(0.42,0.30)*(0.8+0.5*r3); if (abs(f.x) < fs.x && abs(f.y) < fs.y) { a = (abs(f.x) > fs.x-0.05 || abs(f.y) > fs.y-0.05) ? float3(0.12,0.08,0.05) : mix(float3(0.30,0.42,0.46),float3(0.80,0.60,0.36),vn(f*6+id*7)); }
    // a bookcase or a sofa back
    if (id == 7 || id == 4) { float bx = p.x-(w+0.35); if (bx > -0.6 && bx < 1.1 && p.y < h*0.95) { float sh = fract(p.y/0.36); a = sh < 0.08 ? float3(0.30,0.18,0.10) : mix(float3(0.45,0.18,0.12),float3(0.20,0.32,0.40),h21(float2(floor(p.x/0.055),floor(p.y/0.36))))*(0.5+0.7*h21(float2(floor(p.x/0.055),9))); } } }
  else if (t == t3.y) { n = float3(0,d.y > 0 ? -1 : 1,0); a = d.y > 0 ? float3(0.86,0.80,0.70) : float3(0.36,0.20,0.10)*(0.7+0.5*vn(float2(p.x*14,p.z*2))); }
  else { n = float3(d.x > 0 ? -1 : 1,0,0); a = float3(0.74,0.64,0.50); }
  // furniture silhouettes near the window
  float zf = 1.25; float2 pf = o.xy+d.xy/max(d.z,0.05)*zf; if (zf < t*d.z) { if (id == 7) { float2 s = pf-float2(w*0.40,-0.10); if (abs(s.x) < 0.85 && s.y < 0.22+0.05*smoothstep(0.7,0.85,abs(s.x))) { a = float3(0.24,0.28,0.30)*(0.8+0.2*cos(s.x*7)); p = float3(pf,zf); n = float3(0,0.5,-0.8); } }
    if (id == 8) { float2 s = pf-float2(w*0.72,0.0); float lf = 0; for (int i = 0; i < 9; i++) { float an = -1.35+float(i)*0.34; float2 dr = float2(sin(an),cos(an)); float al = dot(s,dr); float ac = abs(dot(s,float2(dr.y,-dr.x))); if (al > 0 && al < 0.72 && ac < 0.055*sin(al/0.72*3.14)) lf = 1; } if (lf > 0) { a = float3(0.05,0.12,0.03); p = float3(pf,zf); n = float3(0,0,-1); } } }
  // the lamp: a pendant or a shaded floor lamp
  float3 lp = (id == 7 || id == 4) ? float3(-0.10*w,h*0.55,2.2) : (id == 8 ? float3(w*0.42,h*0.86,1.9) : float3(w*0.5,h+0.32,1.9)); float3 lv = lp-p; float dl = length(lv); float ndl = max(dot(n,lv/dl),0.0); float3 col = a*(0.13+2.5*ndl/(0.55+dl*dl*0.85));
  float tl = lp.z/max(d.z,0.05); float2 sl = (o+d*tl).xy-lp.xy; if (tl < t && (id == 7 || id == 4 || id == 8)) { float hh = id == 8 ? 0.13 : 0.17; float wd = mix(0.21,0.12,clamp((sl.y+hh)/(2*hh),0.0,1.0)); if (abs(sl.y) < hh && abs(sl.x) < wd) col = float3(2.1,1.75,1.25)*(1.0-0.25*abs(sl.x)/wd); else col += float3(0.55,0.40,0.24)*exp(-dot(sl,sl)*7.0); }
  return L*col*1.05; }
static float3 cosHemi(float3 n, float a, float b) { float3 t,bt; basis(n,t,bt); float r = sqrt(a), p = 6.2831853*b; return normalize(t*r*cos(p)+bt*r*sin(p)+n*sqrt(max(0.0,1-a))); }
static float skyL(float3 d) { return (0.80+0.35*clamp(d.y,0.0,1.0)+0.35*exp(-max(d.y,0.0)*7.0))*(0.86+0.34*dot(d,float3(0.45,0.25,0.857))); }

kernel void trace(uint2 id [[thread_position_in_grid]], constant U& u [[buffer(0)]], const device Tri* tris [[buffer(1)]], const device Light* lights [[buffer(2)]], device float4* out [[buffer(3)]], device float4* aux [[buffer(4)]], primitive_acceleration_structure as [[buffer(5)]]) {
  uint W = u.size.x, H = u.size.y; if (id.x >= W || id.y >= H) return; uint ix = id.y*W+id.x, N = W*H; uint s = (ix*9781u+1u)^(u.size.z*26699u+77u); pcg(s); pcg(s); s ^= u.size.z*7919u;
  intersector<triangle_data> I; I.assume_geometry_type(geometry_type::triangle); float wet = u.opt.x;
  float gx = rnd(s), gy = rnd(s); float2 px = float2(id)+0.5+float2(gx+rnd(s)-1, gy+rnd(s)-1)*0.75; px /= u.k.w;
  float3 d = u.f.xyz + u.r.xyz*((px.x-u.k.y)/u.k.x) + u.up.xyz*((u.k.z-px.y)/u.k.x); float3 o = u.eye.xyz;
  if (u.opt.y > 0) { float a = 6.2831853*rnd(s), r = u.opt.y*sqrt(rnd(s)); float3 fp = o+d*u.opt.z; o += (u.r.xyz*cos(a)+u.up.xyz*sin(a))*r; d = fp-o; } d = normalize(d);
  float3 T = 1; float3 G[4] = {0,0,0,0}, Gs[4] = {0,0,0,0}, Gb[4] = {0,0,0,0}; bool refl = false, soft = false; bool spec = true; ray R; R.origin = o; R.direction = d; R.min_distance = 0.001; R.max_distance = 1e4;
  for (int b = 0; b < 6; b++) {
    I.accept_any_intersection(false); auto h = I.intersect(R,as);
    if (h.type == intersection_type::none) { if (b > 0) G[0] += T*skyL(R.direction); break; }
    const device Tri& t = tris[h.primitive_id]; float2 bc = h.triangle_barycentric_coord; float w0 = 1-bc.x-bc.y; float3 Ns = normalize(t.n0.xyz*w0+t.n1.xyz*bc.x+t.n2.xyz*bc.y); float3 P = R.origin+R.direction*h.distance; float2 uv = t.uvA.xy*w0+t.uvA.zw*bc.x+t.uvB.xy*bc.y; float seed = t.uvB.z; uint m = t.info.x; float3 V = -R.direction; if (dot(Ns,V) < 0) Ns = -Ns;
    if (b == 0) { float z = dot(P-u.eye.xyz,u.f.xyz); float upm = smoothstep(0.35,0.7,Ns.y)*((m == NEEDLE || m == HILL) ? 0.0 : 1.0); bool gr = (m == ASPHALT || m == CONCRETE || m == CURB) && Ns.y > 0.7 && P.y < 0.2; aux[ix] += float4(1/z,1,upm,gr ? 1 : (m == GLASS || m == LAMP || m == FARGLASS || m == PAPER || m == GRASS || m == LEAF || m == NEEDLE) ? -1 : 0); }
    if (m == LAMP) { const device Light& l = lights[t.info.y]; if (spec) { int g = int(l.v.w+0.5); G[g] += b == 0 ? l.L.xyz/l.L.x*9.0 : T*min(l.L.xyz,float3(160)*l.L.xyz/l.L.x); } break; }
    if (m == FARGLASS) { if (spec) { float2 q = float2(abs(uv.x-0.62),abs(uv.y-0.65)); G[1] += T*float3(1.0,0.60,0.26)*1.25*(min(q.x,q.y) < 0.075 ? 0.12 : 1.0)*(0.75+0.5*uv.y/1.3); } break; }
    if (m == GLASS || m == GLASSDARK) { float c = saturate(dot(Ns,V)); float F = 0.05+0.95*pow(1-c,5); 
      if (spec && m == GLASS) { const device Light& l = lights[t.info.y]; float3 ru = normalize(l.u.xyz), rv = normalize(l.v.xyz), rn = -l.n.xyz; float3 q = P-l.p.xyz; float2 qq = float2(dot(q,ru),dot(q,rv)); float3 dd = float3(dot(R.direction,ru),dot(R.direction,rv),dot(R.direction,rn)); G[1] += T*(1-F)*room(qq,length(l.u.xyz),length(l.v.xyz),dd,seed,l.L.xyz)*1.25; }
      if (rnd(s) > F*3 ) break; T /= 3.0; R.origin = P+Ns*0.002; float3 gn = normalize(Ns+0.012*float3(sin(P.y*9+P.x*4),cos(P.x*7),0)); R.direction = reflect(R.direction,gn); spec = !soft; continue; }
    Surf f = surf(m,t.info.y,P,Ns,uv,seed,V,wet,u); float a = max(f.rough*f.rough,0.0008);
    // the coat of water or paint: a glossy layer over the colour
    float u1 = rnd(s), u2 = rnd(s); float ct = sqrt((1-u1)/(1+(a*a-1)*u1)), st = sqrt(max(0.0,1-ct*ct)); float3 tt,bb; basis(f.n,tt,bb); float3 hv = normalize(tt*st*cos(6.2831853*u2)+bb*st*sin(6.2831853*u2)+f.n*ct); float vh = saturate(dot(V,hv)); float F = (f.f0+(1-f.f0)*pow(1-vh,5))*f.coat; float ps = clamp(F,0.12*f.coat,0.95); if (f.coat <= 0) ps = 0;
    if (u.sun.w > 0) { float3 sd = normalize(u.sun.xyz), a1,b1; basis(sd,a1,b1); float rr = 0.0075*sqrt(rnd(s)), pp = 6.2831853*rnd(s); float3 L = normalize(sd+(a1*cos(pp)+b1*sin(pp))*rr); float nl = dot(f.n,L); if (nl > 0 && dot(Ns,L) > 0) { ray S; S.origin = P+Ns*0.004; S.direction = L; S.min_distance = 0.001; S.max_distance = 1e4; I.accept_any_intersection(true); auto sh = I.intersect(S,as); if (sh.type == intersection_type::none) { G[3] += T*f.alb*nl*(1-f.f0*f.coat); if (f.coat > 0) { float a9 = max(a,0.02); float3 hh = normalize(L+V); float nh = saturate(dot(f.n,hh)), v2 = saturate(dot(V,hh)), nv = saturate(dot(f.n,V))+1e-3; float q = nh*nh*(a9*a9-1)+1, D = a9*a9/(3.14159265*q*q), k = a9*0.5, Vs = 1/(4*(nl*(1-k)+k)*(nv*(1-k)+k)), Fr = (f.f0+(1-f.f0)*pow(1-v2,5))*f.coat; float3 sp = min(T*3.14159265*nl*D*Vs*Fr,float3(4)); if (b == 0 && f.ground) Gs[3] += sp; else G[3] += sp; } } } }
    { // one lamp, chosen by how much light it gives; the colour and the gloss both answer it
      uint n = u.size.w, li = 0; float tot = 0, pw = 1; for (uint i = 0; i < n; i++) { const device Light& q = lights[i]; float3 c = (q.p.w < 0.5 ? q.p.xyz+0.5*(q.u.xyz+q.v.xyz) : q.p.xyz)-P; float d2 = dot(c,c); float w = q.L.w/(d2+0.4); if (q.p.w < 0.5) w *= dot(c,q.n.xyz) < 0.3 ? 1.0 : 0.02; if (dot(c,Ns) < -1.2) w *= 0.02; tot += w; if (rnd(s)*tot < w) { li = i; pw = w; } } pw /= tot; const device Light& l = lights[li]; float3 L; float dist; float3 E;
      if (l.p.w < 0.5) { float3 q = l.p.xyz+l.u.xyz*rnd(s)+l.v.xyz*rnd(s)+l.n.xyz*0.004; L = q-P; float d2 = dot(L,L); dist = sqrt(d2); L /= dist; float cl = max(0.0,-dot(L,l.n.xyz)); E = l.L.xyz*0.62*cl*l.u.w/max(d2,0.05); }
      else { float3 c = l.p.xyz-P; float d2 = dot(c,c); float dc = sqrt(d2); float r = l.n.w; float cm = sqrt(max(0.0,1-r*r/max(d2,r*r*1.01))); float cz = 1-rnd(s)*(1-cm), sz = sqrt(max(0.0,1-cz*cz)), ph = 6.2831853*rnd(s); float3 x3,y3; basis(c/dc,x3,y3); L = x3*sz*cos(ph)+y3*sz*sin(ph)+c/dc*cz; dist = dc-r*1.1; E = l.L.xyz*6.2831853*(1-cm); }
      float nl = dot(f.n,L); if (nl > 0 && dot(Ns,L) > 0 && any(E > 0)) { ray S; S.origin = P+Ns*0.003; S.direction = L; S.min_distance = 0.001; S.max_distance = max(dist-0.004,0.002); I.accept_any_intersection(true); auto sh = I.intersect(S,as); if (sh.type == intersection_type::none) { int g = int(l.v.w+0.5); float3 e = T*E*nl/pw; G[g] += min(e*f.alb*(1-f.f0*f.coat)/3.14159265,float3(14));
          if (a > 0.006 && f.coat > 0) { float3 hh = normalize(L+V); float nh = saturate(dot(f.n,hh)), v2 = saturate(dot(V,hh)), nv = saturate(dot(f.n,V))+1e-3; float q = nh*nh*(a*a-1)+1; float D = a*a/(3.14159265*q*q); float k = a*0.5; float Vs = 1/(4*(nl*(1-k)+k)*(nv*(1-k)+k)); float Fr = (f.f0+(1-f.f0)*pow(1-v2,5))*f.coat; float3 sp = min(e*D*Vs*Fr,float3(20)); if (b == 0 && f.ground) Gs[g] += sp; else G[g] += sp; } } } }
    if (rnd(s) < ps) { float3 nd = reflect(-V,hv); if (dot(nd,Ns) <= 0.0) break; float nv = saturate(dot(f.n,V))+1e-3, nl = saturate(dot(f.n,nd)); float k = a*0.5; float Gt = (nl/(nl*(1-k)+k))*(nv/(nv*(1-k)+k)); T *= F/ps*Gt*min(vh/(nv*max(ct,0.05)),4.0); if (b == 0 && f.ground) { refl = true; for (int g = 0; g < 4; g++) { Gb[g] = G[g]; G[g] = 0; } } R.origin = P+Ns*0.002; R.direction = nd;
      // rough gloss gathers the lamps by sampling them, sharp gloss by hitting them
      spec = a <= 0.006 && !soft; continue; }
    T *= f.alb*(1-F)/(1-ps);
    R.origin = P+Ns*0.002; R.direction = cosHemi(f.n,rnd(s),rnd(s)); if (dot(R.direction,Ns) < 0) R.direction = reflect(R.direction,Ns); spec = false; soft = true;
    if (b > 2) { float q = min(max(T.x,max(T.y,T.z)),0.95); if (rnd(s) > q) break; T /= q; } }
  for (int g = 0; g < 4; g++) { out[(refl ? 4+g : g)*N+ix] += float4(min(G[g],float3(24.0)),0); if (refl) out[g*N+ix] += float4(Gb[g],0); out[(4+g)*N+ix] += float4(Gs[g],0); } }
