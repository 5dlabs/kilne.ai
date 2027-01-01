/* Kilne · SuperBot Live Interactive Orb Engine
 * Builds on SuperBotOrbShader (red filament shader) + SuperBotVoice (Drift, FlickerSim, SpeechSim, VoiceSource).
 * Provides WebGL rendering with automatic Canvas2D fallback, unified Pointer/Touch/Scroll/Keyboard/Mic/Demo-Audio
 * interaction, prefers-reduced-motion support, and deterministic test hooks.
 */
(() => {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clamp01 = (v) => clamp(v, 0, 1);

  function createCanvas2DRenderer(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    return {
      kind: "canvas2d",
      resize(w, h) {
        canvas.width = w;
        canvas.height = h;
      },
      render(st, w, h) {
        ctx.fillStyle = "#050404";
        ctx.fillRect(0, 0, w, h);
        const cx = w * 0.5;
        const cy = h * 0.5;
        const minDim = Math.min(w, h);
        const baseR = minDim * 0.31 * (1 + 0.02 * st.breath + 0.075 * st.level + 0.035 * st.bass);

        // Outer crimson halo
        const halo = ctx.createRadialGradient(cx, cy, baseR * 0.65, cx, cy, baseR * 1.65);
        const glowAlpha = clamp(0.18 + 0.28 * st.level + 0.06 * st.breath, 0, 0.72);
        halo.addColorStop(0, `rgba(255, 58, 16, ${glowAlpha.toFixed(3)})`);
        halo.addColorStop(0.55, `rgba(184, 14, 6, ${(glowAlpha * 0.45).toFixed(3)})`);
        halo.addColorStop(1, "rgba(5, 4, 4, 0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * 1.65, 0, Math.PI * 2);
        ctx.fill();

        // Near-black body clipped to sphere
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
        ctx.clip();

        const body = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseR);
        body.addColorStop(0, "#200504");
        body.addColorStop(0.75, "#0c0202");
        body.addColorStop(1, "#050101");
        ctx.fillStyle = body;
        ctx.fillRect(cx - baseR, cy - baseR, baseR * 2, baseR * 2);

        // Swirling red filaments (reduced motion drops swirl rotation)
        const layers = 18;
        ctx.globalCompositeOperation = "lighter";
        for (let i = 0; i < layers; i++) {
          const frac = i / layers;
          const ang = st.flow * 0.35 + frac * Math.PI * 2 + Math.sin(st.off[0] + i * 1.7) * 0.9;
          const rad = baseR * (0.18 + 0.72 * frac);
          const ox = cx + Math.cos(ang) * rad * 0.32 + st.core[0] * baseR * 0.45;
          const oy = cy + Math.sin(ang) * rad * 0.32 - st.core[1] * baseR * 0.45;
          const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, baseR * (0.48 - 0.18 * frac));
          const a = clamp((0.12 + 0.14 * st.level + 0.06 * st.high) * (1 - frac * 0.5), 0.03, 0.42);
          if (st.flick > 0.08 && i % 5 === 0) {
            const fa = a * st.flick * 0.85;
            g.addColorStop(0, `rgba(112, 76, 255, ${fa.toFixed(3)})`);
            g.addColorStop(1, "rgba(112, 76, 255, 0)");
          } else {
            g.addColorStop(0, `rgba(255, 72, 18, ${a.toFixed(3)})`);
            g.addColorStop(0.55, `rgba(184, 12, 4, ${(a * 0.55).toFixed(3)})`);
            g.addColorStop(1, "rgba(120, 4, 2, 0)");
          }
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(ox, oy, baseR * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }

        // Hot red-orange core
        const coreX = cx + st.core[0] * baseR;
        const coreY = cy - st.core[1] * baseR;
        const coreR = baseR * (0.42 + 0.16 * st.level);
        const cg = ctx.createRadialGradient(coreX, coreY, 0, coreX, coreY, coreR);
        cg.addColorStop(
          0,
          `rgba(255, 196, 130, ${clamp(0.72 + 0.25 * st.level, 0, 1).toFixed(3)})`,
        );
        cg.addColorStop(
          0.28,
          `rgba(255, 74, 18, ${clamp(0.58 + 0.3 * st.level, 0, 0.95).toFixed(3)})`,
        );
        cg.addColorStop(1, "rgba(184, 8, 2, 0)");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(coreX, coreY, coreR, 0, Math.PI * 2);
        ctx.fill();

        // Crimson glass rim
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = `rgba(215, 24, 14, ${clamp(0.45 + 0.35 * st.level, 0.3, 0.85).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.5, baseR * 0.025);
        ctx.beginPath();
        ctx.arc(cx, cy, baseR - ctx.lineWidth * 0.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.restore();
      },
    };
  }

  function createWebGLRenderer(canvas) {
    if (/[?&]fallback=canvas2d/.test(location.search) || window.__FORCE_CANVAS2D) return null;
    const gl = canvas.getContext("webgl", {
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl || !window.SuperBotOrbShader) return null;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
      return sh;
    };
    const vs = compile(
      gl.VERTEX_SHADER,
      "attribute vec2 p;varying vec2 vUv;void main(){vUv=p*.5+.5;gl_Position=vec4(p,0.,1.);}",
    );
    const fs = compile(gl.FRAGMENT_SHADER, window.SuperBotOrbShader.frag);
    if (!vs || !fs) return null;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const u = {};
    for (const k of [
      "uRes",
      "uTime",
      "uFlow",
      "uLevel",
      "uBass",
      "uHigh",
      "uBreath",
      "uWarm",
      "uRipple",
      "uCore",
      "uOff",
      "uFlick",
    ]) {
      u[k] = gl.getUniformLocation(prog, k);
    }

    return {
      kind: "webgl",
      resize(w, h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      },
      render(st, w, h) {
        gl.uniform2f(u.uRes, w, h);
        gl.uniform1f(u.uTime, st.time);
        gl.uniform1f(u.uFlow, st.flow);
        gl.uniform1f(u.uLevel, st.level);
        gl.uniform1f(u.uBass, st.bass);
        gl.uniform1f(u.uHigh, st.high);
        gl.uniform1f(u.uBreath, st.breath);
        gl.uniform1f(u.uWarm, st.warm);
        gl.uniform1f(u.uRipple, st.ripple);
        gl.uniform2f(u.uCore, st.core[0], st.core[1]);
        gl.uniform3f(u.uOff, st.off[0], st.off[1], st.off[2]);
        gl.uniform1f(u.uFlick, st.flick);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
    };
  }

  class InteractiveOrb {
    constructor(opts) {
      this.stage = opts.stage;
      this.canvas = opts.canvas;
      this.simulateIdle = opts.simulateIdle === true;
      this.seed = opts.seed != null ? opts.seed >>> 0 : SuperBotVoice.makeSeed();
      this.eng = new SuperBotVoice.OrbEngine({ seed: this.seed, simulate: this.simulateIdle });
      this.renderer = createWebGLRenderer(this.canvas) || createCanvas2DRenderer(this.canvas);
      this.reduced = !!(
        window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches
      );
      if (window.matchMedia) {
        matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", (e) => {
          this.reduced = e.matches;
          this.eng.reduced = e.matches;
        });
      }

      // Live interaction state (critically damped / spring smoothed every frame)
      this.pointers = new Map();
      this.dragging = false;
      this.lastPt = null;
      this.pinchBase = null;

      this.rotOffset = 0;
      this.rotVel = 0;
      this.throwSwirl = 0;

      this.coreOffsetX = 0;
      this.coreOffsetY = 0;
      this.coreTargetX = 0;
      this.coreTargetY = 0;
      this.coreVelX = 0;
      this.coreVelY = 0;

      this.hoverProx = 0;
      this.hoverTarget = 0;
      this.hoverDirX = 0;
      this.hoverDirY = 0;

      this.pressPulse = 0;
      this.pressTarget = 0;
      this.pressDownAt = 0;
      this.pressUpAt = 0;

      this.pinchEnergy = 0;
      this.pinchTarget = 0;

      this.scrollPhase = 0;
      this.scrollStretch = 0;
      this.scrollTurb = 0;
      this._lastScrollY = window.scrollY || 0;
      this._lastScrollT = performance.now();

      this.intensity = 0;
      this.extraFlick = 0;
      this.extraFlickEnd = 0;
      this.extraFlickDur = 0.8;
      this.extraFlickStart = 0;
      this.extraFlickAmp = 0;
      this.lastInputAt = -10000;

      // Live generated fake-speech response (keyboard / post-mic)
      this.replySim = null;
      this.replyStart = 0;
      this.replyEnd = 0;
      this.replyActive = false;
      this._wasMicTalking = false;
      this._micQuietSince = 0;

      // Audio demo state
      this._demoBuf = null;
      this.demoPlaying = false;
      this.lastFrameState = null;
      this.frames = 0;
      this._scale = 1;
      this._lastNow = 0;

      this._bindEvents();
      this.resize();
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.stage);
      this._raf = requestAnimationFrame((now) => this._loop(now));
    }

    _markInput(boost = 0.15) {
      const now = performance.now();
      this.lastInputAt = now;
      this.intensity = clamp01(this.intensity + boost);
      // Intense interaction can briefly raise violet flicker chance, decaying back to idle 6%
      if (this.intensity > 0.55 && now > this.extraFlickEnd + 1800) {
        const r = Math.random();
        if (r < 0.35 * this.intensity) {
          this.extraFlickStart = now;
          this.extraFlickDur = 550 + Math.random() * 850;
          this.extraFlickEnd = now + this.extraFlickDur;
          this.extraFlickAmp = 0.5 + 0.4 * Math.random();
        }
      }
    }

    triggerFakeSpeech(now = performance.now()) {
      const s = (this.seed ^ Math.imul((now | 0) + 1, 2654435761)) >>> 0;
      this.replySim = new SuperBotVoice.SpeechSim(s);
      this.replyStart = now;
      // Play a generated burst of 2-5.5s (random phrases of 2-10 words inside SpeechSim)
      this.replyEnd = now + 2600 + (s % 2800);
      this.replyActive = true;
      this._markInput(0.32);
    }

    nudgeRotation(dx, dy) {
      this.rotVel += dx * 2.4;
      this.coreTargetX = clamp(this.coreTargetX + dx * 0.14, -0.32, 0.32);
      this.coreTargetY = clamp(this.coreTargetY - dy * 0.14, -0.32, 0.32);
      this.throwSwirl = clamp(this.throwSwirl + Math.hypot(dx, dy) * 0.7, 0, 3.0);
      this._markInput(0.25);
    }

    applyPinch(scaleDelta) {
      this.pinchTarget = clamp(this.pinchTarget + scaleDelta * 0.75, 0, 1.0);
      this._markInput(0.3);
    }

    applyPress(down) {
      const now = performance.now();
      if (down) {
        this.pressTarget = 1;
        this.pressDownAt = now;
        this._markInput(0.25);
      } else {
        this.pressTarget = 0;
        this.pressUpAt = now;
      }
    }

    _bindEvents() {
      const el = this.stage;
      el.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button, a")) return;
        el.setPointerCapture?.(e.pointerId);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.applyPress(true);
        if (this.pointers.size === 1) {
          this.dragging = true;
          this.lastPt = { x: e.clientX, y: e.clientY };
        } else if (this.pointers.size === 2) {
          const pts = [...this.pointers.values()];
          this.pinchBase = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        }
      });

      el.addEventListener("pointermove", (e) => {
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const nx = (e.clientX - cx) / Math.max(rect.width * 0.5, 1);
        const ny = (e.clientY - cy) / Math.max(rect.height * 0.5, 1);
        const dist = Math.hypot(nx, ny);
        this.hoverTarget = clamp01(1.15 - dist * 0.75);
        this.hoverDirX = clamp(nx, -1, 1);
        this.hoverDirY = clamp(-ny, -1, 1);

        if (this.pointers.has(e.pointerId)) {
          this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (this.pointers.size >= 2 && this.pinchBase) {
            const pts = [...this.pointers.values()];
            const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            const ratio = (d - this.pinchBase) / Math.max(this.pinchBase, 40);
            this.pinchTarget = clamp(ratio * 1.4, 0, 1);
            this._markInput(0.18);
          } else if (this.dragging && this.lastPt) {
            const dx = (e.clientX - this.lastPt.x) / Math.max(rect.width, 1);
            const dy = (e.clientY - this.lastPt.y) / Math.max(rect.height, 1);
            this.lastPt = { x: e.clientX, y: e.clientY };
            this.rotOffset += dx * 5.2;
            this.rotVel = dx * 28;
            this.coreTargetX = clamp(this.coreTargetX + dx * 0.85, -0.35, 0.35);
            this.coreTargetY = clamp(this.coreTargetY - dy * 0.85, -0.35, 0.35);
            const spd = Math.hypot(dx, dy) * 35;
            this.throwSwirl = clamp(this.throwSwirl + spd * 0.35, 0, 3.5);
            this._markInput(clamp(spd * 0.14, 0.05, 0.35));
          }
        } else {
          this._markInput(0.02);
        }
      });

      const endPointer = (e) => {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) this.pinchBase = null;
        if (this.pointers.size === 0) {
          this.dragging = false;
          this.lastPt = null;
          this.applyPress(false);
          this.coreTargetX = 0;
          this.coreTargetY = 0;
        }
      };
      el.addEventListener("pointerup", endPointer);
      el.addEventListener("pointercancel", endPointer);
      el.addEventListener("pointerleave", () => {
        if (!this.dragging) {
          this.hoverTarget = 0;
        }
      });

      // Keyboard: Enter/Space/printable -> live fake speech; arrows -> rotation nudge
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.applyPress(true);
          setTimeout(() => this.applyPress(false), 120);
          this.triggerFakeSpeech();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          this.nudgeRotation(-0.45, 0);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          this.nudgeRotation(0.45, 0);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          this.nudgeRotation(0, -0.45);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          this.nudgeRotation(0, 0.45);
        } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
          this.triggerFakeSpeech();
        }
      });

      // Scroll velocity + position -> breathing phase & turbulence
      const onScroll = () => {
        const now = performance.now();
        const y = window.scrollY || 0;
        const dt = Math.max(8, now - this._lastScrollT) / 1000;
        const dy = y - this._lastScrollY;
        const vel = dy / dt;
        this._lastScrollY = y;
        this._lastScrollT = now;
        this.scrollPhase += dy * 0.0045;
        this.scrollStretch = clamp(this.scrollStretch + vel * 0.00025, -0.5, 0.5);
        this.scrollTurb = clamp(this.scrollTurb + Math.abs(vel) * 0.00035, 0, 1.2);
        this._markInput(clamp(Math.abs(vel) * 0.00012, 0.02, 0.22));
      };
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener(
        "wheel",
        (e) => {
          const mag = Math.abs(e.deltaY);
          this.scrollPhase += e.deltaY * 0.003;
          this.scrollTurb = clamp(this.scrollTurb + mag * 0.0025, 0, 1.2);
          this._markInput(clamp(mag * 0.001, 0.02, 0.2));
        },
        { passive: true },
      );
    }

    async loadDemoBuffer() {
      if (this._demoBuf) return this._demoBuf;
      const ctx = this.eng.voice._ensureCtx();
      let arrBuf;
      if (window.SUPERBOT_DEMO_MP3) {
        const bin = atob(window.SUPERBOT_DEMO_MP3.split(",")[1]);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        arrBuf = u8.buffer;
      } else {
        const res = await fetch("/splash/audio/superbot-demo.mp3");
        arrBuf = await res.arrayBuffer();
      }
      this._demoBuf = await ctx.decodeAudioData(arrBuf);
      return this._demoBuf;
    }

    async playDemo(onStateChange) {
      if (this.demoPlaying) {
        this.eng.voice.stopBuffer();
        this.demoPlaying = false;
        onStateChange?.(false);
        return;
      }
      this.demoPlaying = true;
      onStateChange?.(true);
      const buf = await this.loadDemoBuffer();
      await this.eng.voice.playBuffer(buf);
      this.demoPlaying = false;
      onStateChange?.(false);
    }

    async toggleMic(onStateChange) {
      if (this.eng.voice.micActive) {
        this.eng.voice.disableMic();
        onStateChange?.(false);
        return false;
      }
      await this.eng.voice.enableMic();
      onStateChange?.(true);
      return true;
    }

    resize() {
      if (!this.renderer) return;
      const rect = this.stage.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * this._scale;
      const w = Math.max(64, Math.round(rect.width * dpr));
      const h = Math.max(64, Math.round(rect.height * dpr));
      this.renderer.resize(w, h);
    }

    _loop(now) {
      const dt = this._lastNow ? clamp((now - this._lastNow) / 1000, 0.001, 0.06) : 1 / 60;
      this._lastNow = now;
      const idleSec = (now - this.lastInputAt) / 1000;

      // Press envelope: 120 ms in, 180 ms out
      const pressRate = this.pressTarget > this.pressPulse ? 1 / 0.12 : 1 / 0.18;
      this.pressPulse +=
        (this.pressTarget - this.pressPulse) * (1 - Math.exp(-pressRate * dt * 2.6));

      // Hover & pinch easing
      this.hoverProx += (this.hoverTarget - this.hoverProx) * (1 - Math.exp(-7.5 * dt));
      if (idleSec > 4.0) {
        this.pinchTarget *= Math.exp(-1.5 * dt);
        this.coreTargetX *= Math.exp(-2.0 * dt);
        this.coreTargetY *= Math.exp(-2.0 * dt);
      }
      this.pinchEnergy += (this.pinchTarget - this.pinchEnergy) * (1 - Math.exp(-6.0 * dt));

      // Spring-damper for core offset + rotation inertia
      const springK = this.dragging ? 42 : 18;
      const damp = this.dragging ? 12 : 7.2;
      const ax = (this.coreTargetX - this.coreOffsetX) * springK - this.coreVelX * damp;
      const ay = (this.coreTargetY - this.coreOffsetY) * springK - this.coreVelY * damp;
      this.coreVelX += ax * dt;
      this.coreVelY += ay * dt;
      this.coreOffsetX += this.coreVelX * dt;
      this.coreOffsetY += this.coreVelY * dt;

      if (!this.dragging) {
        this.rotOffset += this.rotVel * dt;
        this.rotVel *= Math.exp(-3.4 * dt);
        if (idleSec > 4.0) this.rotOffset *= Math.exp(-0.8 * dt);
      }
      this.throwSwirl *= Math.exp(-1.8 * dt);
      this.scrollStretch *= Math.exp(-2.8 * dt);
      this.scrollTurb *= Math.exp(-2.6 * dt);
      this.intensity *= Math.exp(-0.75 * dt);

      // Base seeded drift + audio/mic engine
      const base = this.eng.step(now);

      // Detect end of live mic utterance -> auto fake-speech reply
      if (this.eng.voice.micActive) {
        if (base.level > 0.18) {
          this._wasMicTalking = true;
          this._micQuietSince = 0;
          this._markInput(0.08);
        } else if (this._wasMicTalking) {
          if (!this._micQuietSince) this._micQuietSince = now;
          if (now - this._micQuietSince > 700) {
            this._wasMicTalking = false;
            this._micQuietSince = 0;
            this.triggerFakeSpeech(now);
          }
        }
      }

      // Generated fake-speech envelope (keyboard or post-mic)
      let replyLevel = 0,
        replyBass = 0,
        replyHigh = 0;
      if (this.replyActive && this.replySim) {
        if (now > this.replyEnd) {
          this.replyActive = false;
        } else {
          const [rl, rb, rh] = this.replySim.at((now - this.replyStart) / 1000);
          replyLevel = rl;
          replyBass = rb;
          replyHigh = rh;
        }
      }

      // Direct audio peak tracking (1-frame responsiveness for AnalyserNode and mic/feed sync)
      const audioLive = this.eng.voice.playing || this.eng.voice.micActive || !!this.eng.voice.feed;
      let directLevel = base.level;
      if (this.eng.voice.feed) {
        directLevel = Math.max(base.level, clamp01(this.eng.voice.feed.level));
      } else if (audioLive && this.eng.voice._an) {
        const td = this.eng.voice._td;
        let sum = 0;
        for (let i = 0; i < td.length; i++) {
          const s = (td[i] - 128) / 128;
          sum += s * s;
        }
        const instantRms = Math.min(1, Math.sqrt(sum / td.length) * 5.8);
        directLevel = Math.max(base.level, instantRms);
      }

      // Extra brief violet flicker under heavy interaction
      let extraF = 0;
      if (now >= this.extraFlickStart && now <= this.extraFlickEnd) {
        const u = (now - this.extraFlickStart) / this.extraFlickDur;
        const s = Math.sin(Math.PI * u);
        extraF = this.extraFlickAmp * s * s;
      }

      const swirlScale = this.reduced ? 0.0 : 1.0;
      const combinedLevel = clamp01(
        Math.max(directLevel, replyLevel) +
          this.hoverProx * 0.16 +
          this.pressPulse * 0.28 +
          this.pinchEnergy * 0.34 +
          this.scrollTurb * 0.14,
      );
      const combinedBass = clamp01(
        Math.max(base.bass, replyBass) + this.pressPulse * 0.25 + this.pinchEnergy * 0.2,
      );
      const combinedHigh = clamp01(
        Math.max(base.high, replyHigh) + this.scrollTurb * 0.22 + this.hoverProx * 0.12,
      );
      const breathVal = clamp01(
        0.5 +
          0.5 *
            Math.sin(
              Math.asin(clamp(base.breath * 2 - 1, -1, 1)) + this.scrollPhase + this.scrollStretch,
            ),
      );
      const flowVal = this.reduced
        ? 0.0
        : (base.flow +
            this.rotOffset +
            this.throwSwirl * 0.65 +
            this.pinchEnergy * 0.8 +
            this.scrollTurb * 0.5) *
          swirlScale;

      const finalState = {
        time: base.time,
        flow: flowVal,
        level: combinedLevel,
        bass: combinedBass,
        high: combinedHigh,
        breath: breathVal,
        warm: clamp(
          base.warm + this.hoverProx * 0.35 + this.pressPulse * 0.25 + this.pinchEnergy * 0.3,
          -1,
          1,
        ),
        ripple: clamp(base.ripple + this.scrollTurb * 0.45 + this.pressPulse * 0.3, 0.4, 2.6),
        core: [
          clamp(
            base.core[0] + this.coreOffsetX + this.hoverDirX * this.hoverProx * 0.08,
            -0.45,
            0.45,
          ),
          clamp(
            base.core[1] + this.coreOffsetY + this.hoverDirY * this.hoverProx * 0.08,
            -0.45,
            0.45,
          ),
        ],
        off: base.off,
        flick: clamp01(Math.max(base.flick, extraF)),
        rotOffset: this.rotOffset,
        coreOffset: [this.coreOffsetX, this.coreOffsetY],
        hoverProx: this.hoverProx,
        pressPulse: this.pressPulse,
        pinchEnergy: this.pinchEnergy,
        scrollPhase: this.scrollPhase,
        scrollTurb: this.scrollTurb,
        replyActive: this.replyActive,
        intensity: this.intensity,
        reduced: this.reduced,
        renderer: this.renderer ? this.renderer.kind : "none",
        seed: this.seed,
      };

      this.lastFrameState = finalState;
      this.frames++;
      if (this.renderer) {
        this.renderer.render(finalState, this.canvas.width, this.canvas.height);
      }
      this._raf = requestAnimationFrame((t) => this._loop(t));
    }
  }

  window.KilneInteractiveOrb = InteractiveOrb;
})();
