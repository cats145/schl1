const stage  = document.querySelector('.stage');
const cards  = [...document.querySelectorAll('.card')];
const canvas = document.getElementById('ribbon');

const SECONDS_PER_TURN = 20;   // change this to make the cards faster or slower
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- responsive sizes ---------- */
let W, H, cardW, radius, depth, lift;

function resize() {
    W = stage.clientWidth;
    H = stage.clientHeight;
    // card height is about 1.4 x its width plus the title
    cardW  = Math.max(90, Math.min(210, W * 0.32, H * 0.31));
    radius = Math.min((W - cardW) / 2 - 8, cardW * 2.1);
    const cardH = cardW * 1.6;
    lift  = Math.max(0, Math.min(H * 0.29, (H - cardH) / 2 - 8));
    depth = cardW * 5;   // perspective strength
    stage.style.setProperty('--card-w', cardW + 'px');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width  = W * dpr;
    canvas.height = H * dpr;
}
new ResizeObserver(resize).observe(stage);
resize();

/* ---------- cards revolving around the ribbon ---------- */
function placeCards(turn) {
    cards.forEach((card, i) => {
        const a = turn + i * (Math.PI * 2 / cards.length);
        const front = Math.cos(a);                      // 1 = nearest, -1 = farthest
        const scale = depth / (depth + radius * (1 - front));
        const x = Math.sin(a) * radius * (0.35 + 0.65 * scale) / (0.35 + 0.65 * depth / (depth + radius));
        const y = front * lift;                         // tilted orbit: near is low, far is high
        const tilt = Math.sin(a) * 32;                  // cards angle in 3D but stay readable
        card.style.transform =
            `translate(-50%,-50%) translate(${x}px,${y}px) scale(${scale}) perspective(900px) rotateY(${tilt}deg)`;
        card.style.zIndex = front > 0.1 ? 101 + Math.round(front * 50) : 50 + Math.round(front * 40);
        card.style.filter = `brightness(${0.86 + 0.14 * (front + 1) / 2})`;
    });
}

/* ---------- glossy 3D ribbon (plain WebGL, no libraries) ---------- */
const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });

const vertexCode = `
attribute vec3 center, side, up;
attribute vec2 uv;               // x: along the loop, y: around the band
uniform mediump float time;
uniform float spin, aspect, size;
varying vec3 vN, vP;
varying vec2 vUv;

vec3 turnY(vec3 v, float a){ return vec3(cos(a)*v.x + sin(a)*v.z, v.y, -sin(a)*v.x + cos(a)*v.z); }
vec3 turnX(vec3 v, float a){ return vec3(v.x, cos(a)*v.y - sin(a)*v.z, sin(a)*v.y + cos(a)*v.z); }

void main(){
    float twist = uv.x * 2.0 + time * 0.7;
    vec3 A = cos(twist)*side + sin(twist)*up;
    vec3 B = -sin(twist)*side + cos(twist)*up;
    float wide = 0.21 + 0.05 * sin(uv.x * 3.0 + time);
    float thin = 0.05;
    vec3 p = center + A * cos(uv.y) * wide + B * sin(uv.y) * thin;
    vec3 n = normalize(A * cos(uv.y) / wide + B * sin(uv.y) / thin);

    p = turnX(turnY(p, spin), 0.28);
    n = turnX(turnY(n, spin), 0.28);
    p.y += sin(time * 0.9) * 0.04;      // gentle floating

    vN = n; vP = p; vUv = uv;
    float w = 4.0 - p.z;                // camera distance
    gl_Position = vec4(p.x * size * 4.0 / aspect, p.y * size * 4.0, -p.z * w * 0.3, w);
}`;

const fragmentCode = `
precision mediump float;
uniform mediump float time;
varying vec3 vN, vP;
varying vec2 vUv;

float shine(vec3 r, vec3 light, float power){ return pow(max(dot(r, normalize(light)), 0.0), power); }

void main(){
    vec3 N = normalize(vN);
    vec3 V = normalize(vec3(0.0, 0.0, 4.0) - vP);
    if (dot(N, V) < 0.0) N = -N;
    vec3 R = reflect(-V, N);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.2);
    float wave = 0.5 + 0.5 * sin(vUv.x * 2.0 + N.y * 2.5 + N.x * 1.5 - time * 0.35);

    // body: black fading into deep purple
    vec3 color = mix(vec3(0.015,0.005,0.035), vec3(0.20,0.02,0.36), wave);
    // coloured light reflected in the glass
    color += vec3(0.75,0.05,0.85) * pow(max(sin(R.y * 5.0 + vUv.x * 2.0 + time * 0.4), 0.0), 5.0) * 0.55;
    color += vec3(0.15,0.35,1.00) * shine(R, vec3(-0.8, 0.2, 0.5), 6.0) * 0.65;
    color += vec3(1.00,0.45,0.35) * shine(R, vec3( 0.2,-0.9, 0.4), 12.0) * 0.75;
    // bright edges keep the dark ribbon visible on the black background
    color += rim * mix(vec3(0.65,0.20,1.00), vec3(0.35,0.70,1.00), wave) * 1.25;
    // sharp glossy highlights
    float gloss = shine(R, vec3(-0.5, 0.7, 0.5), 70.0)
                + shine(R, vec3( 0.7, 0.3, 0.6), 130.0);
    gloss += smoothstep(0.82, 0.85, R.y) * (1.0 - smoothstep(0.87, 0.91, R.y)) * 0.55;  // light strip
    color += gloss * vec3(0.92,0.88,1.00);

    float alpha = clamp(0.90 + rim * 0.1 + gloss, 0.0, 1.0);
    gl_FragColor = vec4(min(color, 1.0) * alpha, alpha);
}`;

let drawRibbon = () => {};

function setupRibbon() {
    const program = gl.createProgram();
    [[gl.VERTEX_SHADER, vertexCode], [gl.FRAGMENT_SHADER, fragmentCode]].forEach(([type, code]) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
    });
    gl.linkProgram(program);
    gl.useProgram(program);

    // the ribbon follows an infinity (figure eight) loop
    const path = t => [Math.cos(t), 0.42 * Math.sin(2 * t), 0.3 * Math.sin(t)];
    const norm = v => { const l = Math.hypot(...v); return v.map(c => c / l); };
    const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

    const ALONG = 320, AROUND = 40, data = [], index = [];
    for (let i = 0; i <= ALONG; i++) {
        const t = i / ALONG * Math.PI * 2;
        const c = path(t), before = path(t - 0.001), after = path(t + 0.001);
        const tangent = norm(after.map((v, k) => v - before[k]));
        const side = norm(cross([0, 0, 1], tangent));
        const up = cross(tangent, side);
        for (let j = 0; j <= AROUND; j++) data.push(...c, ...side, ...up, t, j / AROUND * Math.PI * 2);
    }
    for (let i = 0; i < ALONG; i++) {
        for (let j = 0; j < AROUND; j++) {
            const a = i * (AROUND + 1) + j, b = a + AROUND + 1;
            index.push(a, b, a + 1, b, b + 1, a + 1);
        }
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
    [['center', 3, 0], ['side', 3, 3], ['up', 3, 6], ['uv', 2, 9]].forEach(([name, n, offset]) => {
        const loc = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 44, offset * 4);
    });

    const u = Object.fromEntries(['time', 'spin', 'aspect', 'size']
        .map(n => [n, gl.getUniformLocation(program, n)]));
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    drawRibbon = time => {
        // ribbon half-width in pixels, kept inside the screen
        const half = Math.min(W * 0.40, H * 0.55, 430);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform1f(u.time, time);
        gl.uniform1f(u.spin, Math.sin(time * 0.35) * 0.6);
        gl.uniform1f(u.aspect, W / H);
        gl.uniform1f(u.size, half / (H / 2) / 1.2);
        gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
    };
}
if (gl) setupRibbon();

/* ---------- animation ---------- */
let turn = 0.45, last = null, clock = 0, paused = false;

// cards stop while the mouse or keyboard is on one, so it is easy to click
cards.forEach(card => {
    card.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') paused = true; });
    card.addEventListener('pointerleave', () => paused = false);
    card.addEventListener('focus', () => {
        if (!card.matches(':focus-visible')) return;
        paused = true;
        turn = -cards.indexOf(card) * (Math.PI * 2 / cards.length);   // bring it to the front
    });
    card.addEventListener('blur', () => paused = false);
});

// background shifts a little with the mouse for extra 3D depth
if (!calm) addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const root = document.documentElement.style;
    root.setProperty('--mx', (0.5 - e.clientX / innerWidth) * 24 + 'px');
    root.setProperty('--my', (0.5 - e.clientY / innerHeight) * 16 + 'px');
});

function frame(now) {
    const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;
    const speed = calm ? 0.25 : 1;
    clock += dt * speed;
    if (!paused) turn += dt * speed * Math.PI * 2 / SECONDS_PER_TURN;
    placeCards(turn);
    drawRibbon(clock);
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
