import Foundation
import simd
typealias V = SIMD3<Float>
enum M: UInt32 { case siding=0, trim, shingle, glass, door, concrete, asphalt, soil, needle, bark, stone, metal, lampGlow, garage, gutter, paper, hill, shake, wood, leaf, grass, darkMetal, interior, farGlass, farWall, curb, mailbox, flag, ceiling, glassDark, accent, shutter, frame, ledge, cap, spout, gdoor, oldWood, soffit, gen, gravel }
struct Tri { var n0=SIMD4<Float>(), n1=SIMD4<Float>(), n2=SIMD4<Float>(); var uvA=SIMD4<Float>(), uvB=SIMD4<Float>(); var info=SIMD4<UInt32>() } // info: mat, aux, -, - ; uvB.z = seed
struct Light { var p=SIMD4<Float>(), u=SIMD4<Float>(), v=SIMD4<Float>(), n=SIMD4<Float>(), L=SIMD4<Float>() } // p.w type, u.w area, v.w group, n.w radius, L.w pick prob
struct RNG { var s: UInt64; init(_ x: UInt64){ s = x &* 0x9E3779B97F4A7C15 | 1 }
  mutating func f() -> Float { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return Float((s >> 20) & 0xFFFFFF) / Float(0x1000000) }
  mutating func r(_ a: Float,_ b: Float) -> Float { a + (b-a)*f() } }
func hash2(_ x: Int,_ y: Int) -> Float { var h = UInt32(truncatingIfNeeded: x &* 374761393 &+ y &* 668265263); h = (h ^ (h >> 13)) &* 1274126177; return Float((h ^ (h >> 16)) & 0xFFFF)/65535 }
func noise(_ x: Float,_ y: Float) -> Float { let ix = Int(floor(x)), iy = Int(floor(y)); var fx = x-floor(x), fy = y-floor(y); fx = fx*fx*(3-2*fx); fy = fy*fy*(3-2*fy)
  let a = hash2(ix,iy), b = hash2(ix+1,iy), c = hash2(ix,iy+1), d = hash2(ix+1,iy+1); return (a+(b-a)*fx) + ((c+(d-c)*fx)-(a+(b-a)*fx))*fy }
final class Geo {
  var pos: [Float] = []; var tris: [Tri] = []; var lights: [Light] = []; var rng = RNG(77)
  func tri(_ a: V,_ b: V,_ c: V,_ m: M, _ ns: (V,V,V)? = nil, uv: (SIMD2<Float>,SIMD2<Float>,SIMD2<Float>) = (.zero,.zero,.zero), aux: UInt32 = 0, seed: Float = 0) {
    pos += [a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z]; let g = simd_normalize(simd_cross(b-a,c-a)); let n = ns ?? (g,g,g); var t = Tri()
    t.n0 = SIMD4(n.0,0); t.n1 = SIMD4(n.1,0); t.n2 = SIMD4(n.2,0); t.uvA = SIMD4(uv.0.x,uv.0.y,uv.1.x,uv.1.y); t.uvB = SIMD4(uv.2.x,uv.2.y,seed,0); t.info = SIMD4(m.rawValue,aux,0,0); tris.append(t) }
  /// a,b,c,d counter-clockwise seen from outside; uv in metres along ab and ad
  func quad(_ a: V,_ b: V,_ c: V,_ d: V,_ m: M, aux: UInt32 = 0, seed: Float = 0, uv0: SIMD2<Float> = .zero) {
    let u = simd_normalize(b-a); let n = simd_normalize(simd_cross(b-a,d-a)); let v = simd_cross(n,u)
    func uv(_ p: V) -> SIMD2<Float> { SIMD2(simd_dot(p-a,u),simd_dot(p-a,v)) + uv0 }
    tri(a,b,c,m,uv:(uv(a),uv(b),uv(c)),aux:aux,seed:seed); tri(a,c,d,m,uv:(uv(a),uv(c),uv(d)),aux:aux,seed:seed) }
  func box(_ lo: V,_ hi: V,_ m: M, aux: UInt32 = 0, seed: Float = 0) { obox((lo+hi)*0.5, V(1,0,0),V(0,1,0),V(0,0,1),(hi-lo)*0.5,m,aux:aux,seed:seed) }
  func obox(_ c: V,_ x: V,_ y: V,_ z: V,_ h: V,_ m: M, aux: UInt32 = 0, seed: Float = 0) {
    let X = x*h.x, Y = y*h.y, Z = z*h.z
    func p(_ i: Float,_ j: Float,_ k: Float) -> V { c + X*i + Y*j + Z*k }
    quad(p(-1,-1,1),p(1,-1,1),p(1,1,1),p(-1,1,1),m,aux:aux,seed:seed); quad(p(1,-1,-1),p(-1,-1,-1),p(-1,1,-1),p(1,1,-1),m,aux:aux,seed:seed)
    quad(p(1,-1,1),p(1,-1,-1),p(1,1,-1),p(1,1,1),m,aux:aux,seed:seed); quad(p(-1,-1,-1),p(-1,-1,1),p(-1,1,1),p(-1,1,-1),m,aux:aux,seed:seed)
    quad(p(-1,1,1),p(1,1,1),p(1,1,-1),p(-1,1,-1),m,aux:aux,seed:seed); quad(p(-1,-1,-1),p(1,-1,-1),p(1,-1,1),p(-1,-1,1),m,aux:aux,seed:seed) }
  func beam(_ a: V,_ b: V,_ w: Float,_ h: Float,_ m: M, up: V = V(0,1,0), seed: Float = 0) { let d = simd_normalize(b-a); var s = simd_cross(d,up); s = simd_length(s) < 1e-3 ? V(1,0,0) : simd_normalize(s); let t = simd_cross(s,d)
    obox((a+b)*0.5,s,t,-d,V(w/2,h/2,simd_length(b-a)/2),m,seed:seed) }
  func cyl(_ a: V,_ b: V,_ r0: Float,_ r1: Float,_ m: M, seg: Int = 10, cap: Bool = false, seed: Float = 0) { let d = simd_normalize(b-a); let h: V = abs(d.y) > 0.95 ? V(1,0,0) : V(0,1,0); let s = simd_normalize(simd_cross(d,h)), t = simd_cross(s,d); let L = simd_length(b-a)
    for i in 0..<seg { let q0 = Float(i)/Float(seg)*2 * .pi, q1 = Float(i+1)/Float(seg)*2 * .pi; let n0 = s*cos(q0)+t*sin(q0), n1 = s*cos(q1)+t*sin(q1)
      let A = a+n0*r0, B = a+n1*r0, C = b+n1*r1, D = b+n0*r1; let g = simd_dot(simd_cross(B-A,D-A),n0) > 0
      let u0 = q0*r0, u1 = q1*r0
      if g { tri(A,B,C,m,(n0,n1,n1),uv:([u0,0],[u1,0],[u1,L]),seed:seed); tri(A,C,D,m,(n0,n1,n0),uv:([u0,0],[u1,L],[u0,L]),seed:seed) } else { tri(A,C,B,m,(n0,n1,n1),uv:([u0,0],[u1,L],[u1,0]),seed:seed); tri(A,D,C,m,(n0,n0,n1),uv:([u0,0],[u0,L],[u1,L]),seed:seed) }
      if cap { tri(b,D,C,m,(d,d,d)); tri(a,B,A,m,(-d,-d,-d)) } } }
  func sphere(_ c: V,_ r: V,_ m: M, seg: Int = 18, aux: UInt32 = 0) { func p(_ i: Int,_ j: Int) -> V { let t = Float(i)/Float(seg/2) * .pi, f = Float(j)/Float(seg)*2 * .pi; return V(sin(t)*cos(f),cos(t),sin(t)*sin(f)) }
    for i in 0..<seg/2 { for j in 0..<seg { let a = p(i,j), b = p(i+1,j), d = p(i,j+1), e = p(i+1,j+1); tri(c+a*r,c+e*r,c+b*r,m,(a,e,b),aux:aux); tri(c+a*r,c+d*r,c+e*r,m,(a,d,e),aux:aux) } } }

  // ---- lights: group 1 = indoors, 2 = the porch and garage lamps, 3 = the lantern
  func rectLight(_ p: V,_ u: V,_ v: V,_ L: V, group: Float) { let n = simd_normalize(simd_cross(u,v)); var l = Light(); l.p = SIMD4(p,0); l.u = SIMD4(u,simd_length(simd_cross(u,v))); l.v = SIMD4(v,group); l.n = SIMD4(n,0); l.L = SIMD4(L,0); lights.append(l) }
  func ballLight(_ p: V,_ r: Float,_ L: V, group: Float) { sphere(p,V(r,r,r),.lampGlow,seg:14,aux:UInt32(lights.count)); var l = Light(); l.p = SIMD4(p,1); l.v = SIMD4(V(0,0,0),group); l.n = SIMD4(V(0,0,0),r); l.L = SIMD4(L,0); lights.append(l) }

  /// A window on a wall. o = lower left corner of the glass, r = to the right seen from outside, n = outward.
  func window(_ o: V,_ r: V,_ n: V, w: Float, h: Float, cols: Int, rows: Int, L: V, style: Float, trim: Float = 0.13, lit: Bool = true, sill: Bool = true) {
    let up = V(0,1,0); let c = o + r*w/2 + up*h/2
    let idx = UInt32(lights.count)
    quad(o+n*0.008,o+r*w+n*0.008,o+r*w+up*h+n*0.008,o+up*h+n*0.008, lit ? .glass : .glassDark, aux: idx, seed: style)
    if lit { rectLight(o+n*0.012,r*w,up*h,L,group:1) }
    // casing
    obox(c+up*(h/2+trim/2)+n*0.045,r,up,n,V(w/2+trim+0.05,trim/2,0.065),.trim); obox(c+up*(h/2+trim+0.025)+n*0.05,r,up,n,V(w/2+trim+0.09,0.03,0.08),.trim)
    if sill { obox(c-up*(h/2+0.04)+n*0.06,r,up,n,V(w/2+trim+0.05,0.04,0.09),.trim); obox(c-up*(h/2+0.13)+n*0.025,r,up,n,V(w/2+trim-0.03,0.05,0.035),.trim) } else { obox(c-up*(h/2+trim/2)+n*0.03,r,up,n,V(w/2+trim,trim/2,0.05),.trim) }
    for s: Float in [-1,1] { obox(c+r*s*(w/2+trim/2)+n*0.045,r,up,n,V(trim/2,h/2,0.065),.trim) }
    // sash and bars
    let f: Float = 0.045
    for s: Float in [-1,1] { obox(c+r*s*(w/2-f/2)+n*0.032,r,up,n,V(f/2,h/2,0.022),.trim); obox(c+up*s*(h/2-f/2)+n*0.032,r,up,n,V(w/2,f/2,0.022),.trim) }
    if cols > 1 { for i in 1..<cols { obox(c+r*(Float(i)/Float(cols)-0.5)*w+n*0.026,r,up,n,V(0.013,h/2,0.014),.trim) } }
    if rows > 1 { for i in 1..<rows { let mid = rows == 2 || i*2 == rows; obox(c+up*(Float(i)/Float(rows)-0.5)*h+n*0.028,r,up,n,V(w/2,mid ? 0.024 : 0.013,mid ? 0.025 : 0.016),.trim) } } }

  func fir(_ base: V, H: Float, R: Float, seed: UInt64, density: Float = 1) { var g = RNG(seed); let lean = V(g.r(-0.02,0.02),1,g.r(-0.02,0.02)); func axis(_ h: Float) -> V { base + lean*h }
    let big = 1/density // fewer, larger sprays far away
    cyl(axis(0),axis(H*0.97),H*0.012+0.05,0.015,.bark,seg:7); var h = H*g.r(0.05,0.10); let step = 0.235*pow(big,0.8); let ph = g.r(0,6)
    while h < H*0.99 { let k = 1-h/H; let r = R*(0.10*min(1,k*8)+0.90*pow(k,0.78))*g.r(0.84,1.10)*(0.93+0.07*sin(h*1.9+ph)); let n = Int((7 + 6*k)*pow(density,0.6))
      for _ in 0..<max(5,n) { let az = g.r(0,2 * .pi); let len = r*g.r(0.62,1.14); let out = V(cos(az),0,sin(az)), side = V(-sin(az),0,cos(az)); let rise = g.r(0.10,0.30) - 0.34*k, droop = g.r(0.14,0.34); let st = axis(h+g.r(-0.15,0.15)); let sd = g.f()
        func P(_ s: Float) -> V { st + out*len*s + V(0,1,0)*(len*(rise*s - droop*s*s) + 0.13*len*pow(s,5)) }
        let N = max(4,Int(len/(0.095*big)))
        for i in 0..<N { let s = 0.10+0.90*Float(i)/Float(N); let p = P(s); let tw = (0.20+0.40*(1-s*0.8)*min(1.2,len/1.5))*g.r(0.7,1.3)*pow(big,0.35)
          for sg: Float in [-1,1] { let d = simd_normalize(side*sg*g.r(0.6,1.1) + out*g.r(0.4,1.0) + V(0,g.r(-0.62,0.0),0)); let w = simd_normalize(simd_cross(d,V(g.r(-0.45,0.45),1,g.r(-0.45,0.45))))*0.036*pow(big,0.85); let q = p + d*tw
            tri(p-w,p+w,q,.needle,seed:sd*0.7+g.f()*0.3); let m = p+d*tw*0.4; let dn = V(0,-0.10*big,0); tri(m-w*0.5+dn*0.3,q+dn*0.5,m+w*1.3+dn*0.8,.needle,seed:sd*0.7+g.f()*0.3); if density > 0.7 { let e = p+(d*0.7+V(0,-0.55,0)*g.r(0.6,1))*tw*0.8; tri(p-w*0.7,p+w*0.7,e,.needle,seed:sd*0.6+g.f()*0.2) } } }
        if density > 0.7 { cyl(P(0.02),P(0.7),0.022*k+0.008,0.006,.bark,seg:3) } }
      h += step*g.r(0.7,1.3)*(0.62+0.6*k) } }
  func shrub(_ c: V,_ r: V, seed: UInt64, n: Int, size: Float = 0.055, kind: Float = 0, loose: Float = 0) { var g = RNG(seed); for _ in 0..<n { var d = V(g.r(-1,1),g.r(-0.75,1),g.r(-1,1)); let l = simd_length(d); if l > 1 || l < 0.2 { continue }; d /= l; let k = pow(g.f(),0.25+0.2*loose) * (0.86+0.24*noise(d.x*3+Float(seed),d.y*3+d.z*2)) * (1+loose*(noise(d.x*4.1+d.z*3+Float(seed)*3,d.y*4.3)-0.42)*1.1); let p = c + d*r*k
      let nrm = simd_normalize(d+V(g.r(-0.8,0.8),g.r(-0.3,1.0),g.r(-0.8,0.8))); let t = simd_normalize(simd_cross(nrm,V(g.r(-1,1),g.r(-1,1),g.r(-1,1)))), b = simd_cross(nrm,t); let s = size*g.r(0.6,1.3); let sd = g.f()*0.98+kind
      tri(p-t*s,p+b*s*0.55,p+t*s,.leaf,seed:sd); tri(p-t*s,p+t*s,p-b*s*0.55,.leaf,seed:sd) } }
  func bare(_ base: V, H: Float, seed: UInt64) { var g = RNG(seed); func grow(_ p: V,_ d: V,_ len: Float,_ r: Float,_ lvl: Int) { var a = p, dir = d; let n = 4; for i in 0..<n { let r0 = r*(1-0.4*Float(i)/Float(n)), r1 = r*(1-0.4*Float(i+1)/Float(n)); dir = simd_normalize(dir + V(g.r(-0.17,0.17),g.r(-0.06,0.12),g.r(-0.17,0.17))); let b = a + dir*len/Float(n); cyl(a,b,r0,r1,.bark,seg: lvl < 2 ? 9 : 4); a = b
        if lvl > 0 && lvl < 5 && i > 0 && g.f() < 0.55 { let s = simd_normalize(dir*0.55+V(g.r(-1,1),g.r(0.0,0.7),g.r(-1,1))); grow(a,s,len*g.r(0.4,0.62),r1*0.55,lvl+1) } }
      if lvl < 6 { for _ in 0..<(lvl == 0 ? 4 : 2) { let s = simd_normalize(dir*0.95+V(g.r(-0.85,0.85),g.r(0.0,0.45),g.r(-0.85,0.85))); grow(a,s,len*g.r(0.62,0.84),r*0.6*g.r(0.8,1.05),lvl+1) } } }
    grow(base,V(0.05,1,0.02),H*0.27,H*0.021,0) }
}
