/**
 * 달 표면 걷기 — 하늘의 지구(대륙·바다·구름·위상·대기 테), 해 원반 빛번짐.
 * 좌표: 로컬 (x=동, y=위, z=남). 색은 uniform(디자인 토큰)으로만 받는다.
 */

export const earthVert = /* glsl */ `
  varying vec3 vN;
  varying vec3 vWorld;
  void main() {
    vN = normal;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

const NOISE = /* glsl */ `
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n3(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n3(p); p *= 2.03; a *= 0.5; } return s; }
`

export const earthFrag = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uHasMask;
  uniform mat3 uBody;     // 지구 몸체(ECEF) → 로컬
  uniform vec3 uSun;      // 로컬 해 방향
  uniform vec3 uOcean;
  uniform vec3 uLand;
  uniform vec3 uCloud;
  uniform vec3 uCool;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vWorld;
  const float DEG = 0.017453292519943295;
  ${NOISE}
  void main() {
    vec3 n = normalize(vN);
    vec3 e = transpose(uBody) * n;   // 몸체 좌표 (z = 북극)
    float lat = asin(clamp(e.z, -1.0, 1.0)) / DEG;
    float lon = atan(e.y, e.x) / DEG;
    float land = 0.0;
    if (uHasMask > 0.5) {
      vec2 m = texture2D(uMask, vec2(fract((lon + 180.0) / 360.0), (90.0 - lat) / 180.0)).rg;
      land = smoothstep(0.42, 0.58, m.r);
    }
    float ice = smoothstep(64.0, 72.0, abs(lat));
    vec3 ground = mix(uOcean, uLand * (0.85 + 0.3 * fbm(e * 9.0)), land);
    ground = mix(ground, uCloud * 0.92, ice);
    // 구름: 몸체 좌표에 붙어 천천히 흐름 — 위도대(무역풍·편서풍) 띠 느낌
    vec3 q = e * 3.2 + vec3(uTime * 0.004, 0.0, 0.0);
    float c = fbm(q + fbm(q * 1.7) * 0.9);
    float band = 0.75 + 0.25 * cos(lat * DEG * 6.0);
    float cloud = smoothstep(0.5, 0.78, c * band);
    vec3 alb = mix(ground, uCloud, cloud * 0.9);
    // 조명 — 우주에서 본 지구: 낮 면은 밝고, 경계는 부드럽게, 밤 면은 거의 검정
    float sd = dot(n, uSun);
    float day = smoothstep(-0.06, 0.25, sd);
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 hv = normalize(uSun + v);
    float glint = pow(max(dot(n, hv), 0.0), 220.0) * (1.0 - land) * (1.0 - cloud) * day;
    vec3 col = alb * (0.06 + 1.7 * pow(max(sd, 0.0), 0.8)) * day + glint * 0.35;
    // 대기 테: 가장자리에서 푸르게
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.4);
    col += uCool * rim * smoothstep(-0.25, 0.4, sd) * 0.9;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

/** 지구 바깥 대기 빛무리 (가산) */
export const earthHaloFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uCool;
  varying vec3 vN;
  varying vec3 vWorld;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vWorld);
    float f = max(dot(n, v), 0.0);
    float a = pow(f, 3.0) * smoothstep(0.0, 0.35, f) * smoothstep(-0.3, 0.5, dot(n, uSun));
    gl_FragColor = vec4(uCool * a * 0.6, a * 0.6);
    #include <colorspace_fragment>
  }
`

/** 해 — 카메라를 향한 사각형: 또렷한 원반 + 렌즈 번짐 (진공이라 하늘은 검정 그대로) */
export const sunVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    c.xy += position.xy;
    gl_Position = projectionMatrix * c;
  }
`
export const sunFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uDisc;   // 원반 반지름 (사각형 반쪽 대비)
  uniform float uVis;    // 지평선 가림 0~1
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    float disc = 1.0 - smoothstep(uDisc * 0.96, uDisc * 1.04, r);
    float glow = exp(-r / (uDisc * 2.2)) * 0.55 + exp(-r / (uDisc * 9.0)) * 0.18;
    // 가는 회절 줄무늬 4갈래
    vec2 a = abs(vUv);
    float spikes = (exp(-a.x / (uDisc * 0.08)) + exp(-a.y / (uDisc * 0.08))) * exp(-r / (uDisc * 7.0)) * 0.22;
    // 평면 가장자리에서 광채·줄무늬를 0으로 — 안 그러면 사각형 경계가 보임
    float edge = 1.0 - smoothstep(0.55, 1.0, r);
    float i = (disc * 3.0 + (glow + spikes) * edge) * uVis;
    gl_FragColor = vec4(uColor * i, 1.0);
    #include <colorspace_fragment>
  }
`
