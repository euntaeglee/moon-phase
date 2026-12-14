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
  uniform sampler2D uDay;     // NASA Blue Marble (12월)
  uniform sampler2D uNight;   // Black Marble 도시 불빛
  uniform sampler2D uClouds;  // Blue Marble Clouds
  uniform float uHasDay;
  uniform float uHasNight;
  uniform float uHasClouds;
  uniform mat3 uBody;     // 지구 몸체(ECEF) → 로컬
  uniform vec3 uSun;      // 로컬 해 방향
  uniform vec3 uOcean;
  uniform vec3 uLand;
  uniform vec3 uCloud;
  uniform vec3 uCool;
  uniform vec3 uCity;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vWorld;
  const float DEG = 0.017453292519943295;
  ${NOISE}
  // 등장방형 지도 샘플 — 날짜변경선(u 0↔1)에서 밉맵이 튀지 않게, 두 좌표계 중 미분이 작은 쪽의 기울기로
  vec4 eqr(sampler2D t, vec2 uv) {
    vec2 uv2 = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    vec2 dx2 = dFdx(uv2), dy2 = dFdy(uv2);
    if (abs(dx2.x) + abs(dy2.x) < abs(dx.x) + abs(dy.x)) { dx = dx2; dy = dy2; }
    return textureGrad(t, uv, dx, dy);
  }
  void main() {
    vec3 n = normalize(vN);
    vec3 e = transpose(uBody) * n;   // 몸체 좌표 (z = 북극)
    float lat = asin(clamp(e.z, -1.0, 1.0)) / DEG;
    float lon = atan(e.y, e.x) / DEG;
    vec2 uv = vec2(fract((lon + 180.0) / 360.0), (lat + 90.0) / 180.0);
    vec3 v = normalize(cameraPosition - vWorld);
    float sd = dot(n, uSun);
    float mu = max(dot(n, v), 0.0);

    // ── 지표 알베도
    vec3 alb;
    float land;
    if (uHasDay > 0.5) {
      alb = eqr(uDay, uv).rgb;
      // 바다 = 파랗고 어두운 곳 → 반사·도시광 가림에 씀
      land = smoothstep(0.06, 0.16, max(alb.r, alb.g) - alb.b * 0.55);
    } else {
      land = 0.0;
      if (uHasMask > 0.5) land = smoothstep(0.42, 0.58, texture2D(uMask, vec2(uv.x, 1.0 - uv.y)).r);
      alb = mix(uOcean, uLand * (0.85 + 0.3 * fbm(e * 9.0)), land);
      alb = mix(alb, uCloud * 0.92, smoothstep(64.0, 72.0, abs(lat)));
    }
    // ── 구름 (실제 구름 지도, 없으면 절차적)
    float cloud;
    if (uHasClouds > 0.5) cloud = smoothstep(0.08, 0.75, eqr(uClouds, uv).r);
    else {
      vec3 q = e * 3.2 + vec3(uTime * 0.004, 0.0, 0.0);
      cloud = smoothstep(0.5, 0.78, fbm(q + fbm(q * 1.7) * 0.9) * (0.75 + 0.25 * cos(lat * DEG * 6.0)));
    }

    // ── 낮: 부드러운 램버트 + 약한 한계 감광, 명암 경계는 여명색으로 물듦
    float day = smoothstep(-0.08, 0.22, sd);
    float lam = pow(max(sd, 0.0), 0.75);
    vec3 surf = mix(alb, uCloud, cloud * 0.92);
    vec3 col = surf * (0.04 + 1.55 * lam) * day * (0.82 + 0.18 * mu);

    // ── 밤: 도시 불빛 (구름이 가리면 흐려짐) — 달에서 보면 지구의 어두운 쪽에 실제로 보임
    float night = 1.0 - smoothstep(-0.18, 0.02, sd);
    if (uHasNight > 0.5) {
      // 밤 지도의 옅은 지형·바다 바탕은 빼고 실제 불빛만 (안 빼면 경계에 갈색 띠)
      float lights = smoothstep(0.22, 0.85, eqr(uNight, uv).r);
      lights = lights * lights * 1.3;
      col += uCity * lights * night * (1.0 - 0.75 * cloud);
    }
    // 밤 면의 아주 옅은 달빛 반사 (원반 실루엣이 남게)
    col += uCool * 0.012 * night;

    // ── 대기: 가장자리의 얇은 푸른 테 (낮 쪽에만 — 안쪽·밤 쪽으로 번지지 않게)
    float rim = pow(1.0 - mu, 5.0);
    col += uCool * rim * smoothstep(-0.05, 0.3, sd) * 1.2;
    col = min(max(col, vec3(0.0)), vec3(4.0));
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
