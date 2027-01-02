import Foundation
import simd
// The house builder: a two-story home with its garage built in under the second floor, from numbers (homes/*.json).
// What the records don't say is left plain: no stone, no accent siding, no chimney, neutral colours.
struct Cam { var eye: V; var f: V; var r: V; var F: Float; var cx: Float; var cy: Float
  init(pivot: V, angle: Float, dist: Float, height: Float, F: Float, cx: Float, cy: Float) { let a = angle * .pi/180; f = V(sin(a),0,-cos(a)); r = V(cos(a),0,sin(a)); eye = V(pivot.x,height,pivot.z) - f*dist; self.F=F; self.cx=cx; self.cy=cy }
  func project(_ p: V) -> SIMD3<Float> { let d = p-eye; let z = simd_dot(d,f); return SIMD3(cx+simd_dot(d,r)/z*F, cy-d.y/z*F, z) }
  func ground(_ x: Float,_ y: Float,_ h: Float = 0) -> V { let d = f + r*((x-cx)/F) + V(0,1,0)*((cy-y)/F); return eye + d*((h-eye.y)/d.y) }
  func at(_ x: Float,_ dist: Float) -> V { let p = eye + (f + r*((x-cx)/F))*dist; return V(p.x,0,p.z) } }
struct Spec: Decodable { struct Garage: Decodable { var side: String; var bay_m: Float; var door_m: Float; var out_m: Float }; struct Near: Decodable { var x: Float; var z: Float; var w: Float; var d: Float; var stories: Float; var use: String }
  var stories: Float; var front_m: Float; var upper_depth_m: Float; var garage: Garage; var chimney: Bool; var siding: [Float]; var door: [Float]; var around: [Near] }
let spec = try! JSONDecoder().decode(Spec.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[5])))
let cam = Cam(pivot: V(0.6,0,0), angle: 25, dist: 31, height: 3.4, F: 496, cx: 256, cy: 191)
var eaveA = V(0,0,0), eaveB = V(0,0,0)

func buildScene() -> Geo {
  let g = Geo(); let up = V(0,1,0), fr = V(0,0,1), rt = V(1,0,0)
  let warm = V(1.0,0.60,0.27), amber = V(1.0,0.50,0.15), soft = V(1.0,0.66,0.34)
  let W = spec.front_m/2, D = spec.upper_depth_m, F2: Float = 3.32, E: Float = 5.95, pitch: Float = 0.5, out = spec.garage.out_m
  let right = spec.garage.side == "right"; let b0 = right ? W-spec.garage.bay_m : -W, b1 = right ? W : -W+spec.garage.bay_m // the garage bay
  let e0 = right ? -W : b1, e1 = right ? b0 : W // the entry side
  func wall(_ a: V,_ b: V,_ y0: Float,_ y1: Float,_ m: M = .siding) { g.quad(V(a.x,y0,a.z),V(b.x,y0,b.z),V(b.x,y1,b.z),V(a.x,y1,a.z),m,uv0:[a.x+a.z,y0]) }
  let base: Float = 0.32
  // ---- walls
  wall(V(-W,0,0),V(W,0,0),base,E); wall(V(-W,0,-D),V(-W,0,0),base,E); wall(V(W,0,0),V(W,0,-D),base,E); wall(V(W,0,-D),V(-W,0,-D),base,E)
  g.box(V(-W-0.03,0,-D-0.03),V(W+0.03,base,0.03),.concrete)
  func corner(_ x: Float,_ z: Float,_ y0: Float,_ y1: Float) { let s: Float = x < 0 ? -1 : 1; g.box(V(x-0.07+s*0.0,y0,z-0.07),V(x+0.07,y1,z+0.03),.trim); g.box(V(x+s*0.0-0.03,y0,z-0.14),V(x+0.03+s*0.0,y1,z+0.03),.trim) }
  for x in [-W,W] { corner(x,0,base,E) }
  // the garage comes forward on the ground floor
  wall(V(b0,0,out),V(b1,0,out),0.18,3.05); wall(V(b1,0,out),V(b1,0,0),0.18,3.4); wall(V(b0,0,0),V(b0,0,out),0.18,3.4); g.box(V(b0-0.03,0,-0.5),V(b1+0.03,0.18,out+0.03),.concrete); corner(b0,out,0.18,3.05); corner(b1,out,0.18,3.05)
  // the band between the floors
  g.box(V(-W-0.03,F2-0.02,0.0),V(W+0.03,F2+0.18,0.035),.trim); for s: Float in [-1,1] { g.box(V(s*W-0.03,F2-0.02,-D),V(s*W+0.03,F2+0.16,0),.trim) }
  // the bay over the garage stands a little forward under its own gable
  let bz: Float = 0.42, bx0 = b0+0.35, bx1 = b1-0.35, bc = (bx0+bx1)/2, bh = (bx1-bx0)/2, bp: Float = 0.62
  wall(V(bx0,0,bz),V(bx1,0,bz),F2,E); wall(V(bx1,0,bz),V(bx1,0,0),F2,E); wall(V(bx0,0,0),V(bx0,0,bz),F2,E); corner(bx0,bz,F2,E); corner(bx1,bz,F2,E)
  g.tri(V(bx0,E,bz),V(bx1,E,bz),V(bc,E+bh*bp,bz),.siding,uv:([bx0,E],[bx1,E],[bc,E+bh*bp])); g.box(V(bx0-0.04,E-0.10,bz),V(bx1+0.04,E+0.10,bz+0.05),.trim)
  // ---- roofs
  func ends(_ a: V,_ b: V,_ rake: Float) { g.beam(a,b,0.045,rake,.trim); g.beam(a+V(0,rake/2+0.015,0),b+V(0,rake/2+0.015,0),0.10,0.035,.trim) }
  let th: Float = 0.12, over: Float = 0.45
  do { let zc = -D/2, half = D/2, ridge = E+half*pitch; let x0 = -W-0.42, x1 = W+0.42; let e = half+over, ye = ridge-e*pitch
    let A = V(x0,ridge+th,zc), B = V(x1,ridge+th,zc), C = V(x1,ye+th,zc+e), F = V(x0,ye+th,zc+e), C2 = V(x1,ye+th,zc-e), F2b = V(x0,ye+th,zc-e); let dn = V(0,-th,0)
    g.quad(F,C,B,A,.shingle); g.quad(C2,F2b,A,B,.shingle); g.quad(A+dn,B+dn,C+dn,F+dn,.ceiling); g.quad(B+dn,A+dn,F2b+dn,C2+dn,.ceiling)
    for s: Float in [-1,1] { let x = s > 0 ? x1 : x0; ends(V(x,ridge+0.02,zc),V(x,ye+0.02,zc+e),0.2); ends(V(x,ridge+0.02,zc),V(x,ye+0.02,zc-e),0.2)
      let a = V(s*W,E,0), b = V(s*W,E,-D), t = V(s*W,ridge,zc); if s > 0 { g.tri(a,b,t,.siding,uv:([0,E],[D,E],[D/2,ridge])) } else { g.tri(b,a,t,.siding,uv:([0,E],[D,E],[D/2,ridge])) } }
    // front gutter, either side of the bay's gable
    for (a,b) in [(x0,bc-bh-0.45),(bc+bh+0.45,x1)] where b-a > 0.2 { g.box(V(a,ye-0.08,zc+e-0.02),V(b,ye+th,zc+e+0.02),.trim); g.cyl(V(a,ye+0.02,zc+e+0.085),V(b,ye+0.02,zc+e+0.085),0.07,0.07,.gutter,seg:10,cap:true) }
    let rz = ridge+th+0.015; g.obox(V(0,rz-0.02,zc+0.08),rt,simd_normalize(V(0,1,pitch)),simd_normalize(V(0,-pitch,1)),V(W+0.43,0.012,0.09),.shingle)
    // vents
    for (x,dz) in [(-3.6,1.4),(-1.9,2.3),(2.6,1.0)] as [(Float,Float)] { let y = ridge-dz*pitch+th; g.cyl(V(x,y-0.05,zc+dz),V(x,y+0.32,zc+dz),0.045,0.045,.darkMetal,seg:8,cap:true) } }
  func frontGable(_ xc: Float,_ half: Float,_ eave: Float,_ p: Float,_ zf: Float,_ zb: Float,_ ov: Float) { let ridge = eave+half*p, e = half+ov, ye = ridge-e*p; let dn = V(0,-th,0)
    for s: Float in [-1,1] { let A = V(xc,ridge+th,zf), B = V(xc,ridge+th,zb), C = V(xc+s*e,ye+th,zb), F = V(xc+s*e,ye+th,zf); if s > 0 { g.quad(F,C,B,A,.shingle); g.quad(A+dn,B+dn,C+dn,F+dn,.ceiling) } else { g.quad(C,F,A,B,.shingle); g.quad(B+dn,A+dn,F+dn,C+dn,.ceiling) }
      g.beam(V(xc,ridge+0.02,zf),V(xc+s*(e+0.02),ye+0.02,zf),0.045,0.22,.trim); g.beam(V(xc,ridge+0.145,zf+0.025),V(xc+s*(e+0.02),ye+0.145,zf+0.025),0.09,0.04,.trim)
      g.cyl(V(xc+s*(e+0.07),ye+0.02,-0.3),V(xc+s*(e+0.07),ye+0.02,zf),0.065,0.065,.gutter,seg:8,cap:true) } }
  frontGable(bc,bh,E,bp,bz+0.5,-(bh*bp/pitch)-0.8,0.4)
  // ---- one low roof across the front: over the garage door and the porch
  let sy0: Float = 3.92, sy1: Float = 3.06, sz = out+0.42, sx0 = -W-0.32, sx1 = W+0.32
  g.quad(V(sx0,sy1+th,sz),V(sx1,sy1+th,sz),V(sx1,sy0+th,0),V(sx0,sy0+th,0),.shingle); g.quad(V(sx0,2.92,0),V(sx1,2.92,0),V(sx1,2.92,sz-0.02),V(sx0,2.92,sz-0.02),.ceiling)
  g.box(V(sx0,2.90,sz-0.03),V(sx1,sy1+th,sz),.trim); g.cyl(V(sx0-0.02,sy1+0.04,sz+0.07),V(sx1+0.02,sy1+0.04,sz+0.07),0.07,0.07,.gutter,seg:10,cap:true); eaveA = V(sx0,sy1-0.03,sz+0.1); eaveB = V(sx1,sy1-0.03,sz+0.1)
  for (x,s) in [(sx0,Float(-1)),(sx1,1)] { let a = V(x,2.92,0), b = V(x,2.92,sz), c = V(x,sy1+th,sz), d = V(x,sy0+th,0); if s > 0 { g.tri(b,a,d,.siding); g.tri(b,d,c,.siding) } else { g.tri(a,b,c,.siding); g.tri(a,c,d,.siding) } }
  g.box(V(e0,2.62,out-0.12),V(e1,2.92,out+0.08),.trim)
  let posts: [Float] = right ? [e0+0.14,e0+(e1-e0)*0.42,e1-1.95] : [e1-0.14,e1-(e1-e0)*0.42,e0+1.95]
  for x in posts { g.box(V(x-0.10,0.2,out-0.12),V(x+0.10,2.62,out+0.08),.trim); g.box(V(x-0.13,0.2,out-0.15),V(x+0.13,0.42,out+0.11),.trim); g.box(V(x-0.13,2.5,out-0.15),V(x+0.13,2.62,out+0.11),.trim) }
  g.box(V(e0,0,0),V(e1,0.2,out+0.16),.concrete)
  // ---- the front: door, a window beside it, windows above
  let dx: Float = right ? e1-1.05 : e0+1.05, dy: Float = 0.24
  g.quad(V(dx-0.46,dy,0.02),V(dx+0.46,dy,0.02),V(dx+0.46,dy+2.1,0.02),V(dx-0.46,dy+2.1,0.02),.door); g.box(V(dx-0.57,dy,0),V(dx-0.46,dy+2.21,0.06),.trim); g.box(V(dx+0.46,dy,0),V(dx+0.57,dy+2.21,0.06),.trim); g.box(V(dx-0.6,dy+2.1,0),V(dx+0.6,dy+2.26,0.07),.trim); g.cyl(V(dx+(right ? -0.36 : 0.36),dy+0.9,0.07),V(dx+(right ? -0.36 : 0.36),dy+1.15,0.07),0.015,0.015,.gutter,seg:8,cap:true)
  g.obox(V(dx+0.02,dy+1.36,0.045),simd_normalize(V(1,-0.05,0)),simd_normalize(V(0.05,1,0)),fr,V(0.21,0.155,0.004),.paper); noteAt = V(dx+0.02,dy+1.36,0.05)
  let sx = right ? dx-0.98 : dx+0.66; g.window(V(sx,dy+0.2,0),rt,fr,w:0.32,h:1.85,cols:1,rows:4,L:warm*2.0,style:9.1,trim:0.07,sill:false)
  let dc = right ? e0+2.6 : e1-2.6; g.window(V(dc-1.2,1.0,0),rt,fr,w:2.4,h:1.6,cols:3,rows:2,L:soft*3.0,style:7.1)
  let u0 = right ? e0+1.75 : e1-1.75, u1 = right ? e1-1.35 : e0+1.35; g.window(V(u0-0.75,4.15,0),rt,fr,w:1.5,h:1.32,cols:2,rows:2,L:amber*1.8,style:0.1); g.window(V(u1-0.45,4.45,0),rt,fr,w:0.9,h:1.0,cols:1,rows:2,L:warm*0.7,style:3.1)
  g.window(V(bc-1.35,4.0,bz),rt,fr,w:2.7,h:1.5,cols:3,rows:2,L:soft*2.7,style:1.1)
  g.box(V(bc-0.3,E+0.55,bz),V(bc+0.3,E+1.05,bz+0.04),.trim); for i in 0..<5 { g.obox(V(bc,E+0.62+Float(i)*0.09,bz+0.05),rt,simd_normalize(V(0,1,0.7)),simd_normalize(V(0,-0.7,1)),V(0.25,0.045,0.007),.garage) }
  for (s,l) in [(Float(-1),V(0,0,1)),(1,V(0,0,-1))] { let n = V(s,0,0); func z(_ a: Float) -> Float { s < 0 ? a : -D-a+0 }
    for (a,y,w,h,L,st) in [(-3.2,4.3,0.9,1.1,Float(1.6),Float(3.1)),(-7.6,4.3,1.2,1.1,0,3.1),(-3.6,1.5,1.2,1.2,1.9,5.1)] as [(Float,Float,Float,Float,Float,Float)] { g.window(V(s*W,y,s < 0 ? a : a+w),l,n,w:w,h:h,cols:2,rows:2,L:warm*max(L,0.1),style:st,lit:L > 0) } }
  // ---- the garage door
  let gc = (b0+b1)/2, d0 = gc-spec.garage.door_m/2, d1 = gc+spec.garage.door_m/2, dh: Float = 2.13, gz = out
  for i in 0..<4 { let y0 = 0.03+Float(i)*dh/4, y1 = y0+dh/4-0.012; g.quad(V(d0,y0,gz+0.0),V(d1,y0,gz+0.0),V(d1,y1,gz+0.0),V(d0,y1,gz+0.0),.garage); for j in 0..<8 { let a = d0+0.06+Float(j)*(d1-d0-0.06)/8, w = (d1-d0-0.06)/8-0.06; g.box(V(a,y0+0.07,gz),V(a+w,y1-0.06,gz+0.022),.garage) } }
  g.box(V(d0-0.14,0,gz),V(d0,dh+0.14,gz+0.07),.trim); g.box(V(d1,0,gz),V(d1+0.14,dh+0.14,gz+0.07),.trim); g.box(V(d0-0.17,dh+0.02,gz),V(d1+0.17,dh+0.2,gz+0.08),.trim)
  // ---- lamps
  func sconce(_ p: V,_ L: V,_ r: Float = 0.058) { g.ballLight(p,r,L,group:2); let k: Float = 0.09; for sx: Float in [-1,1] { for sz: Float in [-1,1] { g.box(p+V(sx*k-0.007,-0.15,sz*k-0.007),p+V(sx*k+0.007,0.14,sz*k+0.007),.darkMetal) } }; g.box(p+V(-k-0.02,0.14,-k-0.02),p+V(k+0.02,0.17,k+0.02),.darkMetal); g.box(p+V(-0.05,0.17,-0.05),p+V(0.05,0.22,0.05),.darkMetal); g.box(p+V(-k-0.01,-0.17,-k-0.01),p+V(k+0.01,-0.148,k+0.01),.darkMetal) }
  sconce(V(right ? dx+0.80 : dx-0.80,1.95,0.18),warm*160); g.ballLight(V(dx,2.85,out*0.55),0.06,warm*150,group:2); sconce(V(d0-0.38,1.85,gz+0.18),warm*150); sconce(V(d1+0.38,1.85,gz+0.18),warm*150)
  // downspouts
  for x in [-W-0.02,W+0.02] { g.cyl(V(x,0.2,0.10),V(x,2.9,0.10),0.04,0.04,.gutter,seg:8); g.cyl(V(x,4.05,0.09),V(x,E-0.2,0.09),0.04,0.04,.gutter,seg:8) }
  // ---- the ground
  let street: Float = 9.4, walk0 = street-1.9, walk1 = street-0.4
  func lawnH(_ x: Float,_ z: Float) -> Float { let front = min(1,max(0,(walk0-0.1-z)/1.2)); return (noise(x*0.35+9,z*0.35+4)-0.5)*0.10*front*min(1,max(0,abs(z-1)/3)) }
  let stp: Float = 0.5; var z: Float = -46; while z < walk0 { var x: Float = -46; while x < 46 { func p(_ a: Float,_ b: Float) -> V { V(a,lawnH(a,b),b) }; g.quad(p(x,min(z+stp,walk0)),p(x+stp,min(z+stp,walk0)),p(x+stp,z),p(x,z),.soil,uv0:[x,z]); x += stp }; z += stp }
  func slab(_ x0: Float,_ x1: Float,_ z0: Float,_ z1: Float,_ y: Float,_ m: M) { g.quad(V(x0,y,z1),V(x1,y,z1),V(x1,y,z0),V(x0,y,z0),m,uv0:[x0,-z1]); g.quad(V(x0,-0.12,z1),V(x1,-0.12,z1),V(x1,y,z1),V(x0,y,z1),m); g.quad(V(x0,-0.12,z0),V(x0,-0.12,z1),V(x0,y,z1),V(x0,y,z0),m); g.quad(V(x1,-0.12,z1),V(x1,-0.12,z0),V(x1,y,z0),V(x1,y,z1),m) }
  let dr0 = d0-0.25, dr1 = d1+0.25; let wx0 = right ? dx-0.6 : dr1, wx1 = right ? dr0 : dx+0.6
  slab(dr0,dr1,gz,walk0,0.03,.concrete); slab(wx0,wx1,out+0.16,out+1.4,0.028,.concrete); slab(-70,70,walk0,walk1,0.03,.concrete); slab(-70,dr0-0.3,walk1,street,0.03,.curb); slab(dr1+0.3,70,walk1,street,0.03,.curb); g.quad(V(dr0-0.3,-0.11,street),V(dr1+0.3,-0.11,street),V(dr1+0.3,0.03,walk1),V(dr0-0.3,0.03,walk1),.concrete)
  g.quad(V(-90,-0.12,45),V(90,-0.12,45),V(90,-0.12,street),V(-90,-0.12,street),.asphalt,uv0:[-90,-45]); g.quad(V(-170,-0.35,-42),V(170,-0.35,-42),V(170,-0.35,-160),V(-170,-0.35,-160),.hill)
  // ---- the houses around: plain shapes at their true places and sizes
  func inside(_ x: Float,_ z: Float) -> Bool { for n in spec.around where abs(x-n.x) < n.w/2+0.2 && abs(z-(n.z+zs)) < n.d/2+0.2 { return true }; return false }
  let zs: Float = -D/2+0.65
  for (i,n) in spec.around.enumerated() { let c = V(n.x,0,n.z+zs), h: Float = n.stories >= 1.5 ? 5.75 : 3.1; let a = n.w/2, b = n.d/2; let own = abs(n.x) < 22 && n.z > -8
    g.obox(c+up*h/2,rt,up,fr,V(a,h/2,b),.farWall,seed:Float(i)); let o: Float = 0.45, A = a+o, B = b+o, p: Float = 0.5; let r = min(A,B), rh = r*p
    let q = [V(-A,h-0.05,B),V(A,h-0.05,B),V(A,h-0.05,-B),V(-A,h-0.05,-B)].map { c+$0 }; let r0 = A > B ? c+V(-(A-B),h+rh,0) : c+V(0,h+rh,B-A), r1 = A > B ? c+V(A-B,h+rh,0) : c+V(0,h+rh,-(B-A)); _ = r
    if A > B { g.quad(q[0],q[1],r1,r0,.shingle); g.quad(q[2],q[3],r0,r1,.shingle); g.tri(q[1],q[2],r1,.shingle); g.tri(q[3],q[0],r0,.shingle) } else { g.tri(q[0],q[1],r0,.shingle); g.quad(q[1],q[2],r1,r0,.shingle); g.tri(q[2],q[3],r1,.shingle); g.quad(q[3],q[0],r0,r1,.shingle) }
    g.box(c+V(-A,h-0.22,B-0.03),c+V(A,h-0.03,B+0.03),.farWall); g.box(c+V(-A-0.03,h-0.22,-B),c+V(-A+0.03,h-0.03,B),.farWall); g.box(c+V(A-0.03,h-0.22,-B),c+V(A+0.03,h-0.03,B),.farWall)
    // the two beside: a garage door, windows, one of them lit
    if own { let s: Float = n.x < 0 ? 1 : -1; let zf = c.z+b; let gx = c.x-s*a*0.42; g.box(V(gx-2.2,0,zf),V(gx+2.2,2.15,zf+0.04),.garage); let ww: [(Float,Float,Float,Bool)] = [(c.x+s*a*0.55,4.0,1.3,true),(c.x-s*a*0.35,4.0,1.5,false),(c.x+s*a*0.45,1.1,1.5,false)]
      for (x,y,w,lit) in ww { g.window(V(x-w/2,y,zf),rt,fr,w:w,h:1.25,cols:2,rows:2,L:warm*0.95,style:0.1,trim:0.1,lit:lit) }
      g.quad(V(gx-2.5,0.028,walk0),V(gx+2.5,0.028,walk0),V(gx+2.5,0.028,zf),V(gx-2.5,0.028,zf),.concrete,uv0:[gx,0]) }
    else if i % 2 == 0 && n.z < -10 { let zf = c.z+b+0.03; for k: Float in [-0.2] { let m = V(c.x+k*n.w,4.5,zf); g.quad(m-rt*0.62-up*0.6,m+rt*0.62-up*0.6,m+rt*0.62+up*0.6,m-rt*0.62+up*0.6,.farGlass) } } }
  // ---- grass
  var q = RNG(5)
  func blade(_ x: Float,_ z: Float,_ h: Float) { let y = lawnH(x,z); let a = q.r(0,2 * .pi); let b = V(cos(a),0,sin(a))*q.r(0.004,0.008)*(h > 0.1 ? 2.2 : 1); let l = V(q.r(-0.5,0.5),0,q.r(-0.5,0.5))*h; let p = V(x,y,z), m = p+l*0.35+up*h*0.62, t = p+l+up*h; let s = q.f(); g.tri(p-b,p+b,m,.grass,seed:s); g.tri(m-b*0.7,m+b*0.7,t,.grass,seed:s) }
  for _ in 0..<520000 { let d = 18+34*pow(q.f(),1.4); let p = cam.at(q.r(-10,380),d); let (x,z) = (p.x,p.z); if z > walk0-0.02 || (x > dr0-0.02 && x < dr1+0.02 && z > gz) || (x > wx0-0.02 && x < wx1 && z < out+1.42 && z > 0) || (abs(x) < W+0.1 && z < out+0.95) || inside(x,z) { continue }
    if spec.around.contains(where: { n in let s: Float = n.x < 0 ? 1 : -1; let gx = n.x-s*n.w/2*0.42; return abs(n.x) < 22 && n.z > -8 && abs(x-gx) < 2.5 && z > n.z+zs+n.d/2 }) { continue }; blade(x,z,(d > 36 ? 1.9 : 1)*q.r(0.035,0.085)*(z > walk0-0.2 || abs(x-dr0) < 0.12 ? 1.2 : 1)) }
  // ---- a plain bed along the porch
  var sd: UInt64 = 100; func bush(_ x: Float,_ z: Float,_ r: Float,_ h: Float) { sd += 1; g.shrub(V(x,h*0.86,z),V(r,h,r),seed:sd,n:Int(4200*r*2),size:0.045) }
  let bedEnd = right ? wx0-0.35 : e1-0.2, bedStart = right ? e0+0.2 : wx1+0.35; var bx = bedStart+0.3; var k = 0; while bx < bedEnd { bush(bx,out+0.62,[0.36,0.30,0.40][k%3],[0.30,0.24,0.36][k%3]); bx += [0.95,0.8,1.05][k%3]; k += 1 }
  for x in [b0-0.0+0.35,b1-0.35] { bush(x,out+0.45,0.24,0.26) }
  // side yard fences between the houses
  for s: Float in [-1,1] { var x = s*(W+0.1); let end = s*(W+3.4); while (end-x)*s > 0 { g.box(V(min(x,x+s*0.137),0.05,-2.6),V(max(x,x+s*0.137),1.78,-2.58),.wood); x += s*0.145 }; g.box(V(min(s*W,end),1.78,-2.64),V(max(s*W,end),1.83,-2.52),.wood) }
  // ---- mailbox and lantern: the app's own signals
  var my: Float = 300; while cam.ground(33,my,0).z > walk0-0.45 { my -= 0.25 }; let mb = cam.ground(33,my,0); g.box(V(mb.x-0.055,0,mb.z-0.055),V(mb.x+0.055,1.06,mb.z+0.055),.wood); g.beam(V(mb.x,0.72,mb.z),V(mb.x,0.98,mb.z+0.28),0.06,0.06,.wood)
  do { let c = V(mb.x,1.10,mb.z+0.02); let ax = simd_normalize(V(-0.35,0,1)); let sr = simd_normalize(simd_cross(up,ax)); let hw: Float = 0.16, hl: Float = 0.36, hh: Float = 0.15; g.obox(c-up*0.02,sr,up,ax,V(0.17,0.02,0.36),.wood)
    var ring: [(V,V)] = [(sr*hw,sr)]; for i in 0...12 { let t = Float(i)/12 * .pi; let n = sr*cos(t)+up*sin(t); ring.append((up*hh+n*hw,n)) }; ring.append((-sr*hw,-sr))
    for i in 0..<ring.count-1 { let a = c+ring[i].0, b = c+ring[i+1].0; let n0 = ring[i].1, n1 = ring[i+1].1; let e = ax*hl; g.tri(a+e,a-e,b-e,.mailbox,(n0,n0,n1)); g.tri(a+e,b-e,b+e,.mailbox,(n0,n1,n1)); let m = c+up*0.1; for s: Float in [1,-1] { let ee = e*s; if s > 0 { g.tri(m+ee,a+ee,b+ee,.mailbox) } else { g.tri(m+ee,b+ee,a+ee,.mailbox) } } }
    g.obox(c+up*0.24+ax*(hl+0.012),sr,up,ax,V(0.03,0.012,0.012),.gutter); g.obox(c+up*0.10-sr*(hw+0.012)+ax*0.02,ax,up,sr,V(0.13,0.013,0.005),.flag); g.obox(c+up*0.10-sr*(hw+0.012)+ax*0.13,ax,up,sr,V(0.035,0.035,0.005),.flag) }
  let ln = cam.ground(88,262,0); do { let t: Float = 2.25; g.cyl(V(ln.x,0,ln.z),V(ln.x,0.35,ln.z),0.08,0.055,.darkMetal,seg:12); g.cyl(V(ln.x,0.35,ln.z),V(ln.x,t-0.22,ln.z),0.038,0.032,.darkMetal,seg:10); let p = V(ln.x,t,ln.z); g.ballLight(p,0.095,amber*560,group:3)
    let k: Float = 0.13; for sx: Float in [-1,1] { for sz: Float in [-1,1] { g.beam(p+V(sx*k*0.72,-0.2,sz*k*0.72),p+V(sx*k,0.18,sz*k),0.016,0.016,.darkMetal) } }; for q in 0..<4 { let an = Float(q)*Float.pi/2; let a = V(cos(an),0,sin(an)), b = V(-sin(an),0,cos(an)); g.beam(p+(a-b)*0.095+V(0,-0.2,0),p+(a+b)*0.095+V(0,-0.2,0),0.016,0.016,.darkMetal) }
    let apex = p+V(0,0.42,0); let c4 = [V(-1,0,1),V(1,0,1),V(1,0,-1),V(-1,0,-1)].map { p+V(0,0.18,0)+$0*(k+0.05) }; for i in 0..<4 { g.tri(c4[i],c4[(i+1)%4],apex,.darkMetal) }; g.sphere(apex,V(0.03,0.04,0.03),.darkMetal,seg:8) }
  // ---- a tree line well behind the houses, low on the hill
  func hillH(_ sx: Float,_ d: Float) -> Float { let t = min(1,max(0,(d-85)/75)); return t*t*(3-2*t)*(8.0+4.0*noise(sx*0.018+3,1.5)+2*noise(sx*0.05,7)) }
  let ds: [Float] = [80,90,100,112,125,140,160,190,240]; for i in 0..<ds.count-1 { var sx: Float = -40; while sx < 420 { func p(_ a: Float,_ d: Float) -> V { var v = cam.at(a,d); v.y = hillH(a,d)-0.2; return v }; g.quad(p(sx,ds[i]),p(sx+10,ds[i]),p(sx+10,ds[i+1]),p(sx,ds[i+1]),.hill); sx += 10 } }
  var h = RNG(31); for i in 0..<250 { let sx = h.r(-30,400), d = h.r(94,165); var p = cam.at(sx,d); p.y = hillH(sx,d)-0.3; g.fir(p,H:h.r(8,16),R:h.r(2.0,3.4),seed:UInt64(500+i),density:0.42) }
  let tot = g.lights.reduce(Float(0)) { $0 + pick($1) }; for i in g.lights.indices { g.lights[i].L.w = pick(g.lights[i])/tot }
  print("note",cam.project(noteAt),"left",cam.project(V(-W-0.42,E,0)),"right",cam.project(V(W+0.42,3.0,out)),"ridge",cam.project(V(0,E+D/2*pitch,-D/2)),"base",cam.project(V(0,0,out)))
  return g }
var noteAt = V(0,0,0)
func pick(_ l: Light) -> Float { let s = l.L.x+l.L.y+l.L.z; return l.p.w < 0.5 ? s*l.u.w * .pi : s*4 * .pi * .pi*l.n.w*l.n.w }
