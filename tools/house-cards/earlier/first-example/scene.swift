import Foundation
import simd
/// The card is 370 x 320 pt. Architectural lens: verticals stay vertical, the horizon row and the pivot column are chosen.
struct Cam { var eye: V; var f: V; var r: V; var F: Float; var cx: Float; var cy: Float
  init(pivot: V, angle: Float, dist: Float, height: Float, F: Float, cx: Float, cy: Float) { let a = angle * .pi/180; f = V(sin(a),0,-cos(a)); r = V(cos(a),0,sin(a)); eye = V(pivot.x,height,pivot.z) - f*dist; self.F=F; self.cx=cx; self.cy=cy }
  func project(_ p: V) -> SIMD3<Float> { let d = p-eye; let z = simd_dot(d,f); return SIMD3(cx+simd_dot(d,r)/z*F, cy-d.y/z*F, z) }
  func ground(_ x: Float,_ y: Float,_ h: Float = 0) -> V { let d = f + r*((x-cx)/F) + V(0,1,0)*((cy-y)/F); return eye + d*((h-eye.y)/d.y) }
  func at(_ x: Float,_ dist: Float) -> V { let p = eye + (f + r*((x-cx)/F))*dist; return V(p.x,0,p.z) } }
let cam = Cam(pivot: V(2.6,0,0), angle: 28, dist: 31, height: 3.5, F: 455, cx: 262, cy: 190)

func buildScene() -> Geo {
  let g = Geo(); let up = V(0,1,0), fr = V(0,0,1), rt = V(1,0,0)
  let warm = V(1.0,0.60,0.27), amber = V(1.0,0.50,0.15), soft = V(1.0,0.66,0.34)
  let W: Float = 4.2, D: Float = 9, E: Float = 5.8, pitch: Float = 0.75, R = E+W*pitch
  // ---- main walls
  func wall(_ a: V,_ b: V,_ y0: Float,_ y1: Float,_ m: M) { g.quad(V(a.x,y0,a.z),V(b.x,y0,b.z),V(b.x,y1,b.z),V(a.x,y1,a.z),m,uv0:[a.x+a.z,y0]) }
  wall(V(-W,0,0),V(W,0,0),0.45,E,.siding); wall(V(-W,0,-D),V(-W,0,0),0.45,E,.siding); wall(V(W,0,0),V(W,0,-D),0.45,E,.siding); wall(V(W,0,-D),V(-W,0,-D),0.45,E,.siding)
  g.box(V(-W-0.06,0,-D-0.06),V(W+0.06,0.45,0.06),.stone)
  g.tri(V(-W,E,0.0),V(W,E,0.0),V(0,R,0.0),.shake,uv:([-W,E],[W,E],[0,R])); g.tri(V(W,E,-D),V(-W,E,-D),V(0,R,-D),.shake,uv:([-W,E],[W,E],[0,R]))
  for x: Float in [-W,W] { g.box(V(x-0.09,0.45,-0.09),V(x+0.09,E,0.05),.trim) }
  g.box(V(-W-0.05,0.45,-D),V(-W+0.03,E,-D+0.14),.trim)
  g.box(V(-W-0.08,E-0.16,-0.02),V(W+0.08,E+0.08,0.07),.trim); g.box(V(-W-0.12,E+0.08,-0.02),V(W+0.12,E+0.13,0.12),.trim)
  g.box(V(-W-0.05,0.45,0.0),V(W+0.05,0.62,0.05),.trim)
  // ---- a gable roof whose ridge runs front to back
  func gable(cx: Float, half: Float, eave: Float, pitch: Float, z0: Float, z1: Float, over: Float, front: Float, rake: Float) {
    let ridge = eave+half*pitch; let e = half+over; let ye = ridge-e*pitch; let th: Float = 0.13; let zf = z1+front, zb = z0-0.4
    for s: Float in [-1,1] { let A = V(cx,ridge+th,zf), B = V(cx,ridge+th,zb), C = V(cx+s*e,ye+th,zb), F = V(cx+s*e,ye+th,zf); let dn = V(0,-th,0)
      if s > 0 { g.quad(F,C,B,A,.shingle,uv0:[0,0]); g.quad(A+dn,B+dn,C+dn,F+dn,.ceiling) } else { g.quad(C,F,A,B,.shingle); g.quad(B+dn,A+dn,F+dn,C+dn,.ceiling) }
      // rake boards, front
      let a = V(cx,ridge+th-rake/2+0.02,zf), b = V(cx+s*(e+0.02),ye+th-rake/2+0.02,zf); g.beam(a,b,0.05,rake,.trim); g.beam(a+V(0,rake/2+0.02,0.03),b+V(0,rake/2+0.02,0.03),0.09,0.05,.trim)
      // gutter and fascia
      g.box(V(cx+s*e-0.02,ye-0.1,zb),V(cx+s*e+0.02,ye+th,zf),.trim); let gx = cx+s*(e+0.085); g.cyl(V(gx,ye+0.03,zb),V(gx,ye+0.03,zf),0.075,0.075,.gutter,seg:10,cap:true) }
    for s: Float in [-1,1] { let c = simd_normalize(V(s,-pitch,0)), nn = simd_normalize(V(s*pitch,1,0)); g.obox(V(cx,ridge+th+0.012,(zb+zf)/2)+c*0.075,c,nn,simd_cross(c,nn),V(0.085,0.012,(zf-zb)/2+0.01),.shingle) } }
  gable(cx:0,half:W,eave:E,pitch:pitch,z0:-D,z1:0,over:0.5,front:0.6,rake:0.26)
  // downspout
  g.cyl(V(-W-0.10,0.3,0.12-0.3),V(-W-0.10,E-0.45,0.12-0.3),0.045,0.045,.gutter,seg:8); g.cyl(V(-W-0.10,E-0.45,-0.18),V(-W-0.5,E-0.3,-0.18),0.045,0.045,.gutter,seg:8)
  // gable brackets
  for t: Float in [-0.86,-0.45,0,0.45,0.86] { let x = t*W; let y = R-abs(x)*pitch-0.05; g.box(V(x-0.06,y-0.16,0.0),V(x+0.06,y,0.55),.trim); g.box(V(x-0.05,y-0.62,0.0),V(x+0.05,y-0.1,0.09),.trim); g.beam(V(x,y-0.55,0.06),V(x,y-0.12,0.45),0.07,0.08,.trim) }
  // ---- windows, upper floor and attic
  for (i,x) in [Float(-2.75),0,2.75].enumerated() { let w: Float = i == 1 ? 1.5 : 1.15; g.window(V(x-w/2,3.98,0.0),rt,fr,w:w,h:1.36,cols:i == 1 ? 4 : 3,rows:2,L:(i == 1 ? soft : i == 0 ? amber*1.05 : warm)*(i == 0 ? 1.7 : i == 1 ? 2.9 : 0.62),style:Float(i)+0.1) }
  g.window(V(-0.38,6.75,0.0),rt,fr,w:0.76,h:0.76,cols:2,rows:2,L:amber*0.9,style:6.1,trim:0.1,lit:false)
  // left side wall: seen from outside, right is toward the back... o is the lower left corner seen from outside
  let lf = V(-1,0,0), lr = V(0,0,1)
  g.window(V(-W,3.98,-3.2),lr,lf,w:1.15,h:1.36,cols:3,rows:2,L:warm*2.0,style:3.1); g.window(V(-W,3.98,-6.9),lr,lf,w:1.15,h:1.36,cols:3,rows:2,L:warm,style:3.1,lit:false)
  g.window(V(-W,1.35,-3.6),lr,lf,w:1.7,h:1.5,cols:4,rows:2,L:soft*2.6,style:4.1); g.window(V(-W,1.35,-7.0),lr,lf,w:1.15,h:1.5,cols:3,rows:2,L:warm*1.7,style:5.1)
  // ---- ground floor front
  g.window(V(-3.45,1.2,0.0),rt,fr,w:2.0,h:1.62,cols:4,rows:2,L:soft*3.0,style:7.1); g.window(V(1.75,1.2,0.0),rt,fr,w:1.8,h:1.62,cols:4,rows:2,L:warm*2.7,style:8.1)
  // door with side lights
  let dy: Float = 0.52
  g.quad(V(-0.48,dy,0.03),V(0.48,dy,0.03),V(0.48,dy+2.12,0.03),V(-0.48,dy+2.12,0.03),.door)
  g.box(V(-0.6,dy,0.0),V(-0.48,dy+2.24,0.08),.trim); g.box(V(0.48,dy,0.0),V(0.6,dy+2.24,0.08),.trim); g.box(V(-1.02,dy+2.12,0.0),V(1.02,dy+2.3,0.1),.trim); g.box(V(-0.5,dy-0.03,0),V(0.5,dy+0.02,0.14),.darkMetal)
  g.window(V(-0.92,dy+0.75,0.0),rt,fr,w:0.26,h:1.3,cols:1,rows:3,L:warm*2.2,style:9.1,trim:0.06,sill:false); g.window(V(0.66,dy+0.75,0.0),rt,fr,w:0.26,h:1.3,cols:1,rows:3,L:warm*2.2,style:9.1,trim:0.06,sill:false)
  g.box(V(-0.99,dy,0),V(-0.6,dy+0.66,0.04),.trim); g.box(V(0.6,dy,0),V(0.99,dy+0.66,0.04),.trim)
  g.cyl(V(0.37,dy+0.86,0.09),V(0.37,dy+1.2,0.09),0.016,0.016,.gutter,seg:8,cap:true)
  // the note on the door (something needs you)
  g.obox(V(-0.02,dy+1.36,0.055),simd_normalize(V(1,-0.05,0)),simd_normalize(V(0.05,1,0)),fr,V(0.225,0.165,0.004),.paper)
  // ---- the porch
  let P: Float = 2.35, pr: Float = 4.45, pe: Float = 2.98, pt: Float = 3.62
  g.box(V(-pr,0.0,0.0),V(pr,0.40,P-0.06),.stone); g.box(V(-pr-0.05,0.40,0.0),V(pr+0.05,0.50,P+0.03),.wood)
  let sl = (pt-pe)/(P+0.45); let th: Float = 0.1
  let pa = V(-pr-0.3,pe+th,P+0.45), pb = V(pr+0.3,pe+th,P+0.45), pc = V(pr+0.3,pt+th,0), pd = V(-pr-0.3,pt+th,0)
  g.quad(pa,pb,pc,pd,.shingle); g.quad(V(-pr,2.86,0),V(pr,2.86,0),V(pr,2.86,P),V(-pr,2.86,P),.ceiling)
  g.box(V(-pr-0.32,pe-0.12,P+0.42),V(pr+0.32,pe+th,P+0.47),.trim); g.cyl(V(-pr-0.34,pe+0.02,P+0.55),V(pr+0.34,pe+0.02,P+0.55),0.07,0.07,.gutter,seg:10,cap:true)
  for s: Float in [-1,1] { g.quad(V(s*(pr+0.3),pe,s > 0 ? P+0.45 : 0),V(s*(pr+0.3),pe,s > 0 ? 0 : P+0.45),V(s*(pr+0.3),s > 0 ? pt+th : pe+th,s > 0 ? 0 : P+0.45),V(s*(pr+0.3),s > 0 ? pe+th : pt+th,s > 0 ? P+0.45 : 0),.siding) }
  g.box(V(-pr,2.62,P-0.27),V(pr,2.90,P-0.05),.trim) // beam
  _ = sl
  for x: Float in [-4.2,-1.45,1.45,4.2] { g.box(V(x-0.25,0.5,P-0.42),V(x+0.25,1.38,P+0.08),.stone); g.box(V(x-0.29,1.38,P-0.46),V(x+0.29,1.46,P+0.12),.trim)
    // tapered post
    let zc = P-0.17; let b: Float = 0.17, t: Float = 0.115; func ring(_ y: Float,_ k: Float) -> [V] { [V(x-k,y,zc+k),V(x+k,y,zc+k),V(x+k,y,zc-k),V(x-k,y,zc-k)] }; let lo = ring(1.46,b), hi = ring(2.56,t); for i in 0..<4 { let j = (i+1)%4; g.quad(lo[i],lo[j],hi[j],hi[i],.trim) }
    g.box(V(x-0.17,2.54,zc-0.17),V(x+0.17,2.63,zc+0.17),.trim) }
  func rail(_ a: V,_ b: V) { g.beam(a+up*0.93,b+up*0.93,0.10,0.06,.trim); g.beam(a+up*0.12,b+up*0.12,0.06,0.06,.trim); let L = simd_length(b-a); let n = Int(L/0.125); for i in 1..<n { let p = a+(b-a)*(Float(i)/Float(n)); g.box(p+V(-0.017,0.12,-0.017),p+V(0.017,0.92,0.017),.trim) } }
  rail(V(-3.95,0.5,P-0.17),V(-1.7,0.5,P-0.17)); rail(V(1.7,0.5,P-0.17),V(3.95,0.5,P-0.17)); rail(V(-4.2,0.5,P-0.42),V(-4.2,0.5,0.1)); rail(V(4.2,0.5,P-0.42),V(4.2,0.5,0.1))
  for i in 0..<3 { let y = 0.375-Float(i)*0.125; g.box(V(-1.2,0,P+0.02),V(1.2,y,P+0.34+Float(i)*0.32),.concrete) }
  // the little gable over the steps
  do { let half: Float = 1.55, ey: Float = 3.0, pp: Float = 0.62; let ry = ey+half*pp; let zf = P+0.75; let e = half+0.28; let ye = ry-e*pp
    for s: Float in [-1,1] { let A = V(0,ry+0.1,zf), B = V(0,ry+0.1,0), C = V(s*e,ye+0.1,0), F = V(s*e,ye+0.1,zf); if s > 0 { g.quad(F,C,B,A,.shingle); g.quad(A-up*0.1,B-up*0.1,C-up*0.1,F-up*0.1,.ceiling) } else { g.quad(C,F,A,B,.shingle); g.quad(B-up*0.1,A-up*0.1,F-up*0.1,C-up*0.1,.ceiling) }
      let a = V(0,ry+0.03,zf), b = V(s*(e+0.02),ye+0.03,zf); g.beam(a,b,0.05,0.2,.trim); g.beam(a+V(0,0.1,0.03),b+V(0,0.1,0.03),0.08,0.04,.trim); g.cyl(V(s*(e+0.07),ye+0.02,0.6),V(s*(e+0.07),ye+0.02,zf),0.065,0.065,.gutter,seg:8,cap:true) }
    let zz = zf-0.32; g.tri(V(-half,ey-0.05,zz),V(half,ey-0.05,zz),V(0,ry-0.05,zz),.shake,uv:([-half,0],[half,0],[0,half*pp])); g.box(V(-half-0.1,2.80,zz-0.14),V(half+0.1,3.0,zz+0.05),.trim)
    g.box(V(-0.05,3.0,zz),V(0.05,ry-0.05,zz+0.05),.trim) }
  // porch lamps: a lantern by the door and one hanging over the steps
  func sconce(_ p: V,_ L: V,_ r: Float = 0.062) { g.ballLight(p,r,L,group:2); let k: Float = 0.10; for sx: Float in [-1,1] { for sz: Float in [-1,1] { g.box(p+V(sx*k-0.008,-0.16,sz*k-0.008),p+V(sx*k+0.008,0.15,sz*k+0.008),.darkMetal) } }; g.box(p+V(-k-0.03,0.15,-k-0.03),p+V(k+0.03,0.18,k+0.03),.darkMetal); g.box(p+V(-0.06,0.18,-0.06),p+V(0.06,0.24,0.06),.darkMetal); g.box(p+V(-k-0.01,-0.18,-k-0.01),p+V(k+0.01,-0.155,k+0.01),.darkMetal) }
  sconce(V(-1.22,2.12,0.2),warm*150); sconce(V(1.22,2.12,0.2),warm*150); g.box(V(-1.26,2.3,0),V(-1.18,2.36,0.2),.darkMetal); g.box(V(1.18,2.3,0),V(1.26,2.36,0.2),.darkMetal)
  sconce(V(0,2.52,P-0.75),warm*150); g.cyl(V(0,2.74,P-0.75),V(0,2.9,P-0.75),0.012,0.012,.darkMetal,seg:5)
  // porch furniture
  func chair(_ p: V,_ a: Float) { let r = V(cos(a),0,sin(a)), f = V(-sin(a),0,cos(a)); g.obox(p+up*0.42,r,up,f,V(0.29,0.025,0.27),.wood); for i in -2...2 { g.obox(p+up*0.82-f*0.30+r*Float(i)*0.115,r,simd_normalize(up-f*0.25),simd_normalize(f+up*0.25),V(0.05,0.42,0.012),.wood) }; for s: Float in [-1,1] { g.obox(p+up*0.63+r*s*0.33,r,up,f,V(0.055,0.018,0.36),.wood); g.obox(p+up*0.31+r*s*0.31+f*0.26,r,up,f,V(0.025,0.31,0.04),.wood); g.obox(p+up*0.24+r*s*0.31-f*0.24,r,up,f,V(0.025,0.24,0.04),.wood) } }
  chair(V(-2.9,0.5,1.05),0.25); chair(V(2.7,0.5,1.0),-0.3)
  func pot(_ p: V,_ s: Float,_ sd: UInt64) { g.cyl(p,p+up*0.42*s,0.15*s,0.21*s,.darkMetal,seg:14); g.shrub(p+up*0.68*s,V(0.28,0.36,0.28)*s,seed:sd,n:1500,size:0.035) }
  pot(V(-1.0,0.5,1.0),1,41); pot(V(1.0,0.5,1.0),1,42)
  // ---- the garage
  let gx0: Float = 4.2, gx1: Float = 9.9, gz: Float = 0.9, ge: Float = 2.95, gc = (gx0+gx1)/2, gh = (gx1-gx0)/2, gp: Float = 0.62
  wall(V(gx0,0,gz),V(gx1,0,gz),0.25,ge,.siding); wall(V(gx1,0,gz),V(gx1,0,-7.5),0.25,ge,.siding); wall(V(gx0,0,0),V(gx0,0,gz),0.25,ge,.siding); g.box(V(gx0,0,-7.5),V(gx1+0.04,0.25,gz+0.04),.stone)
  g.tri(V(gx0,ge,gz),V(gx1,ge,gz),V(gc,ge+gh*gp,gz),.shake,uv:([0,0],[gx1-gx0,0],[gh,gh*gp])); gable(cx:gc,half:gh,eave:ge,pitch:gp,z0:-7.5,z1:gz,over:0.42,front:0.5,rake:0.22)
  g.box(V(gx0-0.05,ge-0.14,gz-0.02),V(gx1+0.08,ge+0.06,gz+0.07),.trim); for x in [gx0+0.02,gx1] { g.box(V(x-0.09,0.25,gz-0.05),V(x+0.09,ge,gz+0.05),.trim) }
  let d0 = gc-2.35, d1 = gc+2.35, dh: Float = 2.25
  for i in 0..<4 { let y0 = 0.03+Float(i)*dh/4, y1 = y0+dh/4-0.012; g.quad(V(d0,y0,gz+0.0),V(d1,y0,gz+0.0),V(d1,y1,gz+0.0),V(d0,y1,gz+0.0),.garage)
    if i < 3 { for j in 0..<8 { let a = d0+0.06+Float(j)*(d1-d0-0.06)/8; let w = (d1-d0-0.06)/8-0.06; g.box(V(a,y0+0.07,gz),V(a+w,y1-0.06,gz+0.022),.garage) } } else { for j in 0..<8 { let a = d0+0.06+Float(j)*(d1-d0-0.06)/8; let w = (d1-d0-0.06)/8-0.06; g.window(V(a+0.02,y0+0.09,gz+0.03),rt,fr,w:w-0.04,h:dh/4-0.18,cols:1,rows:1,L:warm*0.55,style:10.1,trim:0.03,sill:false) } } }
  g.box(V(d0-0.16,0,gz),V(d0,dh+0.16,gz+0.09),.trim); g.box(V(d1,0,gz),V(d1+0.16,dh+0.16,gz+0.09),.trim); g.box(V(d0-0.2,dh+0.0,gz),V(d1+0.2,dh+0.2,gz+0.11),.trim)
  sconce(V(d0-0.32,1.95,gz+0.2),warm*120,0.055); sconce(V(d1+0.32,1.95,gz+0.2),warm*120,0.055)
  // garage gable louvre
  g.box(V(gc-0.42,3.35,gz),V(gc+0.42,4.0,gz+0.05),.trim); for i in 0..<6 { g.obox(V(gc,3.44+Float(i)*0.095,gz+0.065),rt,simd_normalize(V(0,1,0.7)),simd_normalize(V(0,-0.7,1)),V(0.35,0.05,0.008),.garage) }
  // ---- the chimney
  let cx: Float = 2.55, cz: Float = -3.4; g.box(V(cx-0.55,5.8,cz-0.42),V(cx+0.55,9.75,cz+0.42),.stone); g.box(V(cx-0.66,9.75,cz-0.53),V(cx+0.66,9.88,cz+0.53),.concrete); g.cyl(V(cx-0.2,9.88,cz),V(cx-0.2,10.2,cz),0.15,0.13,.darkMetal,seg:12); g.cyl(V(cx+0.24,9.88,cz),V(cx+0.24,10.1,cz),0.12,0.11,.darkMetal,seg:12)
  // ---- the ground
  func lawnH(_ x: Float,_ z: Float) -> Float { let away = min(1,max(0,(abs(x-3)-9)/6)); let front = min(1,max(0,(7.3-z)/1.2)); return (noise(x*0.35+9,z*0.35+4)-0.5)*0.22*front*(0.35+away) + away*0.12*front }
  let stp: Float = 0.5; var z: Float = -40; while z < 7.4 { var x: Float = -44; while x < 40 { func p(_ a: Float,_ b: Float) -> V { V(a,lawnH(a,b),b) }; g.quad(p(x,z+stp),p(x+stp,z+stp),p(x+stp,z),p(x,z),.soil,uv0:[x,z]); x += stp }; z += stp }
  func slab(_ x0: Float,_ x1: Float,_ z0: Float,_ z1: Float,_ y: Float,_ m: M) { g.quad(V(x0,y,z1),V(x1,y,z1),V(x1,y,z0),V(x0,y,z0),m,uv0:[x0,-z1]); g.quad(V(x0,-0.12,z1),V(x1,-0.12,z1),V(x1,y,z1),V(x0,y,z1),m); g.quad(V(x0,-0.12,z0),V(x0,-0.12,z1),V(x0,y,z1),V(x0,y,z0),m) }
  let dr0: Float = 4.55, dr1: Float = 9.7
  slab(dr0,dr1,gz,7.4,0.03,.concrete); slab(-0.95,0.95,3.2,7.4,0.03,.concrete); slab(-60,60,7.4,8.8,0.03,.concrete); slab(-60,dr0-0.3,8.8,9.0,0.03,.curb); slab(dr1+0.3,60,8.8,9.0,0.03,.curb); g.quad(V(dr0-0.3,-0.11,9.0),V(dr1+0.3,-0.11,9.0),V(dr1+0.3,0.03,8.8),V(dr0-0.3,0.03,8.8),.concrete)
  g.quad(V(-80,-0.12,40),V(80,-0.12,40),V(80,-0.12,9.0),V(-80,-0.12,9.0),.asphalt,uv0:[-80,-40])
  g.quad(V(-160,-0.35,-36),V(160,-0.35,-36),V(160,-0.35,-150),V(-160,-0.35,-150),.hill)
  // grass
  var q = RNG(5)
  func blade(_ x: Float,_ z: Float,_ h: Float) { let y = lawnH(x,z); let a = q.r(0,2 * .pi); let b = V(cos(a),0,sin(a))*q.r(0.004,0.008)*(h > 0.1 ? 2.2 : 1); let l = V(q.r(-0.5,0.5),0,q.r(-0.5,0.5))*h; let p = V(x,y,z), m = p+l*0.35+up*h*0.62, t = p+l+up*h; let s = q.f(); g.tri(p-b,p+b,m,.grass,seed:s); g.tri(m-b*0.7,m+b*0.7,t,.grass,seed:s) }
  for _ in 0..<520000 { let d = 18+44*pow(q.f(),1.5); let sx = q.r(-10,380); let p = cam.at(sx,d); let (x,z) = (p.x,p.z); if z > 7.38 || (x > dr0-0.02 && x < dr1+0.02 && z > gz) || (abs(x) < 0.97 && z > 3.1) || (x > -4.6 && x < 10 && z < 2.5) { continue }; blade(x,z,(d > 36 ? 1.9 : 1)*q.r(0.035,0.085)*(z > 7.2 || abs(x-dr0) < 0.12 ? 1.25 : 1)) }
  // ---- planting
  var sd: UInt64 = 100; func bush(_ x: Float,_ z: Float,_ r: Float,_ h: Float) { sd += 1; g.shrub(V(x,h*0.86,z),V(r,h,r),seed:sd,n:Int(4200*r*2),size:0.05) }
  for (x,r,h) in [(-4.0,0.5,0.42),(-3.1,0.44,0.36),(-2.3,0.5,0.4),(-1.6,0.36,0.3),(1.65,0.36,0.3),(2.35,0.5,0.4),(3.2,0.44,0.38),(4.0,0.42,0.42)] as [(Float,Float,Float)] { bush(x,3.02,r,h) }
  bush(-5.0,1.4,0.6,0.62); bush(-5.1,-0.6,0.55,0.5); bush(-5.0,-3.4,0.6,0.56); bush(10.6,1.2,0.62,0.68); bush(11.2,0.2,0.7,0.8); bush(10.5,2.6,0.44,0.36)
  // ---- mailbox and lantern
  var my: Float = 300; while cam.ground(33,my,0).z > 6.95 { my -= 0.25 }; let mb = cam.ground(33,my,0); g.box(V(mb.x-0.055,0,mb.z-0.055),V(mb.x+0.055,1.06,mb.z+0.055),.wood); g.beam(V(mb.x,0.72,mb.z),V(mb.x,0.98,mb.z+0.28),0.06,0.06,.wood)
  do { let c = V(mb.x,1.10,mb.z+0.02); let ax = simd_normalize(V(-0.35,0,1)); let sr = simd_normalize(simd_cross(up,ax)); let hw: Float = 0.16, hl: Float = 0.36, hh: Float = 0.15; g.obox(c-up*0.02,sr,up,ax,V(0.17,0.02,0.36),.wood)
    var ring: [(V,V)] = [(sr*hw,sr)]; for i in 0...12 { let t = Float(i)/12 * .pi; let n = sr*cos(t)+up*sin(t); ring.append((up*hh+n*hw,n)) }; ring.append((-sr*hw,-sr))
    for i in 0..<ring.count-1 { let a = c+ring[i].0, b = c+ring[i+1].0; let n0 = ring[i].1, n1 = ring[i+1].1; let e = ax*hl; g.tri(a+e,a-e,b-e,.mailbox,(n0,n0,n1)); g.tri(a+e,b-e,b+e,.mailbox,(n0,n1,n1)); let m = c+up*0.1; for s: Float in [1,-1] { let ee = e*s; if s > 0 { g.tri(m+ee,a+ee,b+ee,.mailbox) } else { g.tri(m+ee,b+ee,a+ee,.mailbox) } } }
    g.obox(c+up*0.2+ax*(hl+0.012),sr,up,ax,V(0.03,0.012,0.012),.gutter); g.obox(c+up*0.10-sr*(hw+0.012)+ax*0.02,ax,up,sr,V(0.13,0.013,0.005),.flag); g.obox(c+up*0.10-sr*(hw+0.012)+ax*0.13,ax,up,sr,V(0.035,0.035,0.005),.flag) }
  let ln = cam.ground(86,266,0); do { let t: Float = 2.25; g.cyl(V(ln.x,0,ln.z),V(ln.x,0.35,ln.z),0.08,0.055,.darkMetal,seg:12); g.cyl(V(ln.x,0.35,ln.z),V(ln.x,t-0.22,ln.z),0.038,0.032,.darkMetal,seg:10); let p = V(ln.x,t,ln.z); g.ballLight(p,0.095,amber*1000,group:3)
    let k: Float = 0.13; for sx: Float in [-1,1] { for sz: Float in [-1,1] { g.beam(p+V(sx*k*0.72,-0.2,sz*k*0.72),p+V(sx*k,0.18,sz*k),0.016,0.016,.darkMetal) } }; for q in 0..<4 { let an = Float(q)*Float.pi/2; let a = V(cos(an),0,sin(an)), b = V(-sin(an),0,cos(an)); g.beam(p+(a-b)*0.095+V(0,-0.2,0),p+(a+b)*0.095+V(0,-0.2,0),0.016,0.016,.darkMetal) }; g.beam(p+V(-0.095,-0.2,0),p+V(0.095,-0.2,0),0.02,0.012,.darkMetal); let apex = p+V(0,0.42,0); let c4 = [V(-1,0,1),V(1,0,1),V(1,0,-1),V(-1,0,-1)].map { p+V(0,0.18,0)+$0*(k+0.05) }; for i in 0..<4 { g.tri(c4[i],c4[(i+1)%4],apex,.darkMetal) }; g.sphere(apex,V(0.03,0.04,0.03),.darkMetal,seg:8) }
  bush(ln.x-0.6,ln.z-0.2,0.34,0.26); bush(ln.x+0.55,ln.z-0.35,0.42,0.32); bush(ln.x+0.1,ln.z-0.8,0.5,0.4)
  // ---- trees
  func treeAt(_ sx: Float,_ dist: Float,_ topY: Float,_ rk: Float,_ s: UInt64,_ dens: Float = 1) { let p = cam.at(sx,dist); let H = (cam.cy-topY)/cam.F*dist+cam.eye.y; g.fir(V(p.x,0,p.z),H:H,R:H*rk,seed:s,density:dens) }
  treeAt(330,50,20,0.235,11,1.15); treeAt(364,47,60,0.24,12,1.1); treeAt(300,60,56,0.22,13,1); treeAt(388,42,84,0.26,14,1); treeAt(268,68,84,0.22,15,0.9); treeAt(318,72,70,0.22,21,0.9); treeAt(142,64,112,0.23,16,0.9); treeAt(120,74,128,0.23,17,0.85); treeAt(100,80,140,0.22,22,0.8); treeAt(-12,46,112,0.25,18,1)
  let mp = cam.at(118,37); g.bare(V(mp.x,0,mp.z),H:5.6,seed:9)
  // ---- the far hill, its trees and two homes with their lights on
  func hillH(_ sx: Float,_ d: Float) -> Float { let t = min(1,max(0,(d-75)/75)); return t*t*(3-2*t)*(9.0+4.5*noise(sx*0.018+3,1.5)+2*noise(sx*0.05,7)) + 0.4*noise(sx*0.1,d*0.1)*t }
  let ds: [Float] = [70,80,90,100,112,125,140,160,190,240]; for i in 0..<ds.count-1 { var sx: Float = -40; while sx < 420 { func p(_ a: Float,_ d: Float) -> V { var v = cam.at(a,d); v.y = hillH(a,d)-0.2; return v }; g.quad(p(sx,ds[i]),p(sx+10,ds[i]),p(sx+10,ds[i+1]),p(sx,ds[i+1]),.hill); sx += 10 } }
  var h = RNG(31); for i in 0..<230 { let sx = h.r(-30,400), d = h.r(84,165); if (sx > 4 && sx < 88 && d < 100) { continue }; var p = cam.at(sx,d); p.y = hillH(sx,d)-0.3; g.fir(p,H:h.r(6,12.5),R:h.r(1.7,2.9),seed:UInt64(500+i),density:0.42) }
  for (sx,d,w) in [(30,84,6.6),(63,95,6.6)] as [(Float,Float,Float)] { var p = cam.at(sx,d); p.y = sx < 50 ? 0.1 : 0.35; let q: Float = sx < 50 ? 0.45 : -0.4; let r = simd_normalize(cam.r-cam.f*q), f = simd_normalize(simd_cross(r,up)) * 1; g.obox(p+up*1.6,r,up,f,V(w/2,1.6,4),.farWall)
    let hw = w/2; let e = p+up*3.2, fz = f*4, rg = up*2.5; g.tri(e-r*hw+fz,e+r*hw+fz,e+rg+fz,.farWall); for s: Float in [-1,1] { let a0 = e+r*s*(hw+0.4)-up*0.28+f*4.4, a1 = e+r*s*(hw+0.4)-up*0.28-f*4.4, b0 = e+rg+up*0.05+f*4.4, b1 = e+rg+up*0.05-f*4.4; if s > 0 { g.quad(a0,a1,b1,b0,.shingle) } else { g.quad(a1,a0,b0,b1,.shingle) } }
    for k: Float in [-0.24,0.24] { let c = p+up*1.6+f*4.05+r*k*w; g.quad(c-r*0.62-up*0.65,c+r*0.62-up*0.65,c+r*0.62+up*0.65,c-r*0.62+up*0.65,.farGlass) } }
  // a cedar fence along the back yard
  do { let zf: Float = -13; var x: Float = -40; var fr2 = RNG(3); while x < -4.4 { let hh: Float = 1.78+fr2.r(-0.015,0.015); g.box(V(x,0.05,zf),V(x+0.137,hh,zf+0.02),.wood,seed:fr2.f()); x += 0.145 }; g.box(V(-40,1.80,zf-0.03),V(-4.4,1.85,zf+0.06),.wood); x = -40; while x < -4.4 { g.box(V(x-0.05,0,zf-0.1),V(x+0.05,1.98,zf+0.03),.wood); x += 2.4 }; x = 10.6; while x < 30 { g.box(V(x,0.05,-6),V(x+0.137,1.78,-5.98),.wood); x += 0.145 } }
  let tot = g.lights.reduce(Float(0)) { $0 + pick($1) }; for i in g.lights.indices { g.lights[i].L.w = pick(g.lights[i])/tot }
  let sm = cam.project(V(cx-0.2,10.2,cz)); print("chimney",sm,"note",cam.project(V(-0.02,dy+1.36,0.06)),"mail",cam.project(mb+up*1.2),"lantern",cam.project(ln+up*2.25)); print("ridge",cam.project(V(0,R,0.6)),"left",cam.project(V(-4.9,5.4,-9.4)),"base",cam.project(V(0,0,P)),"right",cam.project(V(gx1+0.5,2.7,1.4)))
  return g }
func pick(_ l: Light) -> Float { let s = l.L.x+l.L.y+l.L.z; return l.p.w < 0.5 ? s*l.u.w * .pi : s*4 * .pi * .pi*l.n.w*l.n.w }
