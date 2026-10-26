/*
 * The Lobstack Orb renderer: one WebGL context for every orb on the page.
 *
 * Ported from the website (lobstack.ai, src/components/site/orb-renderer.ts,
 * 2026-10-16) so the orb in the app is the orb on the site: the shader and the
 * four states are the same code. What differs here is the app's, and is marked
 * where it happens:
 *
 *   - small orbs draw at a lower frame rate (a 16px orb in the rail breathes
 *     for as long as an approval waits, which in a desktop app can be all day);
 *   - nothing runs where there is no window (the tests render to a string);
 *   - a shader that fails to compile falls back like a missing WebGL does.
 *
 * Browsers cap live WebGL contexts at roughly 16 and drop the oldest past that,
 * so one context per orb (the prototype in the design artifact) blanks orbs on
 * any page that shows more than a handful: the orb showcase has fourteen. Here
 * a single offscreen canvas draws each visible orb at its own size and copies
 * the pixels into that orb's 2D canvas, all in one animation frame.
 *
 * The shader is a dark glass sphere with smoke raymarched through its volume:
 * domain-warped fbm, ridged into filaments, concentrated in a tilted disc
 * around a soft core. The glass never changes between states; the smoke does.
 *
 *   idle      slow drift
 *   working   faster drift, brighter core
 *   waiting   the core breathes: a person's yes is needed
 *   approved  the smoke warms to gold #D9B779, the one place gold is allowed
 *
 * Off screen or in a hidden tab an orb stops drawing. Under
 * prefers-reduced-motion it renders one still frame. Without WebGL, the CSS
 * fallback in orb.css (.orb.no-gl) draws a static sphere.
 */

export type OrbState = "idle" | "working" | "waiting" | "approved";

type Params = { speed: number; core: number; breathe: number; tintAmt: number };

/** Seconds per waiting breath: the same as --loop-breathe in tokens.css. */
const BREATHE_S = 2.8;

export const ORB_STATES: Record<OrbState, Params> = {
  idle: { speed: 1.0, core: 0.42, breathe: 0, tintAmt: 0 },
  // App: 2.2 rather than the site's 2.8. In a window used all day, and at the
  // welcome's 132px, the faster churn read as busy rather than as working;
  // this keeps "faster than idle" without the bustle.
  working: { speed: 2.2, core: 0.85, breathe: 0, tintAmt: 0 },
  waiting: { speed: 0.8, core: 0.55, breathe: 1, tintAmt: 0 },
  approved: { speed: 1.2, core: 0.75, breathe: 0, tintAmt: 0.85 },
};

const VERT = "attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}";
const FRAG = [
  'precision highp float;',
  'varying vec2 v;',
  'uniform float t;uniform float speed;uniform float core;uniform float breathe;uniform vec3 tint;uniform float tintAmt;uniform float shadow;uniform float px;',
  'float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}',
  'float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);',
  ' return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),',
  '            mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}',
  'float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.07+vec3(1.7,9.2,3.1);a*=.5;}return s;}',
  'mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}',
  'void main(){',
  ' const float R=.74; vec2 uv=v; uv.y-=.06;',
  ' float r=length(uv); float aa=px*1.4;',
  ' vec2 sp=vec2(uv.x/(R*.82),(uv.y+R+.06)/.085);',
  ' float sh=shadow*.62*exp(-dot(sp,sp)*1.4);',
  ' vec2 cp=vec2((uv.x-.16)/(R*.32),(uv.y+R+.07)/.045);',
  ' float caus=shadow*.35*exp(-dot(cp,cp)*2.);',
  ' if(r>R+aa){gl_FragColor=vec4(vec3(caus*.9),clamp(sh,0.,1.));return;}',
  ' vec3 nrm=vec3(uv/R,sqrt(max(0.,1.-dot(uv,uv)/(R*R))));',
  ' vec3 V=vec3(0.,0.,1.);',
  ' float T=t*speed;',
  ' vec3 ro=nrm; vec3 rd=normalize(vec3(-nrm.xy*.32,-1.)); float jit=(h(vec3(gl_FragCoord.xy,floor(t*30.)))-.5)*.35;',
  ' float len=2.*nrm.z; const int N=22; float stp=len/22.; vec3 acc=vec3(0.); float trans=1.;',
  ' for(int i=0;i<N;i++){',
  '  vec3 q=ro+rd*(float(i)+.5+jit)*stp;',
  '  vec3 w=q; w.xz=rot(T*.18)*w.xz; w.yz=rot(T*.05)*w.yz;',
  '  vec3 wp=w*1.25+vec3(0.,T*.04,0.);',
  '  wp+=.55*vec3(fbm(wp+3.),fbm(wp+7.),fbm(wp+11.));',
  '  float f=fbm(wp);',
  '  float fil=pow(1.-abs(f*2.-1.),14.);',
  '  float shell=1.-smoothstep(.55,.98,length(q));',
  '  float c=exp(-dot(q,q)*5.)*core*(1.+breathe*.9);',
  '  vec3 pn=normalize(vec3(.28,1.,.18)); float dsk=exp(-pow(dot(q,pn)+.05*sin(T*.3+q.x*3.),2.)*24.);',
  '  float dens=fil*shell*(.06+2.8*dsk)+c*.8;',
  '  vec3 col=mix(vec3(.62,.6,.58),vec3(1.,.985,.96),fil);',
  '  col=mix(col,tint*1.15,tintAmt*(.55+.45*fil));',
  '  float a=dens*stp;',
  '  acc+=trans*a*col*1.9; trans*=exp(-a*1.5);',
  ' }',
  ' vec3 base=mix(vec3(.008,.007,.006),vec3(.04,.036,.034),smoothstep(-1.,.3,-nrm.y)*.6);',
  ' vec3 col=base+acc;',
  ' vec3 Rf=reflect(-V,nrm);',
  ' float fr=.04+.96*pow(1.-nrm.z,5.);',
  ' float rr=length(nrm.xy); float ang=atan(nrm.y,nrm.x);',
  ' float win=smoothstep(.5,.62,rr)*(1.-smoothstep(.83,.9,rr))*(1.-smoothstep(.32,.5,abs(ang-2.3)));',
  ' float win2=smoothstep(.62,.7,rr)*(1.-smoothstep(.8,.86,rr))*(1.-smoothstep(.06,.14,abs(ang-2.3)));',
  ' float fill=smoothstep(.84,.95,rr)*(1.-smoothstep(.45,.9,abs(ang+.45)))*.32;',
  ' float floorRef=smoothstep(-.2,-.75,nrm.y)*smoothstep(.55,.95,rr)*.12;',
  ' col=col*(1.-win2*.9);',
  ' col+=vec3(1.,.99,.97)*(win*.62+fill+floorRef);',
  ' vec2 sd=nrm.xy-vec2(-.36,.47); col+=vec3(1.)*exp(-dot(sd,sd)*900.)*1.8;',
  ' col+=vec3(.9,.88,.86)*pow(1.-nrm.z,6.)*.55;',
  ' col=1.-exp(-col*1.25);',
  ' float edge=1.-smoothstep(R-aa,R+aa,r);',
  ' gl_FragColor=vec4(col*edge+vec3(caus*.9)*(1.-edge),edge+clamp(sh,0.,1.)*(1.-edge));',
  '}'
].join("\n");

const UNIFORMS = ["t", "speed", "core", "breathe", "tint", "tintAmt", "shadow", "px"] as const;

interface Instance {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cur: Params;
  goal: Params;
  simT: number;
  shadow: number;
  still: boolean;
  visible: boolean;
  drawn: boolean;
  /** App: the last time this orb was drawn, for the small-orb frame cap. */
  lastDraw: number;
}

/**
 * App: below this CSS size an orb draws at SMALL_FPS. At 16-40px the smoke
 * moves a pixel or two a second, so 24 frames read exactly like 60 and cost
 * less than half.
 */
const SMALL_PX = 48;
const SMALL_FPS = 24;

interface Renderer {
  gl: WebGLRenderingContext;
  canvas: HTMLCanvasElement;
  u: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
}

let renderer: Renderer | null | undefined;
const instances = new Set<Instance>();
let raf = 0;
let last = 0;
let io: IntersectionObserver | null = null;
const byCanvas = new WeakMap<Element, Instance>();

function makeRenderer(): Renderer | null {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT);
  const fs = shader(gl.FRAGMENT_SHADER, FRAG);
  const pr = gl.createProgram();
  if (!vs || !fs || !pr) return null;
  gl.attachShader(pr, vs);
  gl.attachShader(pr, fs);
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
  gl.useProgram(pr);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const u = Object.fromEntries(UNIFORMS.map((k) => [k, gl.getUniformLocation(pr, k)])) as Renderer["u"];
  gl.uniform3f(u.tint, 217 / 255, 183 / 255, 121 / 255);
  return { gl, canvas, u };
}

function getRenderer(): Renderer | null {
  if (typeof document === 'undefined') return null;
  if (renderer === undefined) {
    try {
      renderer = makeRenderer();
    } catch {
      renderer = null;
    }
  }
  return renderer;
}

function settling(o: Instance) {
  return (Object.keys(o.goal) as (keyof Params)[]).some((k) => Math.abs(o.goal[k] - o.cur[k]) > 0.002);
}

function needsFrame(o: Instance) {
  return o.visible && (!o.drawn || settling(o) || !o.still);
}

function draw(r: Renderer, o: Instance, now: number) {
  const { gl, u } = r;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(o.canvas.clientWidth * dpr));
  if (o.canvas.width !== w) o.canvas.width = o.canvas.height = w;
  if (r.canvas.width < w || r.canvas.height < w) {
    r.canvas.width = Math.max(r.canvas.width, w);
    r.canvas.height = Math.max(r.canvas.height, w);
  }
  gl.viewport(0, 0, w, w);
  gl.scissor(0, 0, w, w);
  gl.enable(gl.SCISSOR_TEST);
  // App: the waiting breath keeps the app's own breathing period (--loop-breathe,
  // 2.8s, the "needs you" outline) and a shallower swing than the site's (0.6
  // rather than 0.9 below), so the core glows up rather than flaring.
  const br = o.cur.breathe * (0.5 + 0.5 * Math.sin(((now / 1000) * 2 * Math.PI) / BREATHE_S));
  gl.uniform1f(u.px, 2 / w);
  gl.uniform1f(u.shadow, o.shadow);
  gl.uniform1f(u.t, o.simT);
  gl.uniform1f(u.speed, 1);
  gl.uniform1f(u.core, o.cur.core);
  gl.uniform1f(u.breathe, o.still ? 0 : br * 0.6);
  gl.uniform1f(u.tintAmt, o.cur.tintAmt);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  o.ctx.clearRect(0, 0, w, w);
  /* GL's viewport sits at the bottom-left; in image space that is the bottom w rows. */
  o.ctx.drawImage(r.canvas, 0, r.canvas.height - w, w, w, 0, 0, w, w);
  o.drawn = true;
}

function frame(now: number) {
  raf = 0;
  const r = getRenderer();
  if (!r) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  let again = false;
  for (const o of instances) {
    if (!needsFrame(o)) continue;
    // App: a small orb that drew recently waits for its next slot, still
    // asking for frames, rather than drawing on every one.
    if (o.drawn && o.canvas.clientWidth < SMALL_PX && now - o.lastDraw < 1000 / SMALL_FPS - 2) {
      again = true;
      continue;
    }
    const step = o.drawn ? Math.min(0.05, (now - o.lastDraw) / 1000) : dt;
    for (const k of Object.keys(o.goal) as (keyof Params)[]) o.cur[k] += (o.goal[k] - o.cur[k]) * Math.min(1, step * 3);
    if (!o.still) o.simT += step * o.cur.speed;
    draw(r, o, now);
    o.lastDraw = now;
    if (needsFrame(o)) again = true;
  }
  if (again && !document.hidden) raf = requestAnimationFrame(frame);
}

function kick() {
  if (!raf && typeof window !== "undefined") {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
}

function onVisibility() {
  if (!document.hidden) kick();
}

export interface OrbHandle {
  set(state: OrbState): void;
  destroy(): void;
}

export function mountOrb(
  canvas: HTMLCanvasElement,
  opts: { state?: OrbState; shadow?: boolean; still?: boolean; seed?: number } = {},
): OrbHandle | null {
  const r = getRenderer();
  const ctx = canvas.getContext("2d");
  if (!r || !ctx) return null;
  const start = ORB_STATES[opts.state ?? "idle"];
  const o: Instance = {
    canvas,
    ctx,
    cur: { ...start },
    goal: { ...start },
    simT: opts.seed ?? 7.3,
    shadow: opts.shadow === false ? 0 : 1,
    still: !!opts.still || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    visible: true,
    drawn: false,
    lastDraw: 0,
  };
  if (instances.size === 0) document.addEventListener("visibilitychange", onVisibility);
  instances.add(o);
  byCanvas.set(canvas, o);
  if (!io && "IntersectionObserver" in window) {
    io = new IntersectionObserver((es) => {
      for (const e of es) {
        const inst = byCanvas.get(e.target);
        if (inst) inst.visible = e.isIntersecting;
      }
      kick();
    });
  }
  io?.observe(canvas);
  kick();
  return {
    set(state) {
      o.goal = { ...ORB_STATES[state] };
      kick();
    },
    destroy() {
      instances.delete(o);
      io?.unobserve(canvas);
      if (instances.size === 0) document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
