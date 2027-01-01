var SuperBotOrbShader = (() => {
  var a = Object.defineProperty;
  var c = Object.getOwnPropertyDescriptor;
  var l = Object.getOwnPropertyNames;
  var f = Object.prototype.hasOwnProperty;
  var s = (o, e) => {
      for (var t in e) a(o, t, { get: e[t], enumerable: !0 });
    },
    v = (o, e, t, r) => {
      if ((e && typeof e == "object") || typeof e == "function")
        for (let i of l(e))
          !f.call(o, i) &&
            i !== t &&
            a(o, i, { get: () => e[i], enumerable: !(r = c(e, i)) || r.enumerable });
      return o;
    };
  var n = (o) => v(a({}, "__esModule", { value: !0 }), o);
  var d = {};
  s(d, { frag: () => m, vertOgl: () => p, vertThree: () => u });
  var u = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`,
    p = `
attribute vec2 uv;
attribute vec2 position;
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position, 0.0, 1.0); }
`,
    m = `
precision highp float;
varying vec2 vUv;
uniform vec2  uRes;
uniform float uTime;   // wall/manual time (s) - breathing, dither
uniform float uFlow;   // voice-accelerated time - swirl + displacement
uniform float uLevel;  // overall voice level 0..1 (smoothed)
uniform float uBass;   // low band 0..1
uniform float uHigh;   // high band 0..1
uniform float uBreath; // breathing phase 0..1 (period drifts)
uniform float uWarm;   // -1 deep amber .. +1 pale gold
uniform float uRipple; // silhouette ripple multiplier (drifts)
uniform vec2  uCore;   // core position (drifts + jitters)
uniform vec3  uOff;    // seeded noise-field offset
uniform float uFlick;  // rare violet flicker 0..1 (almost always 0)

float hash3(vec3 p){
  p = 50.0 * fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  return -1.0 + 2.0 * fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x){
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
                 mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
                 mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main(){
  float aspect = uRes.x / uRes.y;
  vec2 uv = (vUv - 0.5) * 2.0;
  uv.x *= aspect;

  float breath = uBreath;
  vec3 tint = vec3(1.0, 1.0 + 0.35 * uWarm, 1.0 + 0.6 * uWarm);   // warm: deep crimson (-) .. hot red-orange (+)
  float R = 0.62 * (1.0 + 0.02 * breath + 0.075 * uLevel + 0.035 * uBass);
  R *= min(1.0, aspect / 1.05);                       // keep the orb in frame on portrait screens
  vec2 p = uv / R;
  float r = length(p);
  float ang = atan(p.y, p.x);
  vec2 dn = vec2(cos(ang), sin(ang));

  // noise-displaced silhouette (voice makes it ripple harder)
  float disp = (0.04 * (1.0 + 2.0 * uLevel) * noise(vec3(dn * 1.7, uFlow * 0.35) + uOff)
             + 0.025 * uBass * noise(vec3(dn * 4.0, uFlow * 1.3) + uOff)) * uRipple;
  float Rd = 1.0 + disp;
  float e = r - Rd;                                   // unit-space distance to the edge

  vec3 col = vec3(0.0);

  // outer halo: tight amber + wide soft bloom
  float out_ = max(e, 0.0);
  col += tint * vec3(1.0, 0.16, 0.035) * exp(-out_ * 5.0) * (0.10 + 0.11 * uLevel + 0.03 * breath);
  col += tint * vec3(0.9, 0.07, 0.02) * exp(-out_ * 1.6) * (0.045 + 0.06 * uLevel);

  float inside = 1.0 - smoothstep(-0.012, 0.010, e);
  if (inside > 0.0) {
    float z = sqrt(max(Rd * Rd - r * r, 0.0));
    float fres = pow(clamp(1.0 - z / Rd, 0.0, 1.0), 1.9);

    float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    float fpatch = smoothstep(-0.25, 0.35, noise(vec3(dn * 1.2, uFlow * 0.35) + uOff + 9.0));   // wandering region, never fixed
    float fk = uFlick * fpatch;
    vec3 acc = vec3(0.0);
    const int N = 32;
    for (int i = 0; i < N; i++) {
      float s = (float(i) + jitter) / float(N);
      vec3 q = vec3(p, mix(z, -z, s));
      float rr = length(q);
      float tw = (1.0 - rr) * 3.4 + uFlow * 0.13;      // deeper = more twist -> spiral arms
      q.xy = rot(tw) * q.xy;
      q.xz = rot(uFlow * 0.07 + 0.6) * q.xz;
      vec3 w = q * 2.1 + vec3(0.0, 0.0, uFlow * 0.10) + uOff;
      w += 0.55 * vec3(noise(q * 1.25 + uFlow * 0.06 + uOff),
                       noise(q * 1.25 + 7.3 + uFlow * 0.05),
                       noise(q * 1.25 + 13.1));
      float n = noise(w) * 0.66 + noise(w * 2.15 + 3.0) * 0.34;
      float f = 1.0 - abs(n);
      f = pow(f, 30.0 - 8.0 * uHigh);
      float wgt = 0.14 + 1.9 * exp(-rr * rr * 3.4);
      vec3 c = tint * mix(vec3(0.72, 0.03, 0.01), vec3(1.0, 0.25, 0.06), f);
      c = mix(c, vec3(0.42, 0.30, 1.0), fk * 0.85);          // brief violet flicker
      acc += c * f * wgt;
    }
    acc *= (11.0 / float(N)) * (0.8 + 0.8 * uLevel + 0.45 * uHigh);

    // glowing core (slightly off-centre, like the reference)
    vec2 cp = p - uCore;
    float cd2 = dot(cp, cp);
    float coreGain = 1.0 + 1.6 * uLevel + 0.4 * breath;
    vec3 core = tint * vec3(1.0, 0.16, 0.04) * exp(-cd2 * 9.0) * 0.34 * coreGain
              + tint * vec3(1.0, 0.28, 0.07) * exp(-cd2 * 50.0) * 0.75 * coreGain
              + vec3(1.0, 0.50, 0.25) * exp(-cd2 * 220.0) * 1.1 * coreGain;

    // glass shell: violet fresnel rim, slightly modulated
    float rimN = 0.55 + 0.45 * noise(vec3(dn * 2.4, uFlow * 0.25) + uOff);
    vec3 rim = vec3(0.62, 0.035, 0.03) * fres * rimN * (0.7 + 0.5 * uLevel)           // deep crimson glass rim
             + vec3(1.0, 0.20, 0.05) * pow(fres, 5.0) * 0.5
             + vec3(0.46, 0.30, 1.0) * fres * rimN * fk * 0.9;                       // violet only during a flicker
    vec3 body = vec3(0.030, 0.004, 0.004) * (1.0 - r * 0.5);
    col += inside * (acc + core + rim + body);
  }

  col = 1.0 - exp(-col * 1.35);                        // filmic-ish tonemap
  float dn_ = fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += dn_ / 255.0 * step(0.004, max(col.r, max(col.g, col.b)));   // dither, keeps true black black
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
  return n(d);
})();
