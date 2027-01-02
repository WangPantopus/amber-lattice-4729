import Foundation
import simd
// Any building from a parts list (homes/ten/FORMAT.md). Nothing here knows about one particular house.
struct Cam { var eye: V; var f: V; var r: V; var F: Float; var cx: Float; var cy: Float
  func project(_ p: V) -> SIMD3<Float> { let d = p-eye; let z = simd_dot(d,f); return SIMD3(cx+simd_dot(d,r)/z*F, cy-d.y/z*F, z) }
  func at(_ x: Float,_ dist: Float) -> V { let p = eye + (f + r*((x-cx)/F))*dist; return V(p.x,0,p.z) } }
struct Spec: Decodable {
  struct Mat: Decodable { var kind: String; var color: String }
  struct Base: Decodable { var to: Float; var mat: String }
  struct Roof: Decodable { var type: String; var pitch: Float?; var over: Float?; var mat: String?; var trim: String?; var fill: String?; var parapet: Float? }
  struct Block: Decodable { var x, z, y: [Float]; var mat: String; var base: Base?; var roof: Roof? }
  struct Rep: Decodable { var n: Int?; var dx: Float?; var rows: Int?; var dy: Float? }
  struct Window: Decodable { var x, y: [Float]; var z: Float?; var side: String?; var along: [Float]?; var sashes: Int?; var grid: [Int]?; var trim: String?; var shutters: String?; var arch: Bool?; var lit: Float?; var `repeat`: Rep? }
  struct Door: Decodable { var x, y: [Float]; var z: Float; var mat: String; var trim: String?; var glass: Float? }
  struct Box: Decodable { var x, y, z: [Float]; var mat: String }
  struct Post: Decodable { var x, z: Float; var y: [Float]; var w: Float; var round: Bool?; var mat: String }
  struct Rail: Decodable { var from, to: [Float]; var y: Float; var h: Float?; var mat: String }
  struct Step: Decodable { var x, z: [Float]; var top: Float; var mat: String }
  struct Lamp: Decodable { var x, y, z: Float }
  struct Plant: Decodable { var kind: String; var x, z, h, w: Float }
  struct Ground: Decodable { var drive, walk: [Float]?; var street: Float?; var cover: String? }
  var materials: [String:Mat]; var blocks: [Block]; var windows: [Window]?; var doors: [Door]?; var garages: [Door]?; var boxes: [Box]?; var posts: [Post]?; var rails: [Rail]?; var steps: [Step]?; var lamps: [Lamp]?; var plants: [Plant]?; var ground: Ground; var view: String? }
let spec: Spec = { do { return try JSONDecoder().decode(Spec.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[5]))) } catch { print("SPEC ERROR",error); exit(2) } }()
let env = ProcessInfo.processInfo.environment
func num(_ k: String,_ d: Float) -> Float { env[k].flatMap(Float.init) ?? d }
let kinds = ["siding","boards","shake","stucco","brick","stone","concrete","wood","paint","metal","shingle","tile","seam","flat","glass"]
let names = spec.materials.keys.sorted()
func lin(_ s: String) -> V { let v = UInt32(s.replacingOccurrences(of:"#",with:""),radix:16) ?? 0x888888; func c(_ k: UInt32) -> Float { let x = Float((v>>k)&255)/255; return x <= 0.04045 ? x/12.92 : pow((x+0.055)/1.055,2.4) }; return V(c(16),c(8),c(0)) }
var palette: [SIMD4<Float>] = names.map { let m = spec.materials[$0]!; return SIMD4(simd_min(lin(m.color),V(0.80,0.80,0.80)),Float(kinds.firstIndex(of:m.kind) ?? 8)) } + [SIMD4(0.62,0.61,0.57,8)] // the last one stands in for a missing name
func mid(_ n: String?) -> UInt32 { UInt32(n.flatMap { names.firstIndex(of:$0) } ?? names.count) }
// the picture's frame: the whole building fits right of and below the reading
let bx0 = spec.blocks.map { $0.x.min()! }.min()!, bx1 = spec.blocks.map { $0.x.max()! }.max()!, bzf = spec.blocks.map { $0.z.max()! }.max()!
let roofTop: Float = spec.blocks.map { b in let h = b.y.max()!, r = b.roof; let w = b.x.max()!-b.x.min()!, d = b.z.max()!-b.z.min()!, p = r?.pitch ?? 0.4; switch r?.type ?? "none" { case "gable_front": return h+w/2*p; case "gable_side": return h+d/2*p; case "hip": return h+min(w,d)/2*p; case "shed": return h+d*p; default: return h+(r?.parapet ?? 0) } }.max()!
let street: Float = max(spec.ground.street ?? 9, bzf+3.5)
let cam: Cam = { let a = (spec.view == "left" ? 1 : -1)*(bx1-bx0 > 18 ? 33 : 20) * Float.pi/180; let f = V(sin(a),0,-cos(a)), r = V(cos(a),0,sin(a)); let wide = max(bx1-bx0,roofTop*1.25,9); var d = wide*1.75+6; let eyeH: Float = 1.75+0.10*max(0,roofTop-6); var c = Cam(eye:V((bx0+bx1)/2,eyeH,0)-f*d,f:f,r:r,F:420,cx:236,cy:236)
  var pts: [V] = []; for b in spec.blocks { let h = b.y.max()!, w = b.x.max()!-b.x.min()!, q = b.z.max()!-b.z.min()!, p = b.roof?.pitch ?? 0.4; let rise: Float = { switch b.roof?.type ?? "none" { case "gable_front": return w/2*p; case "gable_side": return q/2*p; case "hip": return min(w,q)/2*p; case "shed": return q*p; default: return b.roof?.parapet ?? 0 } }(); for x in b.x { for z in [b.z.max()!,max(b.z.min()!,b.z.max()!-14)] { pts.append(V(x,0,z)); pts.append(V(x,h,z)) } }; let zc = (b.z.max()!+b.z.min()!)/2; for x in (b.roof?.type == "gable_side" ? b.x : [(b.x[0]+b.x[1])/2]) { pts.append(V(x,h+rise,b.roof?.type == "gable_front" ? b.z.max()! : zc)) } }
  let q = pts.map { c.project($0) }; let lx = q.map { $0.x }.min()!, hx = q.map { $0.x }.max()!, ly = q.map { $0.y }.min()!, hy = q.map { $0.y }.max()!; let wideRoom: Float = (hy-ly)/(hx-lx) > 0.62 ? 224 : 268; let k = min(wideRoom/(hx-lx),186/(hy-ly)); c.F *= k; c.cx = 348-(hx-236)*k; if k*(hx-lx) < wideRoom-20 { c.cx -= (wideRoom-k*(hx-lx))/2 }; c.cy = 285-(hy-236)*k
  return c }()
var eaveA = V(0,0,0), eaveB = V(0,0,0), dripFound = false

func buildScene() -> Geo {
  let g = Geo(); let up = V(0,1,0), rt = V(1,0,0); let night = num("NIGHT",0); let lampsOn = num("LAMPS",night) > 0
  func box(_ x0: Float,_ x1: Float,_ y0: Float,_ y1: Float,_ z0: Float,_ z1: Float,_ m: UInt32) { g.box(V(min(x0,x1),min(y0,y1),min(z0,z1)),V(max(x0,x1),max(y0,y1),max(z0,z1)),.gen,aux:m) }
  func wall(_ a: V,_ b: V,_ y0: Float,_ y1: Float,_ m: UInt32) { if y1 > y0 { g.quad(V(a.x,y0,a.z),V(b.x,y0,b.z),V(b.x,y1,b.z),V(a.x,y1,a.z),.gen,aux:m,uv0:[a.x+a.z,y0]) } }
  let th: Float = 0.14
  func slope(_ a: V,_ b: V,_ c: V,_ d: V,_ m: UInt32,_ trim: UInt32) { let dn = V(0,-th,0); g.quad(a,b,c,d,.gen,aux:m); g.quad(d+dn,c+dn,b+dn,a+dn,.gen,aux:trim); g.quad(a+dn,b+dn,b,a,.gen,aux:trim) }
  for b in spec.blocks { let x0 = b.x.min()!, x1 = b.x.max()!, zf = b.z.max()!, zb = b.z.min()!, y0 = b.y.min()!, y1 = b.y.max()!; let m = mid(b.mat); let yb = b.base?.to ?? y0; let inset: Float = 0
    for (p,q) in [(V(x0,0,zf),V(x1,0,zf)),(V(x1,0,zf),V(x1,0,zb)),(V(x1,0,zb),V(x0,0,zb)),(V(x0,0,zb),V(x0,0,zf))] { wall(p,q,max(y0,yb)-inset,y1,m); if let s = b.base { wall(p,q,y0,s.to,mid(s.mat)) } }
    if y0 > 0.4 { g.quad(V(x0,y0,zb),V(x1,y0,zb),V(x1,y0,zf),V(x0,y0,zf),.gen,aux:m) }
    guard let r = b.roof, r.type != "none" else { g.quad(V(x0,y1,zf),V(x1,y1,zf),V(x1,y1,zb),V(x0,y1,zb),.gen,aux:m); continue }
    let R = mid(r.mat), T = mid(r.trim ?? b.mat), o = min(max(r.over ?? 0.35,0),1.6), p = r.pitch ?? 0.42, fill = mid(r.fill ?? b.mat), xc = (x0+x1)/2, zc = (zf+zb)/2
    func rake(_ a: V,_ b: V) { g.beam(a,b,0.06,0.20,.gen); let n = g.tris.count; for i in n-12..<n { g.tris[i].info.y = T } }
    switch r.type {
    case "gable_front": let h = (x1-x0)/2, ry = y1+h*p, e = h+o, ye = ry-e*p, a = zf+o, c = zb-o
      for s: Float in [-1,1] { let A = V(xc,ry+th,a), B = V(xc,ry+th,c), C = V(xc+s*e,ye+th,c), D = V(xc+s*e,ye+th,a); if s > 0 { slope(D,C,B,A,R,T) } else { slope(C,D,A,B,R,T) }; rake(V(xc,ry+0.03,a),V(xc+s*e,ye+0.03,a)) }
      g.tri(V(x0,y1,zf),V(x1,y1,zf),V(xc,ry,zf),.gen,uv:([x0,y1],[x1,y1],[xc,ry]),aux:fill); g.tri(V(x1,y1,zb),V(x0,y1,zb),V(xc,ry,zb),.gen,uv:([x0,y1],[x1,y1],[xc,ry]),aux:fill)
    case "gable_side": let h = (zf-zb)/2, ry = y1+h*p, e = h+o, ye = ry-e*p, a = x0-o, c = x1+o
      slope(V(a,ye+th,zc+e),V(c,ye+th,zc+e),V(c,ry+th,zc),V(a,ry+th,zc),R,T); slope(V(c,ye+th,zc-e),V(a,ye+th,zc-e),V(a,ry+th,zc),V(c,ry+th,zc),R,T)
      for x in [a,c] { for s: Float in [-1,1] { rake(V(x,ry+0.03,zc),V(x,ye+0.03,zc+s*e)) } }; box(a,c,ye-0.04,ye+th,zc+e-0.02,zc+e+0.09,T)
      g.tri(V(x1,y1,zf),V(x1,y1,zb),V(x1,ry,zc),.gen,uv:([zf,y1],[zb,y1],[zc,ry]),aux:fill); g.tri(V(x0,y1,zb),V(x0,y1,zf),V(x0,ry,zc),.gen,uv:([zb,y1],[zf,y1],[zc,ry]),aux:fill)
      if !dripFound || a < eaveA.x { eaveA = V(a,ye-0.05,zc+e+0.09); eaveB = V(c,ye-0.05,zc+e+0.09); dripFound = true }
    case "hip": let X0 = x0-o, X1 = x1+o, Z0 = zf+o, Z1 = zb-o, ye = y1-0.02, W = X1-X0, D = Z0-Z1, h = min(W,D)/2, ry = ye+h*p+th; let c0 = V(X0,ye+th,Z0), c1 = V(X1,ye+th,Z0), c2 = V(X1,ye+th,Z1), c3 = V(X0,ye+th,Z1); let r0 = W > D ? V(X0+h,ry,zc) : V(xc,ry,Z0-h), r1 = W > D ? V(X1-h,ry,zc) : V(xc,ry,Z1+h)
      let sl = h*sqrt(1+p*p); if W > D { g.quad(c0,c1,r1,r0,.gen,aux:R); g.quad(c2,c3,r0,r1,.gen,aux:R); g.tri(c1,c2,r1,.gen,uv:([0,0],[D,0],[D/2,sl]),aux:R); g.tri(c3,c0,r0,.gen,uv:([0,0],[D,0],[D/2,sl]),aux:R) } else { g.tri(c0,c1,r0,.gen,uv:([0,0],[W,0],[W/2,sl]),aux:R); g.quad(c1,c2,r1,r0,.gen,aux:R); g.tri(c2,c3,r1,.gen,uv:([0,0],[W,0],[W/2,sl]),aux:R); g.quad(c3,c0,r0,r1,.gen,aux:R) }
      g.quad(V(X0,ye,Z1),V(X1,ye,Z1),V(X1,ye,Z0),V(X0,ye,Z0),.gen,aux:T); box(X0,X1,ye-0.05,ye+th,Z0-0.03,Z0+0.08,T); box(X1-0.03,X1+0.08,ye-0.05,ye+th,Z1,Z0+0.08,T); box(X0-0.08,X0+0.03,ye-0.05,ye+th,Z1,Z0+0.08,T); if !dripFound { eaveA = V(X0,ye-0.05,Z0+0.08); eaveB = V(X1,ye-0.05,Z0+0.08); dripFound = true }
    case "shed": let ys = y1+(zf-zb)*p; slope(V(x0-o,y1-o*p+th,zf+o),V(x1+o,y1-o*p+th,zf+o),V(x1+o,ys+th,zb),V(x0-o,ys+th,zb),R,T); g.tri(V(x1,y1,zf),V(x1,y1,zb),V(x1,ys,zb),.gen,aux:m); g.tri(V(x0,y1,zb),V(x0,y1,zf),V(x0,ys,zb),.gen,aux:m); box(x0-o,x1+o,y1-o*p-0.05,y1-o*p+th,zf+o-0.02,zf+o+0.09,T); for x in [x0-o,x1+o] { rake(V(x,ys+0.03,zb),V(x,y1-o*p+0.03,zf+o)) }; if !dripFound { eaveA = V(x0-o,y1-o*p-0.05,zf+o+0.09); eaveB = V(x1+o,y1-o*p-0.05,zf+o+0.09); dripFound = true }
    default: let pp = r.parapet ?? 0.0; g.quad(V(x0-o,y1+0.12,zf+o),V(x1+o,y1+0.12,zf+o),V(x1+o,y1+0.12,zb-o),V(x0-o,y1+0.12,zb-o),.gen,aux:R); box(x0-o,x1+o,y1-0.10,y1+0.115,zb-o,zf+o,T)
      if pp > 0.05 { for (a,c,d,e) in [(x0,x1,zf-0.2,zf),(x0,x1,zb,zb+0.2),(x0,x0+0.2,zb,zf),(x1-0.2,x1,zb,zf)] { box(a,c,y1,y1+pp,d,e,m); box(a-0.04,c+0.04,y1+pp,y1+pp+0.08,d-0.04,e+0.04,T) } } } }
  for b in spec.boxes ?? [] { box(b.x[0],b.x[1],b.y[0],b.y[1],b.z[0],b.z[1],mid(b.mat)) }
  for p in spec.posts ?? [] { let m = mid(p.mat); if p.round ?? false { let n = g.tris.count; g.cyl(V(p.x,p.y[0],p.z),V(p.x,p.y[1],p.z),p.w/2,p.w/2*0.9,.gen,seg:16); for i in n..<g.tris.count { g.tris[i].info.y = m } } else { box(p.x-p.w/2,p.x+p.w/2,p.y[0],p.y[1],p.z-p.w/2,p.z+p.w/2,m) } }
  for r in spec.rails ?? [] { let m = mid(r.mat), h = r.h ?? 0.9, a = V(r.from[0],r.y,r.from[1]), b = V(r.to[0],r.y,r.to[1]), L = simd_length(b-a); if L < 0.1 { continue }; let n0 = g.tris.count; g.beam(a+up*h,b+up*h,0.07,0.06,.gen); g.beam(a+up*0.1,b+up*0.1,0.05,0.05,.gen); let n = max(2,Int(L/0.13)); for i in 0...n { let q = a+(b-a)*Float(i)/Float(n); g.box(q-V(0.014,0,0.014),q+V(0.014,h,0.014),.gen) }; for i in n0..<g.tris.count { g.tris[i].info.y = m } }
  for s in spec.steps ?? [] { let n = max(1,Int((s.top/0.18).rounded())); let zf = max(s.z[0],s.z[1]), zb = min(s.z[0],s.z[1]); for i in 0..<n { let t = Float(i)/Float(n); box(s.x[0],s.x[1],-0.05,s.top*Float(i+1)/Float(n),zf-(zf-zb)*t,zb,mid(s.mat)) } }
  // ---- openings, each in its wall's own frame: o = lower left seen from outside, r = right, n = out
  var windowNo = 0
  func opening(_ o: V,_ r: V,_ n: V,_ w: Float,_ h: Float,_ sashes: Int,_ grid: [Int],_ trim: String?,_ arch: Bool,_ lit: Float) { func B(_ a: Float,_ b: Float,_ c: Float,_ d: Float,_ out: Float,_ m: UInt32) { g.obox(o+r*(a+b)/2+up*(c+d)/2+n*(out/2),r,up,n,V(abs(b-a)/2,abs(d-c)/2,out/2),.gen,aux:m) }
    windowNo += 1; let t: Float = trim == nil ? 0 : 0.10; let T = mid(trim), F = trim == nil ? UInt32(names.count) : T; let a = lit*num("WINDOWS",night > 0 ? 1 : 0.0); let idx = UInt32(g.lights.count); let on = a > 0.03
    let hues = [V(1.0,0.62,0.30),V(1.0,0.54,0.20),V(1.0,0.72,0.44)]; let style = Float([7,12,3,0,12,8,11][windowNo%7])+0.1
    if on { g.rectLight(o+n*0.014,r*w,up*h,hues[windowNo%3]*a*2.6,group:1) }
    let k = max(1,sashes); let sw = w/Float(k)
    if arch { let seg = 12, rise = w/2; let hb = h-rise; func P(_ i: Int) -> V { let q = Float(i)/Float(seg)*Float.pi; return o+r*(w/2-cos(q)*w/2)+up*(hb+sin(q)*rise)+n*0.01 }; g.quad(o+n*0.01,o+r*w+n*0.01,o+r*w+up*hb+n*0.01,o+up*hb+n*0.01,on ? .glass : .glassDark,aux:idx,seed:style); for i in 0..<seg { g.tri(o+r*w/2+up*hb+n*0.01,P(i+1),P(i),on ? .glass : .glassDark,aux:idx,seed:style); let n0 = g.tris.count; g.beam(P(i),P(i+1),0.10,0.09,.gen,up:n); for j in n0..<g.tris.count { g.tris[j].info.y = F } } }
    else { g.quad(o+n*0.01,o+r*w+n*0.01,o+r*w+up*h+n*0.01,o+up*h+n*0.01,on ? .glass : .glassDark,aux:idx,seed:style) }
    let top = arch ? h-w/2 : h
    if t > 0 { B(-t,0,-t,top+(arch ? 0 : t),0.05,T); B(w,w+t,-t,top+(arch ? 0 : t),0.05,T); if !arch { B(0,w,h,h+t,0.055,T) }; B(-t-0.03,w+t+0.03,-t,0,0.09,T) }
    for i in 0..<k { let x = Float(i)*sw, f: Float = min(0.05,sw*0.08); B(x,x+f,0,top,0.035,F); B(x+sw-f,x+sw,0,top,0.035,F); B(x,x+sw,0,f,0.035,F); B(x,x+sw,top-f,top,0.035,F); let gc = max(1,grid.first ?? 1), gr = max(1,grid.count > 1 ? grid[1] : 1); if gc > 1 && gc < 12 { for j in 1..<gc { let q = x+sw*Float(j)/Float(gc); B(q-0.012,q+0.012,0,top,0.024,F) } }; if gr > 1 && gr < 12 { for j in 1..<gr { let q = top*Float(j)/Float(gr), z: Float = gr % 2 == 0 && j*2 == gr ? 0.022 : 0.012; B(x,x+sw,q-z,q+z,0.028,F) } } } }
  for w in spec.windows ?? [] { let rep = w.repeat; for iy in 0..<max(1,rep?.rows ?? 1) { for ix in 0..<max(1,rep?.n ?? 1) { let dx = Float(ix)*(rep?.dx ?? 0), dy = Float(iy)*(rep?.dy ?? 0); let y0 = min(w.y[0],w.y[1])+dy, y1 = max(w.y[0],w.y[1])+dy; let lit = max(w.lit ?? 0.5,num("MINLIT",0) > 0 && (w.grid?.last ?? 1) > 1 && hash2(Int(w.x[0]*10)+ix*31,Int(w.y[0]*10)+iy*17) > 0.62 ? 0.75 : 0)*((rep == nil || hash2(ix*7+3,iy*13+windowNo) > 0.42) ? 1 : 0)
      let side = w.side ?? "front"; if side != "front", let al = w.along { let x = w.x[0], a = min(al[0],al[1])-dx, b = max(al[0],al[1])-dx; if side == "right" { opening(V(x,y0,b),V(0,0,-1),V(1,0,0),b-a,y1-y0,w.sashes ?? 1,w.grid ?? [1,2],w.trim,w.arch ?? false,lit) } else { opening(V(x,y0,a),V(0,0,1),V(-1,0,0),b-a,y1-y0,w.sashes ?? 1,w.grid ?? [1,2],w.trim,w.arch ?? false,lit) } }
      else { let x0 = min(w.x[0],w.x[1])+dx, x1 = max(w.x[0],w.x[1])+dx, z = w.z ?? 0; opening(V(x0,y0,z),rt,V(0,0,1),x1-x0,y1-y0,w.sashes ?? 1,w.grid ?? [1,2],w.trim,w.arch ?? false,lit)
        if let s = w.shutters { let sw = min(0.45,(x1-x0)*0.5); for a in [x0-0.12-sw,x1+0.12] { box(a,a+sw,y0,y1,z,z+0.04,mid(s)); for q in 0..<max(3,Int((y1-y0)/0.09)) { let y = y0+0.05+Float(q)*0.09; if y < y1-0.05 { box(a+0.05,a+sw-0.05,y,y+0.05,z+0.04,z+0.052,mid(s)) } } } } } } } }
  for d in spec.doors ?? [] { let (x0,x1,y0,y1,z) = (min(d.x[0],d.x[1]),max(d.x[0],d.x[1]),d.y[0],d.y[1],d.z), m = mid(d.mat), T = mid(d.trim); box(x0,x1,y0,y1,z,z+0.03,m); box(x0-0.1,x0,y0,y1+0.1,z,z+0.06,T); box(x1,x1+0.1,y0,y1+0.1,z,z+0.06,T); box(x0,x1,y1,y1+0.1,z,z+0.065,T); let gl = d.glass ?? 0, w = x1-x0, n = w > 1.35 ? 2 : 1
    for i in 0..<n { let a = x0+w*Float(i)/Float(n)+0.12, b = x0+w*Float(i+1)/Float(n)-0.12, h = y1-y0; if gl > 0.05 { opening(V(a,y0+0.12+(1-gl)*(h-0.3),z+0.031),rt,V(0,0,1),b-a,gl*(h-0.3),1,[1,1],nil,false,0.7) } else { for (q0,q1) in [(Float(0.08),Float(0.42)),(0.50,0.93)] { box(a,b,y0+h*q0,y0+h*q1,z+0.03,z+0.045,m) } }; box(b+0.02,b+0.06,y0+0.95,y0+1.15,z+0.03,z+0.09,UInt32(names.count)) } }
  for d in spec.garages ?? [] { let (x0,x1,y1,z) = (min(d.x[0],d.x[1]),max(d.x[0],d.x[1]),d.y.max()!,d.z), m = mid(d.mat), T = mid(d.trim); box(x0,x1,0,y1,z,z+0.012,m); let cols = max(2,Int((x1-x0)/0.61)); for i in 0..<4 { let a = y1*Float(i)/4; box(x0,x1,a-0.008,a+0.004,z,z+0.014,UInt32(names.count)); for j in 0..<cols { let w = (x1-x0)/Float(cols), x = x0+w*Float(j); box(x+0.05,x+w-0.05,a+0.08,a+y1/4-0.07,z+0.012,z+0.03,m) } }; box(x0-0.13,x0,0,y1+0.13,z,z+0.05,T); box(x1,x1+0.13,0,y1+0.13,z,z+0.05,T); box(x0,x1,y1,y1+0.13,z,z+0.055,T) }
  for l in (spec.lamps ?? []).prefix(6) { let p = V(l.x,l.y,l.z+0.12); if lampsOn { g.ballLight(p,0.06,V(1.0,0.60,0.27)*130,group:2) } else { g.sphere(p,V(0.06,0.08,0.06),.gen,seg:10,aux:UInt32(names.count)) }; g.box(p+V(-0.09,0.12,-0.12),p+V(0.09,0.15,0.09),.darkMetal); g.box(p+V(-0.04,-0.16,-0.13),p+V(0.04,0.18,-0.10),.darkMetal) }
  // ---- the ground
  let w0 = street-2.0, w1 = street-0.5; let cover = spec.ground.cover ?? "grass"; let lawn: M = cover == "grass" ? .soil : cover == "gravel" ? .gravel : .concrete
  func slab(_ x0: Float,_ x1: Float,_ z0: Float,_ z1: Float,_ y: Float,_ m: M) { g.box(V(x0,-0.2,z0),V(x1,y,z1),m) }
  func H(_ x: Float,_ z: Float) -> Float { (noise(x*0.35+9,z*0.35+4)-0.5)*0.09*min(1,max(0,(w0-z)/1.2))*(cover == "grass" ? 1 : 0.3) }
  let st: Float = 0.6; var z: Float = -60; while z < w0 { var x: Float = -70; while x < 70 { func p(_ a: Float,_ b: Float) -> V { V(a,H(a,b),b) }; let z2 = min(z+st,w0); g.quad(p(x,z2),p(x+st,z2),p(x+st,z),p(x,z),lawn,uv0:[x,z]); x += st }; z += st }
  slab(-90,90,w0,w1,0.03,.concrete); slab(-90,90,w1,street,0.03,.curb); if let d = spec.ground.drive, d.count == 2 { slab(min(d[0],d[1]),max(d[0],d[1]),-3,w0,0.035,.concrete); slab(min(d[0],d[1])-0.3,max(d[0],d[1])+0.3,w1-0.01,street+0.01,0.034,.concrete) }; if let d = spec.ground.walk, d.count == 2 { slab(min(d[0],d[1]),max(d[0],d[1]),-1,w0,0.04,.concrete) }
  g.quad(V(-140,-0.12,70),V(140,-0.12,70),V(140,-0.12,street),V(-140,-0.12,street),.asphalt); g.quad(V(-600,-0.35,-60),V(600,-0.35,-60),V(600,-0.35,-900),V(-600,-0.35,-900),.hill)
  // ---- grass
  if cover == "grass" && num("SNOW",0) < 0.5 { var q = RNG(5); let near = max(4,simd_dot(V(0,0,w0)-cam.eye,cam.f)-3); func blocked(_ x: Float,_ z: Float) -> Bool { if let d = spec.ground.drive, d.count == 2, x > min(d[0],d[1])-0.02 && x < max(d[0],d[1])+0.02 && z > -3 { return true }; if let d = spec.ground.walk, d.count == 2, x > min(d[0],d[1])-0.02 && x < max(d[0],d[1])+0.02 && z > -1 { return true }; for b in spec.blocks where b.y.min()! < 0.6 && x > b.x.min()!-0.05 && x < b.x.max()!+0.05 && z > b.z.min()! && z < b.z.max()!+0.05 { return true }; for b in spec.boxes ?? [] where min(b.y[0],b.y[1]) < 0.3 && x > min(b.x[0],b.x[1]) && x < max(b.x[0],b.x[1]) && z > min(b.z[0],b.z[1]) && z < max(b.z[0],b.z[1]) { return true }; return false }
    for _ in 0..<520000 { let d = near+36*pow(q.f(),1.4); let p = cam.at(q.r(-10,380),d); let (x,z) = (p.x,p.z); if z > w0-0.02 || blocked(x,z) { continue }; let h = (d > near+18 ? 1.9 : 1)*q.r(0.035,0.085); let y = H(x,z), a = q.r(0,6.283); let b = V(cos(a),0,sin(a))*q.r(0.004,0.008)*(h > 0.1 ? 2.2 : 1), l = V(q.r(-0.5,0.5),0,q.r(-0.5,0.5))*h, P = V(x,y,z), M = P+l*0.35+up*h*0.62, t = P+l+up*h, s = q.f(); g.tri(P-b,P+b,M,.grass,seed:s); g.tri(M-b*0.7,M+b*0.7,t,.grass,seed:s) } }
  // ---- planting
  func palm(_ b: V,_ h: Float,_ w: Float,_ seed: UInt64) { var q = RNG(seed); var a = b; let lean = V(q.r(-0.06,0.06),0,q.r(-0.04,0.04)); for i in 0..<8 { let t = Float(i+1)/8; let n = b+up*h*t+lean*h*t*t; g.cyl(a,n,0.17-0.05*t,0.17-0.055*t,.bark,seg:10); a = n }; let wind = num("WIND",0)
    for i in 0..<26 { let az = Float(i)*2.4+q.r(-0.2,0.2), el = q.r(-0.25,1.0), L = w/2*q.r(0.9,1.15); var o = V(cos(az),0,sin(az)); o = simd_normalize(o+V(wind*0.8,0,0)); let sd = q.f()*0.9; var p = a; for k in 0..<14 { let t = Float(k)/14; let d = simd_normalize(o*(0.55+t)+up*(el*(1-t*1.6)-t*0.9)); let n = p+d*L/14; let side = simd_normalize(simd_cross(d,up)); let ll = L*0.30*sin(min(1,t*1.25+0.12)*3.0); for s: Float in [-1,1] { for j in 0..<2 { let r = p+(n-p)*Float(j)/2; let e = r+side*s*ll+d*ll*0.55-up*ll*0.45; g.tri(r,r+(n-p)*0.42,e,.leaf,seed:sd) } }; p = n } } }
  func tree(_ b: V,_ h: Float,_ w: Float,_ seed: UInt64,_ leaves: Bool) { if !leaves { g.bare(b,H:h,seed:seed); return }; var q = RNG(seed); let th = h*0.32; g.cyl(b,b+up*h*0.6,h*0.022+0.04,h*0.012+0.02,.bark,seg:9); for i in 0..<9 { let az = Float(i)*2.4, r = i == 0 ? 0 : w*0.27*q.r(0.7,1.2), y = th+(h-th)*(0.28+0.5*q.f()); let c = b+V(cos(az)*r,y,sin(az)*r); g.cyl(b+up*h*0.32,c,0.05,0.02,.bark,seg:5); g.shrub(c,V(w*0.27,(h-th)*0.26,w*0.27),seed:seed+UInt64(i),n:Int(5200*min(2,w/5)),size:0.10,kind:0,loose:0.7) } }
  for (i,p) in (spec.plants ?? []).prefix(20).enumerated() { let b = V(p.x,0,p.z), s = UInt64(300+i*11); let on = cam.project(b).x; if p.h > 2.4 && p.z > bzf && on > 118 && on < 350 { continue } // a tall plant never hides the home
     switch p.kind { case "palm": palm(b,p.h,max(p.w,3),s); case "tree": tree(b,p.h,p.w,s,num("BARE",0) < 0.5); case "bare": tree(b,p.h,p.w,s,false); case "fir": g.fir(b,H:p.h,R:max(p.w/2,0.8),seed:s,density:0.8)
    case "hedge": let n = max(1,Int(p.w/0.6)); for k in 0..<n { g.shrub(V(p.x-p.w/2+(Float(k)+0.5)*p.w/Float(n),p.h*0.5,p.z),V(0.48,p.h*0.56,0.42),seed:s+UInt64(k),n:Int(6000*p.h),size:0.045,kind:1) }
    default: g.shrub(V(p.x,p.h*0.5,p.z),V(p.w/2,p.h*0.54,p.w/2),seed:s,n:Int(9000*min(4,p.w*p.h)+1500),size:0.05,kind:Float(i%2),loose:0.6) } }
  // ---- a soft line of trees far behind; plain houses either side for most homes
  var h = RNG(31); if env["FAR"] == "palms" { for i in 0..<16 { let p = cam.at(h.r(-20,390),h.r(60,95)); palm(p,h.r(8,13),5,UInt64(900+i)) }; for i in 0..<30 { let p = cam.at(h.r(-30,400),h.r(70,100)); g.shrub(p+up*2,V(5,3.2,3),seed:UInt64(1200+i),n:16000,size:0.15,kind:1,loose:0) } }
  else if env["FAR"] == "city" { for i in 0..<26 { let d = h.r(62,150), p = cam.at(h.r(-40,410),d), w = h.r(7,15), t = h.r(9,17)*(d > 100 ? 1.5 : 1); g.obox(p+up*t/2,cam.r,up,cam.f,V(w/2,t/2,6),.farWall,seed:Float(i)); for a in 0..<Int(w/2.4) { for b in 1..<max(2,Int(t/3.2)) { let q = p-cam.f*6.03+cam.r*(-w/2+1.4+Float(a)*2.4)+up*(Float(b)*3.2-0.6); g.quad(q-cam.r*0.5-up*0.8,q+cam.r*0.5-up*0.8,q+cam.r*0.5+up*0.8,q-cam.r*0.5+up*0.8,h.f() < 0.13 ? .farGlass : .glassDark) } } } }
  else if env["FAR"] == "field" { for i in 0..<34 { let p = cam.at(h.r(-30,400),h.r(150,230)); g.shrub(p+up*4,V(7,5.5,5),seed:UInt64(1200+i),n:15000,size:0.24,kind:1,loose:0) } }
  else { for i in 0..<170 { var p = cam.at(h.r(-30,400),h.r(75,150)); p.y = -0.3; if env["FAR"] != "firs" || i % 5 == 0 { g.shrub(p+up*4,V(4.5,h.r(4,7),4),seed:UInt64(1200+i),n:num("BARE",0) > 0.5 ? 2500 : 13000,size:0.17,kind:1,loose:0) } else { g.fir(p,H:h.r(7,14),R:h.r(1.8,3.0),seed:UInt64(500+i),density:0.42) } } }
  let tot = max(1e-6,g.lights.reduce(Float(0)) { $0 + pick($1) }); for i in g.lights.indices { g.lights[i].L.w = pick(g.lights[i])/tot }
  if g.lights.isEmpty { var l = Light(); l.p = SIMD4(0,-50,0,1); l.n.w = 0.01; l.v.w = 1; l.L.w = 1; g.lights.append(l) }
  return g }
func pick(_ l: Light) -> Float { let s = l.L.x+l.L.y+l.L.z; return l.p.w < 0.5 ? s*l.u.w * .pi : s*4 * .pi * .pi*l.n.w*l.n.w }
