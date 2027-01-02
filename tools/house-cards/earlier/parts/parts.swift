import Foundation
import simd
// The house builder, second version: any house as a list of parts (blocks, gables, a hip roof, a skirt roof, an arched porch,
// windows, stone, lamps), in metres. The list can come from records, from reading a photo, or from both.
// x runs along the front (0 = the left end of the garage), y up, z toward the street.
struct Cam { var eye: V; var f: V; var r: V; var up = V(0,1,0); var F: Float; var cx: Float; var cy: Float
  init(pivot: V, angle: Float, dist: Float, height: Float, F: Float, cx: Float, cy: Float) { let a = angle * .pi/180; f = V(sin(a),0,-cos(a)); r = V(cos(a),0,sin(a)); eye = V(pivot.x,height,pivot.z) - f*dist; self.F=F; self.cx=cx; self.cy=cy }
  init(eye: V, yaw: Float, pitch: Float, roll: Float, F: Float, cx: Float, cy: Float) { self.eye = eye; f = V(sin(yaw)*cos(pitch),sin(pitch),-cos(yaw)*cos(pitch)); let r0 = V(cos(yaw),0,sin(yaw)), u0 = simd_cross(r0,f); r = r0*cos(roll)+u0*sin(roll); up = u0*cos(roll)-r0*sin(roll); self.F = F; self.cx = cx; self.cy = cy }
  func project(_ p: V) -> SIMD3<Float> { let d = p-eye; let z = simd_dot(d,f); return SIMD3(cx+simd_dot(d,r)/z*F, cy-simd_dot(d,up)/z*F, z) }
  func ground(_ x: Float,_ y: Float,_ h: Float = 0) -> V { let d = f + r*((x-cx)/F) + up*((cy-y)/F); return eye + d*((h-eye.y)/d.y) }
  func at(_ x: Float,_ dist: Float) -> V { let p = eye + (f + r*((x-cx)/F))*dist; return V(p.x,0,p.z) } }
struct Spec: Decodable { struct Near: Decodable { var x: Float; var z: Float; var w: Float; var d: Float; var stories: Float; var use: String }
  struct Colors: Decodable { var siding, trim, frame, accent, shutter, corner, garage_door, stone: [Float] }
  struct Ground: Decodable { var drive, bed, walk: [Float]; var street_m: Float }
  struct Block: Decodable { var name: String; var x, z, y: [Float]; var mat: String; var front: Bool?; var stone_to: Float? }
  struct Gable: Decodable { var name: String; var x: [Float]; var y: Float; var z: [Float]; var pitch, over, front: Float; var fill: String; var band: [Float]?; var corbels: Int? }
  struct Hip: Decodable { var x, z: [Float]; var y, pitch, over: Float }
  struct Skirt: Decodable { var x, z: [Float]; var y, pitch: Float }
  struct Overhang: Decodable { var x, z, y: [Float]; var corbels: Int }
  struct Porch: Decodable { var x: [Float]; var z, pier, spring, top, floor, deep: Float; var recess: [Float] }
  struct Garage: Decodable { var x: [Float]; var side_h, mid_h, stone_to: Float }
  struct Window: Decodable { var x, y: [Float]; var z: Float; var panes: Int; var shutters: Bool; var light: String; var glow, room: Float }
  struct Lamp: Decodable { var at: [Float]; var power: Float }
  struct Bush: Decodable { var x: [Float]; var z, h, deep: Float; var leaf: Int }
  var colors: Colors; var ground: Ground; var blocks: [Block]; var gables: [Gable]; var hip: Hip; var skirt: Skirt; var overhang: Overhang; var porch: Porch; var garage: Garage; var windows: [Window]; var lamps: [Lamp]; var bushes: [Bush]; var fence_z: Float; var around: [Near] }
let spec = try! JSONDecoder().decode(Spec.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[5])))
let env = ProcessInfo.processInfo.environment
func num(_ k: String,_ d: Float) -> Float { env[k].flatMap(Float.init) ?? d }
let cam: Cam = { if let s = env["PHOTO_CAM"] { let v = s.split(separator:",").map { Float($0)! }; return Cam(eye:V(v[0],v[1],v[2]),yaw:v[3],pitch:v[4],roll:v[5],F:v[6],cx:v[7],cy:v[8]) }
  return Cam(pivot: V(num("PX",-1.6),0,0), angle: num("ANG",-16), dist: num("DIST",27), height: num("EYE",1.75), F: num("LENS",418), cx: num("CX",226), cy: num("CY",233)) }()
var eaveA = V(0,0,0), eaveB = V(0,0,0)

func buildScene() -> Geo {
  let g = Geo(); let up = V(0,1,0), fr = V(0,0,1), rt = V(1,0,0); let th: Float = 0.12
  let warm = V(1.0,0.60,0.27), amber = V(1.0,0.50,0.15), soft = V(1.0,0.66,0.34); let hue = ["warm":warm,"amber":amber,"soft":soft]
  let mats: [String:M] = ["siding":.siding,"accent":.accent,"stone":.ledge]
  func wall(_ a: V,_ b: V,_ y0: Float,_ y1: Float,_ m: M = .siding) { g.quad(V(a.x,y0,a.z),V(b.x,y0,b.z),V(b.x,y1,b.z),V(a.x,y1,a.z),m,uv0:[a.x+a.z,y0]) }
  func corner(_ x: Float,_ z: Float,_ y0: Float,_ y1: Float,_ s: Float) { g.box(V(x-(s > 0 ? 0.09 : 0.025),y0,z-0.01),V(x+(s > 0 ? 0.025 : 0.09),y1,z+0.025),.spout); g.box(V(x-0.02,y0,z-0.09),V(x+0.02,y1,z+0.02),.spout) }
  func capped(_ x0: Float,_ x1: Float,_ z: Float,_ y0: Float,_ y1: Float,_ wrap: Float = 0.06) { g.box(V(x0,y0,z-0.02),V(x1,y1,z+wrap),.ledge); g.box(V(x0-0.03,y1,z-0.02),V(x1+0.03,y1+0.09,z+wrap+0.05),.cap) }
  // ---- blocks
  for b in spec.blocks { let m = mats[b.mat] ?? .siding; let (x0,x1,zf,zb,y0,y1) = (b.x[0],b.x[1],b.z[0],b.z[1],b.y[0],b.y[1])
    if b.front ?? true { wall(V(x0,0,zf),V(x1,0,zf),y0,y1,m); corner(x0,zf,y0,y1,-1); corner(x1,zf,y0,y1,1) }; wall(V(x1,0,zf),V(x1,0,zb),y0,y1,m); wall(V(x0,0,zb),V(x0,0,zf),y0,y1,m); wall(V(x1,0,zb),V(x0,0,zb),y0,y1,m)
    if y0 < 0.5 { g.box(V(x0-0.02,-0.1,zb),V(x1+0.02,max(y0,0.16),zf+(b.front ?? true ? 0.02 : -0.05)),.concrete) }
    if let s = b.stone_to { capped(x0,x1+0.05,zf,0.14,s); g.box(V(x1-0.02,0.14,zf-0.18),V(x1+0.05,s,zf),.ledge); g.box(V(x1-0.02,s,zf-0.21),V(x1+0.09,s+0.09,zf+0.05),.cap) } }
  // ---- roofs
  func rake(_ a: V,_ b: V) { let d = simd_normalize(b-a); g.beam(a,b,0.05,0.15,.trim); let n = simd_normalize(simd_cross(fr,d)); let m = n.y > 0 ? n : -n; g.beam(a+m*0.09+V(0,0,0.02),b+m*0.09+V(0,0,0.02),0.09,0.03,.trim) }
  for q in spec.gables { let xc = (q.x[0]+q.x[1])/2, half = (q.x[1]-q.x[0])/2, p = q.pitch, ridge = q.y+half*p, e = half+q.over, ye = ridge-e*p, zf = q.z[0]+q.front, zb = q.z[1], zw = q.z[0]; let dn = V(0,-th,0)
    for s: Float in [-1,1] { let A = V(xc,ridge+th,zf), B = V(xc,ridge+th,zb), C = V(xc+s*e,ye+th,zb), F = V(xc+s*e,ye+th,zf)
      if s > 0 { g.quad(F,C,B,A,.shingle); g.quad(A+dn,B+dn,C+dn,F+dn,.soffit) } else { g.quad(C,F,A,B,.shingle); g.quad(B+dn,A+dn,F+dn,C+dn,.soffit) }
      rake(V(xc,ridge+0.03,zf),V(xc+s*(e+0.02),ye+0.03-0.02*p,zf)); let gx = xc+s*(e+0.055); g.box(V(min(gx,gx-s*0.06),ye-0.04,zb),V(max(gx,gx-s*0.06),ye+th,zf),.trim); g.box(V(gx-0.055,ye+0.0,zb),V(gx+0.055,ye+th+0.005,zf+0.02),.trim) }
    g.beam(V(xc,ridge+th+0.012,zb),V(xc,ridge+th+0.012,zf-0.03),0.20,0.03,.shingle)
    do { let k = sqrt(1+p*p), t: Float = 0.107, nx = t*p/k+0.004, ny = t/k, y0 = ridge+0.03, z1 = zf+0.068, z2 = zf-0.03; let a = V(xc,y0-0.06,z1), b = V(xc+nx,y0+ny-0.004,z1), c = V(xc,y0+t*k,z1), d = V(xc-nx,y0+ny-0.004,z1), back = V(0,0,z2-z1); g.quad(a,b,c,d,.trim); g.quad(b,b+back,c+back,c,.trim); g.quad(c,c+back,d+back,d,.trim) } // the two boards meet in a point
    if q.fill != "none" { let m = mats[q.fill] ?? .siding; let b0 = q.band?[0] ?? q.y, b1 = q.band?[1] ?? q.y; func hw(_ y: Float) -> Float { max(0,(ridge-y)/p) }
      if b0 > q.y+0.01 { let w = hw(b0); g.quad(V(xc-half,q.y,zw),V(xc+half,q.y,zw),V(xc+w,b0,zw),V(xc-w,b0,zw),.siding) }
      let w = hw(b0); g.tri(V(xc-w,b0,zw),V(xc+w,b0,zw),V(xc,ridge,zw),m); g.box(V(xc-w-0.02,b0,zw),V(xc+w+0.02,b1,zw+0.045),.trim)
      if m == .accent { let n = Int(w/0.42); for i in -n...n { let x = Float(i)*0.42, y = ridge-abs(x)*p-0.06; if y > b1+0.05 { g.box(V(xc+x-0.022,b1,zw),V(xc+x+0.022,y,zw+0.022),.accent) } } }
      if let c = q.corbels { for i in 0..<c { let x = xc+(Float(i)-Float(c-1)/2)*(w*2-0.35)/Float(c-1)*0.92; g.box(V(x-0.055,b0-0.15,zw),V(x+0.055,b0,zw+0.20),.spout) } } } }
  do { let h = spec.hip; let x0 = h.x[0]-h.over, x1 = h.x[1]+h.over, z0 = h.z[0]+h.over, z1 = h.z[1]-h.over, y = h.y+0.02, half = min(x1-x0,z0-z1)/2, ry = y+half*h.pitch+th; let c0 = V(x0,y+th,z0), c1 = V(x1,y+th,z0), c2 = V(x1,y+th,z1), c3 = V(x0,y+th,z1); let zc = (z0+z1)/2; let r0 = V(x0+half,ry,zc), r1 = V(x1-half,ry,zc)
    g.quad(c0,c1,r1,r0,.shingle); g.tri(c1,c2,r1,.shingle,uv:([0,0],[z0-z1,0],[(z0-z1)/2,half*sqrt(1+h.pitch*h.pitch)])); g.quad(c2,c3,r0,r1,.shingle); g.tri(c3,c0,r0,.shingle,uv:([0,0],[z0-z1,0],[(z0-z1)/2,half*sqrt(1+h.pitch*h.pitch)])); g.quad(V(x0,y,z1),V(x1,y,z1),V(x1,y,z0),V(x0,y,z0),.soffit)
    for (a,b) in [(c1,r1),(c0,r0),(r0,r1)] { g.beam(a+V(0,0.012,0),b+V(0,0.012,0),0.22,0.03,.shingle) }
    g.box(V(x0,y-0.03,z0-0.03),V(x1,y+th,z0+0.09),.trim); g.box(V(x1-0.03,y-0.03,z1),V(x1+0.09,y+th,z0+0.09),.trim); g.box(V(x0-0.09,y-0.03,z1),V(x0+0.03,y+th,z0+0.09),.trim)
    for (x,k) in [(0.9,0.35),(3.0,0.6)] as [(Float,Float)] { let d = half*k; g.cyl(V(x,y+d*h.pitch+0.05,z0-d),V(x,y+d*h.pitch+0.5,z0-d),0.045,0.045,.darkMetal,seg:8,cap:true) } }
  do { let s = spec.skirt; let run = s.z[0]-s.z[1], y0 = s.y+0.02, y1 = y0+run*s.pitch, X = s.x[1]; let t = V(0,th,0); let zb = spec.blocks[1].z[1]
    let a = V(s.x[0],y0,s.z[0])+t, b = V(X,y0,s.z[0])+t, c = V(X-run,y1,s.z[1])+t, d = V(s.x[0],y1,s.z[1])+t; g.quad(a,b,c,d,.shingle); g.quad(b,V(X,y0,zb)+t,V(X-run,y1,zb)+t,c,.shingle); g.beam(b+V(0,0.012,0),c+V(0,0.012,0),0.22,0.03,.shingle)
    g.quad(V(s.x[0],y0,zb),V(X,y0,zb),V(X,y0,s.z[0]),V(s.x[0],y0,s.z[0]),.soffit); g.box(V(s.x[0],y0-0.05,s.z[0]-0.03),V(X+0.09,y0+th,s.z[0]+0.10),.trim); g.box(V(X-0.03,y0-0.05,zb),V(X+0.09,y0+th,s.z[0]+0.10),.trim); eaveA = V(s.x[0],y0-0.06,s.z[0]+0.1); eaveB = V(X+0.09,y0-0.06,s.z[0]+0.1)
    // downspouts, painted like the walls
    let e = spec.garage; _ = e; g.cyl(V(spec.hip.x[1]-0.10,4.0,spec.hip.z[0]+0.06),V(spec.hip.x[1]-0.10,5.25,spec.hip.z[0]+0.06),0.045,0.045,.spout,seg:8); g.beam(V(spec.hip.x[1]-0.10,5.25,spec.hip.z[0]+0.06),V(spec.hip.x[1]-0.02,5.52,spec.hip.z[0]+0.42),0.08,0.08,.spout) }
  // ---- the upper floor stands out over the lower one, on brackets
  do { let o = spec.overhang; g.quad(V(o.x[0],o.y[0],o.z[0]-0.1),V(o.x[1],o.y[0],o.z[0]-0.1),V(o.x[1],o.y[0],o.z[1]),V(o.x[0],o.y[0],o.z[1]),.spout); g.box(V(o.x[0]-0.02,o.y[0],o.z[1]-0.02),V(o.x[1]+0.03,o.y[1],o.z[1]+0.045),.trim)
    for i in 0..<o.corbels { let x = o.x[0]+0.12+(o.x[1]-o.x[0]-0.20)*Float(i)/Float(o.corbels-1); g.box(V(x-0.06,o.y[0]-0.17,o.z[0]),V(x+0.06,o.y[0],o.z[1]+0.02),.spout) } }
  // ---- the arched stone porch
  do { let q = spec.porch; let (x0,x1,z) = (q.x[0],q.x[1],q.z); let xc = (x0+x1)/2, hw = (x1-x0)/2-q.pier; let roof = spec.gables.first { $0.name == "porch" }!; let ridge = roof.y+(x1-x0)/2*roof.pitch; func top(_ x: Float) -> Float { ridge-abs(x-xc)*roof.pitch-0.01 }
    func arch(_ x: Float) -> Float { let t = min(1,abs(x-xc)/hw); return q.spring+(q.top-q.spring)*(1-t*t) }
    for (a,b) in [(x0,xc-hw),(xc+hw,x1)] { g.quad(V(a,0.1,z),V(b,0.1,z),V(b,q.spring,z),V(a,q.spring,z),.ledge); g.quad(V(b,0.1,z),V(b,0.1,z-q.deep),V(b,q.spring,z-q.deep),V(b,q.spring,z),.ledge); g.quad(V(a,0.1,z-q.deep),V(a,0.1,z),V(a,q.spring,z),V(a,q.spring,z-q.deep),.ledge); g.quad(V(b,0.1,z-q.deep),V(a,0.1,z-q.deep),V(a,q.spring,z-q.deep),V(b,q.spring,z-q.deep),.ledge) }
    let n = 40; for i in 0..<n { let a = x0+(x1-x0)*Float(i)/Float(n), b = x0+(x1-x0)*Float(i+1)/Float(n); func lo(_ x: Float) -> Float { abs(x-xc) >= hw ? q.spring : arch(x) }
      g.quad(V(a,lo(a),z),V(b,lo(b),z),V(b,top(b),z),V(a,top(a),z),.ledge); g.quad(V(b,lo(b),z-q.deep),V(a,lo(a),z-q.deep),V(a,top(a),z-q.deep),V(b,top(b),z-q.deep),.ledge); if abs((a+b)/2-xc) < hw { g.quad(V(a,lo(a),z-q.deep),V(b,lo(b),z-q.deep),V(b,lo(b),z),V(a,lo(a),z),.ledge) } }
    let k = 13; for i in 0..<k { let t = (Float(i)+0.5)/Float(k)*2-1, x = xc+t*(hw+0.10), y = q.spring+(q.top-q.spring)*(1-t*t); let sl = -2*t*(q.top-q.spring)/hw; let ax = simd_normalize(V(1,sl,0)), ay = V(-ax.y,ax.x,0); g.obox(V(x,y,z)+ay*0.10,ax,ay,fr,V((hw+0.1)/Float(k)-0.008,0.10,0.035),.cap,seed:Float(i)) }
    for s: Float in [-1,1] { let x = s < 0 ? x0 : x1; let zb = roof.z[1]; if s > 0 { g.quad(V(x,q.spring,z),V(x,q.spring,zb),V(x,roof.y+0.05,zb),V(x,roof.y+0.05,z),.ledge) } else { g.quad(V(x,q.spring,zb),V(x,q.spring,z),V(x,roof.y+0.05,z),V(x,roof.y+0.05,zb),.ledge) } }
    // the recess behind it: a side wall with its own stone base, the door at the far end
    let r = q.recess; g.box(V(x0-0.30,-0.1,r[3]),V(x1+0.02,q.floor,z+0.32),.concrete); wall(V(r[0],0,r[2]),V(r[0],0,r[3]),q.floor,2.95); wall(V(r[0],0,r[3]),V(r[1],0,r[3]),q.floor,2.95); g.quad(V(r[0]-0.8,2.95,r[3]),V(r[1]+0.05,2.95,r[3]),V(r[1]+0.05,2.95,z-0.1),V(r[0]-0.8,2.95,z-0.1),.soffit); corner(r[0],r[2],q.floor,2.93,1)
    g.box(V(r[0]-0.75,q.floor,r[2]-0.02),V(r[0]+0.06,1.06,r[2]+0.06),.ledge); g.box(V(r[0]-0.02,q.floor,r[2]-0.30),V(r[0]+0.06,1.06,r[2]+0.06),.ledge); g.box(V(r[0]-0.78,1.06,r[2]-0.33),V(r[0]+0.10,1.14,r[2]+0.10),.cap)
    let dx = r[1]-0.72, zd = r[3]; g.quad(V(dx-0.46,q.floor+0.02,zd+0.02),V(dx+0.46,q.floor+0.02,zd+0.02),V(dx+0.46,q.floor+2.12,zd+0.02),V(dx-0.46,q.floor+2.12,zd+0.02),.door)
    g.ballLight(V((r[0]+r[1])/2+0.15,2.62,r[2]-0.10),0.075,warm*150,group:2); g.cyl(V((r[0]+r[1])/2+0.15,2.70,r[2]-0.10),V((r[0]+r[1])/2+0.15,2.95,r[2]-0.10),0.012,0.012,.darkMetal,seg:6)
    // the spout beside the porch
    g.beam(V(x1+0.24,2.95,roof.z[0]+0.05),V(x1+0.20,2.6,spec.overhang.z[0]+0.08),0.075,0.075,.spout); g.cyl(V(x1+0.20,0.2,spec.overhang.z[0]+0.07),V(x1+0.20,2.62,spec.overhang.z[0]+0.07),0.045,0.045,.spout,seg:8) }
  // ---- the garage front: siding above, stone below, a door under a low arch
  do { let q = spec.garage; let (d0,d1) = (q.x[0],q.x[1]), G = spec.blocks[1].x[1], y1 = spec.blocks[1].y[1]+0.1; let xc = (d0+d1)/2, hw = (d1-d0)/2; func arch(_ x: Float) -> Float { let t = min(1,abs(x-xc)/hw); return q.side_h+(q.mid_h-q.side_h)*(1-t*t) }
    wall(V(0,0,0),V(d0,0,0),q.stone_to,y1); wall(V(d1,0,0),V(G,0,0),q.stone_to,y1); corner(G,0,q.stone_to,y1,1); capped(0.0,d0-0.10,0,0.0,q.stone_to-0.09,0.06); capped(d1+0.10,G+0.05,0,0.0,q.stone_to-0.09,0.06); g.box(V(G-0.02,0,-0.2),V(G+0.05,q.stone_to-0.09,0),.ledge); wall(V(d0-0.12,0,0),V(d0,0,0),0,q.stone_to); wall(V(d1,0,0),V(d1+0.12,0,0),0,q.stone_to)
    let n = 28; for i in 0..<n { let a = d0+(d1-d0)*Float(i)/Float(n), b = d0+(d1-d0)*Float(i+1)/Float(n); g.quad(V(a,arch(a),0),V(b,arch(b),0),V(b,y1,0),V(a,y1,0),.siding); g.quad(V(a,arch(a),-0.2),V(b,arch(b),-0.2),V(b,arch(b),0),V(a,arch(a),0),.frame); g.beam(V(a-0.004,arch(a)+0.065,0.02),V(b+0.004,arch(b)+0.065,0.02),0.05,0.15,.trim) }
    for s: Float in [-1,1] { let x = s < 0 ? d0 : d1; g.box(V(min(x,x+s*0.14),0,-0.005),V(max(x,x+s*0.14),q.side_h+0.14,0.045),.trim); g.box(V(min(x,x-s*0.03),0,-0.2),V(max(x,x-s*0.03),q.side_h+0.02,0.0),.frame) }
    let z: Float = -0.15, rows = 4, cols = 8, H = q.mid_h; for i in 0..<rows { let a = 0.02+Float(i)*H/Float(rows), b = a+H/Float(rows)-0.014; g.quad(V(d0,a,z),V(d1,a,z),V(d1,b,z),V(d0,b,z),.gdoor); for j in 0..<cols { let w = (d1-d0-0.06)/Float(cols), x = d0+0.06+Float(j)*w; g.box(V(x,a+0.09,z),V(x+w-0.07,b-0.08,z+0.022),.gdoor) } }; g.quad(V(d0,0,z-0.02),V(d1,0,z-0.02),V(d1,H,z-0.02),V(d0,H,z-0.02),.darkMetal) }
  // ---- windows: a painted casing, a pale frame, bars in the upper sash only
  func window(_ x0: Float,_ x1: Float,_ y0: Float,_ y1: Float,_ z: Float,_ panes: Int,_ L: V,_ lit: Bool,_ room: Float,_ casing: M = .trim) { let t: Float = 0.10; g.box(V(x0,y1-t,z),V(x1,y1,z+0.045),casing); g.box(V(x0,y0,z),V(x1,y0+t,z+0.05),casing); g.box(V(x0,y0+t,z),V(x0+t,y1-t,z+0.045),casing); g.box(V(x1-t,y0+t,z),V(x1,y1-t,z+0.045),casing)
    let w = (x1-x0-t*Float(panes+1))/Float(panes); let idx = UInt32(g.lights.count); if lit { g.rectLight(V(x0+t,y0+t,z+0.012),V(x1-x0-2*t,0,0),V(0,y1-y0-2*t,0),L,group:1) }; for i in 0..<panes { let a = x0+t+Float(i)*(w+t), b = a+w, c = y0+t, d = y1-t, m = (c+d)/2; if i > 0 { g.box(V(a-t,c,z),V(a,d,z+0.045),casing) }
      g.quad(V(a,c,z+0.008),V(b,c,z+0.008),V(b,d,z+0.008),V(a,d,z+0.008),lit ? .glass : .glassDark,aux:idx,seed:room)
      let f: Float = 0.042; g.box(V(a,c,z),V(b,c+f,z+0.035),.frame); g.box(V(a,d-f,z),V(b,d,z+0.035),.frame); g.box(V(a,c,z),V(a+f,d,z+0.035),.frame); g.box(V(b-f,c,z),V(b,d,z+0.035),.frame); g.box(V(a,m-0.025,z),V(b,m+0.025,z+0.04),.frame); let xm = (a+b)/2, ym = (m+d)/2; g.box(V(xm-0.009,m,z),V(xm+0.009,d,z+0.022),.frame); g.box(V(a,ym-0.009,z),V(b,ym+0.009,z+0.022),.frame) } }
  for w in spec.windows { window(w.x[0],w.x[1],w.y[0],w.y[1],w.z,w.panes,(hue[w.light] ?? warm)*w.glow,w.glow > 0,w.room)
    if w.shutters { for s: Float in [-1,1] { let a = s < 0 ? w.x[0]-0.30 : w.x[1]+0.02, H = w.y[1]-w.y[0]; for i in 0..<3 { g.box(V(a+Float(i)*0.095,w.y[0]+(i == 1 ? 0.04 : 0),w.z),V(a+Float(i)*0.095+0.086,w.y[1]-(i == 1 ? 0.04 : 0),w.z+0.03),.shutter) }; for k: Float in [0.13,0.84] { g.box(V(a-0.005,w.y[0]+H*k,w.z),V(a+0.285,w.y[0]+H*k+0.075,w.z+0.052),.shutter) } } } }
  // ---- lamps
  for l in spec.lamps { let p = V(l.at[0],l.at[1],l.at[2]); g.ballLight(p,0.062,warm*l.power,group:2); let k: Float = 0.085; for sx: Float in [-1,1] { for sz: Float in [-1,1] { g.box(p+V(sx*k-0.005,-0.13,sz*k-0.005),p+V(sx*k+0.005,0.11,sz*k+0.005),.darkMetal) } }; g.box(p+V(-k-0.03,0.11,-k-0.09),p+V(k+0.03,0.15,k+0.03),.darkMetal); g.box(p+V(-0.05,0.0,-0.17),p+V(0.05,0.22,-0.12),.darkMetal) }
  // ---- the ground
  let G = spec.ground; let street = G.street_m, walk0 = street-2.1, walk1 = street-0.5, dr0 = G.drive[0], dr1 = G.drive[1]
  func lawnH(_ x: Float,_ z: Float) -> Float { let front = min(1,max(0,(walk0-0.1-z)/1.2)); let side = x < dr0 ? min(1,max(0,(dr0-x)/0.8)) : min(1,max(0,(x-dr1)/0.8)); return ((noise(x*0.35+9,z*0.35+4)-0.5)*0.10+0.06*side)*front }
  let stp: Float = 0.5; var z: Float = -46; while z < walk0 { var x: Float = -46; while x < 46 { func p(_ a: Float,_ b: Float) -> V { V(a,lawnH(a,b),b) }; g.quad(p(x,min(z+stp,walk0)),p(x+stp,min(z+stp,walk0)),p(x+stp,z),p(x,z),.soil,uv0:[x,z]); x += stp }; z += stp }
  func slab(_ x0: Float,_ x1: Float,_ z0: Float,_ z1: Float,_ y: Float,_ m: M) { g.quad(V(x0,y,z1),V(x1,y,z1),V(x1,y,z0),V(x0,y,z0),m,uv0:[x0,-z1]); g.quad(V(x0,-0.12,z1),V(x1,-0.12,z1),V(x1,y,z1),V(x0,y,z1),m); g.quad(V(x0,-0.12,z0),V(x0,-0.12,z1),V(x0,y,z1),V(x0,y,z0),m); g.quad(V(x1,-0.12,z1),V(x1,-0.12,z0),V(x1,y,z0),V(x1,y,z1),m) }
  slab(dr0,dr1,-0.16,walk0,0.03,.concrete); slab(G.walk[0],G.walk[1],G.walk[2],G.walk[3],0.17,.concrete); slab(-70,70,walk0,walk1,0.03,.concrete); slab(-70,dr0-0.3,walk1,street,0.03,.curb); slab(dr1+0.3,70,walk1,street,0.03,.curb); g.quad(V(dr0-0.3,-0.11,street),V(dr1+0.3,-0.11,street),V(dr1+0.3,0.03,walk1),V(dr0-0.3,0.03,walk1),.concrete)
  g.quad(V(-90,-0.12,45),V(90,-0.12,45),V(90,-0.12,street),V(-90,-0.12,street),.asphalt,uv0:[-90,-45]); g.quad(V(-170,-0.35,-42),V(170,-0.35,-42),V(170,-0.35,-160),V(-170,-0.35,-160),.hill)
  // ---- the houses around: plain shapes at their true places and sizes
  let zs: Float = -3.9, xs: Float = -1.65; let near = spec.around.map { n -> Spec.Near in var m = n; m.x += xs; m.z += zs; return m }
  for (i,n) in near.enumerated() { let c = V(n.x,0,n.z), h: Float = n.stories >= 1.5 ? 5.75 : 3.1; let a = n.w/2, b = n.d/2; let own = abs(n.x) < 24 && n.z > -12
    g.obox(c+up*h/2,rt,up,fr,V(a,h/2,b),.farWall,seed:Float(i)); let o: Float = 0.45, A = a+o, B = b+o, p: Float = 0.5; let rh = min(A,B)*p
    let q = [V(-A,h-0.05,B),V(A,h-0.05,B),V(A,h-0.05,-B),V(-A,h-0.05,-B)].map { c+$0 }; let r0 = A > B ? c+V(-(A-B),h+rh,0) : c+V(0,h+rh,B-A), r1 = A > B ? c+V(A-B,h+rh,0) : c+V(0,h+rh,-(B-A))
    if A > B { g.quad(q[0],q[1],r1,r0,.shingle); g.quad(q[2],q[3],r0,r1,.shingle); g.tri(q[1],q[2],r1,.shingle); g.tri(q[3],q[0],r0,.shingle) } else { g.tri(q[0],q[1],r0,.shingle); g.quad(q[1],q[2],r1,r0,.shingle); g.tri(q[2],q[3],r1,.shingle); g.quad(q[3],q[0],r0,r1,.shingle) }
    g.box(c+V(-A,h-0.22,B-0.03),c+V(A,h-0.03,B+0.03),.farWall); g.box(c+V(-A-0.03,h-0.22,-B),c+V(-A+0.03,h-0.03,B),.farWall); g.box(c+V(A-0.03,h-0.22,-B),c+V(A+0.03,h-0.03,B),.farWall)
    if own { let s: Float = n.x < 0 ? 1 : -1; let zf = c.z+b; let gx = c.x-s*a*0.42; g.box(V(gx-2.2,0,zf),V(gx+2.2,2.15,zf+0.04),.farWall); for (x,y,w,lit) in [(c.x+s*a*0.55,4.0,1.3,n.x > 0),(c.x-s*a*0.35,4.0,1.5,false),(c.x+s*a*0.45,1.1,1.5,false)] as [(Float,Float,Float,Bool)] { window(x-w/2,x+w/2,y,y+1.4,zf,2,warm*0.9,lit,0.1,.farWall) }
      g.quad(V(gx-2.5,0.028,walk0),V(gx+2.5,0.028,walk0),V(gx+2.5,0.028,zf),V(gx-2.5,0.028,zf),.concrete,uv0:[gx,0]) }
    else if i % 2 == 0 && n.z < -14 { let m = V(c.x-0.2*n.w,4.5,c.z+b+0.03); g.quad(m-rt*0.62-up*0.6,m+rt*0.62-up*0.6,m+rt*0.62+up*0.6,m-rt*0.62+up*0.6,.farGlass) } }
  // ---- grass
  var q = RNG(5); let x0 = spec.blocks.map { $0.x[0] }.min()!, x1 = spec.blocks.map { $0.x[1] }.max()!
  func blade(_ x: Float,_ z: Float,_ h: Float) { let y = lawnH(x,z); let a = q.r(0,2 * .pi); let b = V(cos(a),0,sin(a))*q.r(0.004,0.008)*(h > 0.1 ? 2.2 : 1); let l = V(q.r(-0.5,0.5),0,q.r(-0.5,0.5))*h; let p = V(x,y,z), m = p+l*0.35+up*h*0.62, t = p+l+up*h; let s = q.f(); g.tri(p-b,p+b,m,.grass,seed:s); g.tri(m-b*0.7,m+b*0.7,t,.grass,seed:s) }
  let near0 = num("GRASS_NEAR",18), many = Int(num("GRASS",520000))
  for _ in 0..<many { let d = near0+34*pow(q.f(),1.4); let p = cam.at(q.r(-10,num("IMG_W",370)+10),d); let (x,z) = (p.x,p.z); if z > walk0-0.02 || (x > dr0-0.02 && x < dr1+0.02 && z > -0.5) || (x > G.walk[0]-0.02 && x < G.walk[1]+0.02 && z > 1.5 && z < G.walk[3]+0.02) || (x > x0-0.1 && x < x1+0.1 && z < G.walk[2]) || near.contains(where: { abs(x-$0.x) < $0.w/2+0.2 && abs(z-$0.z) < $0.d/2+0.2 }) { continue }
    if near.contains(where: { n in let s: Float = n.x < 0 ? 1 : -1; let gx = n.x-s*n.w/2*0.42; return abs(n.x) < 24 && n.z > -12 && abs(x-gx) < 2.5 && z > n.z+n.d/2 }) { continue }; blade(x,z,(d > 36 ? 1.9 : 1)*q.r(0.035,0.085)*(z > walk0-0.2 || abs(x-dr0) < 0.12 ? 1.2 : 1)) }
  // ---- planting
  var sd: UInt64 = 100; for b in spec.bushes { var x = b.x[0]+b.deep*0.7; var k = 0; while x < b.x[1]-b.deep*0.5 { sd += 1; let h = b.h*([1.0,0.88,1.06][k%3]); g.shrub(V(x,h*0.52,b.z+[0,0.08,-0.05][k%3]),V(b.deep*1.05,h*0.52,b.deep),seed:sd,n:Int((b.leaf == 2 ? 5000 : 13000)*b.deep*b.h+2500),size:[0.050,0.036,0.034][b.leaf],kind:Float(b.leaf),loose:[0.75,0.45,0.95][b.leaf]); x += b.deep*[1.15,1.0,1.1][k%3]; k += 1 } }
  // side fences
  for s: Float in [-1,1] { let from: Float = s < 0 ? x0-0.05 : x1+0.05; let beside = near.filter { abs($0.x) < 24 && $0.z > -12 && ($0.x-from)*s > 0 }.map { ($0.x-s*$0.w/2-from)*s }.min() ?? 3; let end = from+s*max(beside,1); var x = from; let z = spec.fence_z; while (end-x)*s > 0 { g.box(V(min(x,x+s*0.137),0.05,z),V(max(x,x+s*0.137),1.62+0.03*hash2(Int(x*10),3),z+0.02),.oldWood,seed:x); x += s*0.145 } }
  // ---- mailbox and lantern: the app's own signals
  if env["PHOTO_CAM"] == nil { let mb = cam.ground(33,num("MAILY",267),0); g.box(V(mb.x-0.055,0,mb.z-0.055),V(mb.x+0.055,1.06,mb.z+0.055),.wood); g.beam(V(mb.x,0.72,mb.z),V(mb.x,0.98,mb.z+0.28),0.06,0.06,.wood)
    do { let c = V(mb.x,1.10,mb.z+0.02); let ax = simd_normalize(V(0.45,0,1)); let sr = simd_normalize(simd_cross(up,ax)); let hw: Float = 0.16, hl: Float = 0.36, hh: Float = 0.15; g.obox(c-up*0.02,sr,up,ax,V(0.17,0.02,0.36),.wood)
      var ring: [(V,V)] = [(sr*hw,sr)]; for i in 0...12 { let t = Float(i)/12 * .pi; let n = sr*cos(t)+up*sin(t); ring.append((up*hh+n*hw,n)) }; ring.append((-sr*hw,-sr))
      for i in 0..<ring.count-1 { let a = c+ring[i].0, b = c+ring[i+1].0; let n0 = ring[i].1, n1 = ring[i+1].1; let e = ax*hl; g.tri(a+e,a-e,b-e,.mailbox,(n0,n0,n1)); g.tri(a+e,b-e,b+e,.mailbox,(n0,n1,n1)); let m = c+up*0.1; for s: Float in [1,-1] { let ee = e*s; if s > 0 { g.tri(m+ee,a+ee,b+ee,.mailbox) } else { g.tri(m+ee,b+ee,a+ee,.mailbox) } } }
      g.obox(c+up*0.10+sr*(hw+0.012)+ax*0.02,ax,up,sr,V(0.13,0.013,0.005),.flag); g.obox(c+up*0.10+sr*(hw+0.012)+ax*0.13,ax,up,sr,V(0.035,0.035,0.005),.flag) }
    let ln = cam.ground(num("LANX",84),num("LANY",265.5),0); do { let t: Float = 2.05; g.cyl(V(ln.x,0,ln.z),V(ln.x,0.35,ln.z),0.08,0.055,.darkMetal,seg:12); g.cyl(V(ln.x,0.35,ln.z),V(ln.x,t-0.22,ln.z),0.038,0.032,.darkMetal,seg:10); let p = V(ln.x,t,ln.z); g.ballLight(p,0.095,amber*500,group:3)
      let k: Float = 0.13; for sx: Float in [-1,1] { for sz: Float in [-1,1] { g.beam(p+V(sx*k*0.72,-0.2,sz*k*0.72),p+V(sx*k,0.18,sz*k),0.016,0.016,.darkMetal) } }; for q in 0..<4 { let an = Float(q)*Float.pi/2; let a = V(cos(an),0,sin(an)), b = V(-sin(an),0,cos(an)); g.beam(p+(a-b)*0.095+V(0,-0.2,0),p+(a+b)*0.095+V(0,-0.2,0),0.016,0.016,.darkMetal) }
      let apex = p+V(0,0.42,0); let c4 = [V(-1,0,1),V(1,0,1),V(1,0,-1),V(-1,0,-1)].map { p+V(0,0.18,0)+$0*(k+0.05) }; for i in 0..<4 { g.tri(c4[i],c4[(i+1)%4],apex,.darkMetal) }; g.sphere(apex,V(0.03,0.04,0.03),.darkMetal,seg:8) } }
  // ---- a tree line well behind the houses, low on the hill
  if env["PHOTO_CAM"] == nil { func hillH(_ sx: Float,_ d: Float) -> Float { let t = min(1,max(0,(d-85)/75)); return t*t*(3-2*t)*(8.0+4.0*noise(sx*0.018+3,1.5)+2*noise(sx*0.05,7)) }
    let ds: [Float] = [80,90,100,112,125,140,160,190,240]; for i in 0..<ds.count-1 { var sx: Float = -40; while sx < 420 { func p(_ a: Float,_ d: Float) -> V { var v = cam.at(a,d); v.y = hillH(a,d)-0.2; return v }; g.quad(p(sx,ds[i]),p(sx+10,ds[i]),p(sx+10,ds[i+1]),p(sx,ds[i+1]),.hill); sx += 10 } }
    var h = RNG(31); for i in 0..<250 { let sx = h.r(-30,400), d = h.r(94,165); var p = cam.at(sx,d); p.y = hillH(sx,d)-0.3; g.fir(p,H:h.r(8,16),R:h.r(2.0,3.4),seed:UInt64(500+i),density:0.42) } }
  let tot = g.lights.reduce(Float(0)) { $0 + pick($1) }; for i in g.lights.indices { g.lights[i].L.w = pick(g.lights[i])/tot }
  for (n,p) in [("left",V(x0-0.3,2.6,1.5)),("tower peak",V(-1.7,7.7,2.4)),("ridge",V(1,8.9,-5.6)),("right",V(x1+0.4,3,0.4)),("base",V(0,0,2))] { print(n,cam.project(p)) }
  return g }
func pick(_ l: Light) -> Float { let s = l.L.x+l.L.y+l.L.z; return l.p.w < 0.5 ? s*l.u.w * .pi : s*4 * .pi * .pi*l.n.w*l.n.w }
