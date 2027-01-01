var SuperBotVoice = (() => {
  var x = Object.defineProperty;
  var k = Object.getOwnPropertyDescriptor;
  var C = Object.getOwnPropertyNames;
  var D = Object.prototype.hasOwnProperty;
  var E = (a, s) => {
      for (var t in s) x(a, t, { get: s[t], enumerable: !0 });
    },
    B = (a, s, t, e) => {
      if ((s && typeof s == "object") || typeof s == "function")
        for (let n of C(s))
          !D.call(a, n) &&
            n !== t &&
            x(a, n, { get: () => s[n], enumerable: !(e = k(s, n)) || e.enumerable });
      return a;
    };
  var T = (a) => B(x({}, "__esModule", { value: !0 }), a);
  var F = {};
  E(F, {
    Drift: () => M,
    FlickerSim: () => _,
    OrbEngine: () => v,
    SpeechSim: () => w,
    VoiceSource: () => g,
    createMicButton: () => I,
    isEmbed: () => A,
    makeSeed: () => y,
    rng: () => f,
  });
  var m = Math.PI * 2;
  var b = (a) => Math.min(1, Math.max(0, a));
  function y() {
    let a = /[?&]seed=([^&]+)/.exec(location.search);
    if (a) {
      let t = parseInt(a[1], 10);
      if (isFinite(t)) return t >>> 0;
      let e = 2166136261;
      for (let n of a[1]) e = Math.imul(e ^ n.charCodeAt(0), 16777619);
      return e >>> 0;
    }
    let s = new Uint32Array(1);
    return (crypto.getRandomValues(s), s[0]);
  }
  function f(a) {
    let s = a >>> 0;
    return () => {
      s = (s + 1831565813) >>> 0;
      let t = s;
      return (
        (t = Math.imul(t ^ (t >>> 15), t | 1)),
        (t ^= t + Math.imul(t ^ (t >>> 7), t | 61)),
        ((t ^ (t >>> 14)) >>> 0) / 4294967296
      );
    };
  }
  var A = () => /[?&]embed=1/.test(location.search);
  function S(a) {
    let s = f(a),
      t = Array.from({ length: 256 }, () => s() * 2 - 1);
    return (e) => {
      let n = Math.floor(e),
        h = e - n,
        i = h * h * (3 - 2 * h);
      return t[n & 255] * (1 - i) + t[(n + 1) & 255] * i;
    };
  }
  var _ = class {
      constructor(s) {
        ((this.r = f((s ^ 252822755) >>> 0)), (this.e = []), (this.cursor = 3 + this.r() * 8));
      }
      at(s) {
        let t = this.r;
        for (; this.cursor < s + 30;) {
          let o = 0.5 + t() * 1.2;
          (this.e.push({ t0: this.cursor, dur: o, amp: 0.55 + 0.45 * t() }),
            (this.cursor += o + 4 - Math.log(1 - t()) * 11));
        }
        let e = this.e,
          n = 0,
          h = e.length - 1,
          i = -1;
        for (; n <= h;) {
          let o = (n + h) >> 1;
          e[o].t0 <= s ? ((i = o), (n = o + 1)) : (h = o - 1);
        }
        if (i < 0 || s > e[i].t0 + e[i].dur) return 0;
        let r = (s - e[i].t0) / e[i].dur,
          l = Math.sin(Math.PI * r);
        return e[i].amp * l * l;
      }
    },
    M = class {
      constructor(s) {
        this.seed = s >>> 0;
        let t = f(this.seed ^ 2779096485);
        this.off = [t() * 300, t() * 300, t() * 300];
        let e = (h) => h.map((i) => ({ w: m / (i * (0.85 + 0.3 * t())), ph: t() * m })),
          n = {
            swirl: [37, 61, 97],
            coreX: [29, 47, 83],
            coreY: [31, 53, 89],
            ripple: [41, 67, 101],
            warm: [43, 71, 113],
          };
        ((this.p = {}), (this.n = {}));
        for (let h in n)
          ((this.p[h] = e(n[h])),
            (this.n[h] = S(this.seed ^ (h.length * 7919 + h.charCodeAt(0) * 104729))));
        ((this.bp = e([41.3, 23.7])),
          (this.j = [t() * 100, t() * 100, t() * 100, t() * 100]),
          (this.k = Object.keys(n)),
          (this.flk = new _(this.seed)));
      }
      _v(s, t) {
        let e = this.p[s],
          n =
            0.5 * Math.sin(e[0].w * t + e[0].ph) +
            0.3 * Math.sin(e[1].w * t + e[1].ph) +
            0.2 * Math.sin(e[2].w * t + e[2].ph);
        return Math.max(-1, Math.min(1, 0.6 * n + 0.55 * this.n[s](t * 0.045 + this.j[0])));
      }
      at(s) {
        let t =
            (m * s) / 6.9 +
            1.1 * Math.sin(this.bp[0].w * s + this.bp[0].ph) +
            0.6 * Math.sin(this.bp[1].w * s + this.bp[1].ph),
          e = this.j;
        return {
          swirl: 1 + 0.38 * this._v("swirl", s),
          core: [
            0.07 +
              0.05 * this._v("coreX", s) +
              0.003 * (Math.sin(s * 13.7 + e[0]) + Math.sin(s * 23.1 + e[1])),
            -0.03 +
              0.045 * this._v("coreY", s) +
              0.003 * (Math.sin(s * 17.3 + e[2]) + Math.sin(s * 29.9 + e[3])),
          ],
          ripple: 1 + 0.55 * this._v("ripple", s),
          warm: 0.85 * this._v("warm", s),
          breath: 0.5 + 0.5 * Math.sin(t),
          jit: 0.012 * (Math.sin(s * 31.7 + e[1]) * 0.6 + Math.sin(s * 47.3 + e[2]) * 0.4),
          flick: this.flk.at(s),
          off: this.off,
        };
      }
    },
    w = class {
      constructor(s) {
        ((this.r = f((s ^ 2654435769) >>> 0)), (this.w = []), (this.cursor = 0.4 + this.r() * 1.6));
      }
      _extend(s) {
        let t = this.r;
        for (; this.cursor < s;) {
          let e = 2 + Math.floor(t() * 9),
            n = 0.5 + 0.5 * t();
          for (let h = 0; h < e; h++) {
            let i = 0.12 + t() * 0.42,
              r = t() < 0.3 ? 0.55 + 0.45 * t() : 0.08 + 0.4 * t();
            ((n = 0.65 * n + 0.35 * (0.3 + 0.7 * t())),
              this.w.push({
                t0: this.cursor,
                dur: i,
                amp: Math.min(1, n * (0.7 + 0.5 * t())),
                sib: r,
                syl: 3.5 + 4.5 * t(),
                ph: t() * m,
                bass: 0.35 + 0.65 * t(),
              }),
              (this.cursor += i + 0.025 + t() * 0.17 + (t() < 0.1 ? 0.35 + t() * 0.5 : 0)));
          }
          this.cursor += 1.1 + t() * t() * 6;
        }
      }
      at(s) {
        this._extend(s + 15);
        let t = this.w,
          e = 0,
          n = t.length - 1,
          h = -1;
        for (; e <= n;) {
          let c = (e + n) >> 1;
          t[c].t0 <= s ? ((h = c), (e = c + 1)) : (n = c - 1);
        }
        if (h < 0 || s > t[h].t0 + t[h].dur) return [0, 0, 0];
        let i = t[h],
          r = (s - i.t0) / i.dur,
          l =
            Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, r))), 0.6) *
            (0.55 + 0.45 * Math.abs(Math.sin(Math.PI * i.syl * (s - i.t0) + i.ph))),
          o = i.amp * l;
        return [
          o * 0.95,
          o * i.bass * (1.1 - 0.6 * i.sib),
          o * i.sib * (0.6 + 0.4 * Math.abs(Math.sin(s * 61 + i.ph))),
        ];
      }
    },
    g = class {
      constructor(s = {}) {
        ((this.simulate = s.simulate !== !1),
          (this.seed = s.seed != null ? s.seed >>> 0 : y()),
          (this.speech = new w(this.seed)),
          (this.level = 0),
          (this.bass = 0),
          (this.high = 0),
          (this.micActive = !1),
          (this.playing = !1),
          (this.feed = null),
          (this.bandMap = null),
          (this._ctx = null),
          (this._stream = null),
          (this._an = null),
          (this._td = null),
          (this._fd = null),
          (this._src = null));
      }
      _ensureCtx() {
        if (this._ctx) return this._ctx;
        let s = window.AudioContext || window.webkitAudioContext,
          t = new s(),
          e = t.createAnalyser();
        return (
          (e.fftSize = 512),
          (e.smoothingTimeConstant = 0.55),
          (this._ctx = t),
          (this._an = e),
          (this._td = new Uint8Array(e.fftSize)),
          (this._fd = new Uint8Array(e.frequencyBinCount)),
          t
        );
      }
      async enableMic() {
        if (this.micActive) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
          throw new Error("getUserMedia unavailable");
        let s = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: !0, noiseSuppression: !0, autoGainControl: !0 },
          }),
          t = this._ensureCtx();
        (t.state === "suspended" && (await t.resume()),
          (this._src = t.createMediaStreamSource(s)),
          this._src.connect(this._an),
          (this._stream = s),
          (this.micActive = !0));
      }
      disableMic() {
        this.micActive &&
          (this._stream.getTracks().forEach((s) => s.stop()),
          this._src.disconnect(),
          (this._stream = this._src = null),
          (this.micActive = !1));
      }
      async playBuffer(s) {
        let t = this._ensureCtx();
        (t.state === "suspended" && (await t.resume()),
          (this._an.minDecibels = -100),
          (this._an.maxDecibels = 0),
          (this.bandMap = { bass: [0.3, 0.68], high: [0.1, 0.45] }));
        let e = t.createBufferSource();
        return (
          (e.buffer = s),
          e.connect(this._an),
          e.connect(t.destination),
          (this.playing = !0),
          (this._bufSrc = e),
          new Promise((n) => {
            ((e.onended = () => {
              ((this.playing = !1),
                (this.bandMap = null),
                (this._an.minDecibels = -100),
                (this._an.maxDecibels = -30),
                n());
            }),
              e.start());
          })
        );
      }
      stopBuffer() {
        if (this._bufSrc) {
          try {
            this._bufSrc.stop();
          } catch {}
          this.playing = !1;
        }
      }
      update(s, t) {
        let e = 0,
          n = 0,
          h = 0;
        if (this.feed) ((e = this.feed.level), (n = this.feed.bass), (h = this.feed.high));
        else if (this._an && (this.micActive || this.playing)) {
          let r = this._an;
          r.getByteTimeDomainData(this._td);
          let l = 0;
          for (let c = 0; c < this._td.length; c++) {
            let d = (this._td[c] - 128) / 128;
            l += d * d;
          }
          ((e = Math.min(1, Math.sqrt(l / this._td.length) * 5.5)),
            r.getByteFrequencyData(this._fd));
          let o = (c, d) => {
            let p = 0;
            for (let u = c; u < d; u++) p += this._fd[u];
            return p / (d - c) / 255;
          };
          if (this.bandMap) {
            let c = this.bandMap,
              d = (p, u) => b((p - u[0]) / (u[1] - u[0]));
            ((n = d(o(1, 6), c.bass)), (h = d(o(40, 96), c.high)));
          } else ((n = Math.min(1, o(1, 6) * 1.6)), (h = Math.min(1, o(40, 96) * 3.2)));
        } else this.simulate && ([e, n, h] = this.speech.at(s));
        let i = (r, l, o, c) => r + (l - r) * (1 - Math.exp(-(l > r ? o : c) * Math.max(t, 0.001)));
        return (
          (this.level = i(this.level, e, 22, 5)),
          (this.bass = i(this.bass, n, 22, 6)),
          (this.high = i(this.high, h, 30, 9)),
          this
        );
      }
    },
    v = class {
      constructor(s = {}) {
        ((this.seed = s.seed != null ? s.seed >>> 0 : y()),
          (window.__orbSeed = this.seed),
          (this.voice = new g({ seed: this.seed, simulate: s.simulate })),
          (this.drift = new M(this.seed)),
          (this.flow = 0),
          (this._last = null),
          (this._pt = void 0),
          (this.reduced = !!(
            window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches
          )));
      }
      step(s) {
        let t = window.__ORB_TIME;
        if (
          t !== void 0 &&
          this._cache &&
          this._cacheT === t &&
          this._cacheFeed === this.voice.feed
        )
          return this._cache;
        let e = t !== void 0 ? t : s / 1e3,
          n =
            this._last == null
              ? 1 / 60
              : t !== void 0
                ? 1 / 24
                : Math.min(0.1, (s - this._last) / 1e3),
          h = t !== void 0 ? Math.max(0, e - (this._pt === void 0 ? e : this._pt)) : n;
        ((this._last = s), (this._pt = e));
        let i = this.voice.update(
            e,
            t !== void 0 && window.__ORB_FEED_DT ? window.__ORB_FEED_DT : n,
          ),
          r = this.drift.at(e),
          l = this.reduced ? 0.35 : 1,
          o = b(i.level + r.jit * (0.4 + i.level));
        return (
          (this.flow += h * l * r.swirl * (1 + 2.2 * o)),
          (this._cacheT = t),
          (this._cacheFeed = this.voice.feed),
          (this._cache = {
            time: e * l,
            flow: this.flow,
            level: o,
            bass: b(i.bass),
            high: b(i.high),
            breath: r.breath,
            warm: r.warm,
            ripple: r.ripple,
            core: r.core,
            off: r.off,
            flick: r.flick,
            dt: n,
            manual: t !== void 0,
          })
        );
      }
    },
    j =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  function I(a, s, t = {}) {
    let e = document.createElement("button");
    ((e.type = "button"),
      e.setAttribute("aria-label", "Enable microphone"),
      e.setAttribute("aria-pressed", "false"),
      (e.title = "Click to let the orb listen to your microphone"),
      (e.innerHTML = j));
    let n = "rgba(255,196,130,.40)";
    (Object.assign(e.style, {
      position: t.position || "fixed",
      right: "16px",
      bottom: "16px",
      width: "30px",
      height: "30px",
      padding: "0",
      display: "grid",
      placeItems: "center",
      borderRadius: "50%",
      cursor: "pointer",
      background: "rgba(0,0,0,.35)",
      color: n,
      border: "1px solid rgba(255,170,80,.18)",
      transition: "color .25s, border-color .25s, box-shadow .25s, opacity .25s",
      opacity: ".75",
      zIndex: "10",
      font: "inherit",
    }),
      A() && (e.style.display = "none"));
    let h = () => {
      let i = a.micActive;
      ((e.style.color = i ? "#ffc27a" : n),
        (e.style.borderColor = i ? "rgba(255,190,110,.75)" : "rgba(255,170,80,.18)"),
        (e.style.boxShadow = i ? "0 0 12px rgba(255,150,40,.55)" : "none"),
        e.setAttribute("aria-pressed", String(i)),
        e.setAttribute("aria-label", i ? "Disable microphone" : "Enable microphone"));
    };
    return (
      e.addEventListener("mouseenter", () => {
        e.style.opacity = "1";
      }),
      e.addEventListener("mouseleave", () => {
        e.style.opacity = ".75";
      }),
      e.addEventListener("click", async () => {
        try {
          a.micActive ? a.disableMic() : await a.enableMic();
        } catch (i) {
          ((e.title = "Microphone unavailable: " + ((i && i.message) || i)),
            (e.style.borderColor = "rgba(255,90,60,.7)"),
            setTimeout(h, 1500));
        }
        (h(), t.onChange && t.onChange(a.micActive));
      }),
      h(),
      s.appendChild(e),
      e
    );
  }
  return T(F);
})();
