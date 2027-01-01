var SuperBotTypeGPU = (() => {
  var ec = Object.defineProperty;
  var Ox = Object.getOwnPropertyDescriptor;
  var Mx = Object.getOwnPropertyNames;
  var zx = Object.prototype.hasOwnProperty;
  var Nl = (e) => {
    throw TypeError(e);
  };
  var Bx = (e, t, r) =>
    t in e ? ec(e, t, { enumerable: !0, configurable: !0, writable: !0, value: r }) : (e[t] = r);
  var Oo = (e, t) => {
      for (var r in t) ec(e, r, { get: t[r], enumerable: !0 });
    },
    Lx = (e, t, r, n) => {
      if ((t && typeof t == "object") || typeof t == "function")
        for (let o of Mx(t))
          !zx.call(e, o) &&
            o !== r &&
            ec(e, o, { get: () => t[o], enumerable: !(n = Ox(t, o)) || n.enumerable });
      return e;
    };
  var Nx = (e) => Lx(ec({}, "__esModule", { value: !0 }), e);
  var m = (e, t, r) => Bx(e, typeof t != "symbol" ? t + "" : t, r),
    Ef = (e, t, r) => t.has(e) || Nl("Cannot " + r);
  var d = (e, t, r) => (Ef(e, t, "read from private field"), r ? r.call(e) : t.get(e)),
    I = (e, t, r) =>
      t.has(e)
        ? Nl("Cannot add the same private member more than once")
        : t instanceof WeakSet
          ? t.add(e)
          : t.set(e, r),
    T = (e, t, r, n) => (Ef(e, t, "write to private field"), n ? n.call(e, r) : t.set(e, r), r),
    z = (e, t, r) => (Ef(e, t, "access private method"), r);
  var Is = (e, t, r, n) => ({
    set _(o) {
      T(e, t, o, r);
    },
    get _() {
      return d(e, t, n);
    },
  });
  var Bv = {};
  Oo(Bv, { createOrb: () => zv });
  var un = {};
  Oo(un, {
    accessor: () => wf,
    bindGroupLayout: () => Tu,
    comptime: () => Te,
    computeFn: () => bs,
    const: () => bi,
    fn: () => ge,
    fragmentFn: () => vf,
    init: () => px,
    initFromDevice: () => lx,
    lazy: () => Sf,
    mutableAccessor: () => bf,
    privateVar: () => vo,
    resolve: () => $x,
    resolveWithContext: () => $f,
    slot: () => Br,
    unroll: () => tu,
    vertexFn: () => $s,
    vertexLayout: () => cf,
    workgroupVar: () => zu,
    "~unstable": () => Ja,
  });
  var Qe = "0.12.12",
    l = Symbol(`typegpu:${Qe}:$internal`),
    x = Symbol(`typegpu:${Qe}:$soul`),
    Xe = Symbol(`typegpu:${Qe}:$gpuValueOf`),
    $e = Symbol(`typegpu:${Qe}:$getNameForward`),
    nt = Symbol(`typegpu:${Qe}:$providing`),
    Lt = Symbol(`typegpu:${Qe}:$ownSnippet`),
    Ne = Symbol(`typegpu:${Qe}:$comptimeValueOf`),
    F = Symbol(`typegpu:${Qe}:$resolve`),
    Mo = Symbol(`typegpu:${Qe}:$cast`),
    xe = Symbol(`typegpu:${Qe}:$gpuCallable`),
    wr = Symbol(`typegpu:${Qe}:$gpuCallableStrictSignature`),
    Fr = Symbol(`typegpu:${Qe}:$repr`),
    Nv = Symbol(`typegpu:${Qe}:$gpuRepr`),
    Fv = Symbol(`typegpu:${Qe}:$reprPartial`),
    Rv = Symbol(`typegpu:${Qe}:$reprPatch`),
    Vv = Symbol(`typegpu:${Qe}:$inRepr`),
    Gv = Symbol(`typegpu:${Qe}:$memIdent`),
    Wv = Symbol(`typegpu:${Qe}:$invalidStorageSchema`),
    Dv = Symbol(`typegpu:${Qe}:$validUniformSchema`),
    jv = Symbol(`typegpu:${Qe}:$validVertexSchema`),
    qv = Symbol(`typegpu:${Qe}:$invalidSchemaReason`);
  function R(e) {
    return !!(e != null && e[l]);
  }
  function Dt(e) {
    typeof Symbol[e] == "undefined" &&
      Object.defineProperty(Symbol, e, {
        value: Symbol.for(`Symbol.${e}`),
        writable: !1,
        enumerable: !1,
        configurable: !1,
      });
  }
  function Fl(e, t) {
    return typeof (e == null ? void 0 : e[t]) == "function";
  }
  function zo(e, t, r, n) {
    let o = yt.deferOperation;
    return (
      Fl(e, r) && (o = e[r](e, t)),
      o === yt.deferOperation && Fl(t, r) && (o = t[r](e, t)),
      o === yt.deferOperation ? n(e, t) : o
    );
  }
  var Fx = (e, t) => e + t;
  function Rx(e, t) {
    return (typeof e == "number" || typeof e == "string") &&
      (typeof t == "number" || typeof t == "string")
      ? e + t
      : zo(e, t, yt.plus, Fx);
  }
  var Vx = (e, t) => e - t;
  function Gx(e, t) {
    return typeof e == "number" && typeof t == "number" ? e - t : zo(e, t, yt.minus, Vx);
  }
  var Wx = (e, t) => e * t;
  function Dx(e, t) {
    return typeof e == "number" && typeof t == "number" ? e * t : zo(e, t, yt.star, Wx);
  }
  var jx = (e, t) => e / t;
  function qx(e, t) {
    return typeof e == "number" && typeof t == "number" ? e / t : zo(e, t, yt.slash, jx);
  }
  var Kx = (e, t) => e ** t;
  function Hx(e, t) {
    return typeof e == "number" && typeof t == "number" ? e ** t : zo(e, t, yt.starStar, Kx);
  }
  var Yx = (e, t) => e % t;
  function Qx(e, t) {
    return typeof e == "number" && typeof t == "number" ? e % t : zo(e, t, yt.percent, Yx);
  }
  var yt =
    (Dt("deferOperation"),
    Dt("operatorPlus"),
    Dt("operatorMinus"),
    Dt("operatorStar"),
    Dt("operatorSlash"),
    Dt("operatorStarStar"),
    Dt("operatorPercent"),
    Dt("operatorEqEq"),
    Dt("operatorPrePlusPlus"),
    Dt("operatorPreMinusMinus"),
    Dt("operatorPostPlusPlus"),
    Dt("operatorPostMinusMinus"),
    Dt("operatorPreMinus"),
    (globalThis.__tsover_add = Rx),
    (globalThis.__tsover_sub = Gx),
    (globalThis.__tsover_mul = Dx),
    (globalThis.__tsover_div = qx),
    (globalThis.__tsover_pow = Hx),
    (globalThis.__tsover_mod = Qx),
    {
      deferOperation: Symbol.deferOperation,
      plus: Symbol.operatorPlus,
      minus: Symbol.operatorMinus,
      star: Symbol.operatorStar,
      slash: Symbol.operatorSlash,
      starStar: Symbol.operatorStarStar,
      percent: Symbol.operatorPercent,
      eqEq: Symbol.operatorEqEq,
      prePlusPlus: Symbol.operatorPrePlusPlus,
      preMinusMinus: Symbol.operatorPreMinusMinus,
      postPlusPlus: Symbol.operatorPostPlusPlus,
      postMinusMinus: Symbol.operatorPostMinusMinus,
      preMinus: Symbol.operatorPreMinus,
    });
  var we = {
      [l]: {},
      type: "void",
      toString() {
        return "void";
      },
    },
    Xx = [
      "bool",
      "f32",
      "f16",
      "i32",
      "u32",
      "u16",
      "vec2f",
      "vec2h",
      "vec2i",
      "vec2u",
      "vec2<bool>",
      "vec3f",
      "vec3h",
      "vec3i",
      "vec3u",
      "vec3<bool>",
      "vec4f",
      "vec4h",
      "vec4i",
      "vec4u",
      "vec4<bool>",
      "mat2x2f",
      "mat3x3f",
      "mat4x4f",
      "struct",
      "array",
      "ptr",
      "atomic",
      "decorated",
      "abstractInt",
      "abstractFloat",
      "void",
      "texture_1d",
      "texture_storage_1d",
      "texture_2d",
      "texture_storage_2d",
      "texture_multisampled_2d",
      "texture_depth_2d",
      "texture_depth_multisampled_2d",
      "texture_2d_array",
      "texture_storage_2d_array",
      "texture_depth_2d_array",
      "texture_cube",
      "texture_depth_cube",
      "texture_cube_array",
      "texture_depth_cube_array",
      "texture_3d",
      "texture_storage_3d",
      "texture_external",
      "sampler",
      "sampler_comparison",
    ];
  function je(e) {
    let t = e;
    return typeof (t == null ? void 0 : t.kind) == "string" && t.kind.startsWith("vec") && R(t);
  }
  function Zx(e) {
    let t = e;
    return typeof (t == null ? void 0 : t.type) == "string" && t.type.startsWith("vec2") && R(t);
  }
  function Jx(e) {
    let t = e;
    return typeof (t == null ? void 0 : t.type) == "string" && t.type.startsWith("vec3") && R(t);
  }
  function ew(e) {
    let t = e;
    return typeof (t == null ? void 0 : t.type) == "string" && t.type.startsWith("vec4") && R(t);
  }
  function X(e) {
    return Zx(e) || Jx(e) || ew(e);
  }
  function pn(e) {
    return X(e) && e.type.includes("b");
  }
  function ut(e) {
    var r;
    let t = e;
    return (
      typeof ((r = t == null ? void 0 : t.kind) == null ? void 0 : r.startsWith) == "function" &&
      t.kind.startsWith("mat") &&
      R(t)
    );
  }
  function Es(e) {
    return (e == null ? void 0 : e.type) === "mat2x2f" && R(e);
  }
  function _s(e) {
    return (e == null ? void 0 : e.type) === "mat3x3f" && R(e);
  }
  function tw(e) {
    return (e == null ? void 0 : e.type) === "mat4x4f" && R(e);
  }
  function qe(e) {
    return Es(e) || _s(e) || tw(e);
  }
  function ks(e) {
    return ["abstractInt", "i32", "u32"].includes(e == null ? void 0 : e.type) && R(e);
  }
  function tc(e) {
    return X(e) && ks(e.primitive);
  }
  function _f(e) {
    return je(e) && ["vec2f", "vec3f", "vec4f"].includes(e.kind);
  }
  function Cs(e) {
    return je(e) && /[iu]$/.test(e.kind);
  }
  function kf(e) {
    return je(e) && /[u]$/.test(e.kind);
  }
  function St(e) {
    return R(e) && Xx.includes(e == null ? void 0 : e.type);
  }
  function re(e) {
    return (e == null ? void 0 : e.type) === "array" && R(e);
  }
  function Y(e) {
    return (e == null ? void 0 : e.type) === "struct" && R(e);
  }
  function Se(e) {
    return (e == null ? void 0 : e.type) === "ptr" && R(e);
  }
  function br(e) {
    return (e == null ? void 0 : e.type) === "atomic" && R(e);
  }
  function Bo(e) {
    return (e == null ? void 0 : e.type) === "@align" && R(e);
  }
  function Lo(e) {
    return (e == null ? void 0 : e.type) === "@size" && R(e);
  }
  function No(e) {
    return (e == null ? void 0 : e.type) === "@location" && R(e);
  }
  function rc(e) {
    return (e == null ? void 0 : e.type) === "@interpolate" && R(e);
  }
  function Ps(e) {
    return (e == null ? void 0 : e.type) === "@builtin" && R(e);
  }
  function Rl(e) {
    return (e == null ? void 0 : e.type) === "@invariant" && R(e);
  }
  function Ae(e) {
    return (e == null ? void 0 : e.type) === "decorated" && R(e);
  }
  function rw(e) {
    return (e == null ? void 0 : e.type) === "abstractFloat" && R(e);
  }
  function nw(e) {
    return (e == null ? void 0 : e.type) === "abstractInt" && R(e);
  }
  function Vl(e) {
    return rw(e) || nw(e);
  }
  function $r(e) {
    return (e == null ? void 0 : e.type) === "void" && R(e);
  }
  function jt(e) {
    return (e == null ? void 0 : e.type) === "bool" && R(e);
  }
  function jn(e) {
    let t = e == null ? void 0 : e.type;
    return (
      (t === "abstractInt" ||
        t === "abstractFloat" ||
        t === "f32" ||
        t === "f16" ||
        t === "i32" ||
        t === "u32") &&
      R(e)
    );
  }
  function nc(e) {
    let t = e == null ? void 0 : e.type;
    return (t === "f16" || t === "vec2h" || t === "vec3h" || t === "vec4h") && R(e);
  }
  var ow = ["abstractInt", "abstractFloat", "f32", "f16", "i32", "u32", "bool"];
  function Ct(e) {
    return !R(e) || ow.includes(e == null ? void 0 : e.type);
  }
  function ln(e) {
    return e.schema;
  }
  var iw = [
      "deprecated",
      "suspicious",
      "fallback",
      "precision-loss",
      "implicit-conversion",
      "webgpu-feature-missing",
      "webgpu-limits-exceeded",
      "log-limit-exceeded",
      "external-omitted",
      "uniform-schema-misaligned",
    ],
    qn,
    Rr,
    Us,
    Cf = class {
      constructor(t) {
        I(this, qn);
        I(this, Rr);
        I(this, Us, new WeakMap());
        (t
          ? T(this, qn, [
              "webgpu-feature-missing",
              "webgpu-limits-exceeded",
              "log-limit-exceeded",
              "external-omitted",
            ])
          : T(this, qn, iw),
          T(this, Rr, new Set(d(this, qn))));
      }
      disable(t) {
        d(this, Rr).delete(t);
      }
      reset() {
        T(this, Rr, new Set(d(this, qn)));
      }
      isEnabled(t) {
        return d(this, Rr).has(t);
      }
      warn(t, ...r) {
        d(this, Rr).has(t) && console.warn(`\u26A0\uFE0F [${t}] `, ...r);
      }
      warnOnce(t, r, n, ...o) {
        if (!d(this, Rr).has(t)) return;
        let i = d(this, Us).get(r);
        i || ((i = new Set()), d(this, Us).set(r, i));
        let s = `${t}:${n}`;
        i.has(s) || (i.add(s), this.warn(t, ...o));
      }
    };
  ((qn = new WeakMap()), (Rr = new WeakMap()), (Us = new WeakMap()));
  var sw = new Cf(!!1),
    D = sw;
  function ft(e) {
    if (Array.isArray(e)) return `[${e.map(ft).join(", ")}]`;
    let t = String(e);
    if (t !== "[object Object]") return t;
    try {
      return JSON.stringify(e);
    } catch (r) {
      return (!1, "<invalid json>");
    }
  }
  function oc(e) {
    return je(e) || ut(e)
      ? e.toString()
      : Array.isArray(e)
        ? `[${e.map(oc).join(", ")}]`
        : e && typeof e == "object"
          ? `{ ${Object.entries(e)
              .map(([t, r]) => `${t}: ${oc(r)}`)
              .join(", ")} }`
          : String(e);
  }
  function aw(e) {
    let t = {};
    for (let [r, n] of Object.entries(e)) Object.defineProperty(t, r, { get: n, enumerable: !0 });
    return t;
  }
  function Gl(e) {
    if (e.v === 1) {
      let t = e.externals;
      return { ...e, externals: typeof t == "function" ? t : () => t };
    }
    if (e.v === 2) {
      let t = aw(e == null ? void 0 : e.externals);
      return { ...e, externals: () => t };
    }
    throw new Error(`Unrecognized TypeGPU metadata format: ${ft(e)}`);
  }
  var Dl = "0.12.12",
    pr = globalThis;
  pr.__TYPEGPU_VERSION__ !== void 0 &&
    console.warn(
      `Found duplicate TypeGPU version. First was ${pr.__TYPEGPU_VERSION__}, this one is ${Dl}. This may cause unexpected behavior.`,
    );
  pr.__TYPEGPU_VERSION__ = Dl;
  pr.__TYPEGPU_AUTONAME__ = (e, t) => (Sr(e) && R(e) && !w(e) ? e.$name(t) : e);
  var ic = new WeakMap();
  function Sr(e) {
    return !!(e != null && e.$name);
  }
  function jl(e) {
    return !!(e != null && e[$e]);
  }
  function ql(e) {
    return e == null ? void 0 : e[x];
  }
  function w(e) {
    var t, r, n, o, i;
    return jl(e)
      ? w(e[$e])
      : (i = (r = ic.get(e)) != null ? r : (t = ql(e)) == null ? void 0 : t.label) != null
        ? i
        : (o = (n = pr.__TYPEGPU_META__) == null ? void 0 : n.get(e)) == null
          ? void 0
          : o.name;
  }
  function P(e, t) {
    if (jl(e)) {
      P(e[$e], t);
      return;
    }
    ic.set(e, t);
    let r = ql(e);
    r && (r.label = t);
  }
  var Wl = new WeakMap();
  function Os(e) {
    var r, n;
    let t = (r = pr.__TYPEGPU_META__) == null ? void 0 : r.get(e);
    if (t) {
      (n = pr.__TYPEGPU_META__) == null || n.delete(e);
      let o = Gl(t);
      (Wl.set(e, o), t.name && ic.get(e) === void 0 && ic.set(e, t.name));
    }
    return Wl.get(e);
  }
  function vr(e) {
    return typeof e == "function" && !!Os(e);
  }
  var Fo = void 0;
  var sc = [
      "uint8",
      "uint8x2",
      "uint8x4",
      "sint8",
      "sint8x2",
      "sint8x4",
      "unorm8",
      "unorm8x2",
      "unorm8x4",
      "snorm8",
      "snorm8x2",
      "snorm8x4",
      "uint16",
      "uint16x2",
      "uint16x4",
      "sint16",
      "sint16x2",
      "sint16x4",
      "unorm16",
      "unorm16x2",
      "unorm16x4",
      "snorm16",
      "snorm16x2",
      "snorm16x4",
      "float16",
      "float16x2",
      "float16x4",
      "float32",
      "float32x2",
      "float32x3",
      "float32x4",
      "uint32",
      "uint32x2",
      "uint32x3",
      "uint32x4",
      "sint32",
      "sint32x2",
      "sint32x3",
      "sint32x4",
      "unorm10-10-10-2",
      "unorm8x4-bgra",
    ],
    Kl = {
      f32: "float32",
      vec2f: "float32x2",
      vec3f: "float32x3",
      vec4f: "float32x4",
      f16: "float16",
      vec2h: "float16x2",
      vec4h: "float16x4",
      u32: "uint32",
      vec2u: "uint32x2",
      vec3u: "uint32x3",
      vec4u: "uint32x4",
      i32: "sint32",
      vec2i: "sint32x2",
      vec3i: "sint32x3",
      vec4i: "sint32x4",
    };
  function ke(e) {
    return Ae(e) || ot(e) ? e.inner : e;
  }
  function Vr(e) {
    return Se(e) ? e.inner : e;
  }
  var cw = ["unstruct", "disarray", "loose-decorated", ...sc];
  function Gr(e) {
    return R(e) && cw.includes(e == null ? void 0 : e.type);
  }
  function pt(e) {
    return (e == null ? void 0 : e.type) === "disarray" && R(e);
  }
  function Fe(e) {
    return (e == null ? void 0 : e.type) === "unstruct" && R(e);
  }
  function ot(e) {
    return (e == null ? void 0 : e.type) === "loose-decorated" && R(e);
  }
  function ac(e) {
    var t, r;
    return (r = (t = e.attribs) == null ? void 0 : t.find(Bo)) == null ? void 0 : r.params[0];
  }
  function Hl(e) {
    var t, r;
    return (r = (t = e.attribs) == null ? void 0 : t.find(Lo)) == null ? void 0 : r.params[0];
  }
  function vt(e) {
    var t, r;
    return (r = (t = e.attribs) == null ? void 0 : t.find(No)) == null ? void 0 : r.params[0];
  }
  function qt(e) {
    return St(e) || Gr(e);
  }
  var Q = Symbol("UNKNOWN");
  function Ro(e) {
    return e === "runtime" || e === "constant" ? e : "runtime";
  }
  function Nt(e) {
    return !(e.origin === "runtime" || e.origin === "constant");
  }
  var cc = {
    uniform: { space: "uniform", access: "read" },
    immediate: { space: "immediate", access: "read" },
    readonly: { space: "storage", access: "read" },
    mutable: { space: "storage", access: "read-write" },
    workgroup: { space: "workgroup", access: "read-write" },
    private: { space: "private", access: "read-write" },
    function: { space: "function", access: "read-write" },
    "local-def": { space: "function", access: "read-write" },
  };
  function Ms(e) {
    return e in cc;
  }
  function Yl(e) {
    return Ms(e) && cc[e].access === "read-write";
  }
  var Kn = class {
    constructor(t, r, n, o) {
      m(this, "value");
      m(this, "dataType");
      m(this, "origin");
      m(this, "possibleSideEffects");
      ((this.value = t), (this.dataType = r), (this.origin = n), (this.possibleSideEffects = o));
    }
  };
  function lr(e) {
    return e instanceof Kn;
  }
  function Hn(e) {
    return jn(e.dataType);
  }
  function b(e, t, r, n = !0) {
    if (!1) throw new Error("Cannot nest snippets");
    return new Kn(e, ke(t), r, n);
  }
  function Vo(e, t) {
    return new Kn(t.value, e, t.origin, t.possibleSideEffects);
  }
  function mn(e, t) {
    return new Kn(e, t.dataType, t.origin, t.possibleSideEffects);
  }
  function uw(e, t) {
    return new Kn(t.value, t.dataType, t.origin, e);
  }
  function Ql(e) {
    return uw(!1, e);
  }
  function Xl(e) {
    return e == null ? void 0 : e[Xe];
  }
  function zs(e) {
    return (e == null ? void 0 : e.resourceType) === "slot";
  }
  function Bs(e) {
    return (e == null ? void 0 : e.resourceType) === "lazy";
  }
  function Go(e) {
    return (e == null ? void 0 : e[nt]) !== void 0;
  }
  function Tr(e) {
    return (e == null ? void 0 : e.resourceType) === "accessor";
  }
  function Ir(e) {
    return (e == null ? void 0 : e.resourceType) === "mutable-accessor";
  }
  var Ft = class {
      constructor() {
        m(this, "type", "normal");
      }
    },
    uc = class {
      constructor() {
        m(this, "type", "codegen");
      }
    },
    fc = class {
      constructor(t, r) {
        m(this, "type", "simulate");
        m(this, "buffers");
        m(this, "vars");
        ((this.buffers = t), (this.vars = r));
      }
    };
  function Pf(e) {
    return !!(e != null && e[F]);
  }
  function Wo(e) {
    return e == null ? void 0 : e[Lt];
  }
  function Er() {
    return { comptime: !1 };
  }
  function dn(e) {
    return !!(e != null && e[xe]);
  }
  function Zl(e) {
    return !!(e != null && e[Mo]);
  }
  function ce(e) {
    let { value: t } = e;
    if (typeof t == "string" && e.dataType !== Q) return;
    let r = t == null ? void 0 : t[Ne];
    if (!r) return e;
    let n = r.call(t);
    return n.comptime ? mn(n.value, e) : void 0;
  }
  function Jl(e) {
    return ce(e) !== void 0 || e.origin === "constant" || e.origin === "constant-immutable-def";
  }
  function em(e) {
    return (
      typeof e == "number" || typeof e == "boolean" || Pf(e) || St(e) || zs(e) || Bs(e) || Go(e)
    );
  }
  function Pt(e) {
    return !!e && typeof e == "object" && "getMappedRange" in e && "mapAsync" in e;
  }
  function hn(e) {
    return e.resourceType === "buffer";
  }
  function pc(e) {
    return !!e.usableAsUniform;
  }
  function Do(e) {
    return !!(e != null && e.usableAsStorage);
  }
  var lc = !1;
  function tm(e) {
    if (lc) return e();
    try {
      return ((lc = !0), e());
    } finally {
      lc = !1;
    }
  }
  function gn() {
    return lc;
  }
  var mr;
  function mc(e, t) {
    if (mr === e) return t();
    let r = mr;
    mr = e;
    try {
      return t();
    } finally {
      mr = r;
    }
  }
  function er() {
    return mr;
  }
  var Af = new Ft();
  function Uf() {
    var e;
    return (e = mr == null ? void 0 : mr.mode) != null ? e : Af;
  }
  function Yn() {
    return (mr == null ? void 0 : mr.mode.type) === "codegen";
  }
  function rm(e, t) {
    return lr(t) ? e.resolveSnippet(t).value : t;
  }
  function _(e, ...t) {
    let r = er(),
      n = "";
    for (let o = 0; o < e.length; ++o) {
      n += e[o];
      let i = t[o];
      if (Array.isArray(i)) {
        let s = !0;
        for (let a of i) a !== void 0 && ((n += (s ? "" : ", ") + rm(r, a)), (s = !1));
      } else i && (n += rm(r, i));
    }
    return n;
  }
  var jo = class {
    constructor(t) {
      m(this, "matrix");
      this.matrix = t;
    }
    [Ne]() {
      let t = ce(this.matrix);
      return t ? { comptime: !0, value: t.value.columns } : { comptime: !1 };
    }
  };
  function bt(e, t) {
    let r = e;
    return Zl(r) ? r[Mo](t) : typeof r != "function" ? t : t === void 0 ? r() : r(t);
  }
  function Ls(e, t, r) {
    if (!dn(t)) return r;
    let n = t;
    return r === void 0 || r.value === void 0 ? n[xe](e, []) : n[xe](e, [r]);
  }
  var Ns = {};
  Oo(Ns, {
    FuncParameterType: () => Qn,
    NodeTypeCatalog: () => nm,
    embedSourceMap: () => om,
    stripSourceMap: () => dc,
  });
  var nm = {
      block: 0,
      binaryExpr: 1,
      assignmentExpr: 2,
      logicalExpr: 3,
      unaryExpr: 4,
      numericLiteral: 5,
      call: 6,
      memberAccess: 7,
      indexAccess: 8,
      identifier: 9,
      return: 10,
      if: 11,
      let: 12,
      const: 13,
      for: 14,
      while: 15,
      continue: 16,
      break: 17,
      forOf: 18,
      switch: 19,
      arrayExpr: 100,
      preUpdate: 101,
      postUpdate: 102,
      stringLiteral: 103,
      objectExpr: 104,
      conditionalExpr: 105,
      nullLiteral: 106,
      booleanLiteral: 107,
    },
    Qn = { identifier: "i", destructuredObject: "d" };
  function fw(e, t, r) {
    return [-1, t, r, e];
  }
  function om(e, t) {
    function r(n) {
      let o;
      if (
        (Array.isArray(n)
          ? (o = n.map((i) => r(i)))
          : n && typeof n == "object"
            ? (o = Object.fromEntries(Object.entries(n).map(([s, a]) => [s, r(a)])))
            : (o = n),
        Array.isArray(o) && Array.isArray(n))
      ) {
        let i = t.get(n);
        if (i) return fw(o, ...i);
      }
      return o;
    }
    return r(e);
  }
  function dc(e) {
    let t = new Map();
    function r(n) {
      if (typeof n != "object") return n;
      if (Array.isArray(n) && n[0] === -1) {
        let [, o, i, s] = n,
          a = r(s);
        return (Array.isArray(a) && t.set(a, [o, i]), a);
      }
      return Array.isArray(n)
        ? n.map(r)
        : n && Object.fromEntries(Object.entries(n).map(([i, s]) => [i, r(s)]));
    }
    return [r(e), t];
  }
  var { NodeTypeCatalog: W } = Ns;
  function se(e) {
    return am(e) ? Be(e) : _r(e, "");
  }
  function _r(e, t, r = !1) {
    let n = r ? "" : t;
    if (am(e)) return `${n}${Be(e)};`;
    if (e[0] === W.block) {
      let o = e[1].map((i) => _r(i, t + "  "));
      return `${n}{
${o.join(`
`)}
${t}}`;
    }
    if (e[0] === W.return) {
      let o = e[1] === void 0 ? "" : ` ${Be(e[1])}`;
      return `${n}return${o};`;
    }
    if (e[0] === W.if) {
      let o = Be(e[1]),
        i = _r(e[2], t, !0),
        s = `${n}if (${o}) ${i}`;
      return e[3] !== void 0 ? `${s} else ${_r(e[3], t, !0)}` : s;
    }
    if (e[0] === W.let) {
      let o = `${n}let ${Be(e[1])}`;
      return e[2] !== void 0 ? `${o} = ${Be(e[2])};` : `${o};`;
    }
    if (e[0] === W.const) {
      let o = `${n}const ${Be(e[1])}`;
      return e[2] !== void 0 ? `${o} = ${Be(e[2])};` : `${o};`;
    }
    if (e[0] === W.for) {
      let o = e[1] !== null ? _r(e[1], "") : ";",
        i = e[2] !== null ? Be(e[2]) : "",
        s = e[3] !== null ? _r(e[3], "") : "",
        a = _r(e[4], t, !0);
      return `${n}for (${o} ${i}; ${s.slice(0, -1)}) ${a}`;
    }
    if (e[0] === W.while) {
      let o = Be(e[1]),
        i = _r(e[2], t, !0);
      return `${n}while (${o}) ${i}`;
    }
    if (e[0] === W.continue) return `${n}continue;`;
    if (e[0] === W.break) return `${n}break;`;
    if (e[0] === W.forOf) {
      let o = e[1][0] === W.const ? "const" : "let",
        i = Be(e[1][1]),
        s = Be(e[2]),
        a = _r(e[3], t, !0);
      return `${n}for (${o} ${i} of ${s}) ${a}`;
    }
    if (e[0] === W.switch) {
      let o = Be(e[1]),
        i = e[2].map((s) => {
          let a = s[0] === null ? "default" : `case ${Be(s[0])}`;
          if (s[1].length === 0) return `${a}:`;
          let c = s[1].map((u) => _r(u, t + "    "));
          return `${a}:
${c.join(`
`)}`;
        });
      return `${n}switch (${o}) {
${i.map((s) => `${t + "  "}${s}`).join(`
`)}
${t}}`;
    }
    sm(e);
  }
  var pw = /^[$_\p{ID_Start}][$_\u{200c}\u{200d}\p{ID_Continue}]*$/u;
  function im(e) {
    return pw.test(e) ? e : JSON.stringify(e);
  }
  function qo([e, t, r]) {
    let n = r ? `[${Be(e)}]` : im(e),
      o = Be(t);
    return `${n}: ${o}`;
  }
  function Be(e) {
    if (typeof e == "string") return e;
    if (typeof e == "boolean") return `${e}`;
    if (e[0] === W.identifier) return e[1];
    if (e[0] === W.booleanLiteral) return `${e[1]}`;
    if (e[0] === W.numericLiteral) return e[1];
    if (e[0] === W.stringLiteral) return JSON.stringify(e[1]);
    if (e[0] === W.arrayExpr) return `[${e[1].map((r) => Be(r)).join(", ")}]`;
    if (e[0] === W.binaryExpr) return `${Kt(e[1])} ${e[2]} ${Kt(e[3])}`;
    if (e[0] === W.assignmentExpr) return `${Be(e[1])} ${e[2]} ${Be(e[3])}`;
    if (e[0] === W.logicalExpr) return `${Kt(e[1])} ${e[2]} ${Kt(e[3])}`;
    if (e[0] === W.unaryExpr) {
      let t = e[1].length > 1 ? " " : "";
      return `${e[1]}${t}${Kt(e[2])}`;
    }
    if (e[0] === W.call) {
      let t = Kt(e[1]),
        r = e[2].map((n) => Be(n)).join(", ");
      return `${t}(${r})`;
    }
    if (e[0] === W.memberAccess)
      return Array.isArray(e[1]) && e[1][0] === W.numericLiteral
        ? `(${Be(e[1])}).${Be(e[2])}`
        : `${Kt(e[1])}.${Be(e[2])}`;
    if (e[0] === W.indexAccess) return `${Kt(e[1])}[${Be(e[2])}]`;
    if (e[0] === W.preUpdate) return `${e[1]}${Kt(e[2])}`;
    if (e[0] === W.postUpdate) return `${Kt(e[2])}${e[1]}`;
    if (e[0] === W.objectExpr)
      return Array.isArray(e[1])
        ? `{ ${e[1].map(qo).join(", ")} }`
        : `{ ${Object.entries(e[1])
            .map(([r, n]) => `${im(r)}: ${Be(n)}`)
            .join(", ")} }`;
    if (e[0] === W.conditionalExpr) return `${Kt(e[1])} ? ${Kt(e[2])} : ${Kt(e[3])}`;
    if (e[0] === W.nullLiteral) return "null";
    sm(e);
  }
  function sm(e) {
    throw new Error(`'${JSON.stringify(e)}' was not handled by the stringify function.`);
  }
  function am(e) {
    return (
      typeof e == "string" ||
      typeof e == "boolean" ||
      e[0] === W.identifier ||
      e[0] === W.booleanLiteral ||
      e[0] === W.numericLiteral ||
      e[0] === W.stringLiteral ||
      e[0] === W.arrayExpr ||
      e[0] === W.binaryExpr ||
      e[0] === W.assignmentExpr ||
      e[0] === W.logicalExpr ||
      e[0] === W.unaryExpr ||
      e[0] === W.call ||
      e[0] === W.memberAccess ||
      e[0] === W.indexAccess ||
      e[0] === W.preUpdate ||
      e[0] === W.postUpdate ||
      e[0] === W.objectExpr ||
      e[0] === W.conditionalExpr ||
      e[0] === W.nullLiteral
    );
  }
  var lw = [
    W.memberAccess,
    W.indexAccess,
    W.call,
    W.arrayExpr,
    W.stringLiteral,
    W.numericLiteral,
    W.identifier,
    W.booleanLiteral,
  ];
  function Kt(e) {
    let t = Be(e);
    return typeof e == "string" || typeof e == "boolean" || lw.includes(e[0]) ? t : `(${t})`;
  }
  var Of = "Invariant failed";
  function ne(e, t) {
    if (e) return;
    if (!!1) throw new Error(Of);
    let r = typeof t == "function" ? t() : t,
      n = r ? `${Of}: ${r}` : Of;
    throw new Error(n);
  }
  var kr = class e extends Error {
      constructor(r, n) {
        let o = n.map((i) => `- ${vr(i) ? `fn*:${w(i)}` : i}`);
        o.length > 20 && (o = [...o.slice(0, 11), "...", ...o.slice(-10)]);
        super(`Resolution of the following tree failed:
${o.join(`
`)}: ${r && typeof r == "object" && "message" in r ? r.message : r}`);
        m(this, "cause");
        m(this, "trace");
        ((this.cause = r), (this.trace = n), Object.setPrototypeOf(this, e.prototype));
      }
      appendToTrace(r) {
        let n = [r, ...this.trace];
        return new e(this.cause, n);
      }
    },
    Fs = class e extends Error {
      constructor(r, n) {
        let o = n.map((i) => `- ${i}`);
        o.length > 20 && (o = [...o.slice(0, 11), "...", ...o.slice(-10)]);
        super(`Execution of the following tree failed:
${o.join(`
`)}: ${r && typeof r == "object" && "message" in r ? r.message : r}`);
        m(this, "cause");
        m(this, "trace");
        ((this.cause = r), (this.trace = n), Object.setPrototypeOf(this, e.prototype));
      }
      appendToTrace(r) {
        let n = [r, ...this.trace];
        return new e(this.cause, n);
      }
    },
    hc = class e extends Error {
      constructor(r) {
        super(`Missing value for '${r}'`);
        m(this, "slot");
        ((this.slot = r), Object.setPrototypeOf(this, e.prototype));
      }
    },
    gc = class e extends Error {
      constructor(t) {
        var r;
        (super(
          `Buffer '${(r = w(t)) != null ? r : "<unnamed>"}' is not bindable as a uniform. Use .$usage('uniform') to allow it.`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    yc = class e extends Error {
      constructor(t) {
        (super(
          `Missing bind groups for layouts: '${[...t]
            .map((r) => {
              var n;
              return (n = w(r)) != null ? n : "<unnamed>";
            })
            .join(", ")}'. Please provide it using pipeline.with(bindGroup).(...)`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    xc = class e extends Error {
      constructor(t) {
        (super(
          `Missing vertex buffers for layouts: '${[...t]
            .map((r) => {
              var n;
              return (n = w(r)) != null ? n : "<unnamed>";
            })
            .join(", ")}'. Please provide it using pipeline.with(layout, buffer).(...)`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    wc = class e extends Error {
      constructor(t) {
        (super(
          `Missing value for immediate variable '${t != null ? t : "<unnamed>"}'. Please provide it using pipeline.with(immediate, value), pass.setImmediates(immediate, value), or give the variable a default value`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    Xn = class e extends Error {
      constructor(t) {
        (super(t), Object.setPrototypeOf(this, e.prototype));
      }
    },
    Rs = class e extends Error {
      constructor(t) {
        (super(t), Object.setPrototypeOf(this, e.prototype));
      }
    },
    U = class e extends Error {
      constructor(t) {
        (super(t), Object.setPrototypeOf(this, e.prototype));
      }
    },
    Vs = class e extends Error {
      constructor(t) {
        (super(
          `Expression statements like '${se(t)};' are forbidden in WGSL. Remove the statement, or use the result in code (for example, assign it to a variable).`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    Ce = class e extends Error {
      constructor(t, r) {
        (super(
          `Unsupported data types: ${t.map((n) => n.type).join(", ")}. Supported types are: ${r.map((n) => n.type).join(", ")}.`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    yn = class e extends Error {
      constructor(t, r) {
        (super(
          `Cannot convert value '${t}' to type ${r.type} because of the Finite Math Assumption (see: https://www.w3.org/TR/WGSL/#finite-math-assumption)`,
        ),
          Object.setPrototypeOf(this, e.prototype));
      }
    };
  function Wr(e, t) {
    throw new Error(`Failed to handle ${e} at ${t}`);
  }
  function bc(e, t) {
    ne(Y(e.dataType) || Fe(e.dataType), "Expected snippet type to be struct/unstruct.");
    let r = e.dataType.propTypes[t];
    if (r) return ((r = ke(r)), b(_`${e}.${t}`, r, e.origin, e.possibleSideEffects));
  }
  var Mf = new WeakMap();
  function Gs(e, t) {
    return (Mf.has(e) || Mf.set(e, t), e);
  }
  function zf(e) {
    return Mf.get(e);
  }
  function ve(e) {
    let t = zf(e);
    return t !== void 0 ? se(t) : String(e.value);
  }
  var Lf = { rank: Number.POSITIVE_INFINITY, action: "none" };
  function $c(e, t) {
    let r = ke(e),
      n = ke(t);
    if (r.type === n.type)
      return r.type === "struct" && r !== n
        ? { rank: 1, action: "cast", targetType: t }
        : { rank: 0, action: "none" };
    if (r.type === "abstractFloat") {
      if (n.type === "f32") return { rank: 1, action: "none" };
      if (n.type === "f16") return { rank: 2, action: "none" };
    }
    if (r.type === "abstractInt") {
      if (n.type === "i32") return { rank: 3, action: "abstract-cast", targetType: t };
      if (n.type === "u32") return { rank: 4, action: "abstract-cast", targetType: t };
      if (n.type === "abstractFloat") return { rank: 5, action: "none" };
      if (n.type === "f32") return { rank: 6, action: "none" };
      if (n.type === "f16") return { rank: 7, action: "none" };
    }
    return X(r) && X(n) && r.type[3] === n.type[3]
      ? $c(r.primitive, n.primitive)
      : qe(r) && qe(n) && r.type[3] === n.type[3]
        ? { rank: 0, action: "none" }
        : Lf;
  }
  function mw(e, t) {
    let r = ke(e),
      n = ke(t);
    if (Se(r) && r.implicit && $c(r.inner, n).rank < Number.POSITIVE_INFINITY)
      return { rank: 0, action: "deref" };
    if (Se(n) && $c(r, n.inner).rank < Number.POSITIVE_INFINITY) return { rank: 1, action: "ref" };
    let o = { f32: 0, f16: 1, i32: 2, u32: 3, bool: 4 };
    if (r.type in o && n.type in o) {
      let i = r.type,
        s = n.type;
      if (i !== s) {
        let a = o[i];
        return { rank: o[s] < a ? 10 : 20, action: "cast", targetType: n };
      }
    }
    if ((r.type === "u32" || r.type === "i32") && n.type === "abstractFloat")
      return { rank: 1, action: "cast", targetType: n.concretized };
    if (r.type === "abstractFloat") {
      if (n.type === "i32") return { rank: 2, action: "cast", targetType: n };
      if (n.type === "u32") return { rank: 3, action: "cast", targetType: n };
    }
    return Lf;
  }
  var dw = new WeakMap(),
    hw = new WeakMap();
  function gw(e, t, r) {
    let n = r ? hw : dw,
      o = n.get(e);
    o || ((o = new WeakMap()), n.set(e, o));
    let i = o.get(t);
    return (i || ((i = yw(e, t, r)), o.set(t, i)), i);
  }
  function yw(e, t, r) {
    let n = $c(e, t);
    return n.rank < Number.POSITIVE_INFINITY ? n : r ? mw(e, t) : Lf;
  }
  function Bf(e, t, r) {
    var i;
    let n;
    for (let s of t) {
      let a = s,
        c = [],
        u = 0;
      for (let f of e) {
        let p = gw(f, s, r);
        if (((u += p.rank), p.rank === Number.POSITIVE_INFINITY)) break;
        (c.push(p), (p.action === "cast" || p.action === "abstract-cast") && (a = p.targetType));
      }
      u < ((i = n == null ? void 0 : n.sum) != null ? i : Number.POSITIVE_INFINITY) &&
        (n = { type: a, details: c, sum: u });
    }
    if (!n) return;
    let o = n.details.map((s, a) => ({
      sourceIndex: a,
      action: s.action,
      ...((s.action === "cast" || s.action === "abstract-cast") && { targetType: s.targetType }),
    }));
    return {
      targetType: n.type,
      actions: o,
      hasImplicitConversions: o.some((s) => s.action === "cast"),
    };
  }
  function Sc(e, t) {
    if (e.length === 0) return;
    let r = [...new Set((t || e).map(ke))],
      n = Bf(e, r, !1);
    if (n) return n;
    let o = Bf(e, r, !0);
    if (o) return o;
  }
  function xw(e, t, r, n, o) {
    var i, s;
    if (r.action === "none") return n === t.dataType ? t : Vo(n, t);
    switch (r.action) {
      case "ref":
        return b(new tr(t, n), n, t.origin, t.possibleSideEffects);
      case "deref":
        return Ko(t);
      case "abstract-cast":
        let a = Ls(e, n, t);
        return (!1, a);
      case "cast": {
        if (Y(t.dataType) && Y(n)) {
          let c = (i = w(t.dataType)) != null ? i : "<unnamed>",
            u = (s = w(n)) != null ? s : "<unnamed>";
          if (t.possibleSideEffects)
            throw new Error(
              `Cannot resolve struct cast from '${c}' to '${u}'. Store the value to a variable first, then cast it.`,
            );
          let f = Object.entries(n.propTypes).map(([h, y]) => {
              var S, v;
              let g = bc(t, h);
              if (!g)
                throw new Error(
                  `Cannot auto-convert struct '${c}' to '${u}' because the property '${h}' is missing.`,
                );
              let $ = Cr(e, [g], [y]);
              if (!$ || !$[0])
                throw new Error(
                  `Cannot auto-convert struct '${c}' to '${u}' because type '${(S = w(g.dataType)) != null ? S : "<unnamed>"}' is not convertible to '${(v = w(ke(y))) != null ? v : "<unnamed>"}'.`,
                );
              return $[0];
            }),
            p = e.resolve(n).value;
          return b(`${p}(${f.map((h) => h.value).join(", ")})`, n, "runtime", !1);
        }
        return Ls(e, n, t);
      }
      default:
        Wr(r.action, "applyActionToSnippet");
    }
  }
  function it(e, t) {
    if (e.some((n) => n === Q)) return;
    let r = Sc(e, t);
    if (r) return e.map((n) => (X(n) || qe(n) ? n : r.targetType));
  }
  function Ws(e, t) {
    if (e.some((o) => o === Q)) return;
    let r = [...new Set((t || e).map(ke))],
      n = Bf(e, r, !1);
    if (n) return e.map((o) => (X(o) || qe(o) ? o : n.targetType));
  }
  function Cr(e, t, r, n = !0) {
    let o = t.map((s) => s.dataType);
    if (o.some((s) => s === Q)) return;
    ne(
      !(Array.isArray(r) && r.length === 0),
      "Internal error, expected 'restrictTo' to not be an empty array.",
    );
    let i = Sc(o, r);
    if (i)
      return (
        !1,
        t.map((s, a) => {
          let c = i.actions[a];
          return (ne(c, "Action should not be undefined"), xw(e, s, c, i.targetType, n));
        })
      );
  }
  function Ge(e, t, r, n = !0) {
    let o = Array.isArray(r) ? r : [r],
      { value: i, dataType: s, origin: a, possibleSideEffects: c } = t;
    if (o.length === 1) {
      let f = o[0];
      if (f === s) return b(i, f, a, c);
      if (s === Q) return e.resolveSnippet(b(i, f, a, c));
    }
    let u = Cr(e, [t], o, n);
    if (u) return u[0];
    throw new U(
      `Cannot convert '${ve(t)}' of type '${String(s)}' to any of the target types: [${o.map((f) => f.type).join(", ")}]`,
    );
  }
  function Nf(e, t, r) {
    return Object.entries(t.propTypes).map(([n, o]) => {
      var a;
      let i = r[n];
      if (!i) throw new Error(`Missing property ${n}`);
      let s = Cr(e, [i], [o]);
      return (a = s == null ? void 0 : s[0]) != null ? a : i;
    });
  }
  function Pr(e) {
    let t = (...r) => e.normalImpl(...r);
    return (
      P(t, e.name),
      (t.toString = () => e.name),
      (t[xe] = (r, n) => {
        let o = e.argTypes(
            ...n.map((c) =>
              Se(c.dataType) && c.dataType.implicit ? c.dataType.inner : c.dataType,
            ),
          ),
          i = n.map((c, u) => {
            let f = o[u];
            if (!f) throw new Error("Function called with invalid arguments");
            return Ge(r, c, f, !1);
          }),
          s,
          a = i.map((c) => ce(c));
        if (a.every((c) => c !== void 0)) {
          r.pushMode(new Ft());
          try {
            s = b(e.normalImpl(...a.map((c) => c.value)), e.schema(), "constant");
          } finally {
            r.popMode("normal");
          }
        } else s = e.codegenImpl(r, i);
        return n.some((c) => c.possibleSideEffects) ? s : Ql(s);
      }),
      t
    );
  }
  var ww = Pr({
      name: "bool",
      schema: () => q,
      argTypes: (e) => (e ? [e] : []),
      normalImpl(e = !1) {
        if (typeof e == "boolean") return e;
        if (typeof e == "number") {
          if (!Number.isFinite(e)) throw new yn(e, q);
          return !!e;
        }
        throw new Error(
          `Invalid argument type for 'd.bool'. Got '${typeof e}', expected number or boolean`,
        );
      },
      codegenImpl: (e, [t]) => {
        if (t === void 0) return e.gen.typeInstantiation(q, []);
        if (jt(t.dataType) || Hn(t)) return e.gen.typeInstantiation(q, [t]);
        throw t.dataType === Q
          ? new U("Unknown argument type for 'd.bool'.")
          : new Ce([t.dataType], [q, k, G, A, be]);
      },
    }),
    q = Object.assign(ww, { [l]: {}, type: "bool" }),
    bw = Pr({
      name: "u32",
      schema: () => k,
      argTypes: (e) => (e ? [e] : []),
      normalImpl(e) {
        if (e === void 0) return 0;
        if (typeof e == "boolean") return e ? 1 : 0;
        if (!Number.isFinite(e)) throw new yn(e, k);
        if (!Number.isInteger(e)) {
          let t = Math.trunc(e);
          return t < 0 ? 0 : t > 4294967295 ? 4294967295 : t;
        }
        return (e & 4294967295) >>> 0;
      },
      codegenImpl: (e, [t]) => e.gen.typeInstantiation(k, t ? [t] : []),
    }),
    k = Object.assign(bw, { [l]: {}, type: "u32" }),
    $w = Pr({
      name: "i32",
      schema: () => G,
      argTypes: (e) => (e ? [e] : []),
      normalImpl(e) {
        if (e === void 0) return 0;
        if (typeof e == "boolean") return e ? 1 : 0;
        if (!Number.isFinite(e)) throw new yn(e, G);
        return e | 0;
      },
      codegenImpl: (e, [t]) => e.gen.typeInstantiation(G, t ? [t] : []),
    }),
    cm = { [l]: {}, type: "u16" },
    G = Object.assign($w, { [l]: {}, type: "i32" }),
    Sw = Pr({
      name: "f32",
      schema: () => A,
      argTypes: (e) => (e ? [e] : []),
      normalImpl(e) {
        if (e === void 0) return 0;
        if (typeof e == "boolean") return e ? 1 : 0;
        if (!Number.isFinite(e)) throw new yn(e, A);
        return Math.fround(e);
      },
      codegenImpl: (e, [t]) => e.gen.typeInstantiation(A, t ? [t] : []),
    }),
    A = Object.assign(Sw, { [l]: {}, type: "f32" }),
    um = new ArrayBuffer(4),
    vw = new Float32Array(um),
    Tw = new Uint32Array(um);
  function Ho(e) {
    vw[0] = e;
    let t = Tw[0],
      r = (t >>> 31) & 1,
      n = (t >>> 23) & 255,
      o = t & 8388607;
    if (n === 255) return (r << 15) | 31744 | (o ? 512 : 0);
    if (((n = n - 127 + 15), n <= 0)) {
      if (n < -10) return r << 15;
      let c = o | 8388608,
        u = 14 - n,
        f = (c >>> (u - 1)) & 1,
        p = c & ((1 << (u - 1)) - 1) ? 1 : 0,
        h = c >>> u;
      return (f & (p | (h & 1)) && (h += 1), (r << 15) | h);
    }
    if (n >= 31) return (r << 15) | 31744;
    let i = (o >>> 12) & 1,
      s = o & 4095 ? 1 : 0,
      a = o >>> 13;
    return (
      i & (s | (a & 1)) && (a += 1),
      a === 1024 && ((a = 0), ++n, n >= 31) ? (r << 15) | 31744 : (r << 15) | (n << 10) | a
    );
  }
  function Ds(e) {
    let t = e & 32768 ? -1 : 1,
      r = (e >> 10) & 31,
      n = e & 1023;
    return r === 0
      ? n
        ? t * n * 2 ** -24
        : t * 0
      : r === 31
        ? n
          ? Number.NaN
          : t === 1
            ? Number.POSITIVE_INFINITY
            : Number.NEGATIVE_INFINITY
        : t * (1 + n / 1024) * 2 ** (r - 15);
  }
  function Iw(e) {
    return Ds(Ho(e));
  }
  var Ew = Pr({
      name: "f16",
      schema: () => be,
      argTypes: (e) => (e ? [e] : []),
      normalImpl(e) {
        if (e === void 0) return 0;
        if (typeof e == "boolean") return e ? 1 : 0;
        if (!Number.isFinite(e)) throw new yn(e, be);
        return Iw(e);
      },
      codegenImpl: (e, [t]) => e.gen.typeInstantiation(be, t ? [t] : []),
    }),
    be = Object.assign(Ew, { [l]: {}, type: "f16" }),
    Ar = {
      [l]: {},
      type: "abstractInt",
      toString() {
        return "abstractInt";
      },
      concretized: G,
    },
    rr = {
      [l]: {},
      type: "abstractFloat",
      toString() {
        return "abstractFloat";
      },
      concretized: A,
    };
  function At(e) {
    return e >= 2 ** 63 || e < -(2 ** 63)
      ? b(e, rr, "constant", !1)
      : Number.isInteger(e)
        ? (!1, b(e, Ar, "constant", !1))
        : b(e, rr, "constant", !1);
  }
  function st(e) {
    return e.type === "abstractFloat" ? A : e.type === "abstractInt" ? G : e;
  }
  function pm(e) {
    return Vo(st(e.dataType), e);
  }
  function Ke(e) {
    if (lr(e)) return e;
    if (vc(e)) throw new Error("Cannot use refs (d.ref(...)) from the outer scope.");
    let t = Wo(e);
    return (
      t ||
      (je(e) || ut(e)
        ? b(e, ln(e), "constant", !1)
        : typeof e == "number"
          ? At(e)
          : typeof e == "boolean"
            ? b(e, q, "constant", !1)
            : b(e, Q, "constant", !1))
    );
  }
  var fm,
    dr = class {
      constructor(t, r) {
        m(this, fm, !0);
        m(this, "type");
        m(this, "elements");
        ((this.type = t), (this.elements = r));
      }
      toString() {
        return "ArrayExpression";
      }
      [((fm = l), Ne)]() {
        let t = [];
        for (let r of this.elements) {
          let n = ce(r);
          if (!n) return { comptime: !1 };
          t.push(n.value);
        }
        return { comptime: !0, value: t };
      }
      [F](t) {
        for (let r of this.elements)
          if (Nt(r) && !Ct(r.dataType)) {
            let n = ve(r),
              o = t.resolve(st(r.dataType)).value;
            throw new U(`'${n}' reference cannot be used in an array constructor.
-----
Try '${o}(${n})' or 'arrayOf(${o}, count)([...])' to copy the value instead.
-----`);
          }
        return t.gen.typeInstantiation(this.type, this.elements);
      }
    };
  function xn(e) {
    return Dr("function", e, "read-write");
  }
  function lm(e) {
    return Dr("private", e, "read-write");
  }
  function mm(e) {
    return Dr("workgroup", e, "read-write");
  }
  function dm(e, t = "read") {
    return Dr("storage", e, t);
  }
  function hm(e) {
    return Dr("uniform", e, "read");
  }
  function gm(e) {
    return Dr("handle", e, "read");
  }
  function Dr(e, t, r, n = !1) {
    return {
      [l]: {},
      type: "ptr",
      addressSpace: e,
      inner: t,
      access: r,
      implicit: n,
      toString: () => `ptr<${e}, ${t}, ${r}>`,
    };
  }
  function Yo(e, t) {
    let r = cc[e];
    if (r) return Dr(r.space, t, r.access);
  }
  function Tc(e) {
    return Dr(e.addressSpace, e.inner, e.access, !0);
  }
  function ym(e) {
    return Dr(e.addressSpace, e.inner, e.access, !1);
  }
  var Ic = (() => {
    let e = (t) => _w(t);
    return (
      P(e, "ref"),
      (e.toString = () => "ref"),
      (e[l] = !0),
      (e[xe] = (t, [r]) => {
        var o;
        if (r.origin === "argument")
          throw new U(
            `d.ref(${ve(r)}) is illegal, cannot take a reference of an argument. Copy the value first, and take a reference of the copy.`,
          );
        if (r.origin === "constant-immutable-def" || r.origin === "runtime-immutable-def") {
          let i = t.resolve(r.dataType).value;
          throw new U(`d.ref(${ve(r)}) is illegal, cannot take a reference to a constant.
-----
- Try 'd.ref(${i}(${ve(r)}));' instead to create a new referencable value.
-----`);
        }
        if (Nt(r) && Ct(r.dataType)) {
          let i = t.resolve(r.dataType).value;
          throw new U(`d.ref(${ve(r)}) is illegal, cannot take a reference to a scalar value.
-----
- Try 'd.ref(${i}(${ve(r)}));' instead to create a new referencable scalar.
-----`);
        }
        if (Se(r.dataType)) return Vo(ym(r.dataType), r);
        if (r.dataType === Q || $r(r.dataType))
          throw new U(`d.ref(${ve(r)}) is illegal, cannot determine the WGSL type of '${ve(r)}'.`);
        let n = (o = Yo(r.origin, r.dataType)) != null ? o : xn(st(r.dataType));
        return b(new tr(r, n), n, "runtime", r.possibleSideEffects);
      }),
      e
    );
  })();
  function vc(e) {
    var t;
    return ((t = e == null ? void 0 : e[l]) == null ? void 0 : t.type) === "ref";
  }
  function _w(e) {
    let t = {
      [l]: { type: "ref" },
      get $() {
        return e;
      },
      set $(r) {
        if (r && typeof r == "object") for (let n of Object.keys(r)) e[n] = r[n];
        else e = r;
      },
    };
    if (e == null) throw new Error("Cannot create a ref from undefined or null");
    return typeof e == "object"
      ? new Proxy(t, {
          get(r, n) {
            return n in r ? r[n] : e[n];
          },
          set(r, n, o) {
            return n === l ? !1 : Reflect.set(n === "$" ? t : e, n, o);
          },
        })
      : t;
  }
  var xm,
    tr = class {
      constructor(t, r) {
        m(this, xm);
        m(this, "snippet");
        m(this, "ptrType");
        ((this[l] = !0), (this.snippet = t), (this.ptrType = r));
      }
      get addressable() {
        return Ms(this.snippet.origin);
      }
      get [((xm = l), Lt)]() {
        return b(this, this.ptrType, this.snippet.origin, this.snippet.possibleSideEffects);
      }
      toString() {
        return `d.ref(${ve(this.snippet)})`;
      }
      [Ne]() {
        return { comptime: !1 };
      }
      [F]() {
        if (!this.addressable) {
          let t = ve(this.snippet);
          throw new U(`d.ref(${t}) has to be stored in a variable before use, since '${t}' is not an existing value that can be referenced.
-----
- Try 'const ref = d.ref(${t});', and use 'ref' instead.
-----`);
        }
        return b(
          _`(&${this.snippet})`,
          this.ptrType,
          this.snippet.origin,
          this.snippet.possibleSideEffects,
        );
      }
    };
  function Ko(e) {
    if (!Se(e.dataType)) return e;
    let t = e.dataType.inner;
    if (e.value instanceof tr) {
      let r = e.value.snippet;
      return b(_`${r}`, t, r.origin, e.possibleSideEffects);
    }
    return b(_`(*${e})`, t, e.origin, e.possibleSideEffects);
  }
  var jr = ["x", "y", "z", "w"],
    qr = ["r", "g", "b", "a"],
    wn = class wn extends Array {
      castElement() {
        return this[l].elementSchema;
      }
      [F](t) {
        let r = ln(this);
        return this.every((n) => !n)
          ? t.gen.typeInstantiation(r, [])
          : this.every((n) => this[0] === n)
            ? t.gen.typeInstantiation(r, [At(this[0])])
            : t.gen.typeInstantiation(
                r,
                this.map((n) => At(n)),
              );
      }
      toString() {
        return `${this.kind}(${this.join(", ")})`;
      }
    };
  (() => {
    for (let t = 0; t < 4; t++)
      for (let r = 0; r < 4; r++)
        for (let n = 0; n < 4; n++)
          for (let o = 0; o < 4; o++) {
            let i = `${jr[t]}${jr[r]}${jr[n]}${jr[o]}`,
              s = `${qr[t]}${qr[r]}${qr[n]}${qr[o]}`,
              a = new Set([t, r, n, o]).size === 4,
              c = {
                get() {
                  return new this._Vec4(this[t], this[r], this[n], this[o]);
                },
                ...(a
                  ? {
                      set(u) {
                        let [f, p, h, y] = u;
                        ((this[t] = f), (this[r] = p), (this[n] = h), (this[o] = y));
                      },
                    }
                  : {}),
              };
            (Object.defineProperty(wn.prototype, i, c), Object.defineProperty(wn.prototype, s, c));
          }
    for (let t = 0; t < 4; t++)
      for (let r = 0; r < 4; r++)
        for (let n = 0; n < 4; n++) {
          let o = `${jr[t]}${jr[r]}${jr[n]}`,
            i = `${qr[t]}${qr[r]}${qr[n]}`,
            s = new Set([t, r, n]).size === 3,
            a = {
              get() {
                return new this._Vec3(this[t], this[r], this[n]);
              },
              ...(s
                ? {
                    set(c) {
                      let [u, f, p] = c;
                      ((this[t] = u), (this[r] = f), (this[n] = p));
                    },
                  }
                : {}),
            };
          (Object.defineProperty(wn.prototype, o, a), Object.defineProperty(wn.prototype, i, a));
        }
    for (let t = 0; t < 4; t++)
      for (let r = 0; r < 4; r++) {
        let n = `${jr[t]}${jr[r]}`,
          o = `${qr[t]}${qr[r]}`,
          i = new Set([t, r]).size === 2,
          s = {
            get() {
              return new this._Vec2(this[t], this[r]);
            },
            ...(i
              ? {
                  set(a) {
                    let [c, u] = a;
                    ((this[t] = c), (this[r] = u));
                  },
                }
              : {}),
          };
        (Object.defineProperty(wn.prototype, n, s), Object.defineProperty(wn.prototype, o, s));
      }
  })();
  var Ht = wn,
    Zn = class extends Ht {
      constructor(r, n) {
        super(2);
        m(this, "e0");
        m(this, "e1");
        ((this.e0 = this.castElement()(r)), (this.e1 = this.castElement()(n != null ? n : r)));
      }
      get 0() {
        return this.e0;
      }
      get 1() {
        return this.e1;
      }
      set 0(r) {
        this.e0 = this.castElement()(r);
      }
      set 1(r) {
        this.e1 = this.castElement()(r);
      }
      get x() {
        return this[0];
      }
      get y() {
        return this[1];
      }
      set x(r) {
        this[0] = this.castElement()(r);
      }
      set y(r) {
        this[1] = this.castElement()(r);
      }
      get r() {
        return this[0];
      }
      get g() {
        return this[1];
      }
      set r(r) {
        this[0] = this.castElement()(r);
      }
      set g(r) {
        this[1] = this.castElement()(r);
      }
    },
    Jn = class extends Ht {
      constructor(r, n, o) {
        super(3);
        m(this, "e0");
        m(this, "e1");
        m(this, "e2");
        ((this.e0 = this.castElement()(r)),
          (this.e1 = this.castElement()(n != null ? n : r)),
          (this.e2 = this.castElement()(o != null ? o : r)));
      }
      get 0() {
        return this.e0;
      }
      get 1() {
        return this.e1;
      }
      get 2() {
        return this.e2;
      }
      set 0(r) {
        this.e0 = this.castElement()(r);
      }
      set 1(r) {
        this.e1 = this.castElement()(r);
      }
      set 2(r) {
        this.e2 = this.castElement()(r);
      }
      get x() {
        return this[0];
      }
      get y() {
        return this[1];
      }
      get z() {
        return this[2];
      }
      set x(r) {
        this[0] = this.castElement()(r);
      }
      set y(r) {
        this[1] = this.castElement()(r);
      }
      set z(r) {
        this[2] = this.castElement()(r);
      }
      get r() {
        return this[0];
      }
      get g() {
        return this[1];
      }
      get b() {
        return this[2];
      }
      set r(r) {
        this[0] = this.castElement()(r);
      }
      set g(r) {
        this[1] = this.castElement()(r);
      }
      set b(r) {
        this[2] = this.castElement()(r);
      }
    },
    eo = class extends Ht {
      constructor(r, n, o, i) {
        super(4);
        m(this, "e0");
        m(this, "e1");
        m(this, "e2");
        m(this, "e3");
        ((this.e0 = this.castElement()(r)),
          (this.e1 = this.castElement()(n != null ? n : r)),
          (this.e2 = this.castElement()(o != null ? o : r)),
          (this.e3 = this.castElement()(i != null ? i : r)));
      }
      get 0() {
        return this.e0;
      }
      get 1() {
        return this.e1;
      }
      get 2() {
        return this.e2;
      }
      get 3() {
        return this.e3;
      }
      set 0(r) {
        this.e0 = this.castElement()(r);
      }
      set 1(r) {
        this.e1 = this.castElement()(r);
      }
      set 2(r) {
        this.e2 = this.castElement()(r);
      }
      set 3(r) {
        this.e3 = this.castElement()(r);
      }
      get x() {
        return this[0];
      }
      get y() {
        return this[1];
      }
      get z() {
        return this[2];
      }
      get w() {
        return this[3];
      }
      set x(r) {
        this[0] = r;
      }
      set y(r) {
        this[1] = r;
      }
      set z(r) {
        this[2] = r;
      }
      set w(r) {
        this[3] = r;
      }
      get r() {
        return this[0];
      }
      get g() {
        return this[1];
      }
      get b() {
        return this[2];
      }
      get a() {
        return this[3];
      }
      set r(r) {
        this[0] = r;
      }
      set g(r) {
        this[1] = r;
      }
      set b(r) {
        this[2] = r;
      }
      set a(r) {
        this[3] = r;
      }
    },
    Qo = class e extends Zn {
      get [l]() {
        return { elementSchema: A };
      }
      get kind() {
        return "vec2f";
      }
      get _Vec2() {
        return e;
      }
      get _Vec3() {
        return ti;
      }
      get _Vec4() {
        return si;
      }
    },
    Xo = class e extends Zn {
      get [l]() {
        return { elementSchema: be };
      }
      get kind() {
        return "vec2h";
      }
      get _Vec2() {
        return e;
      }
      get _Vec3() {
        return ri;
      }
      get _Vec4() {
        return ai;
      }
    },
    Zo = class e extends Zn {
      get [l]() {
        return { elementSchema: G };
      }
      get kind() {
        return "vec2i";
      }
      get _Vec2() {
        return e;
      }
      get _Vec3() {
        return ni;
      }
      get _Vec4() {
        return ci;
      }
    },
    Jo = class e extends Zn {
      get [l]() {
        return { elementSchema: k };
      }
      get kind() {
        return "vec2u";
      }
      get _Vec2() {
        return e;
      }
      get _Vec3() {
        return oi;
      }
      get _Vec4() {
        return ui;
      }
    },
    ei = class e extends Zn {
      get [l]() {
        return { elementSchema: q };
      }
      get kind() {
        return "vec2<bool>";
      }
      get _Vec2() {
        return e;
      }
      get _Vec3() {
        return ii;
      }
      get _Vec4() {
        return fi;
      }
    },
    ti = class e extends Jn {
      get [l]() {
        return { elementSchema: A };
      }
      get kind() {
        return "vec3f";
      }
      get _Vec2() {
        return Qo;
      }
      get _Vec3() {
        return e;
      }
      get _Vec4() {
        return si;
      }
    },
    ri = class e extends Jn {
      get [l]() {
        return { elementSchema: be };
      }
      get kind() {
        return "vec3h";
      }
      get _Vec2() {
        return Xo;
      }
      get _Vec3() {
        return e;
      }
      get _Vec4() {
        return ai;
      }
    },
    ni = class e extends Jn {
      get [l]() {
        return { elementSchema: G };
      }
      get kind() {
        return "vec3i";
      }
      get _Vec2() {
        return Zo;
      }
      get _Vec3() {
        return e;
      }
      get _Vec4() {
        return ci;
      }
    },
    oi = class e extends Jn {
      get [l]() {
        return { elementSchema: k };
      }
      get kind() {
        return "vec3u";
      }
      get _Vec2() {
        return Jo;
      }
      get _Vec3() {
        return e;
      }
      get _Vec4() {
        return ui;
      }
    },
    ii = class e extends Jn {
      get [l]() {
        return { elementSchema: q };
      }
      get kind() {
        return "vec3<bool>";
      }
      get _Vec2() {
        return ei;
      }
      get _Vec3() {
        return e;
      }
      get _Vec4() {
        return fi;
      }
    },
    si = class e extends eo {
      get [l]() {
        return { elementSchema: A };
      }
      get kind() {
        return "vec4f";
      }
      get _Vec2() {
        return Qo;
      }
      get _Vec3() {
        return ti;
      }
      get _Vec4() {
        return e;
      }
    },
    ai = class e extends eo {
      get [l]() {
        return { elementSchema: be };
      }
      get kind() {
        return "vec4h";
      }
      get _Vec2() {
        return Xo;
      }
      get _Vec3() {
        return ri;
      }
      get _Vec4() {
        return e;
      }
    },
    ci = class e extends eo {
      get [l]() {
        return { elementSchema: G };
      }
      get kind() {
        return "vec4i";
      }
      get _Vec2() {
        return Zo;
      }
      get _Vec3() {
        return ni;
      }
      get _Vec4() {
        return e;
      }
    },
    ui = class e extends eo {
      get [l]() {
        return { elementSchema: k };
      }
      get kind() {
        return "vec4u";
      }
      get _Vec2() {
        return Jo;
      }
      get _Vec3() {
        return oi;
      }
      get _Vec4() {
        return e;
      }
    },
    fi = class e extends eo {
      get [l]() {
        return { elementSchema: q };
      }
      get kind() {
        return "vec4<bool>";
      }
      get _Vec2() {
        return ei;
      }
      get _Vec3() {
        return ii;
      }
      get _Vec4() {
        return e;
      }
    };
  var L = Ut(Qo, A),
    Ue = Ut(Xo, be),
    ue = Ut(Zo, G),
    te = Ut(Jo, k),
    lt = Ut(ei, q),
    Z = Ut(ti, A),
    We = Ut(ri, be),
    he = Ut(ni, G),
    j = Ut(oi, k),
    mt = Ut(ii, q),
    O = Ut(si, A),
    Oe = Ut(ai, be),
    ee = Ut(ci, G),
    K = Ut(ui, k),
    dt = Ut(fi, q),
    wm = {
      vec2f: L,
      vec2h: Ue,
      vec2i: ue,
      vec2u: te,
      "vec2<bool>": lt,
      vec3f: Z,
      vec3h: We,
      vec3i: he,
      vec3u: j,
      "vec3<bool>": mt,
      vec4f: O,
      vec4h: Oe,
      vec4i: ee,
      vec4u: K,
      "vec4<bool>": dt,
    };
  function Ut(e, t) {
    let { kind: r, length: n } = new e(),
      o = n,
      s = Pr({
        name: r,
        schema: () => a,
        argTypes: (...c) => c.map((u) => (X(u) ? u : t)),
        normalImpl: (...c) => {
          let u = Array.from({ length: c.length }),
            f = 0;
          for (let p of c)
            if (typeof p == "number" || typeof p == "boolean") u[f++] = p;
            else for (let h = 0; h < p.length; ++h) u[f++] = p[h];
          if (u.length <= 1 || u.length === o) return new e(...u);
          throw new Error(`'${r}' constructor called with invalid number of arguments.`);
        },
        codegenImpl: (c, u) => c.gen.typeInstantiation(a, u),
      }),
      a = Object.assign(s, { [l]: {}, type: r, primitive: t, componentCount: o, [Fr]: void 0 });
    return ((e.prototype.schema = a), a);
  }
  function Te(e) {
    let t = (...r) => e(...r);
    return (
      Object.setPrototypeOf(t, bm),
      (t[$e] = e),
      Object.defineProperty(t, l, { value: { isComptime: !0, func: e } }),
      t
    );
  }
  var bm = {
    toString() {
      return "comptime";
    },
    $name(e) {
      return (P(this[l].func, e), this);
    },
    [xe](e, t) {
      let r = t.map((n) => ce(n));
      if (!r.every((n) => n !== void 0))
        throw new U(
          `Called comptime function with runtime-known values: ${t
            .filter((n, o) => r[o] === void 0)
            .map((n) => `'${ve(n)}'`)
            .join(", ")}`,
        );
      e.pushMode(new Ft());
      try {
        return Ke(
          this[l].func.apply(
            void 0,
            r.map((n) => n.value),
          ),
        );
      } finally {
        e.popMode();
      }
    },
  };
  Object.setPrototypeOf(bm, Function.prototype);
  var Ff = class Ff {
    constructor(t) {
      m(this, "type");
      this.type = t;
    }
    [xe](t, [r]) {
      return Ls(t, Yt[this.type], r);
    }
    [Mo](t) {
      return bt(Yt[this.type], t);
    }
  };
  Ff.prototype[l] = {};
  var ae = Ff,
    Yt = {
      uint8: k,
      uint8x2: te,
      uint8x4: K,
      sint8: G,
      sint8x2: ue,
      sint8x4: ee,
      unorm8: A,
      unorm8x2: L,
      unorm8x4: O,
      snorm8: A,
      snorm8x2: L,
      snorm8x4: O,
      uint16: k,
      uint16x2: te,
      uint16x4: K,
      sint16: G,
      sint16x2: ue,
      sint16x4: ee,
      unorm16: A,
      unorm16x2: L,
      unorm16x4: O,
      snorm16: A,
      snorm16x2: L,
      snorm16x4: O,
      float16: A,
      float16x2: L,
      float16x4: O,
      float32: A,
      float32x2: L,
      float32x3: Z,
      float32x4: O,
      uint32: k,
      uint32x2: te,
      uint32x3: j,
      uint32x4: K,
      sint32: G,
      sint32x2: ue,
      sint32x3: he,
      sint32x4: ee,
      "unorm10-10-10-2": O,
      "unorm8x4-bgra": O,
    },
    Ec = new Set(Object.keys(Yt)),
    kw = new ae("uint8"),
    Cw = new ae("uint8x2"),
    Pw = new ae("uint8x4"),
    Aw = new ae("sint8"),
    Uw = new ae("sint8x2"),
    Ow = new ae("sint8x4"),
    Mw = new ae("unorm8"),
    zw = new ae("unorm8x2"),
    Bw = new ae("unorm8x4"),
    Lw = new ae("snorm8"),
    Nw = new ae("snorm8x2"),
    Fw = new ae("snorm8x4"),
    Rw = new ae("uint16"),
    Vw = new ae("uint16x2"),
    Gw = new ae("uint16x4"),
    Ww = new ae("sint16"),
    Dw = new ae("sint16x2"),
    jw = new ae("sint16x4"),
    qw = new ae("unorm16"),
    Kw = new ae("unorm16x2"),
    Hw = new ae("unorm16x4"),
    Yw = new ae("snorm16"),
    Qw = new ae("snorm16x2"),
    Xw = new ae("snorm16x4"),
    Zw = new ae("float16"),
    Jw = new ae("float16x2"),
    eb = new ae("float16x4"),
    tb = new ae("float32"),
    rb = new ae("float32x2"),
    nb = new ae("float32x3"),
    ob = new ae("float32x4"),
    ib = new ae("uint32"),
    sb = new ae("uint32x2"),
    ab = new ae("uint32x3"),
    cb = new ae("uint32x4"),
    ub = new ae("sint32"),
    fb = new ae("sint32x2"),
    pb = new ae("sint32x3"),
    lb = new ae("sint32x4"),
    mb = new ae("unorm10-10-10-2"),
    db = new ae("unorm8x4-bgra");
  function js(e) {
    return Ec.has(e == null ? void 0 : e.type) && R(e);
  }
  var hb = {
    f32: 4,
    f16: 2,
    i32: 4,
    u32: 4,
    bool: 4,
    u16: 2,
    vec2f: 8,
    vec2h: 4,
    vec2i: 8,
    vec2u: 8,
    "vec2<bool>": 8,
    vec3f: 16,
    vec3h: 8,
    vec3i: 16,
    vec3u: 16,
    "vec3<bool>": 16,
    vec4f: 16,
    vec4h: 8,
    vec4i: 16,
    vec4u: 16,
    "vec4<bool>": 16,
    mat2x2f: 8,
    mat3x3f: 16,
    mat4x4f: 16,
    atomic: 4,
  };
  function gb(e) {
    var n;
    let t = e == null ? void 0 : e.type,
      r = hb[t];
    if (r !== void 0) return r;
    if (Y(e))
      return Object.values(e.propTypes)
        .map(xt)
        .reduce((o, i) => (o > i ? o : i));
    if (re(e)) return xt(e.elementType);
    if (Fe(e) || pt(e)) return bn(e);
    if (Ae(e) || ot(e)) return (n = ac(e)) != null ? n : xt(e.inner);
    if (Ec.has(t)) return 1;
    throw new Error(`Cannot determine alignment of data: ${ft(e)}`);
  }
  function yb(e) {
    var t, r;
    if (Fe(e) || Y(e)) {
      let n = Object.values(e.propTypes)[0];
      return n ? bn(n) : 1;
    }
    return pt(e)
      ? bn(e.elementType)
      : ot(e)
        ? (t = ac(e)) != null
          ? t
          : bn(e.inner)
        : (r = ac(e)) != null
          ? r
          : 1;
  }
  var $m = new WeakMap(),
    Sm = new WeakMap();
  function xt(e) {
    let t = $m.get(e);
    return (t === void 0 && ((t = gb(e)), $m.set(e, t)), t);
  }
  function bn(e) {
    let t = Sm.get(e);
    return (t === void 0 && ((t = yb(e)), Sm.set(e, t)), t);
  }
  var vm = Te((e) => xt(e));
  var Ot = (e, t) => {
    let r = t - 1,
      n = ~r;
    return (e & r) === 0 ? e : (e & n) + t;
  };
  var xb = {
    bool: 4,
    f32: 4,
    f16: 2,
    i32: 4,
    u32: 4,
    u16: 2,
    vec2f: 8,
    vec2h: 4,
    vec2i: 8,
    vec2u: 8,
    "vec2<bool>": 8,
    vec3f: 12,
    vec3h: 6,
    vec3i: 12,
    vec3u: 12,
    "vec3<bool>": 12,
    vec4f: 16,
    vec4h: 8,
    vec4i: 16,
    vec4u: 16,
    "vec4<bool>": 16,
    mat2x2f: 16,
    mat3x3f: 48,
    mat4x4f: 64,
    uint8: 1,
    uint8x2: 2,
    uint8x4: 4,
    sint8: 1,
    sint8x2: 2,
    sint8x4: 4,
    unorm8: 1,
    unorm8x2: 2,
    unorm8x4: 4,
    snorm8: 1,
    snorm8x2: 2,
    snorm8x4: 4,
    uint16: 2,
    uint16x2: 4,
    uint16x4: 8,
    sint16: 2,
    sint16x2: 4,
    sint16x4: 8,
    unorm16: 2,
    unorm16x2: 4,
    unorm16x4: 8,
    snorm16: 2,
    snorm16x2: 4,
    snorm16x4: 8,
    float16: 2,
    float16x2: 4,
    float16x4: 8,
    float32: 4,
    float32x2: 8,
    float32x3: 12,
    float32x4: 16,
    uint32: 4,
    uint32x2: 8,
    uint32x3: 12,
    uint32x4: 16,
    sint32: 4,
    sint32x2: 8,
    sint32x3: 12,
    sint32x4: 16,
    "unorm10-10-10-2": 4,
    "unorm8x4-bgra": 4,
    atomic: 4,
  };
  function wb(e) {
    let t = 0,
      r = 0,
      n = !0,
      o = !1;
    for (let s of Object.values(e.propTypes)) {
      if (Number.isNaN(t)) throw new Error("Only the last property of a struct can be unbounded");
      let a = t;
      t = Ot(t, xt(s));
      let c = a !== t,
        u = $n(s);
      if (((t += u.size), Number.isNaN(t) && s.type !== "array"))
        throw new Error("Cannot nest unbounded struct within another struct");
      o ||
        (!c && u.isContiguous
          ? (r += u.size)
          : ((o = !0), (n = !1), c || (r += u.longestContiguousPrefix)));
    }
    let i = Ot(t, xt(e));
    return { isContiguous: t === i && n, size: i, longestContiguousPrefix: r };
  }
  function bb(e) {
    let t = 0,
      r = 0,
      n = !0,
      o = !1;
    for (let i of Object.values(e.propTypes)) {
      let s = bn(i),
        a = t;
      t = Ot(t, s);
      let c = a !== t;
      c && (n = !1);
      let u = $n(i);
      ((t += u.size),
        !o &&
          (!c && u.isContiguous
            ? (r += u.size)
            : ((o = !0), (n = !1), c || (r += u.longestContiguousPrefix))));
    }
    return { isContiguous: n, size: t, longestContiguousPrefix: r };
  }
  function $b(e) {
    let t = e.elementType,
      r = $n(t),
      n = r.size,
      o = at(e),
      s = !(o > n) && r.isContiguous,
      a = e.elementCount === 0 ? Number.NaN : e.elementCount * o,
      c;
    return (
      s ? (c = a) : (c = r.longestContiguousPrefix),
      { size: a, isContiguous: s, longestContiguousPrefix: c }
    );
  }
  function Sb(e) {
    let t = e.elementType,
      r = $n(t),
      n = r.size,
      o = at(e),
      s = !(o > n) && r.isContiguous,
      a = e.elementCount * o,
      c;
    return (
      s ? (c = a) : (c = r.longestContiguousPrefix),
      { size: a, isContiguous: s, longestContiguousPrefix: c }
    );
  }
  function $n(e) {
    let t = Tm.get(e);
    return (t === void 0 && ((t = vb(e)), Tm.set(e, t)), t);
  }
  function vb(e) {
    let t = xb[e.type];
    if (t !== void 0)
      return {
        isContiguous: e.type !== "mat3x3f",
        size: t,
        longestContiguousPrefix: e.type === "mat3x3f" ? 12 : t,
      };
    if (Y(e)) return wb(e);
    if (Fe(e)) return bb(e);
    if (re(e)) return $b(e);
    if (pt(e)) return Sb(e);
    if (Ae(e) || ot(e)) {
      let r = Hl(e),
        n = $n(ke(e));
      return r
        ? {
            isContiguous: r === n.size && n.isContiguous,
            size: r,
            longestContiguousPrefix: n.longestContiguousPrefix,
          }
        : $n(e.inner);
    }
    throw new Error(`Cannot determine memory layout of data: ${e}`);
  }
  var Tm = new WeakMap();
  function at(e) {
    return Ot($n(e.elementType).size, xt(e));
  }
  function pi(e, t) {
    return $n(e)[t];
  }
  function V(e) {
    return pi(e, "size");
  }
  var Im = Te((e) => V(e));
  function Em(e, t) {
    return [t, ...e.filter((r) => r.type !== t.type)];
  }
  function to(e, t) {
    return Ae(e)
      ? new kc(e.inner, Em(e.attribs, t))
      : ot(e)
        ? new Cc(e.inner, Em(e.attribs, t))
        : Gr(e)
          ? new Cc(e, [t])
          : new kc(e, [t]);
  }
  function Um(e, t) {
    return to(t, { [l]: !0, type: "@align", params: [e] });
  }
  function Om(e, t) {
    return to(t, { [l]: !0, type: "@size", params: [e] });
  }
  function li(e, t) {
    return to(t, { [l]: !0, type: "@location", params: [e] });
  }
  function Pc(e, t) {
    return to(t, { [l]: !0, type: "@interpolate", params: [e] });
  }
  function Mm(e) {
    if (!Tt(e))
      throw new Error(
        "The @invariant attribute must only be applied to the position built-in value.",
      );
    let t = Ae(e) || ot(e) ? e.attribs.find(Ps) : void 0;
    if (!t || t.params[0] !== "position")
      throw new Error(
        "The @invariant attribute must only be applied to the position built-in value.",
      );
    return to(e, { [l]: !0, type: "@invariant", params: [] });
  }
  function Tt(e) {
    return (Ae(e) || ot(e)) && e.attribs.find(Ps) !== void 0;
  }
  function Sn(e) {
    return !Ae(e) && !ot(e)
      ? ""
      : e.attribs
          .map((t) => (t.params.length === 0 ? `${t.type} ` : `${t.type}(${t.params.join(", ")}) `))
          .join("");
  }
  var _m;
  _m = l;
  var _c = class {
      constructor(t, r) {
        m(this, _m, {});
        m(this, "inner");
        m(this, "attribs");
        var i, s;
        ((this.inner = t), (this.attribs = r));
        let n = (i = r.find(Bo)) == null ? void 0 : i.params[0],
          o = (s = r.find(Lo)) == null ? void 0 : s.params[0];
        if (n !== void 0) {
          if (n <= 0)
            throw new Error(`Custom data alignment must be a positive number, got: ${n}.`);
          if (Math.log2(n) % 1 !== 0)
            throw new Error(`Alignment has to be a power of 2, got: ${n}.`);
          if (St(this.inner) && n % xt(this.inner) !== 0)
            throw new Error(
              `Custom alignment has to be a multiple of the standard data alignment. Got: ${n}, expected multiple of: ${xt(this.inner)}.`,
            );
        }
        if (o !== void 0) {
          if (o < V(this.inner))
            throw new Error(
              `Custom data size cannot be smaller then the standard data size. Got: ${o}, expected at least: ${V(this.inner)}.`,
            );
          if (o <= 0) throw new Error(`Custom data size must be a positive number. Got: ${o}.`);
        }
      }
    },
    km,
    Cm,
    kc = class extends ((Cm = _c), (km = l), Cm) {
      constructor() {
        super(...arguments);
        m(this, km, {});
        m(this, "type", "decorated");
      }
    },
    Pm,
    Am,
    Cc = class extends ((Am = _c), (Pm = l), Am) {
      constructor() {
        super(...arguments);
        m(this, Pm, {});
        m(this, "type", "loose-decorated");
      }
    };
  var Ac = new Set([
      "alias",
      "break",
      "case",
      "const",
      "const_assert",
      "continue",
      "continuing",
      "default",
      "diagnostic",
      "discard",
      "else",
      "enable",
      "false",
      "fn",
      "for",
      "if",
      "let",
      "loop",
      "override",
      "requires",
      "return",
      "struct",
      "switch",
      "true",
      "var",
      "while",
      "NULL",
      "Self",
      "abstract",
      "active",
      "alignas",
      "alignof",
      "as",
      "asm",
      "asm_fragment",
      "async",
      "attribute",
      "auto",
      "await",
      "become",
      "cast",
      "catch",
      "class",
      "co_await",
      "co_return",
      "co_yield",
      "coherent",
      "column_major",
      "common",
      "compile",
      "compile_fragment",
      "concept",
      "const_cast",
      "consteval",
      "constexpr",
      "constinit",
      "crate",
      "debugger",
      "decltype",
      "delete",
      "demote",
      "demote_to_helper",
      "do",
      "dynamic_cast",
      "enum",
      "explicit",
      "export",
      "extends",
      "extern",
      "external",
      "fallthrough",
      "filter",
      "final",
      "finally",
      "friend",
      "from",
      "fxgroup",
      "get",
      "goto",
      "groupshared",
      "highp",
      "impl",
      "implements",
      "import",
      "inline",
      "instanceof",
      "interface",
      "layout",
      "lowp",
      "macro",
      "macro_rules",
      "match",
      "mediump",
      "meta",
      "mod",
      "module",
      "move",
      "mut",
      "mutable",
      "namespace",
      "new",
      "nil",
      "noexcept",
      "noinline",
      "nointerpolation",
      "non_coherent",
      "noncoherent",
      "noperspective",
      "null",
      "nullptr",
      "of",
      "operator",
      "package",
      "packoffset",
      "partition",
      "pass",
      "patch",
      "pixelfragment",
      "precise",
      "precision",
      "premerge",
      "priv",
      "protected",
      "pub",
      "public",
      "readonly",
      "ref",
      "regardless",
      "register",
      "reinterpret_cast",
      "require",
      "resource",
      "restrict",
      "self",
      "set",
      "shared",
      "sizeof",
      "smooth",
      "snorm",
      "static",
      "static_assert",
      "static_cast",
      "std",
      "subroutine",
      "super",
      "target",
      "template",
      "this",
      "thread_local",
      "throw",
      "trait",
      "try",
      "type",
      "typedef",
      "typeid",
      "typename",
      "typeof",
      "union",
      "unless",
      "unorm",
      "unsafe",
      "unsized",
      "use",
      "using",
      "varying",
      "virtual",
      "volatile",
      "wgsl",
      "where",
      "with",
      "writeonly",
      "yield",
      "sampler",
      "uniform",
      "storage",
    ]),
    zm = new Set([
      "function",
      "private",
      "workgroup",
      "uniform",
      "storage",
      "immediate",
      "read",
      "write",
      "read_write",
      "rgba8unorm",
      "rgba8snorm",
      "rgba8uint",
      "rgba8sint",
      "rgba16unorm",
      "rgba16snorm",
      "rgba16uint",
      "rgba16sint",
      "rgba16float",
      "rg8unorm",
      "rg8snorm",
      "rg8uint",
      "rg8sint",
      "rg16unorm",
      "rg16snorm",
      "rg16uint",
      "rg16sint",
      "rg16float",
      "r8unorm",
      "r8snorm",
      "r8uint",
      "r8sint",
      "r16unorm",
      "r16snorm",
      "r16uint",
      "r16sint",
      "r16float",
      "r32uint",
      "r32sint",
      "r32float",
      "rg32uint",
      "rg32sint",
      "rg32float",
      "rgba32uint",
      "rgba32sint",
      "rgba32float",
      "bgra8unorm",
      "rgb10a2unorm",
      "rgb10a2uint",
      "rg11b10ufloat",
    ]),
    Bm = new Set([
      "array",
      "bool",
      "f16",
      "f32",
      "i32",
      "u32",
      "mat2x2",
      "mat2x3",
      "mat2x4",
      "mat3x2",
      "mat3x3",
      "mat3x4",
      "mat4x2",
      "mat4x3",
      "mat4x4",
      "vec2",
      "vec3",
      "vec4",
      "vec2f",
      "vec3f",
      "vec4f",
      "vec2i",
      "vec3i",
      "vec4i",
      "vec2u",
      "vec3u",
      "vec4u",
      "vec2h",
      "vec3h",
      "vec4h",
      "mat2x2f",
      "mat2x3f",
      "mat2x4f",
      "mat3x2f",
      "mat3x3f",
      "mat3x4f",
      "mat4x2f",
      "mat4x3f",
      "mat4x4f",
      "mat2x2h",
      "mat2x3h",
      "mat2x4h",
      "mat3x2h",
      "mat3x3h",
      "mat3x4h",
      "mat4x2h",
      "mat4x3h",
      "mat4x4h",
      "atomic",
      "ptr",
      "sampler_comparison",
      "texture_1d",
      "texture_2d",
      "texture_2d_array",
      "texture_3d",
      "texture_cube",
      "texture_cube_array",
      "texture_multisampled_2d",
      "texture_depth_2d",
      "texture_depth_2d_array",
      "texture_depth_cube",
      "texture_depth_cube_array",
      "texture_depth_multisampled_2d",
      "texture_external",
      "texture_storage_1d",
      "texture_storage_2d",
      "texture_storage_2d_array",
      "texture_storage_3d",
      "bitcast",
      "all",
      "any",
      "select",
      "arrayLength",
      "abs",
      "acos",
      "acosh",
      "asin",
      "asinh",
      "atan",
      "atanh",
      "atan2",
      "ceil",
      "clamp",
      "cos",
      "cosh",
      "countLeadingZeros",
      "countOneBits",
      "countTrailingZeros",
      "cross",
      "degrees",
      "determinant",
      "distance",
      "dot",
      "dot4U8Packed",
      "dot4I8Packed",
      "exp",
      "exp2",
      "extractBits",
      "faceForward",
      "firstLeadingBit",
      "firstTrailingBit",
      "floor",
      "fma",
      "fract",
      "frexp",
      "insertBits",
      "inverseSqrt",
      "ldexp",
      "length",
      "log",
      "log2",
      "max",
      "min",
      "mix",
      "modf",
      "normalize",
      "pow",
      "quantizeToF16",
      "radians",
      "reflect",
      "refract",
      "reverseBits",
      "round",
      "saturate",
      "sign",
      "sin",
      "sinh",
      "smoothstep",
      "sqrt",
      "step",
      "tan",
      "tanh",
      "transpose",
      "trunc",
      "dpdx",
      "dpdxCoarse",
      "dpdxFine",
      "dpdy",
      "dpdyCoarse",
      "dpdyFine",
      "fwidth",
      "fwidthCoarse",
      "fwidthFine",
      "textureDimensions",
      "textureGather",
      "textureGatherCompare",
      "textureLoad",
      "textureNumLayers",
      "textureNumLevels",
      "textureNumSamples",
      "textureSample",
      "textureSampleBias",
      "textureSampleCompare",
      "textureSampleCompareLevel",
      "textureSampleGrad",
      "textureSampleLevel",
      "textureSampleBaseClampToEdge",
      "textureStore",
      "atomicLoad",
      "atomicStore",
      "atomicAdd",
      "atomicSub",
      "atomicMax",
      "atomicMin",
      "atomicAnd",
      "atomicOr",
      "atomicXor",
      "atomicExchange",
      "atomicCompareExchangeWeak",
      "pack4x8snorm",
      "pack4x8unorm",
      "pack4xI8",
      "pack4xU8",
      "pack4xI8Clamp",
      "pack4xU8Clamp",
      "pack2x16snorm",
      "pack2x16unorm",
      "pack2x16float",
      "unpack4x8snorm",
      "unpack4x8unorm",
      "unpack4xI8",
      "unpack4xU8",
      "unpack2x16snorm",
      "unpack2x16unorm",
      "unpack2x16float",
      "storageBarrier",
      "textureBarrier",
      "workgroupBarrier",
      "workgroupUniformLoad",
      "subgroupAdd",
      "subgroupExclusiveAdd",
      "subgroupInclusiveAdd",
      "subgroupAll",
      "subgroupAnd",
      "subgroupAny",
      "subgroupBallot",
      "subgroupBroadcast",
      "subgroupBroadcastFirst",
      "subgroupElect",
      "subgroupMax",
      "subgroupMin",
      "subgroupMul",
      "subgroupExclusiveMul",
      "subgroupInclusiveMul",
      "subgroupOr",
      "subgroupShuffle",
      "subgroupShuffleDown",
      "subgroupShuffleUp",
      "subgroupShuffleXor",
      "subgroupXor",
      "quadBroadcast",
      "quadSwapDiagonal",
      "quadSwapX",
      "quadSwapY",
    ]);
  function Lm(e) {
    if (e) {
      let t = e.replaceAll(/\s/g, "_").replaceAll(/[^\w]/g, "");
      return mi(t).success ? t : "item";
    }
    return "item";
  }
  function mi(e) {
    return e === "_" || e === ""
      ? { success: !1, error: "Identifiers cannot be equal to '' or '_'" }
      : /\s/.test(e)
        ? { success: !1, error: "Identifiers cannot contain whitespace." }
        : e.startsWith("__")
          ? { success: !1, error: "Identifiers cannot start with double underscores." }
          : /^(([_\p{XID_Start}][\p{XID_Continue}]+)|([\p{XID_Start}]))$/u.test(e)
            ? { success: !0 }
            : { success: !1, error: "Not compliant with WGSL guidelines." };
  }
  function Uc(e) {
    let t = mi(e);
    return t.success
      ? Ac.has(e)
        ? { success: !1, error: "Identifiers cannot start with reserved keywords." }
        : { success: !0 }
      : t;
  }
  function Oc(e) {
    if (Object.keys(e).length === 0)
      throw new Error("Cannot create struct schema with no properties.");
    return qs(e, !1);
  }
  function ht(e) {
    return qs(e, !0);
  }
  function qs(e, t) {
    Object.keys(e).forEach((n) => {
      let o = Uc(n);
      if (!o.success)
        throw new Error(`Invalid property key '${n}'${o.error ? `: ${o.error}` : ""}`);
    });
    let r = (n) =>
      Object.fromEntries(Object.entries(e).map(([o, i]) => [o, bt(i, n == null ? void 0 : n[o])]));
    return (
      Object.setPrototypeOf(r, Nm),
      (r.propTypes = e),
      Object.defineProperty(r, l, { value: { isAbstruct: t } }),
      r
    );
  }
  var Nm = {
    type: "struct",
    $name(e) {
      return (P(this, e), this);
    },
    toString() {
      var e;
      return `struct:${(e = w(this)) != null ? e : "<unnamed>"}`;
    },
    get [wr]() {
      return { argTypes: [this], returnType: this };
    },
    [xe](e, t) {
      if (t.length > 1)
        throw new U("Struct schemas should always be called with at most 1 argument");
      if (!t[0]) return e.gen.typeInstantiation(this, []);
      let r = Ge(e, t[0], this);
      return b(e.resolveSnippet(r).value, this, Ro(r.origin), r.possibleSideEffects);
    },
  };
  Object.setPrototypeOf(Nm, Function.prototype);
  function Rf(e, t = {}, r = !1) {
    let n = 0,
      o = new Set([
        ...Object.values(t),
        ...Object.values(e != null ? e : {})
          .map(vt)
          .filter((a) => a !== void 0),
      ]),
      i = Object.entries(e != null ? e : {})
        .map(([a, c]) => {
          let u = r ? Tb(c) : c;
          return [a, u];
        })
        .map(([a, c]) => {
          if (Tt(c)) return [a, c];
          if (vt(c) !== void 0) return [a, c];
          if (t[a] !== void 0) return [a, li(t[a], c)];
          for (; o.has(n);) n++;
          return [a, li(n++, c)];
        }),
      s = new Map();
    return (
      i.forEach(([a, c]) => {
        let u = vt(c);
        if (u !== void 0) {
          if (s.has(u))
            throw new Error(`Location '${u}' is used by multiple keys: '${s.get(u)}', '${a}'.`);
          s.set(u, a);
        }
      }),
      Object.fromEntries(i)
    );
  }
  function Mc(e, t = {}) {
    let r = [],
      n = {};
    for (let [i, s] of Object.entries(e)) Tt(s) ? r.push({ schemaKey: i, type: s }) : (n[i] = s);
    return { dataSchema: Object.keys(n).length > 0 ? qs(Rf(n, t), !1) : void 0, positionalArgs: r };
  }
  function Fm(e) {
    let t = Rf(e);
    return {
      dataSchema: void 0,
      positionalArgs: Object.entries(t).map(([n, o]) => ({ schemaKey: n, type: o })),
    };
  }
  function Kr(e, t = {}, r = !1) {
    return qt(e) ? ($r(e) || Tt(e) || vt(e) !== void 0 ? e : li(0, e)) : qs(Rf(e, t, r), !1);
  }
  function Rm(e) {
    if (Tt(e) || (Ae(e) && e.attribs.some(rc))) return !1;
    let t = Ae(e) ? e.inner : e;
    return ks(t) || tc(t);
  }
  function Tb(e) {
    return Rm(e) ? Pc("flat", e) : e;
  }
  function zc(e, t) {
    if (!(e === void 0 || qt(e))) {
      for (let [r, n] of Object.entries(e))
        if (Rm(n))
          throw new Error(
            `Integer value "${r}" in ${t} requires flat interpolation. Wrap its schema in d.interpolate('flat', ...) or d.interpolate('flat, either', ...).`,
          );
    }
  }
  var Ks,
    ro,
    di,
    Hs,
    no,
    Ys,
    Qs,
    Bc = class Bc {
      constructor(t, r, n, o = !1) {
        I(this, Ks);
        I(this, ro);
        I(this, di);
        I(this, Hs);
        I(this, no);
        I(this, Ys);
        I(this, Qs);
        (T(this, Ks, t),
          T(this, Ys, r),
          T(this, ro, {}),
          T(this, Hs, n),
          T(this, Qs, o),
          T(this, di, new Set()));
      }
      accessProp(t) {
        var n;
        let r = (n = d(this, Ks)[t]) != null ? n : d(this, Ys);
        if (r) return this.provideProp(t, r);
      }
      provideProp(t, r) {
        let n = d(this, ro)[t];
        if (!n) {
          let o = t.replaceAll("$", "");
          if (d(this, di).has(o))
            throw new Error(`Property name '${o}' causes naming clashes. Choose a different name.`);
          let i = Uc(o);
          if (!i.success)
            throw new Error(`Invalid property key '${t}'${i.error ? `: ${i.error}` : ""}`);
          (d(this, di).add(o), (n = { prop: o, type: r }), (d(this, ro)[t] = n));
        }
        return n;
      }
      get completeStruct() {
        if (!d(this, no)) {
          T(
            this,
            no,
            Kr(
              Object.fromEntries(Object.values(d(this, ro)).map((r) => [r.prop, r.type])),
              d(this, Hs),
              d(this, Qs),
            ),
          );
          let t = w(this);
          t && P(d(this, no), t);
        }
        return d(this, no);
      }
      [F](t) {
        return t.resolve(this.completeStruct);
      }
      toString() {
        var t;
        return `auto-struct:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
    };
  ((Ks = new WeakMap()),
    (ro = new WeakMap()),
    (di = new WeakMap()),
    (Hs = new WeakMap()),
    (no = new WeakMap()),
    (Ys = new WeakMap()),
    (Qs = new WeakMap()),
    (Bc.prototype[l] = {}),
    (Bc.prototype.type = "auto-struct"));
  var Mt = Bc;
  var Vm;
  Vm = l;
  var hi = class {
    constructor(t, r) {
      m(this, Vm, {});
      m(this, "type", "entry-input-router");
      m(this, "structArg");
      m(this, "positionalArgsMap");
      ((this.structArg = t),
        (this.positionalArgsMap = new Map(r.map((n) => [n.schemaKey, n.arg]))));
    }
    toString() {
      return "entry-input-router";
    }
    accessProp(t) {
      var o;
      let r = this.positionalArgsMap.get(t);
      if (r) return r();
      let n = (o = this.structArg) == null ? void 0 : o.call(this);
      if (n && Y(n.dataType)) return { target: n, prop: t };
    }
  };
  var Gm,
    Hr = class {
      constructor(t, r) {
        m(this, Gm, !0);
        m(this, "base");
        m(this, "components");
        m(this, "dataType");
        m(this, "origin");
        ((this.base = t),
          (this.components = Ib(r)),
          (this.dataType = _b(t, this.components.length)),
          (this.origin =
            this.components.length === 1
              ? t.origin
              : t.origin === "constant" || t.origin === "constant-immutable-def"
                ? "constant"
                : "runtime"));
      }
      toString() {
        return "swizzle";
      }
      [((Gm = l), Ne)]() {
        let t = ce(this.base);
        return t ? { comptime: !0, value: t.value[this.components] } : { comptime: !1 };
      }
      [F](t) {
        let r = this[Ne]();
        return r.comptime
          ? t.resolveSnippet(b(r.value, this.dataType, this.origin, this.base.possibleSideEffects))
          : t.resolveSnippet(
              b(
                _`${this.base}.${this.components}`,
                this.dataType,
                this.origin,
                this.base.possibleSideEffects,
              ),
            );
      }
    };
  function Ib(e) {
    if (typeof e == "string") {
      if (!Vf(e)) throw new Error(`The swizzle '${e}' is invalid.`);
      return e;
    } else {
      let t = "xyzw"[e];
      if (!t) throw new Error(`Cannot index vector with '${e}'.`);
      return t;
    }
  }
  var Eb = {
    f: { 1: A, 2: L, 3: Z, 4: O },
    h: { 1: be, 2: Ue, 3: We, 4: Oe },
    i: { 1: G, 2: ue, 3: he, 4: ee },
    u: { 1: k, 2: te, 3: j, 4: K },
    b: { 1: q, 2: lt, 3: mt, 4: dt },
  };
  function _b(e, t) {
    let r = e.dataType;
    ne(X(r));
    let n = r.type.includes("bool") ? "b" : r.type[4];
    return Eb[n][t];
  }
  function Vf(e) {
    return e.length >= 1 && e.length <= 4 && /^[xyzw]+$|^[rgba]+$/.test(e);
  }
  var nr = class extends Error {
    constructor(t) {
      (super(t), (this.name = this.constructor.name));
    }
  };
  function E(e) {
    let t = (...r) => {
      if (typeof e.normalImpl == "string") throw new nr(e.normalImpl);
      return e.normalImpl(...r);
    };
    return (
      e.name && P(t, e.name),
      (t.toString = () => {
        var r;
        return (r = e.name) != null ? r : "<unknown>";
      }),
      Object.defineProperty(t, wr, {
        get() {
          return typeof e.signature != "function" ? e.signature : void 0;
        },
      }),
      (t[xe] = (r, n) => {
        let { argTypes: o, returnType: i } =
            typeof e.signature == "function"
              ? e.signature(
                  ...n.map((u) =>
                    Se(u.dataType) && u.dataType.implicit ? u.dataType.inner : u.dataType,
                  ),
                )
              : e.signature,
          s = n.map((u, f) => {
            let p = o[f];
            if (!p) throw new Error("Function called with invalid arguments");
            return Ge(r, u, p, !e.ignoreImplicitCastWarning);
          });
        if (!e.noComptime && typeof e.normalImpl == "function") {
          let u = s.map((f) => ce(f));
          if (u.every((f) => f !== void 0)) {
            r.pushMode(new Ft());
            try {
              return b(e.normalImpl(...u.map((f) => f.value)), i, "constant", e.sideEffects);
            } catch (f) {
              if (!(f instanceof nr)) throw f;
            } finally {
              r.popMode("normal");
            }
          }
        }
        let a = e.sideEffects || n.some((u) => u.possibleSideEffects),
          c = st(i);
        return b(e.codegenImpl(r, s, c), c, "runtime", a);
      }),
      t
    );
  }
  var Yr = class {};
  function Hf(e) {
    let t = Pr({
        name: e.type,
        schema: () => r,
        normalImpl: (...n) => {
          let o = [];
          for (let i of n)
            if (ut(i)) for (let s of i.columns) for (let a of s) o.push(a);
            else if (typeof i == "number") o.push(i);
            else for (let s = 0; s < i.length; ++s) o.push(i[s]);
          if (o.length !== 0 && o.length !== e.columns * e.rows)
            throw new Error(`'${e.type}' constructor called with invalid number of arguments.`);
          for (let i = o.length; i < e.columns * e.rows; ++i) o.push(0);
          return new e.MatImpl(...o);
        },
        argTypes: (...n) => n.map((o) => (X(o) || qe(o) ? o : A)),
        codegenImpl: (n, o) => n.gen.typeInstantiation(r, o),
      }),
      r = Object.assign(t, {
        [l]: {},
        type: e.type,
        primitive: A,
        identity: Ab[e.columns],
        translation: e.columns === 4 ? Ub : void 0,
        scaling: e.columns === 4 ? Ob : void 0,
        rotationX: e.columns === 4 ? Mb : void 0,
        rotationY: e.columns === 4 ? zb : void 0,
        rotationZ: e.columns === 4 ? Bb : void 0,
      });
    return ((e.MatImpl.prototype.schema = r), r);
  }
  var Wm = [0, 1, 2, 3],
    qm,
    Gf = class extends Yr {
      constructor(...r) {
        super();
        m(this, qm, !0);
        m(this, "columns");
        m(this, "length", 4);
        this.columns = [this.makeColumn(r[0], r[1]), this.makeColumn(r[2], r[3])];
      }
      get 0() {
        return this.columns[0].x;
      }
      get 1() {
        return this.columns[0].y;
      }
      get 2() {
        return this.columns[1].x;
      }
      get 3() {
        return this.columns[1].y;
      }
      set 0(r) {
        this.columns[0].x = r;
      }
      set 1(r) {
        this.columns[0].y = r;
      }
      set 2(r) {
        this.columns[1].x = r;
      }
      set 3(r) {
        this.columns[1].y = r;
      }
      *[((qm = l), Symbol.iterator)]() {
        (yield this[0], yield this[1], yield this[2], yield this[3]);
      }
      [F](r) {
        return r.gen.typeInstantiation(
          It,
          Wm.map((n) => At(this[n])),
        );
      }
      toString() {
        return `${this.kind}(${Wm.map((r) => this[r]).join(", ")})`;
      }
    },
    Wf = class extends Gf {
      constructor() {
        super(...arguments);
        m(this, "kind", "mat2x2f");
      }
      makeColumn(r, n) {
        return L(r, n);
      }
    },
    Dm = [0, 1, 2, 4, 5, 6, 8, 9, 10],
    Km,
    Df = class extends Yr {
      constructor(...r) {
        super();
        m(this, Km, !0);
        m(this, "columns");
        m(this, "length", 12);
        this.columns = [
          this.makeColumn(r[0], r[1], r[2]),
          this.makeColumn(r[3], r[4], r[5]),
          this.makeColumn(r[6], r[7], r[8]),
        ];
      }
      get 0() {
        return this.columns[0].x;
      }
      get 1() {
        return this.columns[0].y;
      }
      get 2() {
        return this.columns[0].z;
      }
      get 3() {
        return 0;
      }
      get 4() {
        return this.columns[1].x;
      }
      get 5() {
        return this.columns[1].y;
      }
      get 6() {
        return this.columns[1].z;
      }
      get 7() {
        return 0;
      }
      get 8() {
        return this.columns[2].x;
      }
      get 9() {
        return this.columns[2].y;
      }
      get 10() {
        return this.columns[2].z;
      }
      get 11() {
        return 0;
      }
      set 0(r) {
        this.columns[0].x = r;
      }
      set 1(r) {
        this.columns[0].y = r;
      }
      set 2(r) {
        this.columns[0].z = r;
      }
      set 3(r) {}
      set 4(r) {
        this.columns[1].x = r;
      }
      set 5(r) {
        this.columns[1].y = r;
      }
      set 6(r) {
        this.columns[1].z = r;
      }
      set 7(r) {}
      set 8(r) {
        this.columns[2].x = r;
      }
      set 9(r) {
        this.columns[2].y = r;
      }
      set 10(r) {
        this.columns[2].z = r;
      }
      set 11(r) {}
      *[((Km = l), Symbol.iterator)]() {
        for (let r = 0; r < 12; r++) yield this[r];
      }
      [F](r) {
        return r.gen.typeInstantiation(
          Et,
          Dm.map((n) => At(this[n])),
        );
      }
      toString() {
        return `${this.kind}(${Dm.map((r) => this[r]).join(", ")})`;
      }
    },
    jf = class extends Df {
      constructor() {
        super(...arguments);
        m(this, "kind", "mat3x3f");
      }
      makeColumn(r, n, o) {
        return Z(r, n, o);
      }
    },
    jm = Array.from({ length: 16 }, (e, t) => t),
    Hm,
    qf = class extends Yr {
      constructor(...r) {
        super();
        m(this, Hm, !0);
        m(this, "columns");
        m(this, "length", 16);
        this.columns = [
          this.makeColumn(r[0], r[1], r[2], r[3]),
          this.makeColumn(r[4], r[5], r[6], r[7]),
          this.makeColumn(r[8], r[9], r[10], r[11]),
          this.makeColumn(r[12], r[13], r[14], r[15]),
        ];
      }
      get 0() {
        return this.columns[0].x;
      }
      get 1() {
        return this.columns[0].y;
      }
      get 2() {
        return this.columns[0].z;
      }
      get 3() {
        return this.columns[0].w;
      }
      get 4() {
        return this.columns[1].x;
      }
      get 5() {
        return this.columns[1].y;
      }
      get 6() {
        return this.columns[1].z;
      }
      get 7() {
        return this.columns[1].w;
      }
      get 8() {
        return this.columns[2].x;
      }
      get 9() {
        return this.columns[2].y;
      }
      get 10() {
        return this.columns[2].z;
      }
      get 11() {
        return this.columns[2].w;
      }
      get 12() {
        return this.columns[3].x;
      }
      get 13() {
        return this.columns[3].y;
      }
      get 14() {
        return this.columns[3].z;
      }
      get 15() {
        return this.columns[3].w;
      }
      set 0(r) {
        this.columns[0].x = r;
      }
      set 1(r) {
        this.columns[0].y = r;
      }
      set 2(r) {
        this.columns[0].z = r;
      }
      set 3(r) {
        this.columns[0].w = r;
      }
      set 4(r) {
        this.columns[1].x = r;
      }
      set 5(r) {
        this.columns[1].y = r;
      }
      set 6(r) {
        this.columns[1].z = r;
      }
      set 7(r) {
        this.columns[1].w = r;
      }
      set 8(r) {
        this.columns[2].x = r;
      }
      set 9(r) {
        this.columns[2].y = r;
      }
      set 10(r) {
        this.columns[2].z = r;
      }
      set 11(r) {
        this.columns[2].w = r;
      }
      set 12(r) {
        this.columns[3].x = r;
      }
      set 13(r) {
        this.columns[3].y = r;
      }
      set 14(r) {
        this.columns[3].z = r;
      }
      set 15(r) {
        this.columns[3].w = r;
      }
      *[((Hm = l), Symbol.iterator)]() {
        for (let r = 0; r < 16; r++) yield this[r];
      }
      [F](r) {
        return r.gen.typeInstantiation(
          Le,
          jm.map((n) => At(this[n])),
        );
      }
      toString() {
        return `${this.kind}(${jm.map((r) => this[r]).join(", ")})`;
      }
    },
    Kf = class extends qf {
      constructor() {
        super(...arguments);
        m(this, "kind", "mat4x4f");
      }
      makeColumn(r, n, o, i) {
        return O(r, n, o, i);
      }
    },
    kb = Te(() => It(1, 0, 0, 1)).$name("identity2"),
    Cb = Te(() => Et(1, 0, 0, 0, 1, 0, 0, 0, 1)).$name("identity3"),
    Pb = Te(() => Le(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)).$name("identity4"),
    Ab = { 2: kb, 3: Cb, 4: Pb },
    Ub = E({
      name: "translation4",
      normalImpl: (e) => Le(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, e.x, e.y, e.z, 1),
      get signature() {
        return { argTypes: [Z], returnType: Le };
      },
      codegenImpl: (e, [t]) =>
        _`mat4x4f(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ${t}.x, ${t}.y, ${t}.z, 1)`,
      sideEffects: !1,
    }),
    Ob = E({
      name: "scaling4",
      normalImpl: (e) => Le(e.x, 0, 0, 0, 0, e.y, 0, 0, 0, 0, e.z, 0, 0, 0, 0, 1),
      get signature() {
        return { argTypes: [Z], returnType: Le };
      },
      codegenImpl: (e, [t]) =>
        _`mat4x4f(${t}.x, 0, 0, 0, 0, ${t}.y, 0, 0, 0, 0, ${t}.z, 0, 0, 0, 0, 1)`,
      sideEffects: !1,
    }),
    Mb = E({
      name: "rotationX4",
      normalImpl: (e) =>
        Le(1, 0, 0, 0, 0, Math.cos(e), Math.sin(e), 0, 0, -Math.sin(e), Math.cos(e), 0, 0, 0, 0, 1),
      get signature() {
        return { argTypes: [A], returnType: Le };
      },
      codegenImpl: (e, [t]) =>
        _`mat4x4f(1, 0, 0, 0, 0, cos(${t}), sin(${t}), 0, 0, -sin(${t}), cos(${t}), 0, 0, 0, 0, 1)`,
      sideEffects: !1,
    }),
    zb = E({
      name: "rotationY4",
      normalImpl: (e) =>
        Le(Math.cos(e), 0, -Math.sin(e), 0, 0, 1, 0, 0, Math.sin(e), 0, Math.cos(e), 0, 0, 0, 0, 1),
      get signature() {
        return { argTypes: [A], returnType: Le };
      },
      codegenImpl: (e, [t]) =>
        _`mat4x4f(cos(${t}), 0, -sin(${t}), 0, 0, 1, 0, 0, sin(${t}), 0, cos(${t}), 0, 0, 0, 0, 1)`,
      sideEffects: !1,
    }),
    Bb = E({
      name: "rotationZ4",
      normalImpl: (e) =>
        Le(Math.cos(e), Math.sin(e), 0, 0, -Math.sin(e), Math.cos(e), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
      get signature() {
        return { argTypes: [A], returnType: Le };
      },
      codegenImpl: (e, [t]) =>
        _`mat4x4f(cos(${t}), sin(${t}), 0, 0, -sin(${t}), cos(${t}), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)`,
      sideEffects: !1,
    }),
    It = Hf({ type: "mat2x2f", rows: 2, columns: 2, MatImpl: Wf }),
    Et = Hf({ type: "mat3x3f", rows: 3, columns: 3, MatImpl: jf }),
    Le = Hf({ type: "mat4x4f", rows: 4, columns: 4, MatImpl: Kf });
  function Ym(e) {
    return e.kind === "mat3x3f"
      ? [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]
      : Array.from({ length: e.length }).map((t, r) => e[r]);
  }
  var Qm = (e, t, r) => {
      if (e === t) return 0;
      let n = Re((r - e) / (t - e), 0, 1);
      return n * n * (3 - 2 * n);
    },
    Re = (e, t, r) => Math.min(Math.max(t, e), r),
    Yf = new ArrayBuffer(4),
    Xm = new Float32Array(Yf),
    Qf = new Uint32Array(Yf),
    Lb = new Int32Array(Yf);
  function or(e) {
    return ((Qf[0] = e), Xm[0]);
  }
  function ir(e) {
    return ((Qf[0] = e), Lb[0]);
  }
  function sr(e) {
    return ((Xm[0] = e), Qf[0]);
  }
  var Zm = (e) => Math.sqrt(e.x ** 2 + e.y ** 2),
    Jm = (e) => Math.sqrt(e.x ** 2 + e.y ** 2 + e.z ** 2),
    ed = (e) => Math.sqrt(e.x ** 2 + e.y ** 2 + e.z ** 2 + e.w ** 2),
    Lc = (e, t) => e.x * t.x + e.y * t.y,
    Nc = (e, t) => e.x * t.x + e.y * t.y + e.z * t.z,
    Fc = (e, t) => e.x * t.x + e.y * t.y + e.z * t.z + e.w * t.w,
    td = (e) => (t, r) => te(e(t.x, r.x), e(t.y, r.y)),
    rd = (e) => (t, r) => j(e(t.x, r.x), e(t.y, r.y), e(t.z, r.z)),
    nd = (e) => (t, r) => K(e(t.x, r.x), e(t.y, r.y), e(t.z, r.z), e(t.w, r.w)),
    od = (e) => (t, r) => ue(e(t.x, r.x), e(t.y, r.y)),
    id = (e) => (t, r) => he(e(t.x, r.x), e(t.y, r.y), e(t.z, r.z)),
    sd = (e) => (t, r) => ee(e(t.x, r.x), e(t.y, r.y), e(t.z, r.z), e(t.w, r.w)),
    wt = {
      all: {
        "vec2<bool>": (e) => e.x && e.y,
        "vec3<bool>": (e) => e.x && e.y && e.z,
        "vec4<bool>": (e) => e.x && e.y && e.z && e.w,
      },
      length: { vec2f: Zm, vec2h: Zm, vec3f: Jm, vec3h: Jm, vec4f: ed, vec4h: ed },
      mulMxM: {
        mat2x2f: (e, t) => {
          let r = e.columns,
            n = t.columns;
          return It(
            r[0].x * n[0].x + r[1].x * n[0].y,
            r[0].y * n[0].x + r[1].y * n[0].y,
            r[0].x * n[1].x + r[1].x * n[1].y,
            r[0].y * n[1].x + r[1].y * n[1].y,
          );
        },
        mat3x3f: (e, t) => {
          let r = e.columns,
            n = t.columns;
          return Et(
            r[0].x * n[0].x + r[1].x * n[0].y + r[2].x * n[0].z,
            r[0].y * n[0].x + r[1].y * n[0].y + r[2].y * n[0].z,
            r[0].z * n[0].x + r[1].z * n[0].y + r[2].z * n[0].z,
            r[0].x * n[1].x + r[1].x * n[1].y + r[2].x * n[1].z,
            r[0].y * n[1].x + r[1].y * n[1].y + r[2].y * n[1].z,
            r[0].z * n[1].x + r[1].z * n[1].y + r[2].z * n[1].z,
            r[0].x * n[2].x + r[1].x * n[2].y + r[2].x * n[2].z,
            r[0].y * n[2].x + r[1].y * n[2].y + r[2].y * n[2].z,
            r[0].z * n[2].x + r[1].z * n[2].y + r[2].z * n[2].z,
          );
        },
        mat4x4f: (e, t) => {
          let r = e.columns,
            n = t.columns;
          return Le(
            r[0].x * n[0].x + r[1].x * n[0].y + r[2].x * n[0].z + r[3].x * n[0].w,
            r[0].y * n[0].x + r[1].y * n[0].y + r[2].y * n[0].z + r[3].y * n[0].w,
            r[0].z * n[0].x + r[1].z * n[0].y + r[2].z * n[0].z + r[3].z * n[0].w,
            r[0].w * n[0].x + r[1].w * n[0].y + r[2].w * n[0].z + r[3].w * n[0].w,
            r[0].x * n[1].x + r[1].x * n[1].y + r[2].x * n[1].z + r[3].x * n[1].w,
            r[0].y * n[1].x + r[1].y * n[1].y + r[2].y * n[1].z + r[3].y * n[1].w,
            r[0].z * n[1].x + r[1].z * n[1].y + r[2].z * n[1].z + r[3].z * n[1].w,
            r[0].w * n[1].x + r[1].w * n[1].y + r[2].w * n[1].z + r[3].w * n[1].w,
            r[0].x * n[2].x + r[1].x * n[2].y + r[2].x * n[2].z + r[3].x * n[2].w,
            r[0].y * n[2].x + r[1].y * n[2].y + r[2].y * n[2].z + r[3].y * n[2].w,
            r[0].z * n[2].x + r[1].z * n[2].y + r[2].z * n[2].z + r[3].z * n[2].w,
            r[0].w * n[2].x + r[1].w * n[2].y + r[2].w * n[2].z + r[3].w * n[2].w,
            r[0].x * n[3].x + r[1].x * n[3].y + r[2].x * n[3].z + r[3].x * n[3].w,
            r[0].y * n[3].x + r[1].y * n[3].y + r[2].y * n[3].z + r[3].y * n[3].w,
            r[0].z * n[3].x + r[1].z * n[3].y + r[2].z * n[3].z + r[3].z * n[3].w,
            r[0].w * n[3].x + r[1].w * n[3].y + r[2].w * n[3].z + r[3].w * n[3].w,
          );
        },
      },
      mulMxV: {
        mat2x2f: (e, t) => {
          let r = e.columns;
          return L(r[0].x * t.x + r[1].x * t.y, r[0].y * t.x + r[1].y * t.y);
        },
        mat3x3f: (e, t) => {
          let r = e.columns;
          return Z(
            r[0].x * t.x + r[1].x * t.y + r[2].x * t.z,
            r[0].y * t.x + r[1].y * t.y + r[2].y * t.z,
            r[0].z * t.x + r[1].z * t.y + r[2].z * t.z,
          );
        },
        mat4x4f: (e, t) => {
          let r = e.columns;
          return O(
            r[0].x * t.x + r[1].x * t.y + r[2].x * t.z + r[3].x * t.w,
            r[0].y * t.x + r[1].y * t.y + r[2].y * t.z + r[3].y * t.w,
            r[0].z * t.x + r[1].z * t.y + r[2].z * t.z + r[3].z * t.w,
            r[0].w * t.x + r[1].w * t.y + r[2].w * t.z + r[3].w * t.w,
          );
        },
      },
      mulVxM: {
        mat2x2f: (e, t) => {
          let r = t.columns;
          return L(e.x * r[0].x + e.y * r[0].y, e.x * r[1].x + e.y * r[1].y);
        },
        mat3x3f: (e, t) => {
          let r = t.columns;
          return Z(
            e.x * r[0].x + e.y * r[0].y + e.z * r[0].z,
            e.x * r[1].x + e.y * r[1].y + e.z * r[1].z,
            e.x * r[2].x + e.y * r[2].y + e.z * r[2].z,
          );
        },
        mat4x4f: (e, t) => {
          let r = t.columns;
          return O(
            e.x * r[0].x + e.y * r[0].y + e.z * r[0].z + e.w * r[0].w,
            e.x * r[1].x + e.y * r[1].y + e.z * r[1].z + e.w * r[1].w,
            e.x * r[2].x + e.y * r[2].y + e.z * r[2].z + e.w * r[2].w,
            e.x * r[3].x + e.y * r[3].y + e.z * r[3].z + e.w * r[3].w,
          );
        },
      },
      dot: {
        vec2f: Lc,
        vec2h: Lc,
        vec2i: Lc,
        vec2u: Lc,
        vec3f: Nc,
        vec3h: Nc,
        vec3i: Nc,
        vec3u: Nc,
        vec4f: Fc,
        vec4h: Fc,
        vec4i: Fc,
        vec4u: Fc,
      },
      cross: {
        vec3f: (e, t) => Z(e.y * t.z - e.z * t.y, e.z * t.x - e.x * t.z, e.x * t.y - e.y * t.x),
        vec3h: (e, t) => We(e.y * t.z - e.z * t.y, e.z * t.x - e.x * t.z, e.x * t.y - e.y * t.x),
      },
      bitShiftLeft: {
        vec2i: od((e, t) => e << t),
        vec2u: td((e, t) => e << t),
        vec3i: id((e, t) => e << t),
        vec3u: rd((e, t) => e << t),
        vec4i: sd((e, t) => e << t),
        vec4u: nd((e, t) => e << t),
      },
      bitShiftRight: {
        vec2i: od((e, t) => e >> t),
        vec2u: td((e, t) => e >>> t),
        vec3i: id((e, t) => e >> t),
        vec3u: rd((e, t) => e >>> t),
        vec4i: sd((e, t) => e >> t),
        vec4u: nd((e, t) => e >>> t),
      },
      bitcastU32toF32: {
        vec2u: (e) => L(or(e.x), or(e.y)),
        vec3u: (e) => Z(or(e.x), or(e.y), or(e.z)),
        vec4u: (e) => O(or(e.x), or(e.y), or(e.z), or(e.w)),
      },
      bitcastU32toI32: {
        vec2u: (e) => ue(ir(e.x), ir(e.y)),
        vec3u: (e) => he(ir(e.x), ir(e.y), ir(e.z)),
        vec4u: (e) => ee(ir(e.x), ir(e.y), ir(e.z), ir(e.w)),
      },
      bitcastF32toU32: {
        vec2f: (e) => te(sr(e.x), sr(e.y)),
        vec3f: (e) => j(sr(e.x), sr(e.y), sr(e.z)),
        vec4f: (e) => K(sr(e.x), sr(e.y), sr(e.z), sr(e.w)),
      },
    };
  var Nb = {
      vec2f: lt,
      vec2h: lt,
      vec2i: lt,
      vec2u: lt,
      "vec2<bool>": lt,
      vec3f: mt,
      vec3h: mt,
      vec3i: mt,
      vec3u: mt,
      "vec3<bool>": mt,
      vec4f: dt,
      vec4h: dt,
      vec4i: dt,
      vec4u: dt,
      "vec4<bool>": dt,
    },
    Xf = { ...wm, mat2x2f: It, mat3x3f: Et, mat4x4f: Le };
  function Fb(e, t) {
    let r = e === "boolean" ? Nb : Xf;
    if (t in r) return r[t];
    throw new Error(`No corresponding vector/matrix type for '${t}' kind in '${e}' mode.`);
  }
  function Rb(e) {
    return e.kind.startsWith("vec") ? e : e.columns.flat();
  }
  function ad(e, t, r) {
    var u;
    let n = t.map(Rt);
    if (n.every((f) => f === "boolean" || f === "number")) return e(...t);
    let o = n[0];
    ne(o, "Expected kind of the first argument to be present.");
    let i = Fb(r, o),
      s = t.map(Rb),
      a = (u = s[0]) == null ? void 0 : u.length;
    ne(a !== void 0, "Expected constructor to have at least one argument.");
    let c = Array.from({ length: a }, (f, p) => {
      let h = s.map((y) => y[p]);
      return e(...h);
    });
    return i(...c);
  }
  function fe(e, t) {
    return ad(e, t, "first");
  }
  function gi(e, t) {
    return ad(e, t, "boolean");
  }
  function Rt(e) {
    return typeof e == "number" ? "number" : typeof e == "boolean" ? "boolean" : e.kind;
  }
  var Vb = new Set(["number", "vec2i", "vec3i", "vec4i"]),
    Rc = new Set(["number", "vec2u", "vec3u", "vec4u"]),
    Vc = new Set(["number", "vec2f", "vec3f", "vec4f"]),
    cd = new Set(["number", "vec2h", "vec3h", "vec4h"]),
    Zf = new Set(["mat2x2f", "mat3x3f", "mat4x4f"]),
    yi = new Set(["boolean", "vec2<bool>", "vec3<bool>", "vec4<bool>"]),
    de = new Set([...Vc, ...cd]),
    Xs = new Set([...Vb, ...Vc, ...cd]),
    Qt = new Set([...Xs, ...Rc]),
    Jf = new Set([...Qt, ...yi]),
    ep = new Set([...Qt, ...Zf]),
    ud = new Set(["vec3f", "vec3h"]);
  function N(e, t, r = !1) {
    if (!je(e) && Array.isArray(e)) {
      e.forEach((o) => N(o, t, r));
      return;
    }
    let n = Rt(e);
    if (!t.has(n))
      throw new U(`Unsupported signature. Expected one of '${[...t].join(", ")}', got '${n}'.`);
    if (r && (n === "number" || n === "boolean"))
      throw new U(`Unsupported signature. Expected kind to not be scalar, got '${n}'.`);
  }
  function Me(...e) {
    let t = new Set(e.map(Rt));
    if (t.size !== 1)
      throw new U(
        `Unsupported signature. Expected the following kinds to be equal: '${[...t].join(", ")}'.`,
      );
  }
  function xi(e) {
    let [t, r] = e;
    if (typeof t == "number" && je(r)) {
      let n = Xf[r.kind];
      return [n(t), r];
    } else if (je(t) && typeof r == "number") {
      let n = Xf[t.kind];
      return [t, n(r)];
    }
    return [t, r];
  }
  var tp = (e) => ("primitive" in e ? e.primitive : e),
    rp = (e) => (t, r) => {
      let { restrict: n } = e != null ? e : {},
        o = (f) => {
          throw n
            ? new Ce([t, r], n)
            : new Error(`Cannot apply operator to ${t.type} and ${r.type}: ${f}`);
        };
      if (e != null && e.noMat && (qe(t) || qe(r))) return o("matrices not supported");
      let i = X(t) || qe(t),
        s = X(r) || qe(r);
      if (!i && !s) {
        let f = it([t, r], n);
        return f ? { argTypes: f, returnType: f[0] } : o("incompatible scalar types");
      }
      if (i && s)
        return e != null && e.matVecProduct && X(t) !== X(r)
          ? { argTypes: [t, r], returnType: X(t) ? t : r }
          : t.type !== r.type
            ? o("operands must have the same type")
            : { argTypes: [t, r], returnType: t };
      let [a, c] = i ? [r, t] : [t, r],
        u = it([a], [tp(c)]);
      return u
        ? { argTypes: i ? [t, u[0]] : [u[0], r], returnType: c }
        : o(`scalar not convertible to ${tp(c).type}`);
    },
    fd = rp(),
    Gb = rp({ matVecProduct: !0 }),
    pd = rp({ noMat: !0, restrict: [A, be, rr] });
  function ld(e, t) {
    if ((N([e, t], ep), ut(e) !== ut(t)))
      throw new U("There is no matrix/non-matrix addition or subtraction in WGSL.");
    return (
      (typeof e == "number") == (typeof t == "number") && Me(e, t), fe((r, n) => r + n, xi([e, t]))
    );
  }
  var Zs = E({
    name: "add",
    signature: fd,
    normalImpl: ld,
    codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "+", r),
    sideEffects: !1,
  });
  function Wb(e, t) {
    return ld(e, md(-1, t));
  }
  var vn = E({
    name: "sub",
    signature: fd,
    normalImpl: Wb,
    codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "-", r),
    sideEffects: !1,
  });
  function md(e, t) {
    if ((N([e, t], ep), typeof e == "number" && typeof t == "number")) return e * t;
    if (typeof e == "number" && (je(t) || ut(t))) return fe((r) => e * r, [t]);
    if ((je(e) || ut(e)) && typeof t == "number") return fe((r) => r * t, [e]);
    if (je(e) && je(t)) return (Me(e, t), fe((r, n) => r * n, [e, t]));
    if (_f(e) && ut(t)) {
      if (e.length !== t.columns.length)
        throw new U(`Unsupported signature. Kind '${Rt(e)}' cannot be multiplied by '${Rt(t)}'.`);
      return wt.mulVxM[t.kind](e, t);
    }
    if (ut(e) && _f(t)) {
      if (e.columns.length !== t.length)
        throw new U(`Unsupported signature. Kind '${Rt(e)}' cannot be multiplied by '${Rt(t)}'.`);
      return wt.mulMxV[e.kind](e, t);
    }
    if (ut(e) && ut(t)) return (Me(e, t), wt.mulMxM[e.kind](e, t));
    throw new U(`Unsupported signature. Kind '${Rt(e)}' cannot be multiplied by '${Rt(t)}'.`);
  }
  var oo = E({
    name: "mul",
    signature: Gb,
    normalImpl: md,
    codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "*", r),
    sideEffects: !1,
  });
  function Db(e, t) {
    N([e, t], Qt);
    let r = xi([e, t]);
    return (Me(...r), fe((n, o) => n / o, r));
  }
  var Js = E({
      name: "div",
      signature: pd,
      normalImpl: Db,
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "/", r),
      ignoreImplicitCastWarning: !0,
      sideEffects: !1,
    }),
    dd = E({
      name: "mod",
      signature: pd,
      normalImpl: (e, t) => {
        N([e, t], Qt);
        let r = xi([e, t]);
        return (Me(...r), fe((n, o) => n % o, r));
      },
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "%", r),
      sideEffects: !1,
    });
  function jb(e) {
    return (N(e, Xs), fe((t) => -t, [e]));
  }
  var np = E({
      name: "neg",
      signature: (e) => {
        if (tp(e) === k)
          throw new U(
            `Unsupported signature. Unary operator - cannot be applied to argument of kind '${e.type}'.`,
          );
        return { argTypes: [e], returnType: e };
      },
      normalImpl: jb,
      codegenImpl: (e, [t]) => _`-(${t})`,
      sideEffects: !1,
    }),
    hd = { vec2i: te, vec2u: te, vec3i: j, vec3u: j, vec4i: K, vec4u: K },
    gd = (e, t) => {
      var s, a;
      let r = (s = it([e], [ue, he, ee, te, j, K])) == null ? void 0 : s[0];
      if (!r || !X(r)) throw new Ce([e], [ue, he, ee, te, j, K]);
      let n = r.componentCount,
        o = n === 2 ? te : n === 3 ? j : K,
        i = (a = it([t], [k, o])) == null ? void 0 : a[0];
      if (!i) throw new Ce([t], [k, o]);
      return { argTypes: [r, i], returnType: r };
    };
  function qb(e, t) {
    if (Cs(e) && kf(t) && e.length == t.length) return wt.bitShiftLeft[e.kind](e, t);
    if (Cs(e) && typeof t == "number") {
      let r = hd[e.kind](t);
      return wt.bitShiftLeft[e.kind](e, r);
    }
    throw new Error(
      "'bitShiftLeft' called with invalid arguments, expected: left-hand side to be an integer vector, right-hand side to be a number or unsigned integer vector of the same arity as the left-hand side.",
    );
  }
  var yd = E({
    name: "bitShiftLeft",
    signature: gd,
    normalImpl: qb,
    codegenImpl: (e, [t, r]) => {
      if (X(t.dataType) && !X(r.dataType)) {
        let n = t.dataType.componentCount,
          o = n === 2 ? te : n === 3 ? j : K;
        return e.gen.emitBinaryOp(t, "<<", e.gen.typeInstantiation(o, [r]));
      }
      return e.gen.emitBinaryOp(t, "<<", r);
    },
    sideEffects: !1,
  });
  function Kb(e, t) {
    if (Cs(e) && kf(t) && e.length == t.length) return wt.bitShiftRight[e.kind](e, t);
    if (Cs(e) && typeof t == "number") {
      let r = hd[e.kind](t);
      return wt.bitShiftRight[e.kind](e, r);
    }
    throw new Error(
      "'bitShiftRight' called with invalid arguments, expected: left-hand side to be an integer vector, right-hand side to be a number or unsigned integer vector of the same arity as the left-hand side.",
    );
  }
  var xd = E({
    name: "bitShiftRight",
    signature: gd,
    normalImpl: Kb,
    codegenImpl: (e, [t, r]) => {
      if (X(t.dataType) && !X(r.dataType)) {
        let n = t.dataType.componentCount,
          o = n === 2 ? te : n === 3 ? j : K;
        return e.gen.emitBinaryOp(t, ">>", e.gen.typeInstantiation(o, [r]));
      }
      return e.gen.emitBinaryOp(t, ">>", r);
    },
    sideEffects: !1,
  });
  var Gc = { add: Zs, sub: vn, mul: oo, div: Js, mod: dd, bitShiftLeft: yd, bitShiftRight: xd },
    wi = class {
      constructor(t, r) {
        m(this, "lhs");
        m(this, "operator");
        ((this.lhs = t), (this.operator = r));
      }
      [Ne]() {
        let t = lr(this.lhs) ? ce(this.lhs) : { value: this.lhs };
        if (!t) return { comptime: !1 };
        let r = t.value,
          n = this.operator;
        return { comptime: !0, value: (o) => n(r, o) };
      }
    };
  function wd(e) {
    return e instanceof wi;
  }
  function hr(e, t, r) {
    let n = Gc[t];
    Object.defineProperty(e.prototype, r, { value: n });
    function o(i) {
      return n(this, i);
    }
    Object.defineProperty(e.prototype, t, {
      get() {
        return Yn() ? new wi(this, n) : o;
      },
    });
  }
  var Hb = [
    "vec2f",
    "vec3f",
    "vec4f",
    "vec2h",
    "vec3h",
    "vec4h",
    "vec2i",
    "vec3i",
    "vec4i",
    "vec2u",
    "vec3u",
    "vec4u",
    "mat2x2f",
    "mat3x3f",
    "mat4x4f",
  ];
  function Ur(e, t) {
    if (Hb.includes(e.dataType.type) && t in Gc) {
      let n = Gc[t];
      return b(new wi(e, n), Q, e.origin, e.possibleSideEffects);
    }
    if (re(e.dataType) && t === "length")
      return e.dataType.elementCount === 0
        ? b(_`arrayLength(&${e})`, k, "runtime", e.possibleSideEffects)
        : At(e.dataType.elementCount);
    if (qe(e.dataType) && t === "columns") return b(new jo(e), Q, e.origin, e.possibleSideEffects);
    if (Y(e.dataType) || Fe(e.dataType)) return bc(e, t);
    if (e.dataType instanceof Mt) {
      let n = e.dataType.accessProp(t);
      return n ? b(_`${e}.${n.prop}`, n.type, "argument", e.possibleSideEffects) : void 0;
    }
    if (e.dataType instanceof hi) {
      let n = e.dataType.accessProp(t);
      return lr(n) ? n : n ? Ur(n.target, n.prop) : void 0;
    }
    if (Se(e.dataType)) {
      let n = Ko(e);
      return t === "$" ? n : Ur(n, t);
    }
    if (X(e.dataType) && t === "kind") return b(e.dataType.type, Q, "constant", !1);
    if (X(e.dataType) && Vf(t)) {
      let n = new Hr(e, t);
      return b(n, n.dataType, n.origin, e.possibleSideEffects);
    }
    let r = ce(e);
    if (r) {
      let n = r.value[t];
      return (Sr(n) && w(n) === void 0 && P(n, t), Ke(n));
    }
  }
  var bd = { mat2x2f: L, mat3x3f: Z, mat4x4f: O };
  function op(e, t) {
    return e === "constant-immutable-def"
      ? t === "constant" || t === "constant-immutable-def"
        ? "constant-immutable-def"
        : "runtime-immutable-def"
      : e === "constant"
        ? t === "constant" || t === "constant-immutable-def"
          ? "constant"
          : "runtime"
        : e;
  }
  function io(e, t) {
    let r = typeof t == "number" ? Ke(t) : t,
      n = ce(r),
      o = e.possibleSideEffects || r.possibleSideEffects;
    if (re(e.dataType) || pt(e.dataType)) {
      let s = e.dataType.elementType;
      if (e.value instanceof dr && n) return e.value.elements[n.value];
      let a = op(e.origin, r.origin),
        c = n && ce(e);
      return b(c && n ? c.value[n.value] : _`${e}[${r}]`, s, a, o);
    }
    if (X(e.dataType)) {
      let s = n == null ? void 0 : n.value;
      if (typeof s == "number" || typeof s == "string") {
        let a = new Hr(e, s);
        return b(a, a.dataType, a.origin, o);
      }
      return b(_`${e}[${r}]`, e.dataType.primitive, op(e.origin, r.origin), o);
    }
    if (Se(e.dataType)) return io(Ko(e), r);
    if (e.value instanceof jo) {
      let s = bd[e.value.matrix.dataType.type];
      return b(_`${e.value.matrix}[${r}]`, s, op(e.origin, r.origin), o);
    }
    if (e.dataType.type in bd)
      throw new Error(
        "The only way of accessing matrix elements in TypeGPU functions is through the 'columns' property.",
      );
    let i = n && ce(e);
    if (i && n) return Ke(i.value[n.value]);
    if (typeof (n == null ? void 0 : n.value) == "string") return Ur(e, n.value);
  }
  var Qr = {
    get(e, t) {
      if (t in e) return Reflect.get(e, t);
      if (t === "toString" || t === Symbol.toStringTag || t === Symbol.toPrimitive)
        return () => e.toString();
      if (typeof t == "symbol") return;
      let r = Wo(e),
        n = Number(t);
      if (!Number.isNaN(n)) {
        let i = io(r, n);
        return i
          ? new Proxy(
              {
                [l]: !0,
                [F]: (s) => s.resolveSnippet(i),
                [Lt]: i,
                [Ne]: Er,
                toString: () => `${String(e)}[${t}]`,
              },
              Qr,
            )
          : void 0;
      }
      let o = Ur(r, String(t));
      if (o)
        return new Proxy(
          {
            [l]: !0,
            [F]: (i) => i.resolveSnippet(o),
            [Lt]: o,
            [Ne]: Er,
            toString: () => `${String(e)}.${t}`,
          },
          Qr,
        );
    },
  };
  function Tn(e) {
    let t = e;
    for (;;) {
      let r = Xl(t);
      if (!r) break;
      t = r;
    }
    return t;
  }
  function He(e, t) {
    return (
      Object.defineProperty(e, Xe, {
        get() {
          if ("get" in t.codegenMode) return t.codegenMode.get.apply(this);
          let r = this;
          return new Proxy(
            {
              [l]: !0,
              get [Lt]() {
                if (!("getBaseSnippet" in t.codegenMode))
                  throw new Error("Expected 'getBaseSnippet' to be defined.");
                return t.codegenMode.getBaseSnippet.apply(r, [this]);
              },
              [Ne]: Er,
              [F]: (n) => n.resolve(r),
              toString: () => `${r.toString()}.$`,
            },
            Qr,
          );
        },
      }),
      Object.defineProperty(e, "$", {
        get() {
          var n;
          let r = Uf();
          return r.type === "codegen"
            ? this[Xe]
            : r.type === "simulate"
              ? (n = t.simulateMode) != null && n.get
                ? t.simulateMode.get.apply(this, [r])
                : t.normalMode.get.apply(this)
              : r.type === "normal"
                ? t.normalMode.get.apply(this)
                : Wr(r, "makeDereferenceable.ts#$ (get)");
        },
        set(r) {
          var o;
          let n = Uf();
          if (n.type === "normal") {
            if (!t.normalMode.set)
              throw new Error(`'${this.toString()}' cannot be set in normal mode`);
            t.normalMode.set.apply(this, [r]);
            return;
          }
          if (n.type === "simulate") {
            if ((o = t.simulateMode) != null && o.set) t.simulateMode.set.apply(this, [n, r]);
            else if (t.normalMode.set) t.normalMode.set.apply(this, [r]);
            else throw new Error(`'${this.toString()}' cannot be set in simulate mode`);
            return;
          }
          if (n.type === "codegen") throw new Error("Unreachable makeDerefenceable.ts#$ (set)");
          return Wr(n, "makeDereferenceable.ts#$ (set)");
        },
      }),
      e
    );
  }
  function Ze(e, t) {
    return (
      R(e) || Object.defineProperty(e, l, { value: !0, writable: !0 }),
      Object.defineProperty(e, "toString", {
        value() {
          return t.asString.apply(this);
        },
      }),
      Object.defineProperty(e, F, {
        value(r) {
          return t.resolve.apply(this, [r]);
        },
      }),
      e
    );
  }
  function bi(e, t) {
    if (!qt(e)) {
      if (!Array.isArray(t))
        throw new Error(
          `Expected an array value for a partially-applied array schema, but received: ${typeof t}.`,
        );
      return new Wc(e(t.length), t);
    }
    return new Wc(e, t);
  }
  function Sd(e) {
    let t = Reflect.ownKeys(e);
    for (let r of t) {
      let n = e[r];
      ((n && typeof n == "object") || typeof n == "function") && Sd(n);
    }
    return Object.freeze(e);
  }
  var $d;
  $d = x;
  var ea = class ea {
    constructor(t, r) {
      m(this, $d);
      this[x] = {
        type: "const",
        dataType: t,
        value: r && typeof r == "object" ? Sd(r) : r,
        label: void 0,
      };
    }
    get dataType() {
      return this[x].dataType;
    }
    $name(t) {
      return (P(this, t), this);
    }
  };
  ((ea.prototype[l] = {}),
    (ea.prototype.resourceType = "const"),
    He(
      Ze(ea.prototype, {
        asString() {
          var t;
          return `const:${(t = w(this)) != null ? t : "<unnamed>"}`;
        },
        resolve(t) {
          let r = t.makeUniqueIdentifier(w(this), "global");
          return t.gen.declareGlobalConst({
            id: r,
            dataType: this.dataType,
            init: b(this[x].value, this.dataType, "constant"),
          });
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, this.dataType, "constant-immutable-def", !1);
          },
        },
        normalMode: {
          get() {
            return this[x].value;
          },
        },
      },
    ));
  var Wc = ea;
  function Td(e) {
    if ("multisampled" in e) {
      if (e.multisampled) {
        if (e.dimension === "2d") return sp(e.sampleType);
        throw new Error(`Multisampled textures only support '2d' dimension, got '${e.dimension}'`);
      }
      switch (e.dimension) {
        case "1d":
          return ip(e.sampleType);
        case "2d":
          return ta(e.sampleType);
        case "2d-array":
          return ap(e.sampleType);
        case "3d":
          return fp(e.sampleType);
        case "cube":
          return cp(e.sampleType);
        case "cube-array":
          return up(e.sampleType);
        default:
          throw new Error(`Unsupported texture dimension: '${e.dimension}'`);
      }
    }
    if (!("access" in e)) throw new Error("Descriptor is neither a sampled nor a storage texture");
    switch (e.dimension) {
      case "1d":
        return pp(e.format, e.access);
      case "2d":
        return lp(e.format, e.access);
      case "2d-array":
        return mp(e.format, e.access);
      case "3d":
        return dp(e.format, e.access);
      default:
        throw new Error(`Unsupported storage texture dimension: '${e.dimension}'`);
    }
  }
  function ar(e, t) {
    let n = e.startsWith("texture_depth")
      ? ["depth", "float", "unfilterable-float"]
      : t.sampleType.type === "i32"
        ? ["sint"]
        : t.sampleType.type === "u32"
          ? ["uint"]
          : ["float", "unfilterable-float"];
    return { [l]: {}, [Fr]: void 0, type: e, bindingSampleType: n, ...t };
  }
  function Dc(e, t) {
    return { [l]: {}, [Fr]: void 0, type: e, ...t };
  }
  var vd = new Map(),
    $i = { "write-only": "write", "read-only": "read", "read-write": "read_write" };
  function $t(e, t) {
    let r = vd.get(e);
    return (r || ((r = t()), vd.set(e, r)), r);
  }
  function ip(e) {
    let t = e || A,
      r = `texture_1d<${t.type}>`;
    return $t(r, () => ar("texture_1d", { dimension: "1d", sampleType: t, multisampled: !1 }));
  }
  function ta(e) {
    let t = e || A,
      r = `texture_2d<${t.type}>`;
    return $t(r, () => ar("texture_2d", { dimension: "2d", sampleType: t, multisampled: !1 }));
  }
  function sp(e) {
    let t = e || A,
      r = `texture_multisampled_2d<${t.type}>`;
    return $t(r, () =>
      ar("texture_multisampled_2d", { dimension: "2d", sampleType: t, multisampled: !0 }),
    );
  }
  function ap(e) {
    let t = e || A,
      r = `texture_2d_array<${t.type}>`;
    return $t(r, () =>
      ar("texture_2d_array", { dimension: "2d-array", sampleType: t, multisampled: !1 }),
    );
  }
  function cp(e) {
    let t = e || A,
      r = `texture_cube<${t.type}>`;
    return $t(r, () => ar("texture_cube", { dimension: "cube", sampleType: t, multisampled: !1 }));
  }
  function up(e) {
    let t = e || A,
      r = `texture_cube_array<${t.type}>`;
    return $t(r, () =>
      ar("texture_cube_array", { dimension: "cube-array", sampleType: t, multisampled: !1 }),
    );
  }
  function fp(e) {
    let t = e || A,
      r = `texture_3d<${t.type}>`;
    return $t(r, () => ar("texture_3d", { dimension: "3d", sampleType: t, multisampled: !1 }));
  }
  function pp(e, t) {
    let r = t || "write-only",
      n = `texture_storage_1d<${e}, ${$i[r]}>`;
    return $t(n, () => Dc("texture_storage_1d", { dimension: "1d", format: e, access: r }));
  }
  function lp(e, t) {
    let r = t || "write-only",
      n = `texture_storage_2d<${e}, ${$i[r]}>`;
    return $t(n, () => Dc("texture_storage_2d", { dimension: "2d", format: e, access: r }));
  }
  function mp(e, t) {
    let r = t || "write-only",
      n = `texture_storage_2d_array<${e}, ${$i[r]}>`;
    return $t(n, () =>
      Dc("texture_storage_2d_array", { dimension: "2d-array", format: e, access: r }),
    );
  }
  function dp(e, t) {
    let r = t || "write-only",
      n = `texture_storage_3d<${e}, ${$i[r]}>`;
    return $t(n, () => Dc("texture_storage_3d", { dimension: "3d", format: e, access: r }));
  }
  function Id() {
    return $t("texture_depth_2d", () =>
      ar("texture_depth_2d", { dimension: "2d", sampleType: A, multisampled: !1 }),
    );
  }
  function Ed() {
    return $t("texture_depth_multisampled_2d", () =>
      ar("texture_depth_multisampled_2d", { dimension: "2d", sampleType: A, multisampled: !0 }),
    );
  }
  function _d() {
    return $t("texture_depth_2d_array", () =>
      ar("texture_depth_2d_array", { dimension: "2d-array", sampleType: A, multisampled: !1 }),
    );
  }
  function kd() {
    return $t("texture_depth_cube", () =>
      ar("texture_depth_cube", { dimension: "cube", sampleType: A, multisampled: !1 }),
    );
  }
  function Cd() {
    return $t("texture_depth_cube_array", () =>
      ar("texture_depth_cube_array", { dimension: "cube-array", sampleType: A, multisampled: !1 }),
    );
  }
  function jc() {
    return $t("texture_external", () => ({
      [l]: {},
      [Fr]: void 0,
      type: "texture_external",
      dimension: "2d",
    }));
  }
  function so(e) {
    return !!e[l] && typeof e.multisampled == "boolean";
  }
  function gr(e) {
    return !!e[l] && typeof e.format == "string" && typeof e.access == "string";
  }
  function Pd(e) {
    return !!e[l] && e.type === "texture_external";
  }
  var Si = Te((e, t) => In(e, t, !0)).$name("schemasEqualStructurally"),
    ao = Te((e, t) => In(e, t, !1)).$name("schemasEqualNominally");
  function In(e, t, r) {
    var n, o;
    if (e === t) return !0;
    if (e.type !== t.type) return !1;
    if ((Y(e) && Y(t)) || (Fe(e) && Fe(t))) {
      if (!r) return !1;
      let i = e.propTypes,
        s = t.propTypes,
        a = Object.keys(i),
        c = Object.keys(s);
      if (a.length !== c.length) return !1;
      for (let u = 0; u < a.length; u++) {
        let f = a[u],
          p = c[u];
        if (f !== p || !f || !p || !In(i[f], s[p], r)) return !1;
      }
      return !0;
    }
    if ((re(e) && re(t)) || (pt(e) && pt(t)))
      return e.elementCount === t.elementCount && In(e.elementType, t.elementType, r);
    if (Se(e) && Se(t))
      return (
        e.addressSpace === t.addressSpace &&
        e.access === t.access &&
        e.implicit === t.implicit &&
        In(e.inner, t.inner, r)
      );
    if (br(e) && br(t)) return In(e.inner, t.inner, r);
    if (so(e) && so(t)) return In(e.sampleType, t.sampleType, r);
    if (gr(e) && gr(t)) return e.format === t.format && e.access === t.access;
    if ((Ae(e) && Ae(t)) || (ot(e) && ot(t))) {
      if (!In(e.inner, t.inner, r)) return !1;
      let i = e.attribs,
        s = t.attribs;
      if (i.length !== s.length) return !1;
      for (let a of i) {
        let c = s.find((p) => p.type === a.type);
        if (!c) return !1;
        let u = (n = a.params) != null ? n : [],
          f = (o = c.params) != null ? o : [];
        if (u.length !== f.length || u.some((p, h) => p !== f[h])) return !1;
      }
      return !0;
    }
    return !0;
  }
  function Yb(e) {
    return em(e) || Gr(e) || vr(e);
  }
  function hp(e) {
    var n, o;
    let t = (o = (n = e.pluginProvided) != null ? n : e.userProvided) != null ? o : {};
    if (e.args === void 0 && e.out === void 0) return t;
    let r = Object.defineProperties({}, Object.getOwnPropertyDescriptors(t));
    for (let i of [e.args, e.out].filter((s) => s !== void 0))
      for (let [s, a] of Object.entries(i)) {
        if (s in r && r[s] !== a)
          throw new Error(
            `Key '${s}' appears in externals despite already being used for argument/return type. Please rename this external.`,
          );
        r[s] = a;
      }
    return r;
  }
  function Ud(e, t, r) {
    let n = [...e.matchAll(/:\s*(?<arg>.*?)\s*[,)]/g)].map((i) => (i == null ? void 0 : i[1])),
      o = Object.fromEntries(
        t.flatMap((i, s) => {
          let a = n == null ? void 0 : n[s];
          return Y(i) && a !== void 0 ? [[a, i]] : [];
        }),
      );
    r.setExternals("args", o);
  }
  function qc(e, t, r) {
    var i;
    let n = e.match(/->\s(?<output>[\w\d_]+)\s{/),
      o = n ? ((i = n[1]) == null ? void 0 : i.trim()) : void 0;
    Y(t) && o && !/\s/g.test(o) && r.setExternals("out", { [o]: t });
  }
  var Ad = /([$_\p{XID_Start}][$\p{XID_Continue}]*)/u,
    Qb = new RegExp(`(${Ad.source})(\\.${Ad.source})*`, "ug"),
    Xb = new RegExp(`(?<![\\p{XID_Continue}\\$.])${Qb.source}(?![\\p{XID_Continue}\\$])`, "ug");
  function En(e, t, r) {
    let n = Object.keys(t);
    if (n.length === 0) return r;
    let o = n.find((i) => i.includes("."));
    if (o) throw new Error(`External key '${o}' contains invalid character '.'`);
    return r.replaceAll(Xb, (i) => {
      let s = i.split(".");
      if (!Object.hasOwn(t, s.at(0))) return i;
      let a = t,
        c = "";
      for (let [u, f] of s.entries()) {
        if (((a = a[f]), Yb(a) || typeof a == "string")) {
          ((c = s
            .slice(u + 1)
            .map((p) => `.${p}`)
            .join("")),
            Sr(a) && w(a) === void 0 && P(a, s.slice(0, u + 1).join("_")));
          break;
        }
        if (typeof a != "object" || a === null || u === s.length - 1)
          return (
            D.warn(
              "external-omitted",
              `During resolution, the external '${s.slice(0, u + 1).join(".")}' has been omitted. Only TGPU resources, 'use gpu' functions, primitives, and plain JS objects can be used as externals.`,
            ),
            i
          );
      }
      return e.resolve(a).value + c;
    });
  }
  var Od,
    ra,
    Kc = class {
      constructor(t) {
        m(this, Od, !0);
        I(this, ra);
        T(this, ra, t);
      }
      [((Od = l), F)]() {
        return b(d(this, ra), Q, "runtime", !0);
      }
    };
  ra = new WeakMap();
  var na = new Set([
      `
`,
      "\v",
      "\f",
      "\r",
      "\x85",
      "\u2028",
      "\u2029",
    ]),
    Hc = new Set([...na, " ", "	", "\u200E", "\u200F"]);
  function Bd(e) {
    let { strippedCode: t, argRange: r } = Zb(e),
      n = new Yc(t);
    n.consume("(");
    let o = [];
    for (; !n.isAt(")");) {
      let s = [];
      for (; n.isAt("@");) (n.parseUntil(Md, zd), n.consume(")"), s.push(n.lastParsed));
      n.parseUntil(Jb);
      let a = n.lastParsed,
        c;
      (n.isAt(":") && (n.consume(":"), n.parseUntil(e2, r2), (c = n.lastParsed)),
        o.push({ identifier: a, attributes: s, type: c }),
        n.isAt(",") && n.consume(","));
    }
    n.consume(")");
    let i;
    if (n.isAt("->")) {
      n.consume("->");
      let s = [];
      for (; n.isAt("@");) (n.parseUntil(Md, zd), n.consume(")"), s.push(n.lastParsed));
      i = { type: n.str.slice(n.pos), attributes: s };
    }
    return { args: o, ret: i, range: { begin: r[0], end: r[1] } };
  }
  function Zb(e) {
    let t = new Yc(e),
      r = "",
      n;
    for (; !t.isFinished();) {
      if (t.isAt(Hc)) {
        t.advanceBy(1);
        continue;
      }
      if (t.isAt("//")) {
        (t.consume("//"), t.parseUntil(na), t.advanceBy(1));
        continue;
      }
      if (t.isAt("/*")) {
        (t.parseUntil(t2, n2), t.consume("*/"));
        continue;
      }
      if (t.isAt("{")) return { strippedCode: r, argRange: [n, t.pos] };
      (t.isAt("(") && n === void 0 && (n = t.pos),
        n !== void 0 && (r += t.str[t.pos]),
        t.advanceBy(1));
    }
    throw new Error("Invalid wgsl code!");
  }
  var vi,
    zt,
    Yc = class {
      constructor(t) {
        m(this, "str");
        I(this, vi);
        I(this, zt);
        ((this.str = t), T(this, zt, 0));
      }
      get pos() {
        return d(this, zt);
      }
      get lastParsed() {
        if (d(this, vi) === void 0) throw new Error("Parse was not called yet!");
        return this.str.slice(d(this, vi), this.pos);
      }
      isFinished() {
        return d(this, zt) >= this.str.length;
      }
      isAt(t) {
        if (typeof t == "string") {
          for (let r = 0; r < t.length; r++) if (this.str[d(this, zt) + r] !== t[r]) return !1;
          return !0;
        }
        for (let r of t) if (this.isAt(r)) return !0;
        return !1;
      }
      parseUntil(t, r) {
        T(this, vi, d(this, zt));
        let n = 0;
        for (; d(this, zt) < this.str.length;) {
          if (
            (r && this.isAt(r[0]) && (n += 1),
            r && this.isAt(r[1]) && (n -= 1),
            n === 0 && this.isAt(t))
          )
            return d(this, zt);
          T(this, zt, d(this, zt) + 1);
        }
        throw new Error("Reached the end of the string without finding a match!");
      }
      advanceBy(t) {
        T(this, zt, d(this, zt) + t);
      }
      consume(t) {
        if (!this.isAt(t))
          throw new Error(
            `Expected '${t}' at position ${d(this, zt)}, but found '${this.str.slice(d(this, zt), d(this, zt) + t.length)}'`,
          );
        this.advanceBy(t.length);
      }
    };
  ((vi = new WeakMap()), (zt = new WeakMap()));
  var Md = new Set([")"]),
    Jb = new Set([":", ",", ")"]),
    e2 = new Set([",", ")"]),
    t2 = new Set(["*/"]),
    zd = ["(", ")"],
    r2 = ["<", ">"],
    n2 = ["/*", "*/"];
  function Xt(e, t, r) {
    let n = {};
    return {
      [$e]: typeof e == "function" ? e : void 0,
      setExternals(i, s) {
        if (i === "userProvided" && "userProvided" in n)
          throw new Error(
            "Cannot call '$uses' multiple times. If you wish to override dependencies, use slots or accessors instead.",
          );
        if (((n[i] = s), n.userProvided && n.pluginProvided))
          throw new Error(
            "Cannot call '$uses' on functions whose metadata was provided by unplugin-typegpu.",
          );
      },
      resolve(i, s, a, c) {
        var B;
        let u = "";
        t === "compute"
          ? (u = `@compute @workgroup_size(${r == null ? void 0 : r.join(", ")}) `)
          : t === "vertex"
            ? (u = "@vertex ")
            : t === "fragment" && (u = "@fragment ");
        let f = i.makeUniqueIdentifier(w(this), "global");
        if (typeof e == "string") {
          if (!a) throw new Error("Explicit return type is required for string implementation");
          if (c) {
            for (let ie of c.positionalArgs) {
              let Ee = mi(ie.schemaKey);
              if (!Ee.success)
                throw new Error(
                  `Invalid argument name "${ie.schemaKey}"${Ee.error ? `: ${Ee.error}` : ""}`,
                );
              if (i.isIdentifierBanned(ie.schemaKey))
                throw new Error(
                  `Invalid argument name "${ie.schemaKey}", the identifier is a reserved keyword.`,
                );
            }
            this.setExternals("args", {
              in: Object.fromEntries(
                c.positionalArgs.map((ie) => [ie.schemaKey, new Kc(ie.schemaKey)]),
              ),
            });
          }
          let M = En(i, hp(n), e),
            ye = "",
            oe = "";
          if (t !== "normal" && c) {
            let { dataSchema: ie, positionalArgs: Ee } = c,
              De = [];
            ie && Ld("in", M) && De.push(`in: ${i.resolve(ie).value}`);
            for (let Gt of Ee) {
              let Wt = Gt.schemaKey;
              Ld(Wt, M) && De.push(`${Sn(Gt.type)}${Wt}: ${i.resolve(Gt.type).value}`);
            }
            let rt = `(${De.join(", ")})`,
              _e = St(a) ? Sn(a) : "",
              ze =
                a !== we
                  ? Y(a)
                    ? ` -> ${i.resolve(a).value} `
                    : ` -> ${_e !== "" ? _e : "@location(0)"} ${i.resolve(a).value} `
                  : " ";
            ((ye = `${rt}${ze}`), (oe = M));
          } else {
            let ie = Bd(M);
            if (ie.args.length !== s.length)
              throw new Error(
                `WGSL implementation has ${ie.args.length} arguments, while the shell has ${s.length} arguments.`,
              );
            let Ee = ie.args
                .map(
                  (rt, _e) =>
                    `${rt.identifier}: ${Nd(i, `parameter ${rt.identifier}`, rt.type, s[_e])}`,
                )
                .join(", "),
              De =
                a === we
                  ? " "
                  : ` -> ${Nd(i, "return type", (B = ie.ret) == null ? void 0 : B.type, a)} `;
            ((ye = `(${Ee})${De}`), (oe = M.slice(ie.range.end)));
          }
          return (i.addDeclaration(`${u}fn ${f}${ye}${oe}`, f), b(f, a, "runtime"));
        }
        let p = Os(e),
          h = p == null ? void 0 : p.externals();
        h && this.setExternals("pluginProvided", h);
        let y = p == null ? void 0 : p.ast;
        if (!y)
          throw new Error(
            "Missing metadata for tgpu.fn function body (either missing 'use gpu' directive, or misconfigured `unplugin-typegpu`)",
          );
        let [g, $] = dc(y.body),
          S = y.params[1];
        S && S.type === "i" && t !== "normal" && this.setExternals("out", { [S.name]: ke(a) });
        let { code: v, returnType: C } = i.resolveFunction({
          functionType: t,
          name: f,
          workgroupSize: r,
          argTypes: s,
          entryInput: c,
          params: y.params,
          returnType: a,
          body: g,
          externalMap: hp(n),
        });
        return (i.addDeclaration(v, f), b(f, C, "runtime"));
      },
    };
  }
  function Ld(e, t) {
    return new RegExp(`\\b${e}\\b`).test(t);
  }
  function Nd(e, t, r, n) {
    let o = e.resolve(n).value.replace(/\s/g, "");
    if (!r) return o;
    let i = r.replace(/\s/g, "");
    if (i !== o)
      throw new Error(
        `Type mismatch between TGPU shell and WGSL code string: ${t}, JS type "${o}", WGSL type "${i}".`,
      );
    return r;
  }
  function _n(e, ...t) {
    return o2(e) ? i2(e, ...t) : e;
  }
  function o2(e) {
    return (
      Array.isArray(e) &&
      "raw" in e &&
      Array.isArray(e.raw) &&
      e.raw.every((t) => typeof t == "string")
    );
  }
  function i2(e, ...t) {
    return e.slice(1).reduce((r, n, o) => `${r}${t[o]}${n}`, e[0]);
  }
  var kn = class e {
    constructor(t) {
      m(this, "bindings");
      this.bindings = t;
    }
    with(t, r) {
      return new e([...this.bindings, [Tr(t) || Ir(t) ? t.slot : t, r]]);
    }
    pipe(t) {
      return t(this);
    }
  };
  function ge(e, t) {
    if (typeof e == "function") return gp(e, []);
    let r = e,
      n = { [l]: !0, argTypes: r, returnType: t != null ? t : we };
    return Object.assign((i, ...s) => s2(n, _n(i, ...s)), n);
  }
  function Ti(e) {
    return (e == null ? void 0 : e.resourceType) === "function" && R(e);
  }
  function Qc(e) {
    return (e == null ? void 0 : e.resourceType) === "generic-function" && R(e);
  }
  function Fd([e, t]) {
    var r;
    return `${(r = w(e)) != null ? r : "<unnamed>"}=${t}`;
  }
  function yp(e) {
    return e(new kn([])).bindings;
  }
  function s2(e, t) {
    var c, u;
    if (Ti(t)) {
      let f = t.shell;
      if (
        !ao(f.returnType, e.returnType) ||
        f.argTypes.length !== e.argTypes.length ||
        !e.argTypes.every((p, h) => ao(p, f.argTypes[h]))
      )
        throw new Error("Cannot wrap a shelled function with a different signature");
      return t;
    }
    let r = [],
      n;
    Qc(t)
      ? ((r = (u = (c = t[nt]) == null ? void 0 : c.pairs) != null ? u : []), (n = t[l].inner))
      : (n = t);
    let o = Xt(n, "normal"),
      i = {
        shell: e,
        resourceType: "function",
        [l]: { implementation: n },
        $uses(f) {
          return (o.setExternals("userProvided", f), this);
        },
        [$e]: o,
        $name(f) {
          return (P(this, f), this);
        },
        with: Te((f, p) => {
          let h = Tr(f) || Ir(f) ? f.slot : f;
          return oa(a, [[h, p]]);
        }),
        pipe: Te((f) => oa(a, yp(f))),
        [F](f) {
          return (
            typeof n == "string" && (Ud(n, e.argTypes, o), qc(n, e.returnType, o)),
            o.resolve(f, e.argTypes, e.returnType)
          );
        },
      },
      s = E({
        name: void 0,
        noComptime: !0,
        signature: { argTypes: e.argTypes, returnType: e.returnType },
        normalImpl: (...f) =>
          tm(() => {
            try {
              if (typeof n == "string")
                throw new Error("Cannot execute on the CPU functions constructed with raw WGSL");
              let p = f.map((y, g) => bt(e.argTypes[g], y)),
                h = n(...p);
              return bt(e.returnType, h);
            } catch (p) {
              throw p instanceof Fs ? p.appendToTrace(a) : new Fs(p, [a]);
            }
          }),
        codegenImpl: (f, p) => f.withResetIndentLevel(() => _`${f.resolve(a).value}(${p})`),
        sideEffects: !0,
      }),
      a = Object.assign(s, i);
    return (
      Object.defineProperty(a, "toString", {
        value() {
          var f;
          return `fn:${(f = w(o)) != null ? f : "<unnamed>"}`;
        },
      }),
      r.length > 0 ? oa(a, r) : a
    );
  }
  function oa(e, t) {
    let r = {
        resourceType: "function",
        shell: e.shell,
        [l]: { implementation: e[l].implementation },
        [nt]: { inner: e, pairs: t },
        $uses(s) {
          return (e.$uses(s), this);
        },
        $name(s) {
          return (P(this, s), this);
        },
        with: Te((s, a) => {
          let c = Tr(s) || Ir(s) ? s.slot : s;
          return oa(e, [...t, [c, a]]);
        }),
        pipe: Te((s) => oa(e, [...t, ...yp(s)])),
      },
      n = E({
        name: void 0,
        noComptime: !0,
        signature: { argTypes: e.shell.argTypes, returnType: e.shell.returnType },
        normalImpl: e,
        codegenImpl: (s, a) => s.withResetIndentLevel(() => _`${s.resolve(o).value}(${a})`),
        sideEffects: !0,
      }),
      o = Object.assign(n, r);
    Object.defineProperty(o, "toString", {
      value() {
        var a;
        return `fn:${(a = w(this)) != null ? a : "<unnamed>"}[${t.map(Fd).join(", ")}]`;
      },
    });
    let i = w(e);
    return (i && P(o, i), o);
  }
  function gp(e, t) {
    let r = {
        [l]: { inner: e },
        resourceType: "generic-function",
        [nt]: t.length > 0 ? { inner: e, pairs: t } : void 0,
        $name(s) {
          return (P(this, s), w(e) || P(e, s), this);
        },
        [F](s) {
          return s.resolve(e);
        },
        with: Te((s, a) => {
          let c = Tr(s) || Ir(s) ? s.slot : s;
          return gp(e, [...t, [c, a]]);
        }),
        pipe: Te((s) => gp(e, [...t, ...yp(s)])),
      },
      o = Object.assign((...s) => e(...s), r),
      i = w(e);
    return (
      i && P(o, i),
      Object.defineProperty(o, "toString", {
        value() {
          var a;
          let s = (a = w(o)) != null ? a : "<unnamed>";
          return t.length > 0 ? `fn*:${s}[${t.map(Fd).join(", ")}]` : `fn*:${s}`;
        },
      }),
      o
    );
  }
  var yr = Te((e, t) => {
    if (Ae(e) && !e.attribs.every(No))
      throw new Error(
        "Arrays cannot hold decorated types other than @location. Wrap it in a struct instead, e.g. d.arrayOf(d.struct({ value: d.align(16, d.u32) }), n).",
      );
    return t === void 0 ? Te((r) => Rd(e, r)) : Rd(e, t);
  }).$name("arrayOf");
  function Rd(e, t) {
    let r = (n) => {
      if (n && n.length !== t)
        throw new Error(
          `Array schema of ${t} elements of type ${e.type} called with ${n.length} argument(s).`,
        );
      return Array.from({ length: t }, (o, i) => bt(e, n == null ? void 0 : n[i]));
    };
    if ((Object.setPrototypeOf(r, Vd), Number.isNaN(V(e))))
      throw new Error("Cannot nest runtime sized arrays.");
    if (((r.elementType = e), !Number.isInteger(t) || t < 0))
      throw new Error(`Cannot create array schema with invalid element count: ${t}.`);
    return ((r.elementCount = t), r);
  }
  var Vd = {
    [l]: {},
    type: "array",
    toString() {
      return `arrayOf(${String(this.elementType)}, ${this.elementCount})`;
    },
    get [wr]() {
      return { argTypes: [this], returnType: this };
    },
    [xe](e, t) {
      if (t.length > 1)
        throw new U("Array schemas should always be called with at most 1 argument");
      if (!t[0]) return e.gen.typeInstantiation(this, []);
      let r = Ge(e, t[0], this);
      return r.value instanceof dr
        ? e.gen.typeInstantiation(this, r.value.elements)
        : b(e.resolveSnippet(r).value, this, Ro(r.origin), r.possibleSideEffects);
    },
  };
  Object.setPrototypeOf(Vd, Function.prototype);
  var xp = (e) => ({ argTypes: [e], returnType: e }),
    wp = (...e) => {
      var r;
      let t = (r = it(e)) != null ? r : e;
      return { argTypes: t, returnType: t[0] };
    };
  function le(e) {
    return (...t) => {
      let r = it(t, e);
      if (!r) throw new Ce(t, e);
      return { argTypes: r, returnType: r[0] };
    };
  }
  function Gd(e) {
    return (t, ...r) => {
      let n = t;
      for (let o of r) n = e(n, o);
      return n;
    };
  }
  function Wd(e) {
    return (t, [r, ...n]) => {
      let o = _`${r}`;
      for (let i of n) o = _`${e}(${o}, ${i})`;
      return o;
    };
  }
  var a2 = [A, be, rr],
    ia = [L, Z, O, Ue, We, Oe],
    pe = [...a2, ...ia],
    c2 = [G, k],
    u2 = [ue, he, ee, te, j, K],
    Xr = [...c2, ...u2];
  function f2(e) {
    return (N(e, Qt), fe(Math.abs, [e]));
  }
  var Dd = E({
    name: "abs",
    signature: xp,
    normalImpl: f2,
    codegenImpl: (e, [t]) => _`abs(${t})`,
    sideEffects: !1,
  });
  function p2(e) {
    return (N(e, de), fe(Math.acos, [e]));
  }
  var jd = E({
    name: "acos",
    signature: le(pe),
    normalImpl: p2,
    codegenImpl: (e, [t]) => _`acos(${t})`,
    sideEffects: !1,
  });
  function l2(e) {
    return (N(e, de), fe(Math.acosh, [e]));
  }
  var qd = E({
    name: "acosh",
    signature: le(pe),
    normalImpl: l2,
    codegenImpl: (e, [t]) => _`acosh(${t})`,
    sideEffects: !1,
  });
  function m2(e) {
    return (N(e, de), fe(Math.asin, [e]));
  }
  var Kd = E({
    name: "asin",
    signature: le(pe),
    normalImpl: m2,
    codegenImpl: (e, [t]) => _`asin(${t})`,
    sideEffects: !1,
  });
  function d2(e) {
    return (N(e, de), fe(Math.asinh, [e]));
  }
  var Hd = E({
    name: "asinh",
    signature: le(pe),
    normalImpl: d2,
    codegenImpl: (e, [t]) => _`asinh(${t})`,
    sideEffects: !1,
  });
  function h2(e) {
    return (N(e, de), fe(Math.atan, [e]));
  }
  var Yd = E({
    name: "atan",
    signature: le(pe),
    normalImpl: h2,
    codegenImpl: (e, [t]) => _`atan(${t})`,
    sideEffects: !1,
  });
  function g2(e) {
    return (N(e, de), fe(Math.atanh, [e]));
  }
  var Qd = E({
    name: "atanh",
    signature: le(pe),
    normalImpl: g2,
    codegenImpl: (e, [t]) => _`atanh(${t})`,
    sideEffects: !1,
  });
  function y2(e, t) {
    return (N([e, t], de), Me(e, t), fe(Math.atan2, [e, t]));
  }
  var Xd = E({
    name: "atan2",
    signature: le(pe),
    normalImpl: y2,
    codegenImpl: (e, [t, r]) => _`atan2(${t}, ${r})`,
    sideEffects: !1,
  });
  function x2(e) {
    return (N(e, de), fe(Math.ceil, [e]));
  }
  var Xc = E({
    name: "ceil",
    signature: le(pe),
    normalImpl: x2,
    codegenImpl: (e, [t]) => _`ceil(${t})`,
    sideEffects: !1,
  });
  function w2(e, t, r) {
    return (N([e, t, r], Qt), Me(e, t, r), fe(Re, [e, t, r]));
  }
  var rk = E({
    name: "clamp",
    signature: wp,
    normalImpl: w2,
    codegenImpl: (e, [t, r, n]) => _`clamp(${t}, ${r}, ${n})`,
    sideEffects: !1,
  });
  function b2(e) {
    return (N(e, de), fe(Math.cos, [e]));
  }
  var Zd = E({
    name: "cos",
    signature: le(pe),
    normalImpl: b2,
    codegenImpl: (e, [t]) => _`cos(${t})`,
    sideEffects: !1,
  });
  function $2(e) {
    return (N(e, de), fe(Math.cosh, [e]));
  }
  var Jd = E({
    name: "cosh",
    signature: le(pe),
    normalImpl: $2,
    codegenImpl: (e, [t]) => _`cosh(${t})`,
    sideEffects: !1,
  });
  var eh = E({
    name: "countLeadingZeros",
    signature: le(Xr),
    normalImpl:
      "CPU implementation for countLeadingZeros not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`countLeadingZeros(${t})`,
    sideEffects: !1,
  });
  var nk = E({
    name: "countOneBits",
    signature: le(Xr),
    normalImpl:
      "CPU implementation for countOneBits not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`countOneBits(${t})`,
    sideEffects: !1,
  });
  var ok = E({
      name: "countTrailingZeros",
      signature: le(Xr),
      normalImpl:
        "CPU implementation for countTrailingZeros not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t]) => _`countTrailingZeros(${t})`,
      sideEffects: !1,
    }),
    ik = E({
      name: "cross",
      signature: le([Z, We]),
      normalImpl: (e, t) => (N([e, t], ud), Me(e, t), wt.cross[e.kind](e, t)),
      codegenImpl: (e, [t, r]) => _`cross(${t}, ${r})`,
      sideEffects: !1,
    });
  function S2(e) {
    if ((N(e, de), typeof e == "number")) return (e * 180) / Math.PI;
    throw new nr(
      "CPU implementation for degrees on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var sk = E({
      name: "degrees",
      signature: le(pe),
      normalImpl: S2,
      codegenImpl: (e, [t]) => _`degrees(${t})`,
      sideEffects: !1,
    }),
    ak = E({
      name: "determinant",
      signature: (e) => {
        if (!(e.type === "mat2x2f" || e.type === "mat3x3f" || e.type === "mat4x4f"))
          throw new Ce([e], [It, Et, Le]);
        return { argTypes: [e], returnType: A };
      },
      normalImpl:
        "CPU implementation for determinant not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t]) => _`determinant(${t})`,
      sideEffects: !1,
    });
  function v2(e, t) {
    return (
      N([e, t], de),
      Me(e, t),
      typeof e == "number" && typeof t == "number" ? Math.abs(e - t) : nh(vn(e, t))
    );
  }
  var ck = E({
      name: "distance",
      signature: (...e) => {
        let t = it(e, pe);
        if (!t) throw new Ce(e, pe);
        return { argTypes: t, returnType: nc(t[0]) ? be : A };
      },
      normalImpl: v2,
      codegenImpl: (e, [t, r]) => _`distance(${t}, ${r})`,
      sideEffects: !1,
    }),
    T2 = E({
      name: "dot",
      signature: (...e) => ({ argTypes: e, returnType: e[0].primitive }),
      normalImpl: (e, t) => (N([e, t], Qt, !0), Me(e, t), wt.dot[e.kind](e, t)),
      codegenImpl: (e, [t, r]) => _`dot(${t}, ${r})`,
      sideEffects: !1,
    }),
    uk = E({
      name: "dot4U8Packed",
      signature: { argTypes: [k, k], returnType: k },
      normalImpl:
        "CPU implementation for dot4U8Packed not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t, r]) => _`dot4U8Packed(${t}, ${r})`,
      sideEffects: !1,
    }),
    fk = E({
      name: "dot4I8Packed",
      signature: { argTypes: [k, k], returnType: G },
      normalImpl:
        "CPU implementation for dot4I8Packed not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t, r]) => _`dot4I8Packed(${t}, ${r})`,
      sideEffects: !1,
    });
  function I2(e) {
    return (N(e, de), fe(Math.exp, [e]));
  }
  var th = E({
    name: "exp",
    signature: le(pe),
    normalImpl: I2,
    codegenImpl: (e, [t]) => _`exp(${t})`,
    sideEffects: !1,
  });
  function E2(e) {
    return (N(e, de), fe((t) => 2 ** t, [e]));
  }
  var pk = E({
    name: "exp2",
    signature: le(pe),
    normalImpl: E2,
    codegenImpl: (e, [t]) => _`exp2(${t})`,
    sideEffects: !1,
  });
  var lk = E({
      name: "extractBits",
      signature: (e, t, r) => {
        var o;
        let n = (o = it([e], Xr)) == null ? void 0 : o[0];
        if (!n) throw new Ce([e], Xr);
        return { argTypes: [n, k, k], returnType: n };
      },
      normalImpl:
        "CPU implementation for extractBits not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t, r, n]) => _`extractBits(${t}, ${r}, ${n})`,
      sideEffects: !1,
    }),
    mk = E({
      name: "faceForward",
      signature: le(ia),
      normalImpl:
        "CPU implementation for faceForward not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t, r, n]) => _`faceForward(${t}, ${r}, ${n})`,
      sideEffects: !1,
    });
  var dk = E({
    name: "firstLeadingBit",
    signature: xp,
    normalImpl:
      "CPU implementation for firstLeadingBit not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`firstLeadingBit(${t})`,
    sideEffects: !1,
  });
  var hk = E({
    name: "firstTrailingBit",
    signature: le(Xr),
    normalImpl:
      "CPU implementation for firstTrailingBit not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`firstTrailingBit(${t})`,
    sideEffects: !1,
  });
  function _2(e) {
    return (N(e, de), fe(Math.floor, [e]));
  }
  var rh = E({
    name: "floor",
    signature: le(pe),
    normalImpl: _2,
    codegenImpl: (e, [t]) => _`floor(${t})`,
    sideEffects: !1,
  });
  function k2(e, t, r) {
    if ((N([e, t, r], de), Me(e, t, r), typeof e == "number")) return e * t + r;
    throw new nr(
      "CPU implementation for fma on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var gk = E({
    name: "fma",
    signature: le(pe),
    normalImpl: k2,
    codegenImpl: (e, [t, r, n]) => _`fma(${t}, ${r}, ${n})`,
    sideEffects: !1,
  });
  function C2(e) {
    return (N(e, de), fe((t) => t - Math.floor(t), [e]));
  }
  var yk = E({
      name: "fract",
      signature: le(pe),
      normalImpl: C2,
      codegenImpl: (e, [t]) => _`fract(${t})`,
      sideEffects: !1,
    }),
    P2 = {
      f32: ht({ fract: A, exp: G }),
      f16: ht({ fract: be, exp: G }),
      abstractFloat: ht({ fract: rr, exp: Ar }),
      vec2f: ht({ fract: L, exp: ue }),
      vec3f: ht({ fract: Z, exp: he }),
      vec4f: ht({ fract: O, exp: ee }),
      vec2h: ht({ fract: Ue, exp: ue }),
      vec3h: ht({ fract: We, exp: he }),
      vec4h: ht({ fract: Oe, exp: ee }),
    },
    xk = E({
      name: "frexp",
      normalImpl:
        "CPU implementation for frexp not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      signature: (e) => {
        let t = P2[e.type];
        if (!t) throw new Ce([e], pe);
        return { argTypes: [e], returnType: t };
      },
      codegenImpl: (e, [t]) => _`frexp(${t})`,
      sideEffects: !1,
    });
  var wk = E({
    name: "insertBits",
    signature: (e, t, r, n) => {
      let o = it([e, t], Xr);
      if (!o) throw new Ce([e, t], Xr);
      return { argTypes: [...o, k, k], returnType: o[0] };
    },
    normalImpl:
      "CPU implementation for insertBits not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t, r, n, o]) => _`insertBits(${t}, ${r}, ${n}, ${o})`,
    sideEffects: !1,
  });
  function A2(e) {
    if ((N(e, de), typeof e == "number")) return 1 / Math.sqrt(e);
    throw new nr(
      "CPU implementation for inverseSqrt on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var bk = E({
    name: "inverseSqrt",
    signature: le(pe),
    normalImpl: A2,
    codegenImpl: (e, [t]) => e.gen.emitCall("inverseSqrt", [], [t]),
    sideEffects: !1,
  });
  var $k = E({
    name: "ldexp",
    signature: (e, t) => {
      switch (e.type) {
        case "abstractFloat":
          return { argTypes: [e, Ar], returnType: e };
        case "f32":
        case "f16":
          return { argTypes: [e, G], returnType: e };
        case "vec2f":
        case "vec2h":
          return { argTypes: [e, ue], returnType: e };
        case "vec3f":
        case "vec3h":
          return { argTypes: [e, he], returnType: e };
        case "vec4f":
        case "vec4h":
          return { argTypes: [e, ee], returnType: e };
        default:
          throw new Error(
            `Unsupported data type for ldexp: ${e.type}. Supported types are abstractFloat, f32, f16, vec2f, vec2h, vec3f, vec3h, vec4f, vec4h.`,
          );
      }
    },
    normalImpl:
      "CPU implementation for ldexp not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t, r]) => _`ldexp(${t}, ${r})`,
    sideEffects: !1,
  });
  function U2(e) {
    return (N(e, de), typeof e == "number" ? Math.abs(e) : wt.length[e.kind](e));
  }
  var nh = E({
    name: "length",
    signature: (e) => {
      let t = it([e], pe);
      if (!t) throw new Ce([e], pe);
      return { argTypes: t, returnType: nc(t[0]) ? be : A };
    },
    normalImpl: U2,
    codegenImpl: (e, [t]) => _`length(${t})`,
    sideEffects: !1,
  });
  function O2(e) {
    return (N(e, de), fe(Math.log, [e]));
  }
  var oh = E({
    name: "log",
    signature: le(pe),
    normalImpl: O2,
    codegenImpl: (e, [t]) => _`log(${t})`,
    sideEffects: !1,
  });
  function M2(e) {
    return (N(e, de), fe(Math.log2, [e]));
  }
  var ih = E({
    name: "log2",
    signature: le(pe),
    normalImpl: M2,
    codegenImpl: (e, [t]) => _`log2(${t})`,
    sideEffects: !1,
  });
  function z2(e, t) {
    return (N([e, t], Qt), Me(e, t), fe(Math.max, [e, t]));
  }
  var sh = E({
    name: "max",
    signature: wp,
    normalImpl: Gd(z2),
    codegenImpl: Wd("max"),
    sideEffects: !1,
  });
  function B2(e, t) {
    return (N([e, t], Qt), Me(e, t), fe(Math.min, [e, t]));
  }
  var ah = E({
    name: "min",
    signature: wp,
    normalImpl: Gd(B2),
    codegenImpl: Wd("min"),
    sideEffects: !1,
  });
  function L2(e, t, r) {
    return (
      N([e, t, r], de),
      typeof r == "number" ? Me(e, t) : Me(e, t, r),
      fe((n, o, i) => n * (1 - i) + o * i, [e, ...xi([t, r])])
    );
  }
  var Sk = E({
      name: "mix",
      signature: (e, t, r) => {
        if (e.type.startsWith("vec") && !r.type.startsWith("vec")) {
          let o = it([r], [e.primitive]);
          if (!o) throw new Ce([r], [e.primitive]);
          return { argTypes: [e, t, o[0]], returnType: e };
        }
        let n = it([e, t, r], pe);
        if (!n) throw new Ce([e, t, r], pe);
        return { argTypes: n, returnType: n[0] };
      },
      normalImpl: L2,
      codegenImpl: (e, [t, r, n]) => _`mix(${t}, ${r}, ${n})`,
      sideEffects: !1,
    }),
    N2 = {
      f32: ht({ fract: A, whole: A }),
      f16: ht({ fract: be, whole: be }),
      abstractFloat: ht({ fract: rr, whole: rr }),
      vec2f: ht({ fract: L, whole: L }),
      vec3f: ht({ fract: Z, whole: Z }),
      vec4f: ht({ fract: O, whole: O }),
      vec2h: ht({ fract: Ue, whole: Ue }),
      vec3h: ht({ fract: We, whole: We }),
      vec4h: ht({ fract: Oe, whole: Oe }),
    };
  var vk = E({
      name: "modf",
      signature: (e) => {
        let t = N2[e.type];
        if (!t)
          throw new Error(
            `Unsupported data type for modf: ${e.type}. Supported types are f32, f16, abstractFloat, vec2f, vec3f, vec4f, vec2h, vec3h, vec4h.`,
          );
        return { argTypes: [e], returnType: t };
      },
      normalImpl:
        "CPU implementation for modf not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t]) => _`modf(${t})`,
      sideEffects: !1,
    }),
    Tk = E({
      name: "normalize",
      signature: le(ia),
      normalImpl: (e) => {
        N(e, de);
        let t = nh(e);
        return fe((r) => r / t, [e]);
      },
      codegenImpl: (e, [t]) => _`normalize(${t})`,
      sideEffects: !1,
    });
  function ch(e, t) {
    return (N([e, t], de), Me(e, t), fe((r, n) => r ** n, [e, t]));
  }
  var uh = E({
      name: "pow",
      signature: le(pe),
      normalImpl: ch,
      codegenImpl: (e, [t, r]) => _`pow(${t}, ${r})`,
      sideEffects: !1,
    }),
    bp = E({
      name: "pow",
      signature: le(pe),
      normalImpl: ch,
      codegenImpl: (e, [t, r], n) => {
        var c, u;
        let o = (f, ...p) =>
            b(
              e.gen.emitCall(f, [], p),
              n,
              "runtime",
              p.some((h) => h.possibleSideEffects),
            ),
          i = (u = (c = ce(r)) == null ? void 0 : c.value) != null ? u : NaN,
          s = je(i) && i.every((f) => f === i[0]) ? i[0] : i;
        if (typeof s != "number" || !Number.isInteger(s)) return e.gen.emitCall("pow", [], [t, r]);
        if (t.possibleSideEffects)
          return e.gen.emitCall("pow", [], [s % 2 === 0 ? o("abs", t) : t, r]);
        if (s === 0)
          return e.resolveSnippet(
            mn(
              fe(() => 1, [i]),
              r,
            ),
          ).value;
        if (s === 1) return e.resolveSnippet(t).value;
        if (s === 2) return e.gen.emitBinaryOp(t, "*", t);
        let a = o("pow", o("abs", t), r);
        return s % 2 === 0 ? a.value : e.gen.emitBinaryOp(o("sign", t), "*", a);
      },
      sideEffects: !1,
    });
  var Ik = E({
    name: "quantizeToF16",
    signature: (e) => {
      var n;
      let t = [L, Z, O, A],
        r = (n = it([e], t)) == null ? void 0 : n[0];
      if (!r) throw new Ce([e], t);
      return { argTypes: [r], returnType: r };
    },
    normalImpl:
      "CPU implementation for quantizeToF16 not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`quantizeToF16(${t})`,
    sideEffects: !1,
  });
  function F2(e) {
    if ((N(e, de), typeof e == "number")) return (e * Math.PI) / 180;
    throw new nr(
      "CPU implementation for radians on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var Ek = E({
      name: "radians",
      signature: le(pe),
      normalImpl: F2,
      codegenImpl: (e, [t]) => _`radians(${t})`,
      sideEffects: !1,
    }),
    _k = E({
      name: "reflect",
      signature: (...e) => {
        let t = it(e, ia);
        if (!t) throw new Ce(e, ia);
        return { argTypes: t, returnType: t[0] };
      },
      normalImpl: (e, t) => (N([e, t], de, !0), Me(e, t), vn(e, oo(2 * T2(t, e), t))),
      codegenImpl: (e, [t, r]) => _`reflect(${t}, ${r})`,
      sideEffects: !1,
    }),
    kk = E({
      name: "refract",
      normalImpl:
        "CPU implementation for refract not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
      codegenImpl: (e, [t, r, n]) => _`refract(${t}, ${r}, ${n})`,
      signature: (e, t, r) => ({ argTypes: [e, t, nc(e) ? be : A], returnType: e }),
      sideEffects: !1,
    });
  var Ck = E({
    name: "reverseBits",
    signature: le(Xr),
    normalImpl:
      "CPU implementation for reverseBits not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`reverseBits(${t})`,
    sideEffects: !1,
  });
  function R2(e) {
    if ((N(e, de), typeof e == "number")) {
      let t = Math.floor(e);
      return e === t + 0.5 ? (t % 2 === 0 ? t : t + 1) : Math.round(e);
    }
    throw new nr(
      "CPU implementation for round on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var Pk = E({
    name: "round",
    signature: le(pe),
    normalImpl: R2,
    codegenImpl: (e, [t]) => _`round(${t})`,
    sideEffects: !1,
  });
  function V2(e) {
    return (N(e, de), fe((t) => Re(t, 0, 1), [e]));
  }
  var Ak = E({
    name: "saturate",
    signature: le(pe),
    normalImpl: V2,
    codegenImpl: (e, [t]) => e.gen.emitCall("saturate", [], [t]),
    sideEffects: !1,
  });
  function G2(e) {
    return (N(e, Xs), fe(Math.sign, [e]));
  }
  var fh = E({
    name: "sign",
    signature: (e) => {
      var n;
      let t = [...pe, G, ue, he, ee],
        r = (n = it([e], t)) == null ? void 0 : n[0];
      if (!r) throw new Ce([e], t);
      return { argTypes: [r], returnType: r };
    },
    normalImpl: G2,
    codegenImpl: (e, [t]) => _`sign(${t})`,
    sideEffects: !1,
  });
  function W2(e) {
    return (N(e, de), fe(Math.sin, [e]));
  }
  var ph = E({
    name: "sin",
    signature: le(pe),
    normalImpl: W2,
    codegenImpl: (e, [t]) => _`sin(${t})`,
    sideEffects: !1,
  });
  function D2(e) {
    return (N(e, de), fe(Math.sinh, [e]));
  }
  var lh = E({
    name: "sinh",
    signature: le(pe),
    normalImpl: D2,
    codegenImpl: (e, [t]) => _`sinh(${t})`,
    sideEffects: !1,
  });
  function j2(e, t, r) {
    return (N([e, t, r], de), Me(e, t, r), fe(Qm, [e, t, r]));
  }
  var Uk = E({
    name: "smoothstep",
    signature: le(pe),
    normalImpl: j2,
    codegenImpl: (e, [t, r, n]) => _`smoothstep(${t}, ${r}, ${n})`,
    sideEffects: !1,
  });
  function q2(e) {
    return (N(e, de), fe(Math.sqrt, [e]));
  }
  var mh = E({
    name: "sqrt",
    signature: le(pe),
    normalImpl: q2,
    codegenImpl: (e, [t]) => _`sqrt(${t})`,
    sideEffects: !1,
  });
  function K2(e, t) {
    if ((N([e, t], de), Me(e, t), typeof e == "number")) return e <= t ? 1 : 0;
    throw new nr(
      "CPU implementation for step on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var Ok = E({
    name: "step",
    signature: le(pe),
    normalImpl: K2,
    codegenImpl: (e, [t, r]) => _`step(${t}, ${r})`,
    sideEffects: !1,
  });
  function H2(e) {
    if ((N(e, de), typeof e == "number")) return Math.tan(e);
    throw new nr(
      "CPU implementation for tan on vectors not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    );
  }
  var dh = E({
    name: "tan",
    signature: le(pe),
    normalImpl: H2,
    codegenImpl: (e, [t]) => _`tan(${t})`,
    sideEffects: !1,
  });
  function Y2(e) {
    return (N(e, de), fe(Math.tanh, [e]));
  }
  var hh = E({
    name: "tanh",
    signature: le(pe),
    normalImpl: Y2,
    codegenImpl: (e, [t]) => _`tanh(${t})`,
    sideEffects: !1,
  });
  function Q2(e) {
    N(e, Zf);
    let r = ln(e)(),
      n = e.columns,
      o = r.columns;
    if (n.length === 2)
      ((o[0][0] = n[0][0]), (o[0][1] = n[1][0]), (o[1][0] = n[0][1]), (o[1][1] = n[1][1]));
    else if (n.length === 3) {
      ((o[0][0] = n[0][0]),
        (o[0][1] = n[1][0]),
        (o[0][2] = n[2][0]),
        (o[1][0] = n[0][1]),
        (o[1][1] = n[1][1]),
        (o[1][2] = n[2][1]));
      let i = o[2];
      ((i[0] = n[0][2]), (i[1] = n[1][2]), (i[2] = n[2][2]));
    } else if (n.length === 4) {
      ((o[0][0] = n[0][0]),
        (o[0][1] = n[1][0]),
        (o[0][2] = n[2][0]),
        (o[0][3] = n[3][0]),
        (o[1][0] = n[0][1]),
        (o[1][1] = n[1][1]),
        (o[1][2] = n[2][1]),
        (o[1][3] = n[3][1]));
      let i = o[2];
      ((i[0] = n[0][2]), (i[1] = n[1][2]), (i[2] = n[2][2]), (i[3] = n[3][2]));
      let s = o[3];
      ((s[0] = n[0][3]), (s[1] = n[1][3]), (s[2] = n[2][3]), (s[3] = n[3][3]));
    } else Wr(n, "std/numeric.ts#cpuTranspose");
    return r;
  }
  var Mk = E({
    name: "transpose",
    signature: xp,
    normalImpl: Q2,
    codegenImpl: (e, [t]) => _`transpose(${t})`,
    sideEffects: !1,
  });
  var gh = E({
    name: "trunc",
    signature: le(pe),
    normalImpl:
      "CPU implementation for trunc not implemented yet. Please submit an issue at https://github.com/software-mansion/TypeGPU/issues",
    codegenImpl: (e, [t]) => _`trunc(${t})`,
    sideEffects: !1,
  });
  function X2(e, t) {
    if (typeof e != "number" || typeof t != "number")
      throw new Error("std.intdiv called with invalid arguments.");
    return Math.trunc(Math.trunc(e) / Math.trunc(t));
  }
  var zk = E({
    name: "intdiv",
    signature: (e, t) => {
      let r = it([e, t], [G, k]);
      if (!r) throw new Ce([e, t], [G, k, Ar]);
      return { argTypes: r, returnType: r[0] };
    },
    normalImpl: X2,
    codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "/", r),
    sideEffects: !1,
  });
  function sa(e) {
    return je(e) || ut(e)
      ? ln(e)(e)
      : Array.isArray(e)
        ? e.map(sa)
        : typeof e == "object" && e !== null
          ? Object.fromEntries(Object.entries(e).map(([t, r]) => [t, sa(r)]))
          : e;
  }
  var Rk = E({
    name: "copy",
    signature: (e) => ({ argTypes: [e], returnType: e }),
    normalImpl: sa,
    codegenImpl(e, [t]) {
      return _`${t}`;
    },
    sideEffects: !1,
  });
  function Ii(e) {
    return e.type.includes("2") ? lt : e.type.includes("3") ? mt : dt;
  }
  var yh = E({
      name: "allEq",
      signature: (...e) => ({ argTypes: e, returnType: q }),
      normalImpl: (e, t) => Sp(ca(e, t)),
      codegenImpl: (e, [t, r]) => _`all(${e.gen.emitBinaryOp(t, "==", r)})`,
      sideEffects: !1,
    }),
    ca = (e, t) => (N([e, t], Jf), Me(e, t), gi((r, n) => r === n, [e, t])),
    xh = E({
      name: "eq",
      signature: (...e) => ({ argTypes: e, returnType: Ii(e[0]) }),
      normalImpl: ca,
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "==", r),
      sideEffects: !1,
    }),
    wh = E({
      name: "ne",
      signature: (...e) => ({ argTypes: e, returnType: Ii(e[0]) }),
      normalImpl: (e, t) => Zr(ca(e, t)),
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "!=", r),
      sideEffects: !1,
    }),
    Zc = (e, t) => (N([e, t], Qt), Me(e, t), gi((r, n) => r < n, [e, t])),
    bh = E({
      name: "lt",
      signature: (...e) => ({ argTypes: e, returnType: Ii(e[0]) }),
      normalImpl: Zc,
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "<", r),
      sideEffects: !1,
    }),
    $h = E({
      name: "le",
      signature: (...e) => ({ argTypes: e, returnType: Ii(e[0]) }),
      normalImpl: (e, t) => $p(Zc(e, t), ca(e, t)),
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, "<=", r),
      sideEffects: !1,
    }),
    Sh = E({
      name: "gt",
      signature: (...e) => ({ argTypes: e, returnType: Ii(e[0]) }),
      normalImpl: (e, t) => Ih(Zr(Zc(e, t)), Zr(ca(e, t))),
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, ">", r),
      sideEffects: !1,
    }),
    vh = E({
      name: "ge",
      signature: (...e) => ({ argTypes: e, returnType: Ii(e[0]) }),
      normalImpl: (e, t) => Zr(Zc(e, t)),
      codegenImpl: (e, [t, r]) => e.gen.emitBinaryOp(t, ">=", r),
      sideEffects: !1,
    });
  function Zr(e) {
    return (N(e, yi), gi((t) => !t, [e]));
  }
  var Th = E({
      name: "not",
      signature: (e) => {
        if (!jt(e) && !pn(e)) throw new Ce([e], [q, lt, mt, dt]);
        return { argTypes: [e], returnType: e };
      },
      normalImpl: Zr,
      codegenImpl: (e, [t]) => _`!(${t})`,
      sideEffects: !1,
    }),
    $p = (e, t) => (N([e, t], yi), Me(e, t), gi((r, n) => r || n, [e, t])),
    eC = E({
      name: "or",
      signature: (...e) => ({ argTypes: e, returnType: e[0] }),
      normalImpl: $p,
      codegenImpl: (e, [t, r]) => _`(${t} | ${r})`,
      sideEffects: !1,
    }),
    Ih = (e, t) => Zr($p(Zr(e), Zr(t))),
    tC = E({
      name: "and",
      signature: (...e) => ({ argTypes: e, returnType: e[0] }),
      normalImpl: Ih,
      codegenImpl: (e, [t, r]) => _`(${t} & ${r})`,
      sideEffects: !1,
    }),
    Sp = (e) => (N(e, yi), typeof e == "boolean" ? e : wt.all[e.kind](e)),
    Z2 = E({
      name: "all",
      signature: (...e) => ({ argTypes: e, returnType: q }),
      normalImpl: Sp,
      codegenImpl: (e, [t]) => _`all(${t})`,
      sideEffects: !1,
    }),
    rC = E({
      name: "any",
      signature: (...e) => ({ argTypes: e, returnType: q }),
      normalImpl: (e) => !Sp(Zr(e)),
      codegenImpl: (e, [t]) => _`any(${t})`,
      sideEffects: !1,
    }),
    nC = E({
      name: "isCloseTo",
      signature: (...e) => ({ argTypes: e, returnType: q }),
      normalImpl: (e, t, r = 0.01) => {
        (N([e, t], de), Me(e, t));
        let n = gi((o, i) => Math.abs(o - i) < r, [e, t]);
        return typeof n == "boolean" ? n : Z2(n);
      },
      codegenImpl: (e, [t, r, n = b(0.01, A, "constant", !1)]) =>
        Hn(t) && Hn(r)
          ? _`(abs(f32(${t}) - f32(${r})) <= ${n})`
          : !Hn(t) && !Hn(r)
            ? _`all(abs(${t} - ${r}) <= ${e.gen.typeInstantiation(t.dataType, [Ke(n)])})`
            : "false",
      sideEffects: !1,
    });
  function J2(e, t, r) {
    if ((N([e, t], Jf), Me(e, t), N(r, yi), typeof r == "boolean")) return sa(r ? t : e);
    if (!je(e) || e.length !== r.length)
      throw new U(`Select shape '(${Rt(e)}, ${Rt(t)}, ${Rt(r)})' is invalid.`);
    return fe((n, o, i) => (i ? o : n), [e, t, r]);
  }
  var aa = [A, be, G, k, q, L, Z, O, Ue, We, Oe, ue, he, ee, te, j, K, lt, mt, dt],
    oC = E({
      name: "select",
      signature: (e, t, r) => {
        var i;
        let [n, o] = (i = it([e, t], aa)) != null ? i : [e, t];
        return { argTypes: [n, o, r], returnType: n };
      },
      normalImpl: J2,
      codegenImpl: (e, [t, r, n]) => {
        let o = e.gen.emitCall("select", [], [t, r, n]);
        if (!aa.includes(t.dataType) || !aa.includes(r.dataType))
          throw new Error(
            `'${o}' is invalid, std.select requires both branches to be either scalars or vectors.`,
          );
        if (t.dataType !== r.dataType) {
          let i = e.resolve(t.dataType),
            s = e.resolve(r.dataType);
          throw new Error(
            `'${o}' is invalid, std.select requires both branches to be the same type, got [${i.value}, ${s.value}].`,
          );
        }
        return o;
      },
      sideEffects: !1,
    });
  function Ei() {
    return { [l]: {}, type: "sampler", [Fr]: void 0 };
  }
  function _i() {
    return { [l]: {}, type: "sampler_comparison", [Fr]: void 0 };
  }
  function Jc(e) {
    return !!e[l] && e.type === "sampler";
  }
  function eu(e) {
    return !!e[l] && e.type === "sampler_comparison";
  }
  function ua(e) {
    return typeof (e == null ? void 0 : e.format) == "string";
  }
  function Eh(e, t) {
    var s, a;
    let r = [];
    if (qt(e)) {
      if (!ua(t))
        throw new Error(
          "Shader expected a single attribute, not a record of attributes to be passed in.",
        );
      return (
        r.push(t._layout),
        {
          usedVertexLayouts: r,
          bufferDefinitions: [
            {
              arrayStride: t._layout.stride,
              stepMode: t._layout.stepMode,
              attributes: [
                { format: t.format, offset: t.offset, shaderLocation: (s = vt(e)) != null ? s : 0 },
              ],
            },
          ],
        }
      );
    }
    let n = [],
      o = new WeakMap(),
      i = 0;
    for (let [c, u] of Object.entries(e)) {
      if (Tt(u)) continue;
      let f = t[c];
      if (!f) throw new Error(`An attribute by the name of '${c}' was not provided to the shader.`);
      let p = f._layout,
        h = o.get(p);
      (h ||
        (r.push(p),
        (h = []),
        n.push({ arrayStride: p.stride, stepMode: p.stepMode, attributes: h }),
        o.set(p, h)),
        (i = (a = vt(u)) != null ? a : i),
        h.push({ format: f.format, offset: f.offset, shaderLocation: i++ }));
    }
    return { usedVertexLayouts: r, bufferDefinitions: n };
  }
  var e$ = [
    "bool",
    "f32",
    "f16",
    "i32",
    "u32",
    "vec2f",
    "vec3f",
    "vec4f",
    "vec2h",
    "vec3h",
    "vec4h",
    "vec2i",
    "vec3i",
    "vec4i",
    "vec2u",
    "vec3u",
    "vec4u",
    "vec2<bool>",
    "vec3<bool>",
    "vec4<bool>",
    "mat2x2f",
    "mat3x3f",
    "mat4x4f",
    "texture_external",
  ];
  function t$(e) {
    return e$.includes(e.type);
  }
  function vp(e, [t, r]) {
    return `  ${Sn(r)}${t}: ${e.resolve(r).value},
`;
  }
  function r$(e, t) {
    if (t[l].isAbstruct) throw new Error("Cannot resolve abstract struct types to WGSL.");
    let r = e.makeUniqueIdentifier(w(t), "global");
    return (
      e.addDeclaration(
        `struct ${r} {
${Object.entries(t.propTypes)
  .map((n) => vp(e, n))
  .join("")}}`,
        r,
      ),
      r
    );
  }
  function n$(e, t) {
    let r = e.makeUniqueIdentifier(w(t), "global");
    return (
      e.addDeclaration(
        `struct ${r} {
${Object.entries(t.propTypes)
  .map((n) => (ua(n[1]) ? vp(e, [n[0], Yt[n[1].format]]) : vp(e, n)))
  .join("")}
}`,
        r,
      ),
      r
    );
  }
  function o$(e, t) {
    let r = e.resolve(t.elementType).value;
    return t.elementCount === 0 ? `array<${r}>` : `array<${r}, ${t.elementCount}>`;
  }
  function i$(e, t) {
    let r = e.resolve(ua(t.elementType) ? Yt[t.elementType.format] : t.elementType).value;
    return t.elementCount === 0 ? `array<${r}>` : `array<${r}, ${t.elementCount}>`;
  }
  function Tp(e, t) {
    if (Gr(t))
      return t.type === "unstruct"
        ? n$(e, t)
        : t.type === "disarray"
          ? i$(e, t)
          : t.type === "loose-decorated"
            ? e.resolve(ua(t.inner) ? Yt[t.inner.format] : t.inner).value
            : e.resolve(Yt[t.type]).value;
    if (t$(t)) return t.type;
    if (t.type === "struct") return r$(e, t);
    if (t.type === "array") return o$(e, t);
    if (t.type === "atomic") return `atomic<${Tp(e, t.inner)}>`;
    if (t.type === "decorated") return e.resolve(t.inner).value;
    if (t.type === "ptr")
      return t.addressSpace === "storage"
        ? `ptr<storage, ${e.resolve(t.inner).value}, ${t.access === "read-write" ? "read_write" : t.access}>`
        : `ptr<${t.addressSpace}, ${e.resolve(t.inner).value}>`;
    if (
      t.type === "abstractInt" ||
      t.type === "abstractFloat" ||
      t.type === "void" ||
      t.type === "u16"
    )
      throw new Error(`${t.type} has no representation in WGSL`);
    if (gr(t)) return `${t.type}<${t.format}, ${$i[t.access]}>`;
    if (so(t))
      return t.type.startsWith("texture_depth") ? t.type : `${t.type}<${t.sampleType.type}>`;
    if (eu(t) || Jc(t)) return t.type;
    Wr(t, "resolveData");
  }
  var _h,
    fa = class {
      constructor(t) {
        m(this, _h, !0);
        m(this, "snippet");
        this.snippet = t;
      }
      [((_h = l), Ne)]() {
        let t = ce(this.snippet);
        return t ? { comptime: !0, value: t.value } : { comptime: !1 };
      }
      [F](t) {
        return t.resolveSnippet(this.snippet);
      }
    },
    tu = (() => {
      function e(r) {
        return r;
      }
      let t = e;
      return (
        P(t, "unroll"),
        (t.toString = () => "unroll"),
        (t[l] = !0),
        (t[xe] = (r, [n]) => mn(new fa(n), n)),
        t
      );
    })();
  var Ip = new Map([
      [Math.abs, Dd],
      [Math.acos, jd],
      [Math.acosh, qd],
      [Math.asin, Kd],
      [Math.asinh, Hd],
      [Math.atan, Yd],
      [Math.atan2, Xd],
      [Math.atanh, Qd],
      [Math.ceil, Xc],
      [Math.cos, Zd],
      [Math.cosh, Jd],
      [Math.exp, th],
      [Math.floor, rh],
      [Math.fround, A],
      [Math.clz32, eh],
      [Math.trunc, gh],
      [Math.log, oh],
      [Math.log2, ih],
      [Math.pow, uh],
      [Math.sign, fh],
      [Math.sin, ph],
      [Math.sinh, lh],
      [Math.sqrt, mh],
      [Math.tan, dh],
      [Math.tanh, hh],
      [Math.max, sh],
      [Math.min, ah],
    ]),
    kh = () => [
      console.log,
      console.debug,
      console.info,
      console.warn,
      console.error,
      console.clear,
    ];
  var Ch = (e) => (Se(e) && re(e.inner) ? e.inner.elementCount : 0),
    Ph = E({
      name: "arrayLength",
      signature: (e) => {
        let t = Se(e) ? e : xn(e);
        return { argTypes: [t], returnType: Ch(t) > 0 ? Ar : k };
      },
      normalImpl: (e) => (vc(e) ? e.$.length : e.length),
      codegenImpl(e, [t]) {
        let r = Ch(t.dataType);
        return r > 0 ? `${r}` : e.gen.emitCall("arrayLength", [], [t]);
      },
      sideEffects: !1,
    });
  var NC = Te((e, t, r = 1) => {
    if ((t === void 0 && ((t = e), (e = 0)), !Number.isInteger(e)))
      throw new Error(`'start' must be an integer, got ${e}`);
    if (!Number.isInteger(t)) throw new Error(`'end' must be an integer, got ${t}`);
    if (!Number.isInteger(r) || r === 0)
      throw new Error(`'step' must be a non-zero integer, got ${r}`);
    let n = [];
    if (((n.start = e), (n.end = t), (n.step = r), Math.sign(r) !== Math.sign(t - e))) return n;
    if (r > 0) for (let o = e; o < t; o += r) n.push(o);
    if (r < 0) for (let o = e; o > t; o += r) n.push(o);
    return n;
  });
  function pa(e) {
    return Array.isArray(e) && "start" in e && "end" in e && "step" in e;
  }
  function Ah(e) {
    return e.origin === "constant-immutable-def" ? "const" : "let";
  }
  function Ep(e, t) {
    let r = io(e, t);
    if (!r) throw new U("`for ... of ...` loops only support array or vector iterables");
    return r;
  }
  function Uh(e, t) {
    let r = e.dataType;
    if (r === Q) throw new U(`The elements in iterable '${ve(t)}' are of unknown type`);
    if (Ct(e.dataType) || !Ms(e.origin)) return r;
    if (!Se(r)) {
      let n = Yo(e.origin, st(r));
      (ne(n !== void 0, `Creating pointer type from origin ${e.origin}`), (r = n));
    }
    return Tc(r);
  }
  function Oh(e, t, r = !1) {
    let { value: n, dataType: o } = t;
    if (pa(n)) {
      let { start: s, end: a, step: c } = n,
        u = [s, a, c].every((f) => f >= 0) ? k : G;
      return {
        start: b(s, u, "constant", !1),
        end: b(a, u, "constant", !1),
        step: b(c, u, "constant", !1),
        comparison: c < 0 ? ">" : "<",
      };
    }
    if (t.possibleSideEffects)
      throw new Error(
        "`for ... of ...` loops do not support iterables with possible side effects. Store the iterable in a variable first.",
      );
    if (!r && !Nt(t))
      throw new Error(
        "`for ... of ...` loops only support std.range or iterables stored in variables.\n-----\nYou can wrap iterable with `tgpu.unroll(...)`. If iterable is known at comptime, the loop will be unrolled.\n-----",
      );
    let i = { start: b(0, k, "constant", !1), step: b(1, k, "constant", !1), comparison: "<" };
    if (re(o))
      return {
        ...i,
        end: o.elementCount > 0 ? b(o.elementCount, k, "constant", !1) : Ph[xe](e, [t]),
      };
    if (X(o)) return { ...i, end: b(o.componentCount, k, "constant", !1) };
    if (r) {
      if (Array.isArray(n)) return { ...i, end: b(n.length, k, "constant", !1) };
      if (n instanceof dr) return { ...i, end: b(n.elements.length, k, "constant", !1) };
    }
    throw new U("`for ... of ...` loops only support array or vector iterables");
  }
  function Mh(e) {
    return new la(e);
  }
  var ki,
    Ci,
    ru = class ru {
      constructor(t) {
        I(this, ki);
        I(this, Ci);
        T(this, Ci, t);
      }
      $uses(t) {
        if (d(this, ki) !== void 0)
          throw new Error(
            "Cannot call '$uses' multiple times. If you wish to override dependencies, use slots or accessors instead.",
          );
        return (T(this, ki, t), this);
      }
    };
  ((ki = new WeakMap()),
    (Ci = new WeakMap()),
    (ru.prototype[l] = !0),
    He(
      Ze(ru.prototype, {
        asString() {
          return `declare: ${d(this, Ci)}`;
        },
        resolve(t) {
          var n;
          let r = En(t, (n = d(this, ki)) != null ? n : {}, d(this, Ci));
          return (t.addDeclaration(r), b("", we, "constant"));
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, we, "constant", !1);
          },
        },
        normalMode: { get() {} },
      },
    ));
  var la = ru;
  var { NodeTypeCatalog: J } = Ns,
    a$ = [
      "==",
      "!=",
      "===",
      "!==",
      "<",
      "<=",
      ">",
      ">=",
      "<<",
      ">>",
      ">>>",
      "+",
      "-",
      "*",
      "/",
      "%",
      "|",
      "^",
      "&",
    ],
    c$ = ["&&", "||", "==", "!=", "===", "!==", "<", "<=", ">", ">="],
    u$ = {
      "===": xh.toString(),
      "!==": wh.toString(),
      "<": bh.toString(),
      "<=": $h.toString(),
      ">": Sh.toString(),
      ">=": vh.toString(),
    },
    f$ = ["<<", ">>", "<<=", ">>=", ">>>", ">>>="],
    p$ = {
      "===": "==",
      "!==": "!=",
      ">>>": ">>",
      get in() {
        throw new Error("The `in` operator is unsupported in TypeGPU functions.");
      },
      get instanceof() {
        throw new Error("The `instanceof` operator is unsupported in TypeGPU functions.");
      },
      get "|>"() {
        throw new Error("The `|>` operator is unsupported in TypeGPU functions.");
      },
      get "??"() {
        throw new Error("The `??` operator is unsupported in TypeGPU functions.");
      },
      ">>>=": ">>=",
      get "**="() {
        throw new Error("The `**=` operator is unsupported in TypeGPU functions.");
      },
      get "??="() {
        throw new Error("The `??=` operator is unsupported in TypeGPU functions.");
      },
      get "&&="() {
        throw new Error("The `&&=` operator is unsupported in TypeGPU functions.");
      },
      get "||="() {
        throw new Error("The `||=` operator is unsupported in TypeGPU functions.");
      },
    };
  function zh(e, t, r) {
    return r ? (c$.includes(t) ? q : t === "=" ? r : e) : t === "!" ? q : e;
  }
  var l$ = {
      "-": np[xe].bind(np),
      void: () => b(void 0, we, "constant", !1),
      "!": (e, [t]) => {
        if (t === void 0)
          throw new Error("The unary operator `!` expects 1 argument, but 0 were provided.");
        let r = ce(t);
        if (r) return b(!r.value, q, "constant", !1);
        let n = e.resolveSnippet(t).value;
        if (!jt(t.dataType))
          throw new U(
            `Unary operator ! requires boolean operand. Got '${ve(t)}' of type ${String(t.dataType)}.${pn(t.dataType) ? ` For component-wise negation, use 'std.${Th.toString()}'.` : ""}`,
          );
        return b(`!(${n})`, q, "runtime", t.possibleSideEffects);
      },
    },
    m$ = {
      "+": Zs[xe].bind(Zs),
      "-": vn[xe].bind(vn),
      "*": oo[xe].bind(oo),
      "/": Js[xe].bind(Js),
      "**": bp[xe].bind(bp),
    },
    Bh = {
      private: "private",
      workgroup: "workgroup",
      uniform: "uniform",
      mutable: "storage, read_write",
      readonly: "storage, read",
      immediate: "immediate",
    },
    _p = 2,
    Jr = b("default", Q, "constant");
  function Lh(e, t, r) {
    return r == null || typeof r == "string"
      ? ""
      : `
-----
- Try using or defining a schema that matches your desired value the most, and wrap the value with it: '${e} = Schema(${t})'
-----`;
  }
  function Nh(e) {
    return so(e) || gr(e) || Pd(e) || Jc(e) || eu(e);
  }
  var fo,
    _t,
    kp = class kp {
      constructor() {
        I(this, fo);
        I(this, _t, []);
      }
      initGenerator(t) {
        if (d(this, fo) !== void 0)
          throw new Error(
            "Cannot initialize shader generators twice. Create one generator per resolution.",
          );
        T(this, fo, t);
      }
      get ctx() {
        if (!d(this, fo))
          throw new Error(
            "WGSL Generator has not yet been initialized. Please call initialize(ctx) before using the generator.",
          );
        return d(this, fo);
      }
      _block([t, r], n, o) {
        var i;
        this.ctx.pushBlockScope();
        try {
          if (o) {
            let f = Object.fromEntries(Object.entries(o).map(([p, h]) => [p, Ke(h)]));
            this.ctx.setBlockExternals(f);
          }
          let s = "",
            a = !1,
            c;
          this.ctx.indent();
          for (let f of r) {
            let p = this._statement(f);
            if (
              (p.code.length > 0 &&
                (s += `${p.code}
`),
              a || (a = (i = p.definesInNearestScope) != null ? i : !1),
              p.endsWithControlFlow !== void 0)
            ) {
              c = p.endsWithControlFlow;
              break;
            }
          }
          this.ctx.dedent();
          let u = n && !a;
          return (
            this.ctx.blockDepth === _p && (s = s.replace(/[ ]*return\s*;\s*$/u, "")),
            s === ""
              ? { code: "", endsWithControlFlow: c, definesInNearestScope: !1 }
              : u
                ? {
                    code: this.ctx.getDedented(s.trim()),
                    endsWithControlFlow: c,
                    definesInNearestScope: a,
                  }
                : {
                    code: `{
${s}${this.ctx.pre}}`,
                    endsWithControlFlow: c,
                    definesInNearestScope: !1,
                  }
          );
        } finally {
          this.ctx.popBlockScope();
        }
      }
      _blockStatement(t, r) {
        let { code: n, ...o } = this._block(t, !0, r);
        return n === "" ? { ...o, code: "" } : { ...o, code: `${this.ctx.pre}${n}` };
      }
      refVariable(t, r) {
        let n = this.ctx.makeUniqueIdentifier(t, "block"),
          o = xn(r),
          i = b(new tr(b(n, r, "function", !1), o), o, "function", !1);
        return (this.ctx.defineVariable(t, i), n);
      }
      _emitVarDecl(t, r, n, o) {
        return `${this.ctx.pre}${t} ${r} = ${o};`;
      }
      _identifier(t) {
        if (!t) throw new Error("Cannot resolve an empty identifier");
        if (t === "undefined") return b(void 0, we, "constant", !1);
        let r = this.ctx.getById(t);
        if (!r) throw new Error(`Identifier ${t} not found`);
        return r;
      }
      _emitSwitchStatement(t, r) {
        let n = r.map(([a, c]) => {
          let u = c.at(-1);
          u && /^\s*break\s*;\s*$/.test(u.code) && u.endsWithControlFlow === "break" && c.pop();
          let f = c.map((p) => p.code).join(`
`);
          return { tests: a, resolvedConsequent: f };
        });
        n.flatMap(({ tests: a }) => a).every((a) => a !== Jr) &&
          n.push({ tests: [Jr], resolvedConsequent: "" });
        let o = n.length === 1 ? n.at(0) : void 0;
        if (ce(t) !== void 0 && o && o.tests.length === 1 && o.tests.at(0) === Jr) {
          let { resolvedConsequent: a } = o;
          if (!/\bbreak\b/.test(a))
            return `${this.ctx.pre}{
${this.ctx.getDedented(a)}
${this.ctx.pre}}`;
        }
        this.ctx.indent();
        let i = n.map(({ tests: a, resolvedConsequent: c }) => {
          let u = a
            .map((f) => (f.value === "default" ? "default" : this.ctx.resolveSnippet(f).value))
            .join(", ");
          return `${this.ctx.pre}case ${u}: {
${c}
${this.ctx.pre}}`;
        });
        this.ctx.dedent();
        let s = i.join(`
`);
        return _`${this.ctx.pre}switch ${t} {\n${s}\n${this.ctx.pre}}`;
      }
      _generateLog(t, r) {
        return this.ctx.generateLog(t, r);
      }
      _callShellless(t, r) {
        var a, c;
        let n = Qc(t),
          o = n ? ((c = (a = t[nt]) == null ? void 0 : a.pairs) != null ? c : []) : [],
          i = n ? t[l].inner : t;
        return this.ctx.withRenamed(i, w(t), () =>
          this.ctx.withSlots(o, () => {
            let u = this.ctx.shelllessRepo.get(i, r);
            if (!u) return;
            let f = r.map((p, h) => {
              let y = u.argTypes[h];
              return Ge(this.ctx, p, y, !1);
            });
            return this.ctx.withResetIndentLevel(() => {
              let p = this.ctx.resolve(u);
              return b(_`${p.value}(${f})`, p.dataType, "runtime");
            });
          }),
        );
      }
      _expressionWithTypeSuggestion(t, r) {
        let n = this.ctx.expectedType;
        this.ctx.expectedType = r;
        try {
          return this._expression(t);
        } finally {
          this.ctx.expectedType = n;
        }
      }
      _expressionWithTypeConversion(t, r) {
        let n = this._expressionWithTypeSuggestion(t, r);
        return r instanceof Mt ? n : Gs(Ge(this.ctx, n, r), t);
      }
      call(t, r, n) {
        var a, c;
        let o = (a = Ip.get(t)) != null ? a : t;
        if (kh().includes(o)) return this._generateLog(o, r);
        if (o === bi)
          throw new Error(
            "Constants cannot be defined within TypeGPU function scope. To address this, move the constant definition outside the function scope.",
          );
        if (wd(o)) {
          if (!r[0])
            throw new U(`An infix operator '${w(o.operator)}' was called without any arguments`);
          let u = Ke(o.lhs),
            f = r[0];
          return o.operator[xe](this.ctx, [u, f]);
        }
        if (dn(o)) {
          let u = o[wr],
            f;
          u
            ? (f = r.map((p, h) => {
                let y = u.argTypes[h];
                if (!y) return p;
                let g = Ge(this.ctx, p, y),
                  $ = zf(p);
                return $ !== void 0 ? Gs(g, $) : g;
              }))
            : (f = r);
          try {
            return o[xe](this.ctx, f);
          } catch (p) {
            throw p instanceof kr ? p : new kr(p, [{ toString: () => `fn:${w(o)}` }]);
          }
        }
        if (!R(o) || Qc(o)) {
          let u = this._callShellless(o, r);
          if (u) return u;
        }
        let i = Object.getOwnPropertyNames(Math).find((u) => Math[u] === o);
        if (i)
          throw new Error(
            `Unsupported Math functionality 'Math.${i}()'. Use an std alternative, or implement the function manually.`,
          );
        let s = Object.getOwnPropertyNames(console).find((u) => console[u] === o);
        throw s
          ? new Error(`Unsupported console functionality 'console.${s}()'.`)
          : new Error(
              `Function '${(c = w(o)) != null ? c : n ? ve(n) : String(o)}' is not marked with the 'use gpu' directive and cannot be used in a shader`,
            );
      }
      _expression(t) {
        return Gs(this._expressionImpl(t), t);
      }
      _expressionImpl(t) {
        var r, n, o, i, s;
        if (nu(t)) return this._identifier(uo(t));
        if (Rh(t)) return b(x$(t), q, "constant", !1);
        if (t[0] === J.logicalExpr) {
          let [a, c, u, f] = t,
            p = this._expression(c),
            h = ce(p);
          if (h) {
            let S = jt(this.ctx.expectedType);
            if (!(u === "&&" ? h.value : !h.value))
              return S ? b(u === "||", q, "constant", !1) : Ke(h.value);
            let C = this._expression(f),
              B = ce(C);
            if (B) {
              let M = Ke(B.value);
              return S ? Ge(this.ctx, M, q, !1) : M;
            }
            if (C.dataType === Q)
              throw new U(`Right-hand side '${ve(C)}' of '${u}' is of unknown type.`);
            return S ? Ge(this.ctx, C, q, !1) : C;
          }
          let y = this._expression(f);
          if (p.dataType === Q)
            throw new U(`Left-hand side '${ve(p)}' of '${u}' is of unknown type.`);
          if (!ce(y) && y.dataType === Q)
            throw new U(`Right-hand side '${ve(y)}' of '${u}' is of unknown type.`);
          if (!jt(p.dataType) || !jt(y.dataType))
            throw new U(
              `Logical expression '${se(t)}' requires boolean operands. Got '${String(p.dataType)}' and '${String(y.dataType)}'.`,
            );
          let g = this.ctx.resolveSnippet(p).value,
            $ = this.ctx.resolveSnippet(y).value;
          return b(
            `(${g} ${u} ${$})`,
            q,
            "runtime",
            p.possibleSideEffects || y.possibleSideEffects,
          );
        }
        if (t[0] === J.binaryExpr) return this._binaryOrAssignmentExpression(t);
        if (t[0] === J.assignmentExpr)
          throw new Error(
            `'${se(t)}' is invalid because assignment is only allowed as a standalone statement.`,
          );
        if (t[0] === J.postUpdate)
          throw new Error(`'${se(t)}' is invalid because update is only allowed as a statement.`);
        if (t[0] === J.unaryExpr) {
          let [a, c, u] = t,
            f = this._expression(u),
            p = l$[c];
          if (p) return p(this.ctx, [f]);
          let h = this.ctx.resolveSnippet(f).value,
            y = zh(f.dataType, c);
          return b(`${c}${h}`, y, "runtime", f.possibleSideEffects);
        }
        if (t[0] === J.memberAccess) {
          let [a, c, u] = t,
            f = this._expression(c),
            p = uo(u),
            h = Ur(f, p);
          if (!h) throw new Error(`Property '${p}' not found on '${se(c)}'`);
          return h;
        }
        if (t[0] === J.indexAccess) {
          let [a, c, u] = t,
            f = this._expression(c),
            p = this._expression(u),
            h = (n = (r = Cr(this.ctx, [p], [k, G], !1)) == null ? void 0 : r[0]) != null ? n : p,
            y = io(f, h);
          if (!y)
            throw new Error(
              `Index access '${se(t)}' is invalid. If the value is an array, to address this, consider one of the following approaches: (1) declare the array using 'tgpu.const', (2) store the array in a buffer, or (3) define the array within the GPU function scope.`,
            );
          return y;
        }
        if (t[0] === J.numericLiteral) {
          let a = typeof t[1] == "string" ? At(g$(t[1])) : At(t[1]);
          return (ne(a, () => `Expected ${se(t)} to be valid numeric literal`), a);
        }
        if (t[0] === J.call) {
          let [a, c, u] = t,
            f = this._expression(c),
            p = (o = Ip.get(f.value)) != null ? o : f.value;
          (p === Ic || p === tu) && u[0] && this.tryMarkModified(u[0]);
          let h;
          if (dn(p) && p[wr]) {
            let y = p[wr];
            h = u.map((g, $) => {
              let S = y.argTypes[$];
              if (!S) {
                let v = y.argTypes.length;
                throw new U(
                  `Call '${se(t)}' is invalid, the function expected at most ${v} argument${v === 1 ? "" : "s"}`,
                );
              }
              return this._expressionWithTypeSuggestion(g, S);
            });
          } else h = u.map((y) => this._expression(y));
          return this.call(p, h, f);
        }
        if (t[0] === J.objectExpr) {
          let a = Array.isArray(t[1]) ? t[1] : Object.entries(t[1]).map(([p, h]) => [p, h, !1]),
            c = new Map(),
            u = (p) => {
              let h = this._resolveObjectPropertyKey(p),
                y = c.get(h);
              if (y) throw new U(`Duplicate object property key found: '${qo(y)}' and '${qo(p)}'.`);
              return (c.set(h, p), h);
            },
            f = this.ctx.expectedType;
          if (f instanceof Mt) {
            let p = a.map(($) => {
                let S = u($),
                  v = $[1],
                  C = f.accessProp(S),
                  B;
                if (C) B = this._expressionWithTypeConversion(v, C.type);
                else {
                  if (((B = this._expression(v)), B.dataType === Q))
                    throw new U(
                      `Value '${ve(B)}' of property '${S}' in object literal is of unknown type.`,
                    );
                  C = f.provideProp(S, Vr(st(B.dataType)));
                }
                return [C.prop, B];
              }),
              h = Object.fromEntries(p),
              y = f.completeStruct,
              g = Nf(this.ctx, y, h);
            return b(_`${this.ctx.resolve(f).value}(${g})`, y, "runtime");
          }
          if (Y(f)) {
            let p = {},
              h = [];
            for (let S of a) {
              let v = u(S),
                C = S[1],
                B = f.propTypes[v];
              if (B === void 0) {
                let ye = this._expression(C);
                !1;
                continue;
              }
              let M = this._expressionWithTypeConversion(C, B);
              ((p[v] = M), M.possibleSideEffects && h.push(v));
            }
            for (let S of Object.keys(f.propTypes))
              if (p[S] === void 0)
                throw new U(`Missing property ${S} in object literal for struct ${f}`);
            let y = Object.keys(f.propTypes).filter((S) => p[S].possibleSideEffects),
              g = h.some((S, v) => S !== y[v]);
            !1;
            let $ = Nf(this.ctx, f, p);
            return b(
              _`${this.ctx.resolve(f).value}(${$})`,
              f,
              "runtime",
              $.some((S) => S.possibleSideEffects),
            );
          }
          throw new U(
            `No target type could be inferred for object '${se(t)}', please wrap the object in the corresponding schema.`,
          );
        }
        if (t[0] === J.arrayExpr) {
          let [a, c] = t,
            u = this.ctx.expectedType,
            f,
            p;
          if (re(u)) {
            if (
              ((f = u.elementType),
              (p = c.map((g) => this._expressionWithTypeConversion(g, f))),
              p.length !== u.elementCount)
            )
              throw new U(
                `Cannot create value of type '${u}' from an array of length: ${p.length}`,
              );
          } else {
            let g = c.map((S) => this._expression(S));
            if (g.length === 0) throw new U("Cannot infer the type of an empty array literal.");
            let $ = Cr(this.ctx, g);
            if (!$)
              throw new U(
                `Values '${se(t)}' cannot be automatically converted to a common type. Consider wrapping the array in an appropriate schema`,
              );
            ((p = $), (f = st((i = p[0]) == null ? void 0 : i.dataType)));
          }
          let h = yr(f, p.length),
            y = p.every((g) => g.origin === "constant");
          return b(
            new dr(h, p),
            h,
            y ? "constant" : "runtime",
            p.some((g) => g.possibleSideEffects),
          );
        }
        if (t[0] === J.conditionalExpr) {
          let [a, c, u, f] = t,
            p = this._expression(c),
            h = ce(p);
          if (h) return h.value ? this._expression(u) : this._expression(f);
          {
            let y = Ge(this.ctx, p, q, !1),
              g = this._expression(u),
              $ = this._expression(f),
              [S, v] = (s = Cr(this.ctx, [g, $], aa)) != null ? s : [];
            if (
              !S ||
              !v ||
              g.possibleSideEffects ||
              $.possibleSideEffects ||
              (Nt(g) && !Ct(g.dataType)) ||
              (Nt($) && !Ct($.dataType))
            )
              throw new Error(
                `Ternary operator '${se(t)}' is invalid. For more complex branching, please use 'std.select' or if/else statements.`,
              );
            return b(_`select(${v}, ${S}, ${y})`, S.dataType, "runtime", p.possibleSideEffects);
          }
        }
        if (t[0] === J.stringLiteral) return b(t[1], Q, "constant", !1);
        if (t[0] === J.preUpdate) throw new Error("Cannot use pre-updates in TypeGPU functions.");
        if (t[0] === J.nullLiteral) return b(null, Q, "constant", !1);
        h$(t);
      }
      declareGlobalConst(t) {
        let r = this.ctx.resolve(t.dataType).value,
          n = this.ctx.resolveSnippet(t.init).value;
        return (
          this.ctx.addDeclaration(`const ${t.id}: ${r} = ${n};`, t.id),
          b(t.id, t.dataType, "constant-immutable-def")
        );
      }
      declareGlobalVar(t) {
        let r = "";
        return (
          t.group !== void 0 && (r += `@group(${t.group}) `),
          t.binding !== void 0 && (r += `@binding(${t.binding}) `),
          t.scope in Bh ? (r += `var<${Bh[t.scope]}> `) : (r += "var "),
          (r += `${t.id}: ${this.ctx.resolve(t.dataType).value}`),
          this.ctx.addDeclaration(
            t.init ? `${r} = ${this.ctx.resolveSnippet(t.init).value};` : `${r};`,
            t.id,
          ),
          b(t.id, t.dataType, t.scope)
        );
      }
      functionDefinition(t) {
        ne(
          this.ctx.blockDepth === _p - 1,
          `Expecting exactly ${_p - 1} block(s) before going into the first function block scope`,
        );
        let r = this._block(t.body, !1),
          n = this.ctx.topFunctionScope;
        if ((ne(n, "Expected function scope to be present"), n.placeholderForVariable.size > 0)) {
          let c = new Map();
          for (let [u, f] of n.placeholderForVariable)
            c.set(f, n.modifiedVariables.has(u) ? "var" : "let");
          r.code = r.code.replace(/#VAR_\d+#/g, (u) => {
            var f;
            return (f = c.get(u)) != null ? f : "#ERR";
          });
        }
        let o = t.determineReturnType(),
          i = t.args
            .filter((c) => c.used || t.functionType === "normal")
            .map(
              (c) => `${Sn(c.decoratedType)}${c.name}: ${this.ctx.resolve(c.decoratedType).value}`,
            )
            .join(", "),
          s = o.type !== "void" ? `(${i}) -> ${Sn(o)}${this.ctx.resolve(o).value} ` : `(${i}) `,
          a = "";
        if (t.functionType === "compute") {
          if (!t.workgroupSize) throw new Error("Compute shaders must have a workgroup size");
          a = `@compute @workgroup_size(${t.workgroupSize.join(", ")}) `;
        } else
          t.functionType === "vertex"
            ? (a = "@vertex ")
            : t.functionType === "fragment" && (a = "@fragment ");
        return `${a}fn ${t.name}${s}${r.code || "{}"}`;
      }
      emitTypeAnnotation(t) {
        return Tp(this.ctx, t);
      }
      typeInstantiation(t, r) {
        var n;
        return r.length === 1 && ((n = r[0]) == null ? void 0 : n.dataType) === t
          ? b(_`${r[0]}`, t, Ro(r[0].origin), r[0].possibleSideEffects)
          : b(
              _`${this.ctx.resolve(t).value}(${r})`,
              t,
              r.every((o) => o.origin === "constant") ? "constant" : "runtime",
              r.some((o) => o.possibleSideEffects),
            );
      }
      numericLiteral(t, r) {
        if (!Number.isFinite(t))
          throw new Error(
            `Value '${t}' (${r.type}) cannot be resolved due to WGSL's Finite Math Assumption (see: https://www.w3.org/TR/WGSL/#finite-math-assumption). This value might be a result of a comptime-evaluated operation.`,
          );
        if (r.type === "abstractInt") return b(`${t}`, r, "constant", !1);
        if (r.type === "u32") return b(`${t}u`, r, "constant", !1);
        if (r.type === "i32") return b(`${t}i`, r, "constant", !1);
        let n = t.toExponential(),
          o = r.type === "abstractFloat" && Number.isInteger(t) ? `${t}.` : `${t}`,
          i = n.length < o.length ? n : o;
        return r.type === "f32"
          ? b(`${i}f`, r, "constant", !1)
          : r.type === "f16"
            ? b(`${i}h`, r, "constant", !1)
            : b(i, r, "constant", !1);
      }
      emitCall(t, r, n) {
        let o = r.map((s) => this.ctx.resolveSnippet(s).value).join(", "),
          i = n.map((s) => this.ctx.resolveSnippet(s).value).join(", ");
        return o.length > 0 ? `${t}<${o}>(${i})` : `${t}(${i})`;
      }
      _binaryOrAssignmentExpression(t) {
        var $, S;
        let [r, n, o, i] = t,
          s = this._expression(n),
          a = this._expression(i);
        if (a.value instanceof tr)
          throw new U(
            `Cannot assign a ref to an existing variable '${se(n)}', define a new variable instead.`,
          );
        if (o === "==") throw new Error("Please use the === operator instead of ==");
        if (o === "!=") throw new Error("Please use the !== operator instead of !=");
        let c = u$[o],
          u = c && ce(s),
          f = u && ce(a);
        if (c && u && f) {
          let v = u.value,
            C = f.value;
          switch (o) {
            case "===":
              return b(v === C, q, "constant", !1);
            case "!==":
              return b(v !== C, q, "constant", !1);
          }
          if (typeof v != "number" || typeof C != "number") {
            let B = X(s.dataType) && X(a.dataType);
            throw new U(
              `Comparison '${se(t)}' requires numeric operands.${B ? ` For component-wise comparison, use 'std.${c}'.` : ""}`,
            );
          }
          switch (o) {
            case "<":
              return b(v < C, q, "constant", !1);
            case "<=":
              return b(v <= C, q, "constant", !1);
            case ">":
              return b(v > C, q, "constant", !1);
            case ">=":
              return b(v >= C, q, "constant", !1);
          }
        }
        if (s.dataType === Q)
          throw new U(`Left-hand side '${ve(s)}' of '${o}' is of unknown type.`);
        if (a.dataType === Q)
          throw new U(`Right-hand side '${ve(a)}' of '${o}' is of unknown type.`);
        let p = m$[o];
        if (p) return p(this.ctx, [s, a]);
        let h, y;
        if (f$.includes(o)) {
          let v = s.dataType;
          if (!ks(v) && !tc(v))
            throw new U(`Expression: ${se(t)}
Left-hand side of '${o}' must be an integer or vector of integers.
Got ${this.ctx.resolve(v).value}.`);
          let C = X(v) ? v.primitive : v;
          if ([">>>", ">>>="].includes(o) && C.type !== "u32")
            throw new U(`Expression: ${se(t)}
Left-hand side of '${o}' must be an unsigned integer or vector of unsigned integers.
Got ${this.ctx.resolve(v).value}.
Use ${o.slice(1)} instead.`);
          !1;
          let B;
          if (X(v)) {
            let M = v.componentCount;
            B = M === 2 ? te : M === 3 ? j : K;
          } else B = k;
          ((y = Ge(this.ctx, a, B, !1)), (h = s));
        } else {
          let v = r === J.assignmentExpr ? [s.dataType] : void 0;
          [h, y] = ($ = Cr(this.ctx, [s, a], v)) != null ? $ : [s, a];
        }
        let g = zh(h.dataType, o, y.dataType);
        if (
          r === J.assignmentExpr &&
          (this.validateSnippetMutation(h, t),
          this.tryMarkModified(n),
          o === "=" && Nt(a) && !Ct(a.dataType))
        )
          throw new U(`'${se(t)}' is invalid, because references cannot be assigned.
-----
Try '${se(n)} = ${this.ctx.resolve(Vr(a.dataType)).value}(${se(i)})' to copy the value instead.
-----`);
        if (c) {
          let v = ["===", "!=="].includes(o);
          if (!((jn(h.dataType) && jn(y.dataType)) || (v && jt(h.dataType) && jt(y.dataType)))) {
            let B = X(h.dataType) && X(y.dataType);
            throw new U(
              `Comparison '${se(t)}' requires numeric${v ? " or boolean" : ""} operands. Got '${String(h.dataType)}' and '${String(y.dataType)}'.${B ? ` For component-wise comparison, use 'std.${c}'.` : ""}`,
            );
          }
        }
        return b(
          this.emitBinaryOp(h, (S = p$[o]) != null ? S : o, y),
          g,
          "runtime",
          r === J.assignmentExpr || s.possibleSideEffects || a.possibleSideEffects,
        );
      }
      emitBinaryOp(t, r, n) {
        let o = this.ctx.resolveSnippet(t).value,
          i = this.ctx.resolveSnippet(n).value;
        return a$.includes(r) ? `(${o} ${r} ${i})` : `${o} ${r} ${i}`;
      }
      _return(t) {
        var n;
        let r = t[1];
        if (r !== void 0) {
          let o = this.ctx.topFunctionReturnType,
            i = o ? this._expressionWithTypeConversion(r, o) : this._expression(r);
          if (i.value === void 0 && $r(i.dataType))
            return (this.ctx.reportReturnType(we), `${this.ctx.pre}return;`);
          if (i.value instanceof tr) throw new U(`Cannot return '${se(r)}' because it is a d.ref`);
          if (
            i.origin === "argument" &&
            !Ct(i.dataType) &&
            ((n = this.ctx.topFunctionScope) == null ? void 0 : n.functionType) === "normal"
          )
            throw new U(
              `'${se(t)}' is invalid, cannot return references to arguments. Copy the argument before returning it.`,
            );
          if (!o && Nt(i) && !Ct(i.dataType) && i.origin !== "local-def") {
            let s = se(r),
              a = this.ctx.resolve(Vr(i.dataType)).value;
            throw new U(`'return ${s};' is invalid, cannot return references.
-----
Try 'return ${a}(${s});' instead.
-----`);
          }
          return (
            (i = Ge(this.ctx, i, Vr(i.dataType), !1)),
            ne(i.dataType !== Q, "Return type should be known"),
            this.ctx.reportReturnType(i.dataType),
            _`${this.ctx.pre}return ${i};`
          );
        }
        return (this.ctx.reportReturnType(we), `${this.ctx.pre}return;`);
      }
      _letStatement(t) {
        let [r, n, o] = t,
          i = uo(n);
        if (o === void 0)
          throw new Error(`'${se(t)}' is invalid because all variables need initializers.`);
        let s = this._expression(o);
        if (s.value instanceof tr) {
          let g = se(o);
          throw new U(`'let ${i} = ${g}' is invalid, cannot initialize 'let' variables with d.ref()
-----
- Try 'const ${i} = ${g}'.
-----`);
        }
        let a = s.dataType;
        if (a === Q || $r(a)) {
          let g = se(o),
            $ = `let ${i}`;
          throw new U(
            `'${$} = ${g}' is invalid, cannot determine WGSL type of '${g}'${Lh($, g, s.value)}`,
          );
        }
        if (Nh(a)) {
          let g = se(o);
          throw new U(`'let ${i} = ${g}' is invalid, because textures and samplers cannot be assigned to 'let' variable declarations.
-----
- Try 'const ${i} = ${g}' instead.
-----`);
        }
        if (Nt(s) && !Ct(s.dataType)) {
          let g = se(o),
            $ = this.ctx.resolve(Vr(s.dataType)).value;
          throw new U(`'let ${i} = ${g}' is invalid, because references cannot be assigned to 'let' variable declarations.
-----
- Try 'let ${i} = ${$}(${g})' if you need to reassign '${i}' later
- Try 'const ${i} = ${g}' if you won't reassign '${i}' later.
-----`);
        }
        let c = st(a),
          u = b(this.ctx.makeUniqueIdentifier(i, "block"), c, "local-def", !1);
        this.ctx.defineVariable(i, u);
        let f = Ge(this.ctx, s, a, !1),
          p = this.ctx.resolveSnippet(f).value,
          h = this.ctx.topFunctionScope;
        ne(h, `Expected function scope to be present for ${i}`);
        let y = `#VAR_${h.placeholderForVariable.size}#`;
        return (
          h.placeholderForVariable.set(u, y),
          { code: this._emitVarDecl(y, u.value, c, p), definesInNearestScope: !0 }
        );
      }
      _constStatement(t) {
        let [r, n, o] = t,
          i = uo(n);
        if (o === void 0)
          throw new Error(`'${se(t)}' is invalid because all variables need initializers.`);
        let s = this._expression(o);
        if (s.value instanceof tr) {
          if (s.value.addressable) {
            let C = se(o);
            throw new U(
              `'const ${i} = ${C}' is invalid, cannot store ${C} in a variable if it references another value. Copy the value passed into d.ref() instead, or inline ${C}.`,
            );
          }
          let S = s.value.snippet,
            v = this.refVariable(i, st(S.dataType));
          return {
            code: _`${this.ctx.pre}var ${v} = ${Ge(this.ctx, S, S.dataType, !1)};`,
            definesInNearestScope: !0,
          };
        }
        let a = Ct(s.dataType),
          c = "local-def",
          u = "<deferred>",
          f = s.dataType;
        if (f === Q || $r(f)) {
          let S = se(o),
            v = `const ${i}`;
          throw new U(
            `'${v} = ${S}' is invalid, cannot determine WGSL type of '${S}'${Lh(v, S, s.value)}`,
          );
        }
        if (Nh(f)) return this._aliasHandleStatement(i, s);
        if (s.origin === "argument") ((u = "let"), (c = a ? "local-def" : "argument"));
        else if (s.origin === "constant-immutable-def")
          ((u = "const"), (c = "constant-immutable-def"));
        else if (s.origin === "runtime-immutable-def") ((u = "let"), (c = "runtime-immutable-def"));
        else if (a) ((u = s.origin === "constant" ? "const" : "let"), (c = "local-def"));
        else if (!Nt(s)) ((u = "<deferred>"), (c = "local-def"));
        else return this._aliasConstStatement(i, o, s);
        let p = st(f),
          h = b(this.ctx.makeUniqueIdentifier(i, "block"), p, c, !1);
        this.ctx.defineVariable(i, h);
        let y = Ge(this.ctx, s, f, !1),
          g = this.ctx.resolveSnippet(y).value,
          $;
        if (u === "<deferred>") {
          let S = this.ctx.topFunctionScope;
          (ne(S, `Expected function scope to be present for ${i}`),
            ($ = `#VAR_${S.placeholderForVariable.size}#`),
            S.placeholderForVariable.set(h, $));
        } else $ = u;
        return { code: this._emitVarDecl($, h.value, p, g), definesInNearestScope: !0 };
      }
      _aliasHandleStatement(t, r) {
        return (this.ctx.defineVariable(t, r), { code: "", definesInNearestScope: !1 });
      }
      _aliasConstStatement(t, r, n) {
        let o = n.dataType;
        if (!Se(o)) {
          let u = Yo(n.origin, st(o));
          (ne(u !== void 0, `Creating pointer type from origin ${n.origin}`), (o = u));
        }
        ((o = Tc(o)), this.tryMarkModified(r));
        let i = st(o),
          s = b(this.ctx.makeUniqueIdentifier(t, "block"), i, n.origin, !1);
        this.ctx.defineVariable(t, s);
        let a = Ge(this.ctx, n, o, !1),
          c = this.ctx.resolveSnippet(a).value;
        return { code: this._emitVarDecl("let", s.value, i, c), definesInNearestScope: !0 };
      }
      _statement(t) {
        var o, i;
        if (nu(t)) {
          let s = this.ctx.getById(uo(t));
          if ((s == null ? void 0 : s.value) instanceof la)
            return (this.ctx.resolveSnippet(s), { code: "", definesInNearestScope: !1 });
        }
        if (nu(t) || Rh(t)) throw new Vs(t);
        if (t[0] === J.return)
          return {
            code: this._return(t),
            endsWithControlFlow: "return",
            definesInNearestScope: !1,
          };
        if (t[0] === J.if) {
          let [s, a, c, u] = t,
            f = this._expressionWithTypeConversion(a, q),
            p = ce(f);
          if (typeof (p == null ? void 0 : p.value) == "boolean") {
            let g = p.value ? c : u;
            return g === void 0
              ? { code: "", definesInNearestScope: !1 }
              : (Array.isArray(g) || (g = co(g)),
                g[0] === J.block && g[1].length === 1 && g[1][0][0] === J.if
                  ? this._statement(g[1][0])
                  : g[0] === J.if
                    ? this._statement(g)
                    : this._blockStatement(co(g)));
          }
          let h = this._block(co(c), !1),
            y = u ? this._block(co(u), !1).code : void 0;
          return y
            ? {
                code: _`\
${this.ctx.pre}if (${f}) ${h.code || "{}"}
${this.ctx.pre}else ${y}`,
                definesInNearestScope: !1,
              }
            : { code: _`${this.ctx.pre}if (${f}) ${h.code || "{}"}`, definesInNearestScope: !1 };
        }
        if (t[0] === J.let) return this._letStatement(t);
        if (t[0] === J.const) return this._constStatement(t);
        if (t[0] === J.block) return this._blockStatement(t);
        if (t[0] === J.for) {
          let [s, a, c, u, f] = t,
            p = d(this, _t);
          T(this, _t, []);
          try {
            this.ctx.pushBlockScope();
            let [h, y, g] = this.ctx.withResetIndentLevel(() => [
                a !== null ? this._statement(a).code : void 0,
                c !== null ? this._expressionWithTypeConversion(c, q) : void 0,
                u !== null ? this._statement(u).code : void 0,
              ]),
              $ = h ? h.slice(0, -1) : "",
              S = g ? g.slice(0, -1) : "",
              v = this._block(co(f), !1).code;
            return {
              code: _`${this.ctx.pre}for (${$}; ${y}; ${S}) ${v || "{}"}`,
              definesInNearestScope: !1,
            };
          } finally {
            (T(this, _t, p), this.ctx.popBlockScope());
          }
        }
        if (t[0] === J.while) {
          let s = d(this, _t);
          T(this, _t, []);
          try {
            let [a, c, u] = t,
              f = this._expressionWithTypeConversion(c, q),
              p = this.ctx.resolveSnippet(f).value,
              h = this._block(co(u), !1).code;
            return { code: `${this.ctx.pre}while (${p}) ${h || "{}"}`, definesInNearestScope: !1 };
          } finally {
            T(this, _t, s);
          }
        }
        if (t[0] === J.forOf) {
          let [s, a, c, u] = t;
          if (a[0] !== J.const) throw new U("Only `for (const ... of ... )` loops are supported");
          this.tryMarkModified(c);
          let f = !1,
            p = d(this, _t);
          try {
            this.ctx.pushBlockScope();
            let h = this._expression(c),
              y = h.value instanceof fa,
              g = y ? h.value.snippet : h,
              $ = Oh(this.ctx, g, y),
              S = uo(a[1]),
              v = co(u);
            if (y) {
              let ye = ce($.end);
              if (!ye)
                throw new Error("Cannot unroll loop. Length of iterable is unknown at comptime.");
              let { value: oe } = g,
                ie = pa(oe)
                  ? oe.map((ze) => Ke(ze))
                  : oe instanceof dr
                    ? oe.elements
                    : Array.from({ length: ye.value }, (ze, Gt) => Ep(g, b(Gt, k, "constant", !1)));
              if (ie.length === 0) return { code: "", definesInNearestScope: !1 };
              let Ee = (ze) => !Nt(ze) && ce(ze) === void 0 && !Ct(ze.dataType);
              if (ie.some(Ee))
                throw new U(
                  `Cannot unroll '${se(c)}'. The elements of iterable are constructed in place but are not value types.`,
                );
              let De = "",
                rt,
                _e = !1;
              for (let ze = 0; ze < ie.length; ze++) {
                let Gt = ie[ze];
                T(this, _t, [...p, ze]);
                let Wt = this._blockStatement(v, { [S]: Gt });
                if (
                  (_e || (_e = Wt.definesInNearestScope),
                  (De += `${this.ctx.pre}// unrolled iteration ${d(this, _t)
                    .map((fn) => `#${fn}`)
                    .join(" / ")}
${Wt.code}
`),
                  Wt.endsWithControlFlow !== void 0)
                ) {
                  rt = Wt.endsWithControlFlow;
                  break;
                }
              }
              return {
                code: `${De}${this.ctx.pre}// ---`,
                endsWithControlFlow: rt,
                definesInNearestScope: _e,
              };
            }
            T(this, _t, []);
            let C = this.ctx.makeUniqueIdentifier("i", "block"),
              B = _`${this.ctx.pre}for (var ${C} = ${$.start}; ${C} ${$.comparison} ${$.end}; ${C} += ${$.step})`,
              M = "";
            if (pa(g.value))
              M = this._block(v, !1, { [S]: b(C, $.start.dataType, "runtime", !1) }).code;
            else {
              (this.ctx.indent(), (f = !0));
              let ye = this.ctx.makeUniqueIdentifier(S, "block"),
                oe = Ep(g, b(C, k, "runtime")),
                ie = Ah(oe),
                Ee = Uh(oe, g);
              ((M = `{
${_`${this.ctx.pre}${ie} ${ye} = ${Ge(this.ctx, oe, Ee, !1)};`}
${this._blockStatement(v, { [S]: b(ye, Ee, oe.origin, !1) }).code}
`),
                this.ctx.dedent(),
                (M += `${this.ctx.pre}}`),
                (f = !1));
            }
            return { code: _`${B} ${M.trim() || "{}"}`, definesInNearestScope: !1 };
          } finally {
            (f && this.ctx.dedent(), T(this, _t, p), this.ctx.popBlockScope());
          }
        }
        if (t[0] === J.switch) {
          let [s, a, c] = t,
            u = this._expression(a),
            f = c.map(([C, B]) => [C === null ? Jr : this._expression(C), B]),
            p = !1,
            h = ce(u),
            y = h && f.map(([C]) => ce(C));
          if (h && y != null && y.every((C) => C !== void 0)) {
            let C = y.findIndex((M) => M !== Jr && (M == null ? void 0 : M.value) === h.value);
            if ((C === -1 && (C = f.findIndex(([M]) => M === Jr)), C === -1))
              return { code: "", definesInNearestScope: !1 };
            let B = (o = f.slice(C).find(([, M]) => M.length !== 0)) == null ? void 0 : o[1];
            if (B === void 0) return { code: "", definesInNearestScope: !1 };
            (B !== ((i = f.at(-1)) == null ? void 0 : i[1]) && (p = !0),
              (u = b(0, k, "constant", !1)),
              (f = [[Jr, B]]));
          }
          u = Ge(this.ctx, u, [G, k]);
          let g = u.dataType;
          (ne(g !== Q),
            (f = f.map(([C, B]) => {
              if (C !== Jr && C.dataType === Q)
                throw new Error(`Failed to convert one of the switch tests to '${g.type}'`);
              return [C === Jr ? C : Ge(this.ctx, C, [g]), B];
            })));
          let $ = f.map(([C, B]) => {
              (this.ctx.pushBlockScope(), this.ctx.indent(), this.ctx.indent());
              try {
                let M = B.map((ye) => this._statement(ye));
                return [C, M];
              } finally {
                (this.ctx.dedent(), this.ctx.dedent(), this.ctx.popBlockScope());
              }
            }),
            S = [],
            v = [];
          for (let [C, [B, M]] of $.entries())
            (v.push(B), (M.length > 0 || C === f.length - 1) && (S.push([v, M]), (v = [])));
          return (
            f.forEach(([C], B) => {
              var M;
              if (!Jl(C)) {
                let ye = (M = c[B]) == null ? void 0 : M[0];
                throw (
                  ne(ye, "Expected node to be not nullish."),
                  new Error(`All of switch tests must be constant.
Test '${se(ye)}' is not constant, making the following switch statement invalid.
This error may be caused by an implicit conversion.
${se(t)}`)
                );
              }
            }),
            $.slice(0, p ? void 0 : -1).forEach(([C, B]) => {
              let M = B.at(-1);
              if (M && !M.endsWithControlFlow)
                throw new Error(`Switch statement cannot have non-trivial fallthrough.
The following switch statement is invalid:
${se(t)}`);
            }),
            { code: this._emitSwitchStatement(u, S), definesInNearestScope: !1 }
          );
        }
        if (t[0] === J.assignmentExpr) {
          let s = Gs(this._binaryOrAssignmentExpression(t), t),
            a = this.ctx.resolveSnippet(s).value;
          return { code: `${this.ctx.pre}${a};`, definesInNearestScope: !1 };
        }
        if (t[0] === J.postUpdate) {
          let [s, a, c] = t,
            u = this._expression(c),
            f = this.ctx.resolveSnippet(u).value;
          return (
            this.validateSnippetMutation(u, t),
            this.tryMarkModified(c),
            { code: `${this.ctx.pre}${f}${a};`, definesInNearestScope: !1 }
          );
        }
        if (t[0] === J.continue) {
          if (d(this, _t).length > 0) throw new U("Cannot unroll loop containing `continue`");
          return {
            code: `${this.ctx.pre}continue;`,
            endsWithControlFlow: "continue",
            definesInNearestScope: !1,
          };
        }
        if (t[0] === J.break) {
          if (d(this, _t).length > 0) throw new U("Cannot unroll loop containing `break`");
          return {
            code: `${this.ctx.pre}break;`,
            endsWithControlFlow: "break",
            definesInNearestScope: !1,
          };
        }
        if (
          t[0] === J.numericLiteral ||
          t[0] === J.binaryExpr ||
          t[0] === J.unaryExpr ||
          t[0] === J.logicalExpr ||
          t[0] === J.arrayExpr ||
          t[0] === J.objectExpr ||
          t[0] === J.nullLiteral
        )
          throw new Vs(t);
        let r = this._expression(t),
          n = r.value !== void 0 && r.value !== null ? this.ctx.resolveSnippet(r).value : "";
        return { code: n ? `${this.ctx.pre}${n};` : "", definesInNearestScope: !1 };
      }
      _resolveObjectPropertyKey(t) {
        if (!t[2]) return t[0];
        let n = ce(this._expression(t[0]));
        if (!n) throw new U(`Computed object property key '${qo(t)}' must be known at comptime.`);
        if (typeof n.value != "string")
          throw new U("Object property keys must be strings in TypeGPU functions.");
        return n.value;
      }
      tryMarkModified(t) {
        if (!t) return;
        let r = y$(t);
        if (r !== void 0) {
          let n = this.ctx.getById(r),
            o = this.ctx.topFunctionScope;
          n && o && o.placeholderForVariable.has(n) && o.modifiedVariables.add(n);
        }
      }
      validateSnippetMutation(t, r) {
        if (t.value instanceof Hr) {
          if (t.value.base.value instanceof Hr)
            throw new Error(
              `'${se(r)}' is invalid. Nested swizzle mutation is disallowed for JS consistency.`,
            );
          Fh(t.value.base.origin, r, ce(t.value.base) !== void 0);
        } else Fh(t.origin, r, ce(t) !== void 0);
      }
    };
  ((fo = new WeakMap()), (_t = new WeakMap()), (kp.prototype.languageKey = "wgsl"));
  var ou = kp,
    d$ = {
      constant: "the left side is a constant",
      "constant-immutable-def": "the left side is a constant",
      "runtime-immutable-def": "the left side is immutable",
      uniform: "uniform buffers cannot be mutated",
      readonly: "readonly buffers cannot be mutated",
      immediate: "immediate variables cannot be mutated",
      argument: "non-pointer arguments cannot be mutated",
      handle: "textures and samplers cannot be mutated",
    };
  function Fh(e, t, r) {
    var o;
    if (Yl(e)) return;
    let n = r
      ? "the left side is immutable during shader execution. Try using tgpu.privateVar or buffers"
      : (o = d$[e]) != null
        ? o
        : "the left side is not a reference to an existing value";
    throw new U(`'${se(t)}' is invalid, because ${n}.`);
  }
  function h$(e) {
    throw new Error(`'${ft(e)}' was not handled by the WGSL generator.`);
  }
  function g$(e) {
    return /^0x[0-9a-f]+$/i.test(e)
      ? Number.parseInt(e)
      : /^0b[01]+$/i.test(e)
        ? Number.parseInt(e.slice(2), 2)
        : Number.parseFloat(e);
  }
  function co(e) {
    return typeof e != "object" || e[0] !== J.block ? [J.block, [e]] : e;
  }
  function y$(e) {
    let t = e;
    for (; Array.isArray(t) && (t[0] === J.memberAccess || t[0] === J.indexAccess);) t = t[1];
    if (nu(t)) return uo(t);
  }
  function nu(e) {
    return typeof e == "string" || (Array.isArray(e) && e[0] === J.identifier);
  }
  function uo(e) {
    return typeof e == "string" ? e : e[1];
  }
  function Rh(e) {
    return typeof e == "boolean" || (Array.isArray(e) && e[0] === J.booleanLiteral);
  }
  function x$(e) {
    return typeof e == "boolean" ? e : e[1];
  }
  var ma = class e {
    constructor() {
      m(this, "size", 0);
      m(this, "isUnbounded", !1);
    }
    get unbounded() {
      return ((this.size = Number.NaN), (this.isUnbounded = !0), this);
    }
    add(t) {
      return ((this.size += t), this);
    }
    fork() {
      let t = new e();
      return ((t.size = this.size), (t.isUnbounded = this.isUnbounded), t);
    }
  };
  function w$() {
    let e = new Uint8Array(4),
      t = new Uint32Array(e.buffer);
    return ((t[0] = 1), e[0] === 0);
  }
  function po() {
    return w$() ? "big" : "little";
  }
  function Pi(e) {
    let t = 0,
      r = e;
    return (
      r && "buffer" in r && "byteOffset" in r && ((t += r.byteOffset), (r = r.buffer)),
      { buffer: r, byteOffset: t, byteLength: e.byteLength }
    );
  }
  var Ai = class {
    constructor(t, r) {
      m(this, "dataView");
      m(this, "littleEndian");
      m(this, "needsByteSwap");
      m(this, "byteOffset", 0);
      m(this, "endianness");
      let { byteOffset: n = 0, endianness: o = "system" } = r != null ? r : {};
      this.byteOffset = n;
      let i = po();
      ((this.endianness = o === "system" ? i : o),
        (this.littleEndian = this.endianness === "little"),
        (this.needsByteSwap = this.endianness !== i));
      let s = Pi(t);
      ((this.byteOffset += s.byteOffset), (this.dataView = new DataView(s.buffer)));
    }
    get currentByteOffset() {
      return this.byteOffset;
    }
    seekTo(t) {
      this.byteOffset = t;
    }
    skipBytes(t) {
      this.byteOffset += t;
    }
  };
  var lo = class extends Ai {
    constructor() {
      super(...arguments);
      m(this, "_cachedTextDecoder");
    }
    get _textDecoder() {
      return (
        this._cachedTextDecoder ||
          (this._cachedTextDecoder = new TextDecoder(void 0, { fatal: !0 })),
        this._cachedTextDecoder
      );
    }
    readBool() {
      return this.dataView.getUint8(this.byteOffset++) !== 0;
    }
    readByte() {
      return this.dataView.getUint8(this.byteOffset++);
    }
    readInt8() {
      return this.dataView.getInt8(this.byteOffset++);
    }
    readUint8() {
      return this.dataView.getUint8(this.byteOffset++);
    }
    readInt16() {
      let r = this.dataView.getInt16(this.byteOffset, this.littleEndian);
      return ((this.byteOffset += 2), r);
    }
    readUint16() {
      let r = this.dataView.getUint16(this.byteOffset, this.littleEndian);
      return ((this.byteOffset += 2), r);
    }
    readInt32() {
      let r = this.dataView.getInt32(this.byteOffset, this.littleEndian);
      return ((this.byteOffset += 4), r);
    }
    readUint32() {
      let r = this.dataView.getUint32(this.byteOffset, this.littleEndian);
      return ((this.byteOffset += 4), r);
    }
    readFloat16() {
      let r = this.dataView.getFloat16(this.byteOffset, this.littleEndian);
      return ((this.byteOffset += 2), r);
    }
    readFloat32() {
      let r = this.dataView.getFloat32(this.byteOffset, this.littleEndian);
      return ((this.byteOffset += 4), r);
    }
    readString() {
      let r = 0;
      for (
        ;
        this.byteOffset + r < this.dataView.byteLength &&
        this.dataView.getUint8(this.byteOffset + r++) !== 0;
      );
      let n = this._textDecoder.decode(
        new Uint8Array(this.dataView.buffer, this.byteOffset, r - 1),
      );
      return ((this.byteOffset += r), n);
    }
    readSlice(r, n, o) {
      let i = Pi(r),
        s = new Uint8Array(i.buffer, i.byteOffset + n),
        a = r.BYTES_PER_ELEMENT;
      if (this.needsByteSwap && a > 1)
        for (let c = 0; c < o; c += a)
          for (let u = a - 1; u >= 0; u--) s[c + u] = this.dataView.getUint8(this.byteOffset++);
      else
        (s.set(new Uint8Array(this.dataView.buffer, this.byteOffset, o)), (this.byteOffset += o));
    }
  };
  var en = class extends Ai {
    constructor() {
      super(...arguments);
      m(this, "_cachedTextEncoder");
    }
    get _textEncoder() {
      return (
        this._cachedTextEncoder || (this._cachedTextEncoder = new TextEncoder()),
        this._cachedTextEncoder
      );
    }
    writeBool(r) {
      this.dataView.setUint8(this.byteOffset++, r ? 1 : 0);
    }
    writeByte(r) {
      this.dataView.setUint8(this.byteOffset++, r);
    }
    writeInt8(r) {
      this.dataView.setInt8(this.byteOffset++, r);
    }
    writeUint8(r) {
      this.dataView.setUint8(this.byteOffset++, r);
    }
    writeInt16(r) {
      (this.dataView.setInt16(this.byteOffset, r, this.littleEndian), (this.byteOffset += 2));
    }
    writeUint16(r) {
      (this.dataView.setUint16(this.byteOffset, r, this.littleEndian), (this.byteOffset += 2));
    }
    writeInt32(r) {
      (this.dataView.setInt32(this.byteOffset, r, this.littleEndian), (this.byteOffset += 4));
    }
    writeUint32(r) {
      (this.dataView.setUint32(this.byteOffset, r, this.littleEndian), (this.byteOffset += 4));
    }
    writeFloat16(r) {
      (this.dataView.setFloat16(this.byteOffset, r, this.littleEndian), (this.byteOffset += 2));
    }
    writeFloat32(r) {
      (this.dataView.setFloat32(this.byteOffset, r, this.littleEndian), (this.byteOffset += 4));
    }
    writeString(r) {
      let n = this._textEncoder.encodeInto(
        r,
        new Uint8Array(this.dataView.buffer, this.byteOffset),
      );
      ((this.byteOffset += n.written), this.dataView.setUint8(this.byteOffset++, 0));
    }
    writeSlice(r) {
      let n = Pi(r),
        o = new Uint8Array(n.buffer, n.byteOffset, n.byteLength),
        i = r.BYTES_PER_ELEMENT;
      if (this.needsByteSwap && i > 1)
        for (let s = 0; s < o.length; s += i)
          for (let a = i - 1; a >= 0; a--) this.dataView.setUint8(this.byteOffset++, o[s + a]);
      else
        (new Uint8Array(this.dataView.buffer, this.byteOffset).set(o),
          (this.byteOffset += o.length));
    }
  };
  function $$(e, t) {
    let r = "size" in e ? e.size : e.currentByteOffset,
      n = t - 1,
      o = r & n;
    "skipBytes" in e ? e.skipBytes((t - o) & n) : e.add((t - o) & n);
  }
  var Vh = $$;
  var Gh = new WeakMap();
  function Zt(e) {
    let t = Gh.get(e);
    if (t) return t;
    let r = new ma(),
      n = {},
      o;
    for (let i in e.propTypes) {
      let s = e.propTypes[i];
      if (s === void 0) throw new Error(`Property ${i} is undefined in struct`);
      let a = r.size;
      (Vh(r, Fe(e) ? bn(s) : xt(s)), o && (o.padding = r.size - a));
      let c = V(s);
      ((n[i] = { offset: r.size, size: c }), (o = n[i]), r.add(c));
    }
    return (o && (o.padding = V(e) - r.size), Gh.set(e, n), n);
  }
  function Ui(e) {
    return pi(e, "isContiguous");
  }
  function Wh(e) {
    return Ui(e);
  }
  function mo(e) {
    return pi(e, "longestContiguousPrefix");
  }
  function Dh(e) {
    return mo(e);
  }
  var Jt = Symbol("indirectOffset"),
    tn = Symbol("indirectContiguous");
  function iu(e, t) {
    return Number.isNaN(e) ? t : Math.min(e, t);
  }
  function S$(e) {
    return typeof e == "object" && e !== null && Jt in e && tn in e;
  }
  function cr(e, t) {
    return { [Jt]: e, [tn]: t };
  }
  function Oi(e, t) {
    if (t === Jt) return e[Jt];
    if (t === tn) return e[tn];
  }
  function Cp(e, t, r) {
    let n = ke(e);
    return X(n)
      ? qh(n, cr(t, r))
      : qe(n)
        ? I$(n, cr(t, r))
        : Y(n) || Fe(n)
          ? _$(n, cr(t, r))
          : re(n) || pt(n)
            ? E$(n, cr(t, r))
            : js(n)
              ? T$(n, cr(t, r))
              : cr(t, r);
  }
  function v$(e, t = 0) {
    return Cp(e, t, V(ke(e)));
  }
  var jh = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3, 0: 0, 1: 1, 2: 2, 3: 3 };
  function qh(e, t) {
    let r = t[Jt],
      n = e.componentCount,
      o = V(e.primitive);
    return new Proxy(t, {
      get(i, s) {
        var p;
        let a = Oi(i, s);
        if (a !== void 0) return a;
        if (typeof s != "string") return;
        let c = (p = jh[s]) != null ? p : -1;
        if (c < 0 || c >= n) return;
        let u = c * o,
          f = Math.max(0, i[tn] - u);
        return cr(r + u, f);
      },
    });
  }
  function T$(e, t) {
    return new Proxy(t, {
      get(r, n) {
        let o = Oi(r, n);
        if (o !== void 0) return o;
        if (typeof n == "string" && jh[n] !== void 0)
          throw new Error(
            `memoryLayoutOf: accessing components of packed vertex format '${e.type}' is not supported.`,
          );
      },
    });
  }
  function I$(e, t) {
    let [r, n] = e.type === "mat2x2f" ? [2, L] : e.type === "mat3x3f" ? [3, Z] : [4, O],
      o = 4,
      i = r * o,
      s = r === 2 ? 8 : 16,
      a = r === 3,
      c = t[tn],
      u = a ? cr(t[Jt], iu(c, i)) : t,
      f = new Proxy(u, {
        get(p, h) {
          let y = Oi(p, h);
          if (y !== void 0) return y;
          if (typeof h != "string") return;
          if (h === "length") return r;
          let g = Number(h);
          if (!Number.isInteger(g) || g < 0 || g >= r) return;
          let $ = g * s,
            S = a ? i : Math.max(0, c - $);
          return qh(n, cr(t[Jt] + $, S));
        },
      });
    return new Proxy(u, {
      get(p, h) {
        let y = Oi(p, h);
        if (y !== void 0) return y;
        if (typeof h != "string") return;
        if (h === "columns") return f;
        let g = Number(h);
        if (!Number.isInteger(g) || g < 0 || g * o >= r * s) return;
        let $ = o * g;
        if ($ % s === i) return;
        let S = Math.max(0, c - $),
          C = Math.floor($ / s) * s + i - $;
        return cr(p[Jt] + $, a ? C : S);
      },
    });
  }
  function E$(e, t) {
    let r = e.elementType,
      n = V(ke(r)),
      o = at(e),
      i = o > n,
      s = mo(r),
      a = t[tn],
      c = Ui(e) ? t : cr(t[Jt], iu(a, mo(e)));
    return new Proxy(c, {
      get(u, f) {
        let p = Oi(u, f);
        if (p !== void 0) return p;
        if (typeof f != "string") return;
        if (f === "length") return e.elementCount;
        let h = Number(f);
        if (!Number.isInteger(h) || h < 0 || h >= e.elementCount) return;
        let y = h * o,
          g = Math.max(0, a - y),
          $;
        return (
          i ? ($ = iu(g, n)) : !Ui(r) && h < e.elementCount - 1 ? ($ = n + s) : ($ = g),
          Cp(r, u[Jt] + y, $)
        );
      },
    });
  }
  function _$(e, t) {
    var p;
    let r = Zt(e),
      n = e.propTypes,
      o = Object.entries(n),
      i = V(e),
      s = t[tn],
      a = Ui(e) ? t : cr(t[Jt], iu(s, mo(e))),
      c = new Map(),
      u = 0,
      f = !1;
    for (let h = o.length - 1; h >= 0; h--) {
      let [y, g] = o[h],
        $ = r[y],
        S = V(ke(g)),
        v = ((p = $.padding) != null ? p : 0) === 0 && V(g) === S,
        C = 0,
        B = !1;
      if (v)
        if (h === o.length - 1) B = !0;
        else {
          let [, M] = o[h + 1];
          Ui(M) ? ((C = V(M) + u), (B = f)) : (C = mo(M));
        }
      (c.set(y, { offset: $.offset, localRemaining: S + C, runReachesEnd: B }), (u = C), (f = B));
    }
    return new Proxy(a, {
      get(h, y) {
        let g = Oi(h, y);
        if (g !== void 0) return g;
        if (typeof y != "string") return;
        let $ = c.get(y),
          S = n[y];
        if (!$ || !S) return;
        let v = $.runReachesEnd ? $.localRemaining + Math.max(0, s - i) : $.localRemaining;
        return Cp(S, h[Jt] + $.offset, v);
      },
    });
  }
  function Cn(e, t) {
    if (!t) return { offset: 0, contiguous: mo(e) };
    let r = v$(e),
      n = t(r);
    if (S$(n)) return { offset: n[Jt], contiguous: n[tn] };
    throw new Error(
      "memoryLayoutOf: accessor did not return a schema element. Make sure the accessor navigates to a field or element of the schema (e.g. `(s) => s.position.x`).",
    );
  }
  var su = 12,
    au = 16,
    cu = 20;
  function uu(e, t, r) {
    return e.flatMap((n, o) => {
      let i = t && o === t[0] ? t[1] : r == null ? void 0 : r.get(n);
      return i ? [[n, i]] : [];
    });
  }
  function Hh(e, t) {
    return e.flatMap((r) => {
      let n = t == null ? void 0 : t.get(r);
      return n ? [[r, n]] : [];
    });
  }
  var k$ = {
    dispatchWorkgroupsIndirect: "3 x u32",
    drawIndirect: "4 x u32",
    drawIndexedIndirect: "3 x u32, i32, u32",
  };
  function Kh(e, t, r, n) {
    if (t + r > e)
      throw new Error(
        `Buffer too small for ${n}. Required: ${r} bytes at offset ${t}, but buffer is only ${e} bytes.`,
      );
    if (t % 4 !== 0) throw new Error(`Indirect buffer offset must be a multiple of 4. Got: ${t}`);
  }
  function Or(e, t, r, n) {
    var a;
    if (Pt(e)) {
      let c = typeof t == "number" ? t : (a = t == null ? void 0 : t.offset) != null ? a : 0;
      return (Kh(e.size, c, r, n), c);
    }
    let o = t ? (typeof t == "number" ? { offset: t, contiguous: r } : t) : Cn(e.dataType),
      { offset: i, contiguous: s } = o;
    return (Kh(V(e.dataType), i, r, n), !1, i);
  }
  var C$ = "auto",
    fu;
  function P$() {
    if (fu === void 0)
      try {
        (new Function("return true"), (fu = !0));
      } catch {
        fu = !1;
      }
    return fu;
  }
  var Yh = new WeakMap(),
    Qh = !1,
    pu = {
      u32: "u32",
      vec2u: "u32",
      vec3u: "u32",
      vec4u: "u32",
      u16: "u16",
      i32: "i32",
      vec2i: "i32",
      vec3i: "i32",
      vec4i: "i32",
      f32: "f32",
      vec2f: "f32",
      vec3f: "f32",
      vec4f: "f32",
      f16: "f16",
      vec2h: "f16",
      vec3h: "f16",
      vec4h: "f16",
      mat2x2f: "f32",
      mat3x3f: "f32",
      mat4x4f: "f32",
    },
    A$ = {
      uint8: "u8",
      uint8x2: "u8",
      uint8x4: "u8",
      sint8: "i8",
      sint8x2: "i8",
      sint8x4: "i8",
      unorm8: "u8",
      unorm8x2: "u8",
      unorm8x4: "u8",
      snorm8: "i8",
      snorm8x2: "i8",
      snorm8x4: "i8",
      uint16: "u16",
      uint16x2: "u16",
      uint16x4: "u16",
      sint16: "i16",
      sint16x2: "i16",
      sint16x4: "i16",
      unorm16: "u16",
      unorm16x2: "u16",
      unorm16x4: "u16",
      snorm16: "i16",
      snorm16x2: "i16",
      snorm16x4: "i16",
      float16: "f16",
      float16x2: "f16",
      float16x4: "f16",
      float32: "f32",
      float32x2: "f32",
      float32x3: "f32",
      float32x4: "f32",
      uint32: "u32",
      uint32x2: "u32",
      uint32x3: "u32",
      uint32x4: "u32",
      sint32: "i32",
      sint32x2: "i32",
      sint32x3: "i32",
      sint32x4: "i32",
    },
    lu = {
      u32: "setUint32",
      i32: "setInt32",
      f32: "setFloat32",
      u16: "setUint16",
      i16: "setInt16",
      f16: "setFloat16",
      u8: "setUint8",
      i8: "setInt8",
    },
    U$ = {
      unorm8: (e) => `Math.round(${e} * 255)`,
      unorm8x2: (e) => `Math.round(${e} * 255)`,
      unorm8x4: (e) => `Math.round(${e} * 255)`,
      snorm8: (e) => `Math.round(${e} * 127)`,
      snorm8x2: (e) => `Math.round(${e} * 127)`,
      snorm8x4: (e) => `Math.round(${e} * 127)`,
      unorm16: (e) => `Math.round(${e} * 65535)`,
      unorm16x2: (e) => `Math.round(${e} * 65535)`,
      unorm16x4: (e) => `Math.round(${e} * 65535)`,
      snorm16: (e) => `Math.round(${e} * 32767)`,
      snorm16x2: (e) => `Math.round(${e} * 32767)`,
      snorm16x4: (e) => `Math.round(${e} * 32767)`,
    },
    Xh = {
      "unorm10-10-10-2": {
        writeFunction: "setUint32",
        generator: (
          e,
          t,
        ) => `output.setUint32(${e}, ((Math.round(${t}.x*1023)&0x3FF)<<22)|((Math.round(${t}.y*1023)&0x3FF)<<12)|((Math.round(${t}.z*1023)&0x3FF)<<2)|(Math.round(${t}.w*3)&3), littleEndian);
`,
      },
      "unorm8x4-bgra": {
        writeFunction: "setUint8",
        generator: (e, t) =>
          ["z", "y", "x", "w"]
            .map(
              (n, o) => `output.setUint8((${e} + ${o}), Math.round(${t}.${n} * 255), littleEndian);
`,
            )
            .join(""),
      },
    };
  function Zh(e, t, r, n = 0, o = !1) {
    let i = (c, u, f) =>
        o
          ? `if (${u} < endOffset) { output.${c}(${u}, ${f}, littleEndian); }
`
          : `output.${c}(${u}, ${f}, littleEndian);
`,
      s = (c, u) =>
        o
          ? `if (${c} < endOffset) {
${u}}
`
          : u;
    function a(c, u, f, p) {
      let h = ["i", "j", "k"][p] || `i${p}`;
      if (br(c) || Ae(c) || ot(c)) return a(c.inner, u, f, p);
      if (Y(c) || Fe(c))
        return Object.entries(Zt(c))
          .map(([g, $]) => {
            let S = c.propTypes[g];
            return S ? a(S, `(${u} + ${$.offset})`, `${f}.${g}`, p) : "";
          })
          .join("");
      if (re(c) || pt(c)) {
        if (c.elementCount === 0) throw new Error("Cannot write using a runtime-sized schema.");
        let g = at(c),
          $ = c.elementCount * g,
          S = o
            ? `Math.min(${f}.byteLength, Math.max(0, endOffset - (${u})))`
            : `Math.min(${f}.byteLength, ${$})`,
          v = `if (ArrayBuffer.isView(${f})) {
`;
        return (
          (v += `  new Uint8Array(output.buffer).set(new Uint8Array(${f}.buffer, ${f}.byteOffset, ${S}), output.byteOffset + (${u}));
`),
          (v += `} else {
`),
          (v += `for (let ${h} = 0; ${h} < ${c.elementCount}; ${h}++) {
`),
          o &&
            (v += `if ((${u} + ${h} * ${g}) >= endOffset) return;
`),
          (v += a(c.elementType, `(${u} + ${h} * ${g})`, `${f}[${h}]`, p + 1)),
          (v += `}
`),
          (v += `}
`),
          v
        );
      }
      if (X(c)) {
        if (pn(c)) throw new Error("Compiled writers do not support boolean vectors");
        let g = pu[c.type],
          $ = V(c.primitive),
          S = lu[g];
        return Array.from({ length: c.componentCount }, (v, C) =>
          i(S, `(${u} + ${C * $})`, `${f}[${C}]`),
        ).join("");
      }
      if (qe(c)) {
        let g = pu[c.type],
          $ = lu[g],
          S = Es(c) ? 2 : _s(c) ? 3 : 4,
          v = ["x", "y", "z", "w"],
          C = Ot(S, 2);
        return Array.from({ length: S * C }, (B, M) => {
          let ye = Math.floor(M / C),
            oe = M % C,
            ie = `(${u} + ${M * 4})`;
          if (oe >= S) return i($, ie, "0");
          let Ee = ye * S + oe;
          return i(
            $,
            ie,
            `ArrayBuffer.isView(${f}) ? ${f}[${M}] : Array.isArray(${f}) ? ${f}[${Ee}] : ${f}.columns[${ye}].${v[oe]}`,
          );
        }).join("");
      }
      if (js(c)) {
        let g = c.type;
        if (g in Xh) {
          let oe = Xh[g];
          return s(`(${u})`, oe.generator(u, f));
        }
        let $ = A$[g],
          S = lu[$],
          v = Yt[g],
          C = X(v) ? v.componentCount : 1,
          B = $ === "u8" || $ === "i8" ? 1 : $ === "u16" || $ === "i16" || $ === "f16" ? 2 : 4,
          M = ["x", "y", "z", "w"],
          ye = U$[g];
        return Array.from({ length: C }, (oe, ie) => {
          let Ee = C === 1 ? f : `${f}.${M[ie]}`,
            De = ye ? ye(Ee) : Ee;
          return i(S, `(${u} + ${ie * B})`, De);
        }).join("");
      }
      if (!Object.hasOwn(pu, c.type))
        throw new Error(`Primitive ${c.type} is unsupported by compiled writer`);
      let y = pu[c.type];
      return i(lu[y], u, f);
    }
    return a(e, t, r, n);
  }
  function Mi(e) {
    if (C$ === "disabled") return;
    if (!P$()) {
      !1;
      return;
    }
    let t = Yh.get(e);
    if (t) return t;
    try {
      let r = Zh(e, "offset", "value", 0, !1),
        o = `if (offset > 0 || endOffset < output.byteLength) {
${Zh(e, "offset", "value", 0, !0)}} else {
${r}}
`,
        i = new Function(
          "output",
          "offset",
          "value",
          "littleEndian=true",
          "endOffset=output.byteLength",
          o,
        );
      return (Yh.set(e, i), i);
    } catch (r) {
      !1;
    }
  }
  function Je(e, t) {
    e.writeUint16(Ho(t));
  }
  function et(e) {
    return Ds(e.readUint16());
  }
  function Jh(e, t, r) {
    let n = e.currentByteOffset;
    for (let [o, { offset: i }] of Object.entries(Zt(t))) {
      let s = t.propTypes[o];
      (e.seekTo(n + i), da(e, s, r[o]));
    }
    e.seekTo(n + V(t));
  }
  function eg(e, t, r) {
    if (t.elementCount === 0) throw new Error("Cannot write using a runtime-sized schema.");
    let n = e.currentByteOffset,
      o = at(t);
    for (let i = 0; i < Math.min(t.elementCount, r.length); i++)
      (e.seekTo(n + i * o), da(e, t.elementType, r[i]));
    e.seekTo(n + V(t));
  }
  function tg(e, t) {
    let r = e.currentByteOffset,
      n = {};
    for (let [o, { offset: i }] of Object.entries(Zt(t)))
      (e.seekTo(r + i), (n[o] = zi(e, t.propTypes[o])));
    return (e.seekTo(r + V(t)), n);
  }
  function rg(e, t) {
    if (t.elementCount === 0) throw new Error("Cannot read using a runtime-sized schema.");
    let r = e.currentByteOffset,
      n = at(t),
      o = [];
    for (let i = 0; i < t.elementCount; i++) {
      e.seekTo(r + i * n);
      let s = zi(e, t.elementType);
      o.push(s);
    }
    return (e.seekTo(r + V(t)), o);
  }
  var Pn = {
    bool() {
      throw new Error("Booleans are not host-shareable");
    },
    f32(e, t, r) {
      e.writeFloat32(r);
    },
    f16(e, t, r) {
      Je(e, r);
    },
    i32(e, t, r) {
      e.writeInt32(r);
    },
    u32(e, t, r) {
      e.writeUint32(r);
    },
    u16(e, t, r) {
      e.writeUint16(r);
    },
    vec2f(e, t, r) {
      (e.writeFloat32(r[0]), e.writeFloat32(r[1]));
    },
    vec2h(e, t, r) {
      (Je(e, r[0]), Je(e, r[1]));
    },
    vec2i(e, t, r) {
      (e.writeInt32(r[0]), e.writeInt32(r[1]));
    },
    vec2u(e, t, r) {
      (e.writeUint32(r[0]), e.writeUint32(r[1]));
    },
    "vec2<bool>"() {
      throw new Error("Booleans are not host-shareable");
    },
    vec3f(e, t, r) {
      (e.writeFloat32(r[0]), e.writeFloat32(r[1]), e.writeFloat32(r[2]));
    },
    vec3h(e, t, r) {
      (Je(e, r[0]), Je(e, r[1]), Je(e, r[2]));
    },
    vec3i(e, t, r) {
      (e.writeInt32(r[0]), e.writeInt32(r[1]), e.writeInt32(r[2]));
    },
    vec3u(e, t, r) {
      (e.writeUint32(r[0]), e.writeUint32(r[1]), e.writeUint32(r[2]));
    },
    "vec3<bool>"() {
      throw new Error("Booleans are not host-shareable");
    },
    vec4f(e, t, r) {
      (e.writeFloat32(r[0]), e.writeFloat32(r[1]), e.writeFloat32(r[2]), e.writeFloat32(r[3]));
    },
    vec4h(e, t, r) {
      (Je(e, r[0]), Je(e, r[1]), Je(e, r[2]), Je(e, r[3]));
    },
    vec4i(e, t, r) {
      (e.writeInt32(r[0]), e.writeInt32(r[1]), e.writeInt32(r[2]), e.writeInt32(r[3]));
    },
    vec4u(e, t, r) {
      (e.writeUint32(r[0]), e.writeUint32(r[1]), e.writeUint32(r[2]), e.writeUint32(r[3]));
    },
    "vec4<bool>"() {
      throw new Error("Booleans are not host-shareable");
    },
    mat2x2f(e, t, r) {
      for (let n = 0; n < r.length; ++n) e.writeFloat32(r[n]);
    },
    mat3x3f(e, t, r) {
      if (r instanceof Float32Array || ut(r))
        for (let n = 0; n < r.length; ++n) e.writeFloat32(r[n]);
      else
        for (let n = 0; n < 3; ++n) {
          for (let o = 0; o < 3; ++o) e.writeFloat32(r[3 * n + o]);
          e.writeFloat32(0);
        }
    },
    mat4x4f(e, t, r) {
      for (let n = 0; n < r.length; ++n) e.writeFloat32(r[n]);
    },
    struct: Jh,
    array: eg,
    ptr() {
      throw new Error("Pointers are not host-shareable");
    },
    atomic(e, t, r) {
      var n;
      (n = Pn[t.inner.type]) == null || n.call(Pn, e, t, r);
    },
    decorated(e, t, r) {
      var o, i;
      let n = e.currentByteOffset;
      ((i = Pn[(o = t.inner) == null ? void 0 : o.type]) == null || i.call(Pn, e, t.inner, r),
        e.seekTo(n + V(t)));
    },
    uint8(e, t, r) {
      e.writeUint8(r);
    },
    uint8x2(e, t, r) {
      (e.writeUint8(r.x), e.writeUint8(r.y));
    },
    uint8x4(e, t, r) {
      (e.writeUint8(r.x), e.writeUint8(r.y), e.writeUint8(r.z), e.writeUint8(r.w));
    },
    sint8(e, t, r) {
      e.writeInt8(r);
    },
    sint8x2(e, t, r) {
      (e.writeInt8(r.x), e.writeInt8(r.y));
    },
    sint8x4(e, t, r) {
      (e.writeInt8(r.x), e.writeInt8(r.y), e.writeInt8(r.z), e.writeInt8(r.w));
    },
    unorm8(e, t, r) {
      e.writeUint8(Math.round(r * 255));
    },
    unorm8x2(e, t, r) {
      (e.writeUint8(Math.round(r.x * 255)), e.writeUint8(Math.round(r.y * 255)));
    },
    unorm8x4(e, t, r) {
      (e.writeUint8(Math.round(r.x * 255)),
        e.writeUint8(Math.round(r.y * 255)),
        e.writeUint8(Math.round(r.z * 255)),
        e.writeUint8(Math.round(r.w * 255)));
    },
    snorm8(e, t, r) {
      e.writeInt8(Math.round(r * 127));
    },
    snorm8x2(e, t, r) {
      (e.writeInt8(Math.round(r.x * 127)), e.writeInt8(Math.round(r.y * 127)));
    },
    snorm8x4(e, t, r) {
      (e.writeInt8(Math.round(r.x * 127)),
        e.writeInt8(Math.round(r.y * 127)),
        e.writeInt8(Math.round(r.z * 127)),
        e.writeInt8(Math.round(r.w * 127)));
    },
    uint16(e, t, r) {
      e.writeUint16(r);
    },
    uint16x2(e, t, r) {
      (e.writeUint16(r.x), e.writeUint16(r.y));
    },
    uint16x4(e, t, r) {
      (e.writeUint16(r.x), e.writeUint16(r.y), e.writeUint16(r.z), e.writeUint16(r.w));
    },
    sint16(e, t, r) {
      e.writeInt16(r);
    },
    sint16x2(e, t, r) {
      (e.writeInt16(r.x), e.writeInt16(r.y));
    },
    sint16x4(e, t, r) {
      (e.writeInt16(r.x), e.writeInt16(r.y), e.writeInt16(r.z), e.writeInt16(r.w));
    },
    unorm16(e, t, r) {
      e.writeUint16(Math.round(r * 65535));
    },
    unorm16x2(e, t, r) {
      (e.writeUint16(Math.round(r.x * 65535)), e.writeUint16(Math.round(r.y * 65535)));
    },
    unorm16x4(e, t, r) {
      (e.writeUint16(Math.round(r.x * 65535)),
        e.writeUint16(Math.round(r.y * 65535)),
        e.writeUint16(Math.round(r.z * 65535)),
        e.writeUint16(Math.round(r.w * 65535)));
    },
    snorm16(e, t, r) {
      e.writeInt16(Math.round(r * 32767));
    },
    snorm16x2(e, t, r) {
      (e.writeInt16(Math.round(r.x * 32767)), e.writeInt16(Math.round(r.y * 32767)));
    },
    snorm16x4(e, t, r) {
      (e.writeInt16(Math.round(r.x * 32767)),
        e.writeInt16(Math.round(r.y * 32767)),
        e.writeInt16(Math.round(r.z * 32767)),
        e.writeInt16(Math.round(r.w * 32767)));
    },
    float16(e, t, r) {
      Je(e, r);
    },
    float16x2(e, t, r) {
      (Je(e, r.x), Je(e, r.y));
    },
    float16x4(e, t, r) {
      (Je(e, r.x), Je(e, r.y), Je(e, r.z), Je(e, r.w));
    },
    float32(e, t, r) {
      e.writeFloat32(r);
    },
    float32x2(e, t, r) {
      (e.writeFloat32(r.x), e.writeFloat32(r.y));
    },
    float32x3(e, t, r) {
      (e.writeFloat32(r.x), e.writeFloat32(r.y), e.writeFloat32(r.z));
    },
    float32x4(e, t, r) {
      (e.writeFloat32(r.x), e.writeFloat32(r.y), e.writeFloat32(r.z), e.writeFloat32(r.w));
    },
    uint32(e, t, r) {
      e.writeUint32(r);
    },
    uint32x2(e, t, r) {
      (e.writeUint32(r.x), e.writeUint32(r.y));
    },
    uint32x3(e, t, r) {
      (e.writeUint32(r.x), e.writeUint32(r.y), e.writeUint32(r.z));
    },
    uint32x4(e, t, r) {
      (e.writeUint32(r.x), e.writeUint32(r.y), e.writeUint32(r.z), e.writeUint32(r.w));
    },
    sint32(e, t, r) {
      e.writeInt32(r);
    },
    sint32x2(e, t, r) {
      (e.writeInt32(r.x), e.writeInt32(r.y));
    },
    sint32x3(e, t, r) {
      (e.writeInt32(r.x), e.writeInt32(r.y), e.writeInt32(r.z));
    },
    sint32x4(e, t, r) {
      (e.writeInt32(r.x), e.writeInt32(r.y), e.writeInt32(r.z), e.writeInt32(r.w));
    },
    "unorm10-10-10-2"(e, t, r) {
      let n = 0;
      ((n |= (Math.round(r.x * 1023) & 1023) << 22),
        (n |= (Math.round(r.y * 1023) & 1023) << 12),
        (n |= (Math.round(r.z * 1023) & 1023) << 2),
        (n |= Math.round(r.w * 3) & 3),
        e.writeUint32(n));
    },
    "unorm8x4-bgra"(e, t, r) {
      (e.writeUint8(Math.round(r.z * 255)),
        e.writeUint8(Math.round(r.y * 255)),
        e.writeUint8(Math.round(r.x * 255)),
        e.writeUint8(Math.round(r.w * 255)));
    },
    disarray: eg,
    unstruct: Jh,
    "loose-decorated"(e, t, r) {
      var i;
      let n = e.currentByteOffset,
        o = Pn[(i = t.inner) == null ? void 0 : i.type];
      return (o == null || o(e, t.inner, r), e.seekTo(n + V(t)), r);
    },
  };
  function da(e, t, r) {
    if (ArrayBuffer.isView(r)) {
      let o = r,
        i = V(t);
      !1;
      let s = e.currentByteOffset;
      (e.writeSlice(new Uint8Array(o.buffer, o.byteOffset, Math.min(o.byteLength, i))),
        e.seekTo(s + i));
      return;
    }
    let n = Pn[t.type];
    if (!n) throw new Error(`Cannot write data of type '${t.type}'.`);
    n(e, t, r);
  }
  var O$ = {
    bool() {
      throw new Error("Booleans are not host-shareable");
    },
    f32(e) {
      return e.readFloat32();
    },
    f16(e) {
      return et(e);
    },
    i32(e) {
      return e.readInt32();
    },
    u32(e) {
      return e.readUint32();
    },
    u16(e) {
      return e.readUint16();
    },
    vec2f(e) {
      return L(e.readFloat32(), e.readFloat32());
    },
    vec3f(e) {
      return Z(e.readFloat32(), e.readFloat32(), e.readFloat32());
    },
    vec4f(e) {
      return O(e.readFloat32(), e.readFloat32(), e.readFloat32(), e.readFloat32());
    },
    vec2h(e) {
      return Ue(et(e), et(e));
    },
    vec3h(e) {
      return We(et(e), et(e), et(e));
    },
    vec4h(e) {
      return Oe(et(e), et(e), et(e), et(e));
    },
    vec2i(e) {
      return ue(e.readInt32(), e.readInt32());
    },
    vec3i(e) {
      return he(e.readInt32(), e.readInt32(), e.readInt32());
    },
    vec4i(e) {
      return ee(e.readInt32(), e.readInt32(), e.readInt32(), e.readInt32());
    },
    vec2u(e) {
      return te(e.readUint32(), e.readUint32());
    },
    vec3u(e) {
      return j(e.readUint32(), e.readUint32(), e.readUint32());
    },
    vec4u(e) {
      return K(e.readUint32(), e.readUint32(), e.readUint32(), e.readUint32());
    },
    "vec2<bool>"() {
      throw new Error("Booleans are not host-shareable");
    },
    "vec3<bool>"() {
      throw new Error("Booleans are not host-shareable");
    },
    "vec4<bool>"() {
      throw new Error("Booleans are not host-shareable");
    },
    mat2x2f(e) {
      return It(e.readFloat32(), e.readFloat32(), e.readFloat32(), e.readFloat32());
    },
    mat3x3f(e) {
      let t = () => {
        let r = e.readFloat32();
        return (e.readFloat32(), r);
      };
      return Et(
        e.readFloat32(),
        e.readFloat32(),
        t(),
        e.readFloat32(),
        e.readFloat32(),
        t(),
        e.readFloat32(),
        e.readFloat32(),
        t(),
      );
    },
    mat4x4f(e) {
      return Le(
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
        e.readFloat32(),
      );
    },
    struct: tg,
    array: rg,
    ptr() {
      throw new Error("Pointers are not host-shareable");
    },
    atomic(e, t) {
      return zi(e, t.inner);
    },
    decorated(e, t) {
      let r = e.currentByteOffset,
        n = zi(e, t.inner);
      return (e.seekTo(r + V(t)), n);
    },
    uint8: (e) => e.readUint8(),
    uint8x2: (e) => te(e.readUint8(), e.readUint8()),
    uint8x4: (e) => K(e.readUint8(), e.readUint8(), e.readUint8(), e.readUint8()),
    sint8: (e) => e.readInt8(),
    sint8x2: (e) => ue(e.readInt8(), e.readInt8()),
    sint8x4: (e) => ee(e.readInt8(), e.readInt8(), e.readInt8(), e.readInt8()),
    unorm8: (e) => e.readUint8() / 255,
    unorm8x2: (e) => L(e.readUint8() / 255, e.readUint8() / 255),
    unorm8x4: (e) =>
      O(e.readUint8() / 255, e.readUint8() / 255, e.readUint8() / 255, e.readUint8() / 255),
    snorm8: (e) => e.readInt8() / 127,
    snorm8x2: (e) => L(e.readInt8() / 127, e.readInt8() / 127),
    snorm8x4: (e) =>
      O(e.readInt8() / 127, e.readInt8() / 127, e.readInt8() / 127, e.readInt8() / 127),
    uint16: (e) => e.readUint16(),
    uint16x2: (e) => te(e.readUint16(), e.readUint16()),
    uint16x4: (e) => K(e.readUint16(), e.readUint16(), e.readUint16(), e.readUint16()),
    sint16: (e) => e.readInt16(),
    sint16x2: (e) => ue(e.readInt16(), e.readInt16()),
    sint16x4: (e) => ee(e.readInt16(), e.readInt16(), e.readInt16(), e.readInt16()),
    unorm16: (e) => e.readUint16() / 65535,
    unorm16x2: (e) => L(e.readUint16() / 65535, e.readUint16() / 65535),
    unorm16x4: (e) =>
      O(
        e.readUint16() / 65535,
        e.readUint16() / 65535,
        e.readUint16() / 65535,
        e.readUint16() / 65535,
      ),
    snorm16: (e) => e.readInt16() / 32767,
    snorm16x2: (e) => L(e.readInt16() / 32767, e.readInt16() / 32767),
    snorm16x4: (e) =>
      O(e.readInt16() / 32767, e.readInt16() / 32767, e.readInt16() / 32767, e.readInt16() / 32767),
    float16(e) {
      return et(e);
    },
    float16x2: (e) => L(et(e), et(e)),
    float16x4: (e) => O(et(e), et(e), et(e), et(e)),
    float32: (e) => e.readFloat32(),
    float32x2: (e) => L(e.readFloat32(), e.readFloat32()),
    float32x3: (e) => Z(e.readFloat32(), e.readFloat32(), e.readFloat32()),
    float32x4: (e) => O(e.readFloat32(), e.readFloat32(), e.readFloat32(), e.readFloat32()),
    uint32: (e) => e.readUint32(),
    uint32x2: (e) => te(e.readUint32(), e.readUint32()),
    uint32x3: (e) => j(e.readUint32(), e.readUint32(), e.readUint32()),
    uint32x4: (e) => K(e.readUint32(), e.readUint32(), e.readUint32(), e.readUint32()),
    sint32: (e) => e.readInt32(),
    sint32x2: (e) => ue(e.readInt32(), e.readInt32()),
    sint32x3: (e) => he(e.readInt32(), e.readInt32(), e.readInt32()),
    sint32x4: (e) => ee(e.readInt32(), e.readInt32(), e.readInt32(), e.readInt32()),
    "unorm10-10-10-2"(e) {
      let t = e.readUint32(),
        r = (t >>> 22) / 1023,
        n = ((t >> 12) & 1023) / 1023,
        o = ((t >> 2) & 1023) / 1023,
        i = (t & 3) / 3;
      return O(r, n, o, i);
    },
    "unorm8x4-bgra"(e) {
      let t = e.readByte() / 255,
        r = e.readByte() / 255,
        n = e.readByte() / 255,
        o = e.readByte() / 255;
      return O(n, r, t, o);
    },
    unstruct: tg,
    disarray: rg,
    "loose-decorated"(e, t) {
      let r = e.currentByteOffset,
        n = zi(e, t.inner);
      return (e.seekTo(r + V(t)), n);
    },
  };
  function zi(e, t) {
    let r = O$[t.type];
    if (!r) throw new Error(`Cannot read data of type '${t.type}'.`);
    return r(e, t);
  }
  var M$ = po();
  function Pp(e, t, r) {
    var c, u, f;
    let n = V(t),
      o = (c = e == null ? void 0 : e.startOffset) != null ? c : 0,
      i;
    re(t) && Array.isArray(r)
      ? (i = r.length * at(t))
      : (ArrayBuffer.isView(r) || r instanceof ArrayBuffer) && (i = r.byteLength);
    let s = i !== void 0 ? Math.min(o + i, n) : void 0,
      a = (f = (u = e == null ? void 0 : e.endOffset) != null ? u : s) != null ? f : n;
    return { startOffset: o, endOffset: a };
  }
  function Bi(e, t, r, n) {
    var f;
    let { startOffset: o, endOffset: i } = Pp(n, t, r);
    if (r instanceof ArrayBuffer || ArrayBuffer.isView(r)) {
      let p =
          r instanceof ArrayBuffer
            ? new Uint8Array(r)
            : new Uint8Array(r.buffer, r.byteOffset, r.byteLength),
        h = i - o;
      !1;
      let y = Math.min(p.byteLength, h);
      new Uint8Array(e).set(p.subarray(0, y), o);
      return;
    }
    let s = new DataView(e),
      a = M$ === "little",
      c = Mi(t);
    if (c)
      try {
        c(s, o, r, a, i);
        return;
      } catch (p) {
        !1;
      }
    let u = new en(e);
    (u.seekTo(o), da(u, t, r));
  }
  function mu(e, t) {
    return zi(new lo(e), t);
  }
  function du(e, t) {
    if (t == null) return t;
    if (Y(e) || Fe(e)) {
      let r = {},
        n = t;
      for (let o of Object.keys(e.propTypes)) {
        let i = e.propTypes[o],
          s = n[o];
        s !== void 0 && i && (r[o] = du(i, s));
      }
      return r;
    }
    if (re(e) || pt(e)) {
      let r = e,
        n = {};
      for (let { idx: o, value: i } of t) n[o] = du(r.elementType, i);
      return n;
    }
    return t;
  }
  var z$ = po() === "little";
  function Ap(e, t, r, n) {
    var g;
    let o = V(e);
    if (o === 0 || t === void 0 || t === null) return [];
    let i = r != null ? r : new ArrayBuffer(o),
      s = new en(i),
      a = new DataView(i),
      c = [],
      u = [];
    function f($, S, v, C) {
      var ye;
      if (S == null) return;
      if (Y($) || Fe($)) {
        let oe = Zt($);
        for (let [ie, Ee] of Object.entries(oe)) {
          let De = S[ie],
            rt = $.propTypes[ie];
          De !== void 0 && rt && f(rt, De, v + Ee.offset, (ye = Ee.padding) != null ? ye : C);
        }
        return;
      }
      if (re($) || pt($)) {
        let oe = $,
          ie = at(oe),
          Ee = ie - V(oe.elementType);
        if (ArrayBuffer.isView(S)) {
          let _e = Math.min(S.byteLength, oe.elementCount * ie);
          (u.push(() => {
            new Uint8Array(i, v, _e).set(new Uint8Array(S.buffer, S.byteOffset, _e));
          }),
            c.push({ start: v, end: v + _e, padding: C }));
          return;
        }
        if (Array.isArray(S)) {
          for (let _e = 0; _e < Math.min(oe.elementCount, S.length); _e++)
            f(oe.elementType, S[_e], v + _e * ie, Ee);
          return;
        }
        let De =
            re($) && oe.elementCount === 0
              ? Math.max(0, Math.floor((i.byteLength - v - V(oe.elementType)) / ie) + 1)
              : oe.elementCount,
          rt = S;
        for (let _e of Object.keys(rt)) {
          let ze = Number(_e);
          if (Number.isNaN(ze) || String(ze) !== _e)
            throw new Error(`'${_e}' is not a valid array index.`);
          if (!Number.isInteger(ze) || ze < 0 || ze >= De)
            throw new Error(`Index ${_e} is out of bounds for an array of ${De} elements.`);
          f(oe.elementType, rt[_e], v + ze * ie, Ee);
        }
        return;
      }
      let B = V($),
        M = Mi($);
      (u.push(() => {
        M ? M(a, v, S, z$, v + B) : (s.seekTo(v), da(s, $, S));
      }),
        c.push({ start: v, end: v + B, padding: C }));
    }
    f(e, t, 0);
    let p = [],
      h = null;
    for (let $ of c)
      h && $.start === h.end + ((g = h.padding) != null ? g : 0)
        ? (h = { start: h.start, end: $.end, padding: $.padding })
        : (h && p.push(h), (h = $));
    h && p.push(h);
    let y = p.map(({ start: $, end: S }) => {
      var v;
      return {
        start: $,
        end: S,
        uploadSize: (v = n == null ? void 0 : n($, S)) != null ? v : S - $,
      };
    });
    for (let $ of u) $();
    return y.map(({ start: $, end: S, uploadSize: v }) => ({
      gpuOffset: $,
      data: new Uint8Array(i, $, S - $).slice(),
      uploadSize: v,
    }));
  }
  function ng(e, t, r) {
    let n = Ap(t, r, e),
      o = new Uint8Array(e);
    for (let { data: i, gpuOffset: s } of n) o.set(i, s);
  }
  var ha = class e extends Error {
    constructor(t) {
      var r;
      (super(
        `Resource '${(r = w(t)) != null ? r : "<unnamed>"}' cannot be bound as 'storage'. Use .$usage('storage') to allow it.`,
      ),
        Object.setPrototypeOf(this, e.prototype));
    }
  };
  function ho(e) {
    return e instanceof Mr;
  }
  function ug(e) {
    return ho(e) && e.resourceType === "uniform";
  }
  function fg(e) {
    return ho(e) && e.resourceType === "mutable";
  }
  function pg(e) {
    return ho(e) && e.resourceType === "readonly";
  }
  var ag, cg;
  ((cg = x), (ag = $e));
  var hu = class hu {
    constructor(t, r) {
      m(this, cg);
      m(this, ag);
      m(this, "resourceType");
      ((this.resourceType = t), (this[$e] = r), (this[x] = { type: t, buffer: r, label: void 0 }));
    }
    get buffer() {
      return this[x].buffer;
    }
    $name(t) {
      return (P(this, t), this);
    }
    write(t, r) {
      this.buffer.write(t, r);
    }
    writePartial(t) {
      this.buffer.writePartial(t);
    }
    patch(t) {
      this.buffer.patch(t);
    }
    read() {
      return this.buffer.read();
    }
  };
  ((hu.prototype[l] = !0),
    He(
      Ze(hu.prototype, {
        asString() {
          var t;
          return `${this.resourceType}BufferBinding:${(t = w(this)) != null ? t : "<unnamed>"}`;
        },
        resolve(t) {
          let r = this.buffer.dataType,
            n = t.makeUniqueIdentifier(w(this), "global"),
            { group: o, binding: i } = t.allocateFixedEntry(
              this.resourceType === "uniform"
                ? { uniform: r }
                : { storage: r, access: this.resourceType },
              this.buffer,
            );
          return t.gen.declareGlobalVar({
            group: o,
            binding: i,
            scope: this.resourceType,
            id: n,
            dataType: r,
            init: void 0,
          });
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, this.buffer.dataType, this.resourceType, !1);
          },
        },
        simulateMode: {
          get(t) {
            return (
              t.buffers.has(this.buffer) ||
                t.buffers.set(this.buffer, bt(this.buffer.dataType, this.buffer.initial)),
              t.buffers.get(this.buffer)
            );
          },
          set(t, r) {
            t.buffers.set(this.buffer, r);
          },
        },
        normalMode: {
          get() {
            throw new Rs(
              gn()
                ? `Cannot access ${String(this.buffer)}. TypeGPU functions that depends on GPU resources need to be part of a compute dispatch, draw call or simulation`
                : ".$ is inaccessible during normal JS execution. Try `.read()`",
            );
          },
          set() {
            throw new Rs(
              gn()
                ? `Cannot access ${String(this.buffer)}. TypeGPU functions that depends on GPU resources need to be part of a compute dispatch, draw call or simulation`
                : ".$ is inaccessible during normal JS execution. Try `.write()`",
            );
          },
        },
      },
    ));
  var Mr = hu,
    og = new WeakMap();
  function lg(e) {
    if (!Do(e))
      throw new Error(
        `Cannot call as('mutable') on ${e}, as it is not allowed to be used as storage. To allow it, call .$usage('storage') when creating the buffer.`,
      );
    let t = og.get(e);
    return (t || ((t = new Mr("mutable", e)), og.set(e, t)), t);
  }
  var ig = new WeakMap();
  function mg(e) {
    if (!Do(e))
      throw new Error(
        `Cannot call as('readonly') on ${e}, as it is not allowed to be used as storage. To allow it, call .$usage('storage') when creating the buffer.`,
      );
    let t = ig.get(e);
    return (t || ((t = new Mr("readonly", e)), ig.set(e, t)), t);
  }
  var sg = new WeakMap();
  function dg(e) {
    if (!pc(e))
      throw new Error(
        `Cannot call as('uniform') on ${e}, as it is not allowed to be used as a uniform. To allow it, call .$usage('uniform') when creating the buffer.`,
      );
    let t = sg.get(e);
    return (t || ((t = new Mr("uniform", e)), sg.set(e, t)), t);
  }
  function xg(e, t) {
    return new yu(Ei(), e, t);
  }
  function wg(e, t) {
    return new yu(_i(), e, t);
  }
  function Ni(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "sampler" && !!t[l];
  }
  function Fi(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "sampler-comparison" && !!t[l];
  }
  var hg, Li;
  hg = l;
  var Up = class Up {
    constructor(t, r) {
      m(this, hg, { materialize: void 0 });
      m(this, "resourceType");
      m(this, "schema");
      I(this, Li);
      ((this.schema = t),
        T(this, Li, r),
        (this.resourceType = t.type === "sampler_comparison" ? "sampler-comparison" : "sampler"),
        P(this, r.key));
    }
  };
  ((Li = new WeakMap()),
    He(
      Ze(Up.prototype, {
        asString() {
          var t;
          return `${this.resourceType}:${(t = w(this)) != null ? t : "<unnamed>"}`;
        },
        resolve(t) {
          let r = t.makeUniqueIdentifier(w(this), "global"),
            n = t.allocateLayoutEntry(d(this, Li).layout);
          return t.gen.declareGlobalVar({
            group: n,
            binding: d(this, Li).idx,
            scope: "handle",
            id: r,
            dataType: this.schema,
            init: void 0,
          });
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, this.schema, "handle", !1);
          },
        },
        normalMode: {
          get() {
            throw new Error(
              "Direct access to sampler values is possible only as part of a compute dispatch or draw call.",
            );
          },
        },
      },
    ));
  var gu = Up,
    gg,
    yg,
    ga;
  ((yg = l), (gg = x));
  var Op = class Op {
    constructor(t, r, n) {
      m(this, yg);
      m(this, gg);
      m(this, "resourceType");
      m(this, "schema");
      I(this, ga);
      ((this.schema = t),
        (this.resourceType = t.type === "sampler_comparison" ? "sampler-comparison" : "sampler"),
        (this[x] = {
          type: this.resourceType,
          device: n.device,
          props: r,
          raw: void 0,
          label: void 0,
        }),
        (this[l] = {
          root: n,
          materialize: () => {
            var i;
            let o = this[x];
            return (
              o.raw ||
                (o.raw = o.device.createSampler({
                  ...o.props,
                  label: (i = w(this)) != null ? i : "<unnamed>",
                })),
              o.raw
            );
          },
        }),
        T(
          this,
          ga,
          r.minFilter === "linear" || r.magFilter === "linear" || r.mipmapFilter === "linear",
        ));
    }
    $name(t) {
      return (P(this, t), this);
    }
  };
  ((ga = new WeakMap()),
    He(
      Ze(Op.prototype, {
        asString() {
          var t;
          return `${this.resourceType}:${(t = w(this)) != null ? t : "<unnamed>"}`;
        },
        resolve(t) {
          let r = t.makeUniqueIdentifier(w(this), "global"),
            { group: n, binding: o } = t.allocateFixedEntry(
              this.schema.type === "sampler_comparison"
                ? { sampler: "comparison" }
                : { sampler: d(this, ga) ? "filtering" : "non-filtering" },
              this,
            );
          return t.gen.declareGlobalVar({
            group: n,
            binding: o,
            scope: "handle",
            id: r,
            dataType: this.schema,
            init: void 0,
          });
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, this.schema, "handle", !1);
          },
        },
        normalMode: {
          get() {
            throw new Error(
              "Direct access to sampler values is possible only as part of a compute dispatch or draw call.",
            );
          },
        },
      },
    ));
  var yu = Op;
  var bg,
    Ri,
    xu = class {
      constructor(t, r) {
        m(this, "resourceType", "external-texture");
        m(this, bg, !0);
        m(this, "schema");
        I(this, Ri);
        ((this.schema = t), T(this, Ri, r), P(this, r.key));
      }
      [((bg = l), F)](t) {
        let r = t.makeUniqueIdentifier(w(this), "global"),
          n = t.allocateLayoutEntry(d(this, Ri).layout);
        return (
          t.addDeclaration(
            `@group(${n}) @binding(${d(this, Ri).idx}) var ${r}: ${t.resolve(this.schema).value};`,
            r,
          ),
          b(r, jc(), "handle")
        );
      }
      get [Xe]() {
        let t = this.schema;
        return new Proxy(
          {
            [l]: !0,
            get [Lt]() {
              return b(this, t, "handle", !1);
            },
            [Ne]: Er,
            [F]: (r) => r.resolve(this),
            toString: () => {
              var r;
              return `textureExternal:${(r = w(this)) != null ? r : "<unnamed>"}.$`;
            },
          },
          Qr,
        );
      }
      get $() {
        if (Yn()) return this[Xe];
        throw new Error(
          "Direct access to texture views values is possible only as part of a compute dispatch or draw call. Try .read() or .write() instead",
        );
      }
      toString() {
        var t;
        return `textureExternal:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
    };
  Ri = new WeakMap();
  var B$ = {
      channelType: A,
      vectorType: O,
      sampleTypes: ["depth", "unfilterable-float"],
      texelBlockSize: "non-copyable",
    },
    L$ = {
      channelType: A,
      vectorType: O,
      sampleTypes: ["depth", "unfilterable-float"],
      texelBlockSize: 2,
    },
    N$ = {
      channelType: A,
      vectorType: O,
      sampleTypes: ["depth", "unfilterable-float"],
      texelBlockSize: 4,
    },
    F$ = { channelType: k, vectorType: K, sampleTypes: ["uint"], texelBlockSize: 1 },
    $g = new Map();
  function Vi(e) {
    let t = $g.get(e);
    return (t === void 0 && ((t = R$(e)), $g.set(e, t)), t);
  }
  function R$(e) {
    let t = W$(e),
      r = V$(e),
      n = e.includes("stencil");
    return {
      channelType: t,
      vectorType: t === k ? K : t === G ? ee : O,
      texelBlockSize: D$(e),
      blockDimensions: j$(e),
      sampleTypes: q$(e),
      canRenderAttachment: G$(e),
      ...(r && { depthAspect: r }),
      ...(n && { stencilAspect: F$ }),
    };
  }
  function V$(e) {
    if (e === "depth16unorm") return L$;
    if (e === "depth32float" || e === "depth32float-stencil8") return N$;
    if (e === "depth24plus" || e === "depth24plus-stencil8") return B$;
  }
  function G$(e) {
    return !(
      e.startsWith("bc") ||
      e.startsWith("etc2") ||
      e.startsWith("eac") ||
      e.startsWith("astc") ||
      e === "rgb9e5ufloat"
    );
  }
  function W$(e) {
    return e === "stencil8" ? k : e.includes("uint") ? k : e.includes("sint") ? G : A;
  }
  function D$(e) {
    var n;
    let [, t, r] = (n = e.match(/^(rgba|bgra|rg|r)(8|16|32)/)) != null ? n : [];
    return t && r
      ? (t.length * Number(r)) / 8
      : e === "stencil8"
        ? 1
        : e === "depth16unorm"
          ? 2
          : e === "depth32float"
            ? 4
            : e === "depth32float-stencil8"
              ? 5
              : e === "depth24plus" || e === "depth24plus-stencil8"
                ? "non-copyable"
                : /^(bc[14]-|etc2-rgb8|eac-r11)/.test(e)
                  ? 8
                  : /^(bc|astc-|etc2-rgba|eac-rg)/.test(e)
                    ? 16
                    : 4;
  }
  function j$(e) {
    let t = /^astc-(\d+)x(\d+)-/.exec(e);
    return t
      ? [Number(t[1]), Number(t[2])]
      : e.startsWith("bc") || e.startsWith("etc2-") || e.startsWith("eac-")
        ? [4, 4]
        : [1, 1];
  }
  function q$(e) {
    return e === "stencil8"
      ? ["uint"]
      : e.includes("uint")
        ? ["uint"]
        : e.includes("sint")
          ? ["sint"]
          : e.includes("depth")
            ? ["depth", "unfilterable-float"]
            : /^(r|rg|rgba)16(u|s)norm$/.test(e)
              ? ["unfilterable-float"]
              : ["float", "unfilterable-float"];
  }
  var K$ = new Set(["r32float", "rg32float", "rgba32float"]);
  function Sg(e, t) {
    return K$.has(t) && !e.features.has("float32-filterable")
      ? ["unfilterable-float"]
      : Vi(t).sampleTypes;
  }
  function wu([e = 0, t = 0, r = 0] = []) {
    return { x: e, y: t, z: r };
  }
  function Gi({ size: e, dimension: t }, r) {
    var o;
    let n = (i = 1) => Math.max(1, i >> r);
    return [n(e[0]), n(e[1]), t === "3d" ? n(e[2]) : (o = e[2]) != null ? o : 1];
  }
  function bu([e, t, r], { blockDimensions: [n, o], texelBlockSize: i }) {
    let s = Math.ceil(e / n),
      a = Math.ceil(t / o),
      c = [s * n, a * o, r];
    if (i === "non-copyable") return { extent: c, dataLayout: void 0 };
    let u = s * i;
    return { extent: c, dataLayout: { bytesPerRow: u, rowsPerImage: a, byteSize: u * a * r } };
  }
  function Mp(e, t) {
    var c, u, f;
    let [r, n] = Gi(e, (c = t.mipLevel) != null ? c : 0),
      [o = 0, i = 0] = (u = t.origin) != null ? u : [],
      [s = r - o, a = n - i] = (f = t.size) != null ? f : [];
    return [s, a];
  }
  function H$(e) {
    let { videoWidth: t, videoHeight: r } = e;
    if (t && r) return [t, r];
    let { naturalWidth: n, naturalHeight: o } = e;
    if (n && o) return [n, o];
    let { codedWidth: i, codedHeight: s } = e;
    if (i && s) return [i, s];
    let { width: a, height: c } = e;
    if (a && c) return [a, c];
    throw new Error("Cannot determine dimensions of the provided image source.");
  }
  function zp(e, t) {
    return e[0] === t[0] && e[1] === t[1];
  }
  function $u(
    e,
    t,
    r,
    n = ((i) => ((i = ((o) => ((o = r.origin) == null ? void 0 : o[2]))()) != null ? i : 0))(),
  ) {
    var S, v, C, B;
    let [s = 0, a = 0] = (S = r.origin) != null ? S : [],
      [c = 0, u = 0] = (v = r.sourceOrigin) != null ? v : [],
      [f, p] = H$(t),
      [h = f - c, y = p - u] = (C = r.sourceSize) != null ? C : [],
      g = [h, y],
      $ = Mp(e, r);
    if (r.fit === "clip") g = $ = [Math.min(g[0], $[0]), Math.min(g[1], $[1])];
    else if (r.fit !== "stretch" && !zp(g, $))
      throw new Error(
        `Texture write source size ${g.join("x")} does not match target size ${$.join("x")}. Pass fit: 'stretch' to scale the source or fit: 'clip' to copy the overlapping region.`,
      );
    return {
      source: t,
      sourceOrigin: { x: c, y: u },
      sourceSize: g,
      origin: { x: s, y: a, z: n },
      size: $,
      mipLevel: (B = r.mipLevel) != null ? B : 0,
      options: r,
    };
  }
  var Y$ = `
struct VertexOutput {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs_main(@builtin(vertex_index) i: u32) -> VertexOutput {
  const pos = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  const uv = array(vec2f(0, 1), vec2f(2, 1), vec2f(0, -1));
  return VertexOutput(vec4f(pos[i], 0, 1), uv[i]);
}`,
    Q$ = (e) => `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return textureSample(src, samp, uv)${e ? `.${e.repeat(4)}` : ""};
}`,
    X$ = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let r = textureGather(0, src, samp, uv);
  let g = textureGather(1, src, samp, uv);
  let b = textureGather(2, src, samp, uv);
  let a = textureGather(3, src, samp, uv);
  return vec4f(dot(r, vec4f(0.25)), dot(g, vec4f(0.25)), dot(b, vec4f(0.25)), dot(a, vec4f(0.25)));
}`,
    Z$ = { r: 1, g: 2, b: 4, a: 8 },
    Bp = new WeakMap();
  function Wi(e, t, r) {
    let n = Bp.get(e);
    return (n || ((n = new Map()), Bp.set(e, n)), n.has(t) || n.set(t, r()), n.get(t));
  }
  function Tg(e) {
    Bp.delete(e);
  }
  function Ig(e, t, { format: r, filterable: n, filter: o = "linear", channel: i }, s, a, c) {
    let u = n ? "float" : "unfilterable-float",
      f = Wi(e, `layout:${u}`, () =>
        e.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: u } },
            {
              binding: 1,
              visibility: GPUShaderStage.FRAGMENT,
              sampler: { type: n ? "filtering" : "non-filtering" },
            },
          ],
        }),
      ),
      p = i ? `${i.from}${i.to}` : "",
      h = Wi(e, `pipeline:${r}:${u}:${p}`, () => {
        var S;
        return e.createRenderPipeline({
          layout: Wi(e, `pipelineLayout:${u}`, () =>
            e.createPipelineLayout({ bindGroupLayouts: [f] }),
          ),
          vertex: { module: Wi(e, "vertex", () => e.createShaderModule({ code: Y$ })) },
          fragment: {
            module: Wi(
              e,
              `fragment:${u}:${(S = i == null ? void 0 : i.from) != null ? S : ""}`,
              () => e.createShaderModule({ code: n ? Q$(i == null ? void 0 : i.from) : X$ }),
            ),
            targets: [i ? { format: r, writeMask: Z$[i.to] } : { format: r }],
          },
        });
      }),
      y = Wi(e, `sampler:${n && o}`, () =>
        e.createSampler(n ? { magFilter: o, minFilter: o } : {}),
      ),
      g = e.createBindGroup({
        layout: f,
        entries: [
          { binding: 0, resource: s },
          { binding: 1, resource: y },
        ],
      }),
      $ = t.beginRenderPass({ colorAttachments: [a] });
    (c && ($.setViewport(...c, 0, 1), $.setScissorRect(...c)),
      $.setPipeline(h),
      $.setBindGroup(0, g),
      $.draw(3),
      $.end());
  }
  function Eg(e, t, r) {
    let n = e.dimension === "3d";
    return e.createView({
      dimension: n ? "3d" : "2d",
      baseMipLevel: t,
      mipLevelCount: 1,
      baseArrayLayer: n ? 0 : r,
      arrayLayerCount: 1,
    });
  }
  function Lp(e, t, r, n) {
    return {
      view: Eg(e, t, r),
      ...(e.dimension === "3d" && { depthSlice: r }),
      loadOp: n,
      storeOp: "store",
    };
  }
  function _g(e, t, r = 0, n) {
    if (t.dimension !== "2d") throw new Error("Mipmap generation only supports 2D textures.");
    let { format: o } = t,
      i = Sg(e, o),
      s = i.includes("float");
    if (!s && !i.includes("unfilterable-float"))
      throw new Error(
        `Cannot generate mipmaps for format '${o}': only float formats are supported.`,
      );
    if (!Vi(o).canRenderAttachment)
      throw new Error(
        `Cannot generate mipmaps for format '${o}': format does not support render attachments.`,
      );
    let a = n != null ? n : t.mipLevelCount - r,
      c = e.createCommandEncoder();
    for (let u = 0; u < t.depthOrArrayLayers; u++)
      for (let f = r; f < r + a - 1; f++)
        Ig(e, c, { format: o, filterable: s }, Eg(t, f, u), Lp(t, f + 1, u, "clear"));
    e.queue.submit([c.finish()]);
  }
  function kg(e, t, r, n) {
    let o = e.createCommandEncoder();
    for (let i of n) {
      let s = t.dimension === "3d" ? Math.max(1, t.depthOrArrayLayers >> i) : t.depthOrArrayLayers;
      for (let a = 0; a < s; a++)
        o.beginRenderPass({
          colorAttachments: [{ ...Lp(t, i, a, "clear"), clearValue: [...r] }],
        }).end();
    }
    e.queue.submit([o.finish()]);
  }
  function Cg(e, t, r, n) {
    let { flipY: o = !1, premultipliedAlpha: i = !1, colorSpace: s = "srgb" } = t.options;
    e.queue.copyExternalImageToTexture(
      { source: t.source, origin: t.sourceOrigin, flipY: o },
      { ...r, premultipliedAlpha: i, colorSpace: s },
      n,
    );
  }
  function vg(e, t, r) {
    let n = e.createTexture({
      size: t.sourceSize,
      format: r,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    return (Cg(e, t, { texture: n }, t.sourceSize), n);
  }
  function J$(e) {
    return e.endsWith("-srgb") ? e : e.endsWith("8unorm") ? "rgba8unorm" : "rgba16float";
  }
  function Su(e, t, r) {
    var i;
    let n = (s) => !s.channel && zp(s.sourceSize, s.size),
      o = new Map();
    for (let s of r)
      n(s) && t.dimension === "2d"
        ? Cg(e, s, { texture: t, mipLevel: s.mipLevel, origin: s.origin }, s.size)
        : o.set(s.source, [...((i = o.get(s.source)) != null ? i : []), s]);
    for (let s of o.values()) {
      let a = e.createCommandEncoder(),
        c;
      for (let u of s)
        n(u)
          ? (c != null || (c = vg(e, u, t.format)),
            a.copyTextureToTexture(
              { texture: c },
              { texture: t, mipLevel: u.mipLevel, origin: u.origin },
              [...u.size, 1],
            ))
          : (c != null || (c = vg(e, u, J$(t.format))),
            Ig(
              e,
              a,
              { format: t.format, filterable: !0, filter: u.options.filter, channel: u.channel },
              c.createView(),
              Lp(t, u.mipLevel, u.origin.z, "load"),
              [u.origin.x, u.origin.y, ...u.size],
            ));
      (e.queue.submit([a.finish()]), c == null || c.destroy());
    }
  }
  function eS(e) {
    var t, r;
    return {
      dimension: (t = e.dimension) != null ? t : "2d",
      sampleType: Vi(e.format).channelType,
      multisampled: ((r = e.sampleCount) != null ? r : 1) !== 1,
    };
  }
  function Lg(e, t, r) {
    return new Np(e, t, r);
  }
  function zr(e) {
    return (e == null ? void 0 : e.resourceType) === "texture" && !!e[l];
  }
  function ur(e) {
    return (e == null ? void 0 : e.resourceType) === "texture-view" && !!e[l];
  }
  function tS(e, t) {
    let r = e,
      n = r[x];
    ((n.flags = t),
      (n.flagsOverridden = !0),
      (r.usableAsSampled = !0),
      (r.usableAsStorage = !0),
      (r.usableAsRender = !0));
  }
  var Pg, Ag, An, go, Di, qi, Ng, Fg;
  ((Ag = l), (Pg = x));
  var Np = class {
    constructor(t, r, n) {
      I(this, qi);
      m(this, Ag);
      m(this, Pg);
      m(this, "resourceType", "texture");
      m(this, "usableAsSampled", !1);
      m(this, "usableAsStorage", !1);
      m(this, "usableAsRender", !1);
      I(this, An);
      I(this, go, !1);
      I(this, Di);
      (T(this, Di, n === void 0),
        (this[x] = {
          type: "texture",
          device: r.device,
          props: t,
          flags: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
          flagsOverridden: !1,
          usages: [],
          raw: n,
          label: void 0,
        }),
        T(this, An, Vi(t.format)),
        (this[l] = {
          root: r,
          materialize: () => {
            var i, s, a, c, u;
            if (d(this, go)) throw new Error("This texture has been destroyed");
            let o = this[x];
            if (!o.raw) {
              let f = o.props;
              o.raw = o.device.createTexture({
                label: (i = w(this)) != null ? i : "<unnamed>",
                format: f.format,
                size: f.size,
                usage: o.flags,
                dimension: (s = f.dimension) != null ? s : "2d",
                viewFormats: (a = f.viewFormats) != null ? a : [],
                mipLevelCount: (c = f.mipLevelCount) != null ? c : 1,
                sampleCount: (u = f.sampleCount) != null ? u : 1,
              });
            }
            return o.raw;
          },
        }));
    }
    get props() {
      return this[x].props;
    }
    $name(t) {
      return (P(this, t), this);
    }
    $usage(...t) {
      let r = this[x];
      if (r.flagsOverridden) throw new Error("Cannot call $usage() after $overrideFlags().");
      let n = t.includes("storage"),
        o = t.includes("sampled"),
        i = t.includes("render"),
        s = t.includes("transient"),
        a = (o ? GPUTextureUsage.TEXTURE_BINDING : 0) | (n ? GPUTextureUsage.STORAGE_BINDING : 0),
        c = GPUTextureUsage.TRANSIENT_ATTACHMENT | GPUTextureUsage.RENDER_ATTACHMENT,
        u = r.flags | a | (i ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
        f = s || !!(r.flags & GPUTextureUsage.TRANSIENT_ATTACHMENT),
        p = !!(u & (GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING));
      if (f && p)
        throw new Error("Transient texture usage cannot be combined with 'sampled' or 'storage'.");
      ((r.flags = s ? c : u),
        this.usableAsStorage || (this.usableAsStorage = n),
        this.usableAsSampled || (this.usableAsSampled = o),
        this.usableAsRender || (this.usableAsRender = i || s));
      for (let h of t) r.usages.includes(h) || r.usages.push(h);
      return this;
    }
    $overrideFlags(t) {
      if (!d(this, Di))
        throw new Error("Cannot override flags of a texture that is not managed by TypeGPU.");
      return (tS(this, t), this);
    }
    createView(t, r) {
      let o = { type: "texture-view", texture: this, descriptor: r };
      return t === "render"
        ? new Rp({ ...o, schema: t })
        : new Fp({ ...o, schema: t != null ? t : Td(eS(this.props)) });
    }
    clear(t = "all", r = "all") {
      let n = (o) => {
        var i;
        return o === "all"
          ? [...Array((i = this.props.mipLevelCount) != null ? i : 1).keys()]
          : [o];
      };
      if (typeof t != "object") {
        for (let o of n(t)) z(this, qi, Ng).call(this, o);
        return;
      }
      if (!this.usableAsRender)
        throw new Error(
          "texture.clear(color) requires 'render' usage. Add it via the $usage('render') method.",
        );
      kg(this[x].device, this[l].materialize(), t, n(r));
    }
    generateMipmaps(t = 0, r) {
      var o, i, s, a;
      if (!this.usableAsRender)
        throw new Error(
          "generateMipmaps called without specifying 'render' usage. Add it via the $usage('render') method.",
        );
      let n = r != null ? r : ((o = this.props.mipLevelCount) != null ? o : 1) - t;
      if (n <= 1) {
        !1;
        return;
      }
      if (t >= ((s = this.props.mipLevelCount) != null ? s : 1))
        throw new Error(
          `Base mip level ${t} is out of range. Texture has ${(a = this.props.mipLevelCount) != null ? a : 1} mip levels.`,
        );
      _g(this[x].device, this[l].materialize(), t, n);
    }
    write(t, r = {}) {
      var a, c, u;
      if (t instanceof ArrayBuffer || ArrayBuffer.isView(t)) {
        z(this, qi, Fg).call(this, t, typeof r == "number" ? { mipLevel: r } : r);
        return;
      }
      if (!this.usableAsRender)
        throw new Error(
          "texture.write(...) with image sources requires 'render' usage. Add it via the $usage('render') method.",
        );
      let n = r,
        o = Array.isArray(t) ? t : [t],
        i = (c = (a = n.origin) == null ? void 0 : a[2]) != null ? c : 0,
        s = Gi(this.props, (u = n.mipLevel) != null ? u : 0)[2];
      (!1,
        Su(
          this[x].device,
          this[l].materialize(),
          o.slice(0, s - i).map((f, p) => $u(this.props, f, n, i + p)),
        ));
    }
    async writeAsync(t, r = {}) {
      let [n, o] = Mp(this.props, r),
        i = await createImageBitmap(
          t,
          r.fit === "stretch"
            ? {
                resizeWidth: n,
                resizeHeight: o,
                resizeQuality: r.filter === "nearest" ? "pixelated" : "high",
              }
            : void 0,
        );
      try {
        this.write(i, r);
      } finally {
        i.close();
      }
    }
    copyFrom(t, r) {
      var a, c, u, f, p, h, y, g, $, S, v, C;
      if (t.props.format !== this.props.format)
        throw new Error(
          `Texture format mismatch. Source texture has format ${t.props.format}, target texture has format ${this.props.format}`,
        );
      if (
        !r &&
        (t.props.size[0] !== this.props.size[0] ||
          ((a = t.props.size[1]) != null ? a : 1) !== ((c = this.props.size[1]) != null ? c : 1) ||
          ((u = t.props.size[2]) != null ? u : 1) !== ((f = this.props.size[2]) != null ? f : 1))
      )
        throw new Error(
          `Texture size mismatch. Source texture has size ${t.props.size.join("x")}, target texture has size ${this.props.size.join("x")}. Pass copy options to copy a region.`,
        );
      let n = (p = r == null ? void 0 : r.sourceMipLevel) != null ? p : 0,
        o = wu(r == null ? void 0 : r.sourceOrigin),
        { extent: i } = bu(Gi(t.props, n), d(this, An)),
        s = this[x].device.createCommandEncoder();
      (s.copyTextureToTexture(
        { texture: t[l].materialize(), mipLevel: n, origin: o },
        {
          texture: this[l].materialize(),
          mipLevel: (h = r == null ? void 0 : r.mipLevel) != null ? h : 0,
          origin: wu(r == null ? void 0 : r.origin),
        },
        [
          (g = (y = r == null ? void 0 : r.size) == null ? void 0 : y[0]) != null ? g : i[0] - o.x,
          (S = ($ = r == null ? void 0 : r.size) == null ? void 0 : $[1]) != null ? S : i[1] - o.y,
          (C = (v = r == null ? void 0 : r.size) == null ? void 0 : v[2]) != null ? C : i[2] - o.z,
        ],
      ),
        this[x].device.queue.submit([s.finish()]));
    }
    toString() {
      var t;
      return `${this.resourceType}:${(t = w(this)) != null ? t : "<unnamed>"}`;
    }
    get destroyed() {
      return d(this, go);
    }
    destroy() {
      var t;
      d(this, go) || (T(this, go, !0), d(this, Di) && ((t = this[x].raw) == null || t.destroy()));
    }
  };
  ((An = new WeakMap()),
    (go = new WeakMap()),
    (Di = new WeakMap()),
    (qi = new WeakSet()),
    (Ng = function (t = 0) {
      let { extent: r, dataLayout: n } = bu(Gi(this.props, t), d(this, An));
      if (!n)
        throw new Error(
          `Cannot clear texture with format '${this.props.format}': this format has no defined byte layout.`,
        );
      let { bytesPerRow: o, rowsPerImage: i, byteSize: s } = n;
      this[x].device.queue.writeTexture(
        { texture: this[l].materialize(), mipLevel: t },
        new Uint8Array(s),
        { bytesPerRow: o, rowsPerImage: i },
        r,
      );
    }),
    (Fg = function (t, r) {
      var C, B, M, ye, oe, ie, Ee, De, rt, _e, ze, Gt, Wt;
      let n = (C = r.mipLevel) != null ? C : 0,
        [o, i, s] = Gi(this.props, n),
        a = wu(r.origin),
        c = (M = (B = r.size) == null ? void 0 : B[0]) != null ? M : o - a.x,
        u = (oe = (ye = r.size) == null ? void 0 : ye[1]) != null ? oe : i - a.y,
        f = (Ee = (ie = r.size) == null ? void 0 : ie[2]) != null ? Ee : s - a.z,
        { extent: p, dataLayout: h } = bu([c, u, f], d(this, An));
      if (!h)
        throw new Error(
          `Cannot write raw data to texture with format '${this.props.format}': this format has no defined byte layout.`,
        );
      let [y, g] = d(this, An).blockDimensions;
      if (
        (((De = r.size) == null ? void 0 : De[0]) !== void 0 && c % y !== 0) ||
        (((rt = r.size) == null ? void 0 : rt[1]) !== void 0 && u % g !== 0)
      )
        throw new Error(
          `Write size ${c}x${u} is not a multiple of the ${y}x${g} block size of format '${this.props.format}'.`,
        );
      let { bytesPerRow: $, rowsPerImage: S, byteSize: v } = h;
      if (t.byteLength !== v)
        throw new Error(
          `Buffer size mismatch. Expected ${v} bytes for mip level ${n}, got ${t.byteLength} bytes.`,
        );
      this[x].device.queue.writeTexture(
        { texture: this[l].materialize(), mipLevel: n, origin: a },
        t,
        { bytesPerRow: $, rowsPerImage: S },
        [
          (ze = (_e = r.size) == null ? void 0 : _e[0]) != null ? ze : p[0],
          (Wt = (Gt = r.size) == null ? void 0 : Gt[1]) != null ? Wt : p[1],
          f,
        ],
      );
    }));
  var Ug,
    Og,
    yo,
    Fp = class {
      constructor(t) {
        m(this, Og);
        m(this, Ug);
        m(this, "resourceType", "texture-view");
        I(this, yo);
        var i;
        this[x] = { ...t };
        let { texture: r, schema: n, descriptor: o } = t;
        this[l] = {
          unwrap: () => {
            var a, c, u;
            let s = this[x];
            if (!s.raw) {
              let f = s.schema,
                p = gr(f) ? f.format : s.texture.props.format;
              s.raw = s.texture[l].materialize().createView({
                ...s.descriptor,
                label: (a = w(this)) != null ? a : "<unnamed>",
                format: (u = (c = s.descriptor) == null ? void 0 : c.format) != null ? u : p,
                dimension: f.dimension,
              });
            }
            return s.raw;
          },
          format:
            (i = o == null ? void 0 : o.format) != null ? i : gr(n) ? n.format : r.props.format,
          aspect: o == null ? void 0 : o.aspect,
        };
      }
      get schema() {
        return this[x].schema;
      }
      $name(t) {
        return (P(this, t), this[x].raw && (this[x].raw.label = t), this);
      }
      get [((Og = l), (Ug = x), Xe)]() {
        if (d(this, yo)) return d(this, yo);
        let t = this.schema;
        return (
          T(
            this,
            yo,
            new Proxy(
              {
                [l]: !0,
                get [Lt]() {
                  return b(this, t, "handle", !1);
                },
                [Ne]: Er,
                [F]: (r) => r.resolve(this),
                toString: () => `${this.toString()}.$`,
              },
              Qr,
            ),
          ),
          d(this, yo)
        );
      }
      get $() {
        if (Yn()) return this[Xe];
        throw new Error(
          "Direct access to texture view values is possible only as part of a compute dispatch or draw call. Try .read() or .write() instead",
        );
      }
      get size() {
        return this[x].texture.props.size;
      }
      toString() {
        var t;
        return `textureView:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
      [F](t) {
        var i, s;
        let r = t.makeUniqueIdentifier(w(this), "global"),
          { group: n, binding: o } = t.allocateFixedEntry(
            gr(this.schema)
              ? { storageTexture: this.schema }
              : {
                  texture: this.schema,
                  sampleType:
                    (s = (i = this[x].descriptor) == null ? void 0 : i.sampleType) != null
                      ? s
                      : this.schema.bindingSampleType[0],
                },
            this,
          );
        return t.gen.declareGlobalVar({
          group: n,
          binding: o,
          id: r,
          dataType: this.schema,
          scope: "handle",
          init: void 0,
        });
      }
    };
  yo = new WeakMap();
  var Mg,
    ji,
    xo,
    ya = class {
      constructor(t, r) {
        m(this, Mg, { unwrap: void 0 });
        m(this, "resourceType", "texture-view");
        I(this, ji);
        m(this, "schema");
        I(this, xo);
        ((this.schema = t), T(this, ji, r), P(this, r.key));
      }
      toString() {
        var t;
        return `textureView:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
      [((Mg = l), F)](t) {
        let r = t.makeUniqueIdentifier(w(this), "global"),
          n = t.allocateLayoutEntry(d(this, ji).layout);
        return t.gen.declareGlobalVar({
          group: n,
          binding: d(this, ji).idx,
          id: r,
          dataType: this.schema,
          scope: "handle",
          init: void 0,
        });
      }
      get [Xe]() {
        if (d(this, xo)) return d(this, xo);
        let t = this.schema;
        return (
          T(
            this,
            xo,
            new Proxy(
              {
                [l]: !0,
                get [Lt]() {
                  return b(this, t, "handle", !1);
                },
                [Ne]: Er,
                [F]: (r) => r.resolve(this),
                toString: () => `${this.toString()}.$`,
              },
              Qr,
            ),
          ),
          d(this, xo)
        );
      }
      get $() {
        var t;
        if (Yn()) return this[Xe];
        throw new Error(
          `Accessed view '${(t = w(this)) != null ? t : "<unnamed>"}' outside of codegen mode. Direct access to texture views values is possible only as part of a compute dispatch or draw call. Try .read() or .write() instead`,
        );
      }
      $name(t) {
        return (P(this, t), this);
      }
    };
  ((ji = new WeakMap()), (xo = new WeakMap()));
  var zg, Bg;
  ((Bg = l), (zg = x));
  var Rp = class {
    constructor(t) {
      m(this, Bg);
      m(this, zg);
      m(this, "resourceType", "texture-view");
      var o;
      this[x] = { ...t };
      let { texture: r, descriptor: n } = t;
      this[l] = {
        unwrap: () => {
          var s;
          let i = this[x];
          return (
            i.raw ||
              (i.raw = i.texture[l]
                .materialize()
                .createView({ label: (s = w(this)) != null ? s : "<unnamed>", ...i.descriptor })),
            i.raw
          );
        },
        format: (o = n == null ? void 0 : n.format) != null ? o : r.props.format,
        aspect: n == null ? void 0 : n.aspect,
      };
    }
    get descriptor() {
      var t;
      return (t = this[x].descriptor) != null ? t : {};
    }
  };
  function Vp(e) {
    return !!(e != null && e.usableAsSampled);
  }
  var xa = class e extends Error {
    constructor(t) {
      var r;
      (super(
        `Resource '${(r = w(t)) != null ? r : "<unnamed>"}' cannot be bound as 'sampled'. Use .$usage('sampled') to allow it.`,
      ),
        Object.setPrototypeOf(this, e.prototype));
    }
  };
  var Rg, Ki;
  Rg = l;
  var vu = class vu {
    constructor(t, r, n) {
      m(this, Rg);
      m(this, "usage");
      m(this, "dataType");
      I(this, Ki);
      ((this[l] = { dataType: r }),
        (this.usage = t),
        (this.dataType = r),
        T(this, Ki, n),
        P(this, n.key));
    }
  };
  ((Ki = new WeakMap()),
    (vu.prototype.resourceType = "laid-out-buffer"),
    He(
      Ze(vu.prototype, {
        asString() {
          var t;
          return `${this.usage}:${(t = w(this)) != null ? t : "<unnamed>"}`;
        },
        resolve(t) {
          let r = t.makeUniqueIdentifier(w(this), "global"),
            n = t.allocateLayoutEntry(d(this, Ki).layout);
          return t.gen.declareGlobalVar({
            group: n,
            binding: d(this, Ki).idx,
            scope: this.usage,
            id: r,
            dataType: this.dataType,
            init: void 0,
          });
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, this.dataType, this.usage, !1);
          },
        },
        normalMode: {
          get() {
            throw new Error(
              "Direct access to buffer values is possible only as part of a compute dispatch or draw call. Try .read() or .write() instead",
            );
          },
        },
      },
    ));
  var wa = vu;
  function Tu(e) {
    return new Wp({ ...e });
  }
  function Un(e) {
    return !!e && e.resourceType === "bind-group-layout";
  }
  function fr(e) {
    return !!e && e.resourceType === "bind-group";
  }
  var Gp = class e extends Error {
      constructor(t, r) {
        (super(`Bind group '${t != null ? t : "<unnamed>"}' is missing a required binding '${r}'`),
          Object.setPrototypeOf(this, e.prototype));
      }
    },
    rS = ["compute", "fragment"],
    nS = ["compute", "vertex", "fragment"];
  function Dp(e) {
    return e.visibility
      ? e.visibility
      : ("storage" in e && e.access === "mutable") ||
          ("storageTexture" in e && e.storageTexture.access !== "read-only")
        ? rS
        : nS;
  }
  var Vg,
    Gg,
    Wp = class {
      constructor(t) {
        m(this, Gg);
        m(this, Vg);
        m(this, "resourceType", "bind-group-layout");
        m(this, "$", {});
        m(this, "entries");
        var o;
        ((this.entries = t), (this[l] = []));
        let r = {};
        this[x] = { type: "bind-group-layout", entries: r, index: void 0, label: void 0 };
        let n = 0;
        for (let [i, s] of Object.entries(t)) {
          if (s === null) {
            ((r[i] = null), n++);
            continue;
          }
          let a = { layout: this, key: i, idx: n },
            c;
          if (
            ((r[i] = s), "uniform" in s && (c = new wa("uniform", s.uniform, a)), "storage" in s)
          ) {
            let u = "type" in s.storage ? s.storage : s.storage(0);
            ((c = new wa((o = s.access) != null ? o : "readonly", u, a)),
              (r[i] = { ...s, storage: u }));
          }
          ("texture" in s && (c = new ya(s.texture, a)),
            "storageTexture" in s && (c = new ya(s.storageTexture, a)),
            "externalTexture" in s && (c = new xu(s.externalTexture, a)),
            "sampler" in s && (c = new gu(s.sampler === "comparison" ? _i() : Ei(), a)),
            ne(c !== void 0, "Internal error, expected item to be defined"),
            Object.defineProperty(this.$, i, { get: () => c.$ }),
            this[l].push(c),
            n++);
        }
      }
      get [((Gg = l), (Vg = x), Xe)]() {
        return this.$;
      }
      toString() {
        var t;
        return `bindGroupLayout:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
      get index() {
        return this[x].index;
      }
      $name(t) {
        return (P(this, t), this);
      }
      $idx(t) {
        return ((this[x].index = t), this);
      }
      unwrap(t) {
        var n;
        return t.device.createBindGroupLayout({
          label: (n = w(this)) != null ? n : "<unnamed>",
          entries: Object.values(this.entries)
            .map((o, i) => {
              var c;
              if (o === null) return null;
              let s = Dp(o),
                a = { binding: i, visibility: 0 };
              if ("uniform" in o) a.buffer = { type: "uniform" };
              else if ("storage" in o)
                a.buffer = { type: o.access === "mutable" ? "storage" : "read-only-storage" };
              else if ("sampler" in o) a.sampler = { type: o.sampler };
              else if ("texture" in o) {
                let { multisampled: u, dimension: f, bindingSampleType: p } = o.texture;
                a.texture = {
                  sampleType: (c = o.sampleType) != null ? c : p[0],
                  viewDimension: f,
                  multisampled: u,
                };
              } else if ("storageTexture" in o) {
                let { dimension: u, access: f, format: p } = o.storageTexture;
                a.storageTexture = { access: f, format: p, viewDimension: u };
              } else "externalTexture" in o && (a.externalTexture = {});
              return (
                s.includes("compute") && (a.visibility |= GPUShaderStage.COMPUTE),
                s.includes("vertex") && (a.visibility |= GPUShaderStage.VERTEX),
                s.includes("fragment") && (a.visibility |= GPUShaderStage.FRAGMENT),
                a
              );
            })
            .filter((o) => o !== null),
        });
      }
    },
    Wg,
    Dg,
    ba;
  ((Dg = l), (Wg = x));
  var Hi = class {
    constructor(t, r, n, o) {
      m(this, Dg);
      m(this, Wg);
      m(this, "resourceType", "bind-group");
      I(this, ba);
      if (
        (T(this, ba, n),
        (this[x] = {
          type: "bind-group",
          device: t == null ? void 0 : t.device,
          layout: r,
          raw: o,
          label: void 0,
        }),
        (this[l] = {
          materialize: () => {
            let i = this[x];
            return (
              i.raw ||
                (ne(t, "Cannot unwrap a bind group created outside of a root."),
                (i.raw = t.unwrap(this))),
              i.raw
            );
          },
        }),
        !o)
      ) {
        for (let i of Object.keys(r.entries))
          if (r.entries[i] !== null && !(i in n)) throw new Gp(w(r), i);
      }
    }
    get layout() {
      return this[x].layout;
    }
    get entries() {
      return d(this, ba);
    }
    unwrap(t) {
      var o;
      let r = this[x].raw;
      return (
        r ||
        t.device.createBindGroup({
          label: (o = w(this.layout)) != null ? o : "<unnamed>",
          layout: t.unwrap(this.layout),
          entries: Object.entries(this.layout.entries)
            .map(([i, s], a) => {
              var u;
              if (s === null) return null;
              let c = this.entries[i];
              if (c === void 0)
                throw new Error(
                  `'${i}' is a resource required to populate bind group layout '${(u = w(this.layout)) != null ? u : "<unnamed>"}'.`,
                );
              if ("uniform" in s) {
                let f;
                if (hn(c)) {
                  if (!pc(c)) throw new gc(c);
                  f = { buffer: t.unwrap(c) };
                } else ug(c) ? (f = { buffer: t.unwrap(c) }) : (f = { buffer: c });
                return { binding: a, resource: f };
              }
              if ("storage" in s) {
                let f;
                if (hn(c)) {
                  if (!Do(c)) throw new ha(c);
                  f = { buffer: t.unwrap(c) };
                } else
                  fg(c) || pg(c)
                    ? (ne(
                        (s.access === "mutable") == (c.resourceType === "mutable"),
                        "Invalid buffer access mode.",
                      ),
                      (f = { buffer: t.unwrap(c) }))
                    : (f = { buffer: c });
                return { binding: a, resource: f };
              }
              if ("texture" in s) {
                let f;
                if (zr(c)) {
                  if (!Vp(c)) throw new xa(c);
                  f = t.unwrap(c.createView(s.texture));
                } else ur(c) ? (f = t.unwrap(c)) : (f = c);
                return { binding: a, resource: f };
              }
              if ("storageTexture" in s) {
                let f;
                if (zr(c)) {
                  if (!Do(c)) throw new ha(c);
                  f = t.unwrap(c.createView(s.storageTexture));
                } else ur(c) ? (f = t.unwrap(c)) : (f = c);
                return { binding: a, resource: f };
              }
              if ("sampler" in s)
                return Fi(c) || Ni(c)
                  ? { binding: a, resource: t.unwrap(c) }
                  : { binding: a, resource: c };
              if ("externalTexture" in s) {
                let f;
                if (zr(c)) {
                  if (!Vp(c)) throw new xa(c);
                  f = t.unwrap(c.createView(ta(), { mipLevelCount: 1 }));
                } else ur(c) ? (f = t.unwrap(c)) : (f = c);
                return { binding: a, resource: f };
              }
              throw new Error(`Malformed bind group entry: ${ft(c)}`);
            })
            .filter((i) => i !== null),
        })
      );
    }
  };
  ba = new WeakMap();
  var qp = ["compute", "vertex", "fragment"];
  function Iu(e, t) {
    let r = Object.values(e)
        .flatMap((s) => Object.values(s.entries))
        .filter((s) => s !== null),
      n = (s) =>
        qp
          .map((a) => ({ stage: a, count: r.filter((c) => s in c && Dp(c).includes(a)).length }))
          .reduce((a, c) => (c.count > a.count ? c : a)),
      o = n("uniform"),
      i = n("storage");
    (o.count > t.maxUniformBuffersPerShaderStage &&
      D.warn(
        "webgpu-limits-exceeded",
        `Number of uniform buffers visible to the ${o.stage} stage (${o.count}) exceeds maxUniformBuffersPerShaderStage (${t.maxUniformBuffersPerShaderStage}). Consider:
1. Grouping some of the uniforms into one using 'd.struct',
2. Increasing the limit when requesting a device or creating a root.`,
      ),
      i.count > t.maxStorageBuffersPerShaderStage &&
        D.warn(
          "webgpu-limits-exceeded",
          `Number of storage buffers visible to the ${i.stage} stage (${i.count}) exceeds maxStorageBuffersPerShaderStage (${t.maxStorageBuffersPerShaderStage}).`,
        ));
  }
  function oS(e) {
    return Y(e) || re(e) ? Ot(xt(e), 16) : xt(e);
  }
  function jg(e) {
    !1;
  }
  function jp(e) {
    var t, r;
    if (re(e)) {
      jp(e.elementType);
      let n = at(e);
      n % 16 !== 0 &&
        D.warn(
          "uniform-schema-misaligned",
          `Schema '${(t = w(e.elementType)) != null ? t : "<unnamed>"}' is used in an array in a uniform buffer, and its stride (${n}) is not a multiple of 16.
This is not portable (see https://www.w3.org/TR/WGSL/#address-space-layout-constraints), and will break on some devices.
To address this, put the element schema in a struct and wrap the prop in 'd.align(16, ...)', or use a different schema like 'vec4f'.`,
        );
    }
    if (Y(e)) {
      (Object.values(e.propTypes).forEach(jp),
        Object.entries(e.propTypes).forEach(([o, i]) => {
          var c;
          let s = Cn(e, (u) => u[o]).offset,
            a = oS(i);
          s % a &&
            D.warn(
              "uniform-schema-misaligned",
              `Schema '${(c = w(e)) != null ? c : "<unnamed>"}' is used in a uniform buffer, and its property '${o}' does not meet required alignment (offset is ${s}, required alignment is ${a}).
This is not portable (see https://www.w3.org/TR/WGSL/#address-space-layout-constraints), and will break on some devices.
To address this, wrap the property '${o}' in 'd.align(${a}, ...)'.`,
            );
        }));
      let n = Object.keys(e.propTypes);
      for (let o = 0; o < n.length - 1; o++) {
        let i = n[o],
          s = n[o + 1];
        ne(i && s);
        let a = e.propTypes[i];
        if ((ne(a), !Y(a))) continue;
        let c = Ot(V(a), 16),
          u = Cn(e, (h) => h[i]).offset,
          p = Cn(e, (h) => h[s]).offset - u;
        c > p &&
          D.warn(
            "uniform-schema-misaligned",
            `Schema '${(r = w(e)) != null ? r : "<unnamed>"}' is used in a uniform buffer, and the difference between memory offsets of '${i}' and '${s}' props (${p}) is less than recommended (${c}).
This is not portable (see https://www.w3.org/TR/WGSL/#address-space-layout-constraints), and will break on some devices.
To address this, wrap the '${i}' prop in 'd.size(${c}, ...)'.`,
          );
      }
    }
  }
  var iS = { uniform: dg, mutable: lg, readonly: mg };
  function $a(e) {
    return Ot(V(e), 4);
  }
  function va(e, t, r) {
    return St(t) ? new Eu(e, t, r) : new Eu(e, t, r, ["storage", "uniform"]);
  }
  var qg, Kg, wo, bo, _u, Ye, Yi, $o, Mn, Sa, On, Kp, Hp;
  ((Kg = l), (qg = x));
  var Eu = class {
    constructor(t, r, n, o) {
      I(this, Ye);
      m(this, Kg);
      m(this, qg);
      m(this, "resourceType", "buffer");
      I(this, wo);
      I(this, bo, !1);
      I(this, _u);
      I(this, $o);
      I(this, Mn);
      I(this, Sa);
      m(this, "initial");
      m(this, "usableAsUniform", !1);
      m(this, "usableAsStorage", !1);
      m(this, "usableAsVertex", !1);
      m(this, "usableAsIndex", !1);
      m(this, "usableAsIndirect", !1);
      ((this[x] = {
        type: "buffer",
        device: t.device,
        dataType: r,
        flags: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        usages: [],
        raw: void 0,
        label: void 0,
      }),
        T(this, Sa, o),
        Pt(n)
          ? (T(this, wo, !1), (this[x].raw = n))
          : (T(this, wo, !0), typeof n == "function" ? T(this, Mn, n) : (this.initial = n)),
        (this[l] = {
          root: t,
          materialize: () => {
            var s;
            if (d(this, bo)) throw new Error("This buffer has been destroyed");
            let i = this[x];
            return (
              i.raw ||
                ((i.raw = i.device.createBuffer({
                  size: $a(i.dataType),
                  usage: i.flags,
                  mappedAtCreation: !!this.initial || !!d(this, Mn),
                  label: (s = w(this)) != null ? s : "<unnamed>",
                })),
                (this.initial || d(this, Mn)) &&
                  (d(this, Mn)
                    ? d(this, Mn).call(this, this)
                    : this.initial && Bi(z(this, Ye, On).call(this), this.dataType, this.initial),
                  z(this, Ye, Kp).call(this))),
              i.raw
            );
          },
        }));
    }
    get dataType() {
      return this[x].dataType;
    }
    get flags() {
      return this[x].flags;
    }
    set flags(t) {
      this[x].flags = t;
    }
    get buffer() {
      return this[l].materialize();
    }
    get destroyed() {
      return d(this, bo);
    }
    get arrayBuffer() {
      return this.buffer.mapState === "mapped" ? z(this, Ye, On).call(this) : d(this, Ye, Yi);
    }
    $name(t) {
      P(this, t);
      let r = this[x].raw;
      return (r && (r.label = t), this);
    }
    $usage(...t) {
      var r;
      for (let n of t) {
        if ((r = d(this, Sa)) != null && r.includes(n))
          throw new Error(`Buffer of type ${this.dataType.type} cannot be used as ${n}`);
        (n === "uniform" && jg(this.dataType),
          (this.flags |= n === "uniform" ? GPUBufferUsage.UNIFORM : 0),
          (this.flags |= n === "storage" ? GPUBufferUsage.STORAGE : 0),
          (this.flags |= n === "vertex" ? GPUBufferUsage.VERTEX : 0),
          (this.flags |= n === "index" ? GPUBufferUsage.INDEX : 0),
          (this.flags |= n === "indirect" ? GPUBufferUsage.INDIRECT : 0),
          (this.usableAsUniform = this.usableAsUniform || n === "uniform"),
          (this.usableAsStorage = this.usableAsStorage || n === "storage"),
          (this.usableAsVertex = this.usableAsVertex || n === "vertex"),
          (this.usableAsIndex = this.usableAsIndex || n === "index"),
          (this.usableAsIndirect = this.usableAsIndirect || n === "indirect"),
          this[x].usages.includes(n) || this[x].usages.push(n));
      }
      return this;
    }
    $addFlags(t) {
      if (!d(this, wo))
        throw new Error("Cannot add flags to a buffer that is not managed by TypeGPU.");
      return t & GPUBufferUsage.MAP_READ
        ? ((this.flags = GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ), this)
        : t & GPUBufferUsage.MAP_WRITE
          ? ((this.flags = GPUBufferUsage.COPY_SRC | GPUBufferUsage.MAP_WRITE), this)
          : ((this.flags |= t), this);
    }
    compileWriter() {
      Mi(this.dataType);
    }
    write(t, r) {
      let n = this.buffer;
      if (n.mapState === "mapped") {
        let a = z(this, Ye, On).call(this);
        if (t instanceof ArrayBuffer && t === a) return;
        Bi(a, this.dataType, t, r);
        return;
      }
      let { startOffset: o, endOffset: i } = Pp(r, this.dataType, t),
        s = z(this, Ye, Hp).call(this, o, i);
      ((t instanceof ArrayBuffer && t === d(this, Ye, Yi)) ||
        Bi(d(this, Ye, Yi), this.dataType, t, r),
        this[x].device.queue.writeBuffer(n, o, d(this, Ye, Yi), o, s));
    }
    writePartial(t) {
      this.patch(du(this.dataType, t));
    }
    patch(t) {
      let r = this.buffer;
      if (r.mapState === "mapped") ng(z(this, Ye, On).call(this), this.dataType, t);
      else {
        let n = Ap(this.dataType, t, d(this, Ye, Yi), (o, i) => z(this, Ye, Hp).call(this, o, i));
        for (let { data: o, gpuOffset: i, uploadSize: s } of n)
          if (s === o.byteLength) this[x].device.queue.writeBuffer(r, i, o);
          else {
            let a = new Uint8Array(s);
            (a.set(o), this[x].device.queue.writeBuffer(r, i, a));
          }
      }
    }
    clear(t) {
      let r = this.buffer;
      if (t) {
        t[l].rawEncoder.clearBuffer(r);
        return;
      }
      if (r.mapState === "mapped") {
        new Uint8Array(z(this, Ye, On).call(this)).fill(0);
        return;
      }
      let n = this[x].device.createCommandEncoder();
      (n.clearBuffer(r), this[x].device.queue.submit([n.finish()]));
    }
    copyFrom(t, r) {
      if (this.buffer.mapState === "mapped") throw new Error("Cannot copy to a mapped buffer.");
      let n = $a(this.dataType);
      if (r) {
        r[l].rawEncoder.copyBufferToBuffer(t.buffer, 0, this.buffer, 0, n);
        return;
      }
      let o = this[x].device.createCommandEncoder();
      (o.copyBufferToBuffer(t.buffer, 0, this.buffer, 0, n),
        this[x].device.queue.submit([o.finish()]));
    }
    async read() {
      let t = this.buffer;
      if (t.mapState === "mapped") return mu(z(this, Ye, On).call(this), this.dataType);
      if (t.usage & GPUBufferUsage.MAP_READ) {
        await t.mapAsync(GPUMapMode.READ);
        let s = mu(z(this, Ye, On).call(this), this.dataType);
        return (z(this, Ye, Kp).call(this), s);
      }
      let r = $a(this.dataType),
        n = this[x].device.createBuffer({
          size: r,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        }),
        o = this[x].device.createCommandEncoder();
      (o.copyBufferToBuffer(t, 0, n, 0, r),
        this[x].device.queue.submit([o.finish()]),
        await n.mapAsync(GPUMapMode.READ, 0, r));
      let i = mu(n.getMappedRange(), this.dataType);
      return (n.unmap(), n.destroy(), i);
    }
    as(t) {
      return iS[t](this);
    }
    destroy() {
      var t;
      d(this, bo) ||
        (T(this, bo, !0),
        T(this, $o, void 0),
        d(this, wo) && ((t = this[x].raw) == null || t.destroy()));
    }
    toString() {
      var t;
      return `buffer:${(t = w(this)) != null ? t : "<unnamed>"}`;
    }
  };
  ((wo = new WeakMap()),
    (bo = new WeakMap()),
    (_u = new WeakMap()),
    (Ye = new WeakSet()),
    (Yi = function () {
      var t;
      return (t = d(this, _u)) != null ? t : T(this, _u, new ArrayBuffer($a(this.dataType)));
    }),
    ($o = new WeakMap()),
    (Mn = new WeakMap()),
    (Sa = new WeakMap()),
    (On = function () {
      var r;
      let t = this[x].raw;
      if (!t || t.mapState !== "mapped") throw new Error("Buffer is not mapped.");
      return ((r = d(this, $o)) != null || T(this, $o, t.getMappedRange()), d(this, $o));
    }),
    (Kp = function () {
      let t = this[x].raw;
      !t || t.mapState !== "mapped" || (T(this, $o, void 0), t.unmap());
    }),
    (Hp = function (t, r) {
      var i;
      let o = (r === V(this.dataType) ? $a(this.dataType) : r) - t;
      if (t % 4 !== 0 || o % 4 !== 0)
        throw new Error(
          `Cannot write to bytes ${t}-${r} of buffer '${(i = w(this)) != null ? i : "<unnamed>"}'. WebGPU requires writes to start and end at a multiple of 4 bytes. Align the range to 4 bytes, write the whole buffer, or use 4-byte elements (e.g. d.u32 instead of d.u16).`,
        );
      return o;
    }));
  function Yg(e, t) {
    return (Qg(e), new Yp(e, t));
  }
  function ku(e) {
    return (e == null ? void 0 : e.resourceType) === "immediate-var" && R(e);
  }
  function Qg(e, t = e) {
    if (Y(e)) {
      for (let r of Object.values(e.propTypes)) Qg(ke(r), t);
      return;
    }
    if (jt(e) || pn(e))
      throw new Error(
        `Invalid schema '${t.type}' for immediateVar: immediates cannot contain booleans (found '${e.type}'), use u32 or i32 instead`,
      );
    if (Ae(e))
      throw new Error("Invalid schema for immediateVar: immediates cannot be decorated types");
    if (!jn(e) && !X(e) && !qe(e))
      throw new Error(
        `Invalid schema '${t.type}' for immediateVar: immediates can only hold scalars, vectors, matrices and structs of those (found '${e.type}')`,
      );
  }
  function Cu(e, t) {
    var r;
    if (!t.enabledWgslLanguageFeatures.has("immediate_address_space"))
      throw new Error(
        `Immediate variable '${(r = w(e)) != null ? r : "<unnamed>"}' cannot be used, because the 'immediate_address_space' WGSL language extension is not supported in this environment. Check support with root.enabledWgslLanguageFeatures and fall back to a uniform buffer (e.g. via tgpu.accessor) when unavailable.`,
      );
    return V(e.dataType);
  }
  var Xg = new WeakMap();
  function Xi(e, t) {
    let r = new Uint8Array(V(e.dataType));
    return (Bi(r.buffer, e.dataType, t), r);
  }
  var Ia,
    Qi,
    Ta = class {
      constructor() {
        I(this, Ia, new Map());
        I(this, Qi);
      }
      set(t, r) {
        d(this, Ia).set(t, Xi(t, r));
      }
      invalidate() {
        T(this, Qi, void 0);
      }
      write(t, r, n, o) {
        var s, a;
        let i =
          (a = (s = d(this, Ia).get(r)) != null ? s : n == null ? void 0 : n.get(r)) != null
            ? a
            : Xg.get(r);
        if (i === void 0) throw new wc(w(r));
        (o && d(this, Qi) === i) || (t.setImmediates(0, i.buffer), T(this, Qi, i));
      }
    };
  ((Ia = new WeakMap()), (Qi = new WeakMap()));
  var Hg;
  Hg = x;
  var Qp = class Qp {
    constructor(t, r) {
      m(this, Hg);
      ((this[x] = { type: "immediate-var", dataType: t, defaultValue: r, label: void 0 }),
        r !== void 0 && Xg.set(this, Xi(this, r)));
    }
    get dataType() {
      return this[x].dataType;
    }
    get defaultValue() {
      return this[x].defaultValue;
    }
    $name(t) {
      return (P(this, t), this);
    }
  };
  (() => {
    let t = Qp.prototype;
    ((t.resourceType = "immediate-var"),
      He(
        Ze(t, {
          asString() {
            var r;
            return `immediateVar:${(r = w(this)) != null ? r : "<unnamed>"}`;
          },
          resolve(r) {
            r.registerImmediate(this);
            let n = r.makeUniqueIdentifier(w(this), "global");
            return r.gen.declareGlobalVar({
              scope: "immediate",
              id: n,
              dataType: this[x].dataType,
              init: void 0,
            });
          },
        }),
        {
          codegenMode: {
            getBaseSnippet(r) {
              return b(r, this[x].dataType, "immediate", !1);
            },
          },
          normalMode: {
            get() {
              var r;
              throw new Xn(
                gn()
                  ? `Cannot access immediate variable '${(r = w(this)) != null ? r : "<unnamed>"}'. TypeGPU functions that depend on GPU resources need to be part of a compute dispatch or draw call`
                  : "Immediate variables are inaccessible during normal JS execution",
              );
            },
          },
        },
      ));
  })();
  var Yp = Qp;
  var Pu = class {},
    sS = new Set(),
    zn,
    So,
    Ea = class {
      constructor() {
        I(this, zn, new Map());
        I(this, So, new Map());
      }
      get(t) {
        var r;
        return (r = d(this, zn).get(t)) != null ? r : sS;
      }
      entries() {
        return d(this, zn).entries();
      }
      get isEmpty() {
        return d(this, zn).size === 0;
      }
      report(t, r) {
        var s, a;
        let o = ((s = d(this, So).get(t)) != null ? s : []).reduceRight((c, u) => u(c), r),
          i = (a = d(this, zn).get(t)) != null ? a : new Set();
        d(this, zn).set(t, i.add(o));
      }
      withTransform(t, r, n) {
        var i;
        let o = (i = d(this, So).get(t)) != null ? i : [];
        d(this, So).set(t, [...o, r]);
        try {
          return n();
        } finally {
          d(this, So).set(t, o);
        }
      }
    };
  ((zn = new WeakMap()), (So = new WeakMap()));
  var Au = new Pu();
  function Zg(e, t) {
    let r = t.filter((n) => n.binding === e).map((n) => n.entryStage);
    return r.length === 0 || r.includes("none")
      ? e.layoutEntry
      : { ...e.layoutEntry, visibility: qp.filter((n) => r.includes(n)) };
  }
  function Br(e) {
    return new Xp(e);
  }
  var Jg,
    ey,
    Xp = class {
      constructor(t = void 0) {
        m(this, ey, !0);
        m(this, Jg);
        m(this, "resourceType", "slot");
        this[x] = { type: "slot", defaultValue: t, label: void 0 };
      }
      get defaultValue() {
        return this[x].defaultValue;
      }
      $name(t) {
        return (P(this, t), this);
      }
      areEqual(t, r) {
        return Object.is(t, r);
      }
      toString() {
        var t;
        return `slot:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
      get [((ey = l), (Jg = x), Xe)]() {
        let t = er();
        if (!t) throw new Error("Cannot access tgpu.slot's value outside of resolution.");
        return Tn(t.unwrap(this));
      }
      get $() {
        return this[Xe];
      }
    };
  var Uu = Br(null);
  function* ty(e) {
    let t = 0;
    for (;;) (e.has(t) || (yield t), t++);
  }
  function Ou(e) {
    return new Zp(e);
  }
  var ry;
  ry = l;
  var Zp = class {
    constructor(t) {
      m(this, ry, {});
      m(this, "type", "atomic");
      m(this, "inner");
      this.inner = t;
    }
  };
  function vo(e, t) {
    return new Mu("private", e, t);
  }
  function zu(e) {
    return new Mu("workgroup", e);
  }
  var ny;
  ny = x;
  var Jp = class Jp {
    constructor(t, r, n) {
      m(this, ny);
      this[x] = { type: "var", scope: t, dataType: r, initialValue: n, label: void 0 };
    }
    $name(t) {
      return (P(this, t), this);
    }
  };
  (() => {
    let t = Jp.prototype;
    ((t.resourceType = "var"),
      (t[l] = {}),
      He(
        Ze(t, {
          asString() {
            var r;
            return `var:${(r = w(this)) != null ? r : "<unnamed>"}`;
          },
          resolve(r) {
            let n = r.makeUniqueIdentifier(w(this), "global"),
              o = this[x].initialValue
                ? b(this[x].initialValue, this[x].dataType, "constant")
                : void 0;
            return r.gen.declareGlobalVar({
              scope: this[x].scope,
              id: n,
              dataType: this[x].dataType,
              init: o,
            });
          },
        }),
        {
          codegenMode: {
            getBaseSnippet(r) {
              return b(r, this[x].dataType, this[x].scope, !1);
            },
          },
          simulateMode: {
            get(r) {
              return (
                r.vars[this[x].scope].has(this) ||
                  r.vars[this[x].scope].set(this, this[x].initialValue),
                r.vars[this[x].scope].get(this)
              );
            },
            set(r, n) {
              r.vars[this[x].scope].set(this, n);
            },
          },
          normalMode: {
            get() {
              var r;
              throw new Xn(
                gn()
                  ? `Cannot access variable '${(r = w(this)) != null ? r : "<unnamed>"}'. TypeGPU functions that depends on GPU resources need to be part of a compute dispatch, draw call or simulation`
                  : "TypeGPU variables are inaccessible during normal JS execution. If you wanted to simulate GPU behavior, try `tgpu.simulate()`",
              );
            },
            set(r) {
              var n;
              throw new Xn(
                gn()
                  ? `Cannot access variable ${(n = w(this)) != null ? n : "<unnamed>"}. TypeGPU functions that depends on GPU resources need to be part of a compute dispatch, draw call or simulation`
                  : "TypeGPU variables are inaccessible during normal JS execution. If you wanted to simulate GPU behavior, try `tgpu.simulate()`",
              );
            },
          },
        },
      ));
  })();
  var Mu = Jp;
  function aS() {
    let e = vo(k, 0).$name("dataBlockIndex"),
      t = vo(k, 0).$name("dataByteIndex"),
      r = Br().$name("dataBuffer"),
      n = ge([], k)`() {
  let i = dataByteIndex;
  dataByteIndex = dataByteIndex + 1u;
  return i;
}`
        .$uses({ dataByteIndex: t })
        .$name("nextByteIndex"),
      o = "dataBuffer[dataBlockIndex].serializedData[nextByteIndex()]",
      i = {
        f32: ge([A])`(n) {
  ${o} = bitcast<u32>(n);
}`,
        f16: ge([be])`(n) {
  ${o} = pack2x16float(vec2f(f32(n), 0.0));
}`,
        i32: ge([G])`(n) {
  ${o} = bitcast<u32>(n);
}`,
        u32: ge([k])`(n) {
  ${o} = n;
}`,
        bool: ge([q])`(b) {
  ${o} = u32(b);
}`,
        vec2f: ge([L])`(v) {
  ${o} = bitcast<u32>(v.x);
  ${o} = bitcast<u32>(v.y);
}`,
        vec3f: ge([Z])`(v) {
  ${o} = bitcast<u32>(v.x);
  ${o} = bitcast<u32>(v.y);
  ${o} = bitcast<u32>(v.z);
}`,
        vec4f: ge([O])`(v) {
  ${o} = bitcast<u32>(v.x);
  ${o} = bitcast<u32>(v.y);
  ${o} = bitcast<u32>(v.z);
  ${o} = bitcast<u32>(v.w);
}`,
        vec2h: ge([Ue])`(v) {
  ${o} = pack2x16float(vec2f(f32(v.x), f32(v.y)));
}`,
        vec3h: ge([We])`(v) {
  ${o} = pack2x16float(vec2f(f32(v.x), f32(v.y)));
  ${o} = pack2x16float(vec2f(f32(v.z), 0.0));
}`,
        vec4h: ge([Oe])`(v) {
  ${o} = pack2x16float(vec2f(f32(v.x), f32(v.y)));
  ${o} = pack2x16float(vec2f(f32(v.z), f32(v.w)));
}`,
        vec2i: ge([ue])`(v) {
  ${o} = bitcast<u32>(v.x);
  ${o} = bitcast<u32>(v.y);
}`,
        vec3i: ge([he])`(v) {
  ${o} = bitcast<u32>(v.x);
  ${o} = bitcast<u32>(v.y);
  ${o} = bitcast<u32>(v.z);
}`,
        vec4i: ge([ee])`(v) {
  ${o} = bitcast<u32>(v.x);
  ${o} = bitcast<u32>(v.y);
  ${o} = bitcast<u32>(v.z);
  ${o} = bitcast<u32>(v.w);
}`,
        vec2u: ge([te])`(v) {
  ${o} = v.x;
  ${o} = v.y;
}`,
        vec3u: ge([j])`(v) {
  ${o} = v.x;
  ${o} = v.y;
  ${o} = v.z;
}`,
        vec4u: ge([K])`(v) {
  ${o} = v.x;
  ${o} = v.y;
  ${o} = v.z;
  ${o} = v.w;
}`,
        "vec2<bool>": ge([lt])`(v) {
  ${o} = u32(v.x);
  ${o} = u32(v.y);
}`,
        "vec3<bool>": ge([mt])`(v) {
  ${o} = u32(v.x);
  ${o} = u32(v.y);
  ${o} = u32(v.z);
}`,
        "vec4<bool>": ge([dt])`(v) {
  ${o} = u32(v.x);
  ${o} = u32(v.y);
  ${o} = u32(v.z);
  ${o} = u32(v.w);
}`,
        mat2x2f: ge([It])`(m) {
  ${o} = bitcast<u32>(m[0][0]);
  ${o} = bitcast<u32>(m[0][1]);
  ${o} = bitcast<u32>(m[1][0]);
  ${o} = bitcast<u32>(m[1][1]);
}`,
        mat3x3f: ge([Et])`(m) {
  ${o} = bitcast<u32>(m[0][0]);
  ${o} = bitcast<u32>(m[0][1]);
  ${o} = bitcast<u32>(m[0][2]);
  ${o} = 0u;
  ${o} = bitcast<u32>(m[1][0]);
  ${o} = bitcast<u32>(m[1][1]);
  ${o} = bitcast<u32>(m[1][2]);
  ${o} = 0u;
  ${o} = bitcast<u32>(m[2][0]);
  ${o} = bitcast<u32>(m[2][1]);
  ${o} = bitcast<u32>(m[2][2]);
  ${o} = 0u;
}`,
        mat4x4f: ge([Le])`(m) {
  ${o} = bitcast<u32>(m[0][0]);
  ${o} = bitcast<u32>(m[0][1]);
  ${o} = bitcast<u32>(m[0][2]);
  ${o} = bitcast<u32>(m[0][3]);
  ${o} = bitcast<u32>(m[1][0]);
  ${o} = bitcast<u32>(m[1][1]);
  ${o} = bitcast<u32>(m[1][2]);
  ${o} = bitcast<u32>(m[1][3]);
  ${o} = bitcast<u32>(m[2][0]);
  ${o} = bitcast<u32>(m[2][1]);
  ${o} = bitcast<u32>(m[2][2]);
  ${o} = bitcast<u32>(m[2][3]);
  ${o} = bitcast<u32>(m[3][0]);
  ${o} = bitcast<u32>(m[3][1]);
  ${o} = bitcast<u32>(m[3][2]);
  ${o} = bitcast<u32>(m[3][3]);
}`,
      };
    for (let [s, a] of Object.entries(i))
      a.$name(`serialize${s[0].toLocaleUpperCase()}${s.slice(1)}`).$uses({
        dataBlockIndex: e,
        nextByteIndex: n,
        dataBuffer: r,
      });
    return { dataBlockIndex: e, dataByteIndex: t, dataBufferSlot: r, serializerMap: i };
  }
  var el;
  function oy() {
    return (el || (el = aS()), el);
  }
  function iy(e) {
    return `(${e.map((t, r) => `_arg_${r}`).join(", ")})`;
  }
  function sy(e, t) {
    var i;
    let { serializerMap: r, dataBufferSlot: n } = oy(),
      o = r[e.type];
    if (o) return o.with(n, t);
    if (Y(e)) {
      let s = Object.keys(e.propTypes),
        a = Object.values(e.propTypes),
        c = ay(a, t);
      return ge([e])`(arg) {\n  propsSerializer(${s.map((u) => `arg.${u}`).join(", ")});\n}`
        .$uses({ propsSerializer: c })
        .$name(`${(i = w(e)) != null ? i : "struct"}Serializer`);
    }
    if (re(e)) {
      let s = e.elementType,
        a = e.elementCount,
        c = sy(s, t);
      return ge([e])`(arg) {\n${Array.from(
        { length: a },
        (u, f) => `  elementSerializer(arg[${f}]);`,
      ).join(`
`)}\n}`
        .$uses({ elementSerializer: c })
        .$name("arraySerializer");
    }
    throw new Error(`Cannot serialize data of type ${e.type}`);
  }
  function ay(e, t) {
    let r = {},
      n = ge(e),
      o = iy(e),
      i = e.map((s, a) => ((r[`serializer${a}`] = sy(s, t)), `  serializer${a}(_arg_${a});`)).join(`
`);
    return n`${o} {\n${i}\n}`.$uses(r).$name("compoundSerializer");
  }
  function cy(e, t, r, n, o) {
    let i = t.map(V).reduce((f, p) => f + p, 0);
    if (i > o.logSizeLimit)
      throw new Error(
        `Logged data needs to fit in ${o.logSizeLimit} bytes (one of the logs requires ${i} bytes). Consider increasing the limit by passing appropriate options to tgpu.init().`,
      );
    let { dataBlockIndex: s, dataByteIndex: a } = oy(),
      c = ay(t, r).$name(`log${e}serializer`),
      u = iy(t);
    return ge(t)`${u} {
  dataBlockIndex = atomicAdd(&indexBuffer, 1);
  if (dataBlockIndex >= ${o.logCountLimit}) {
    return;
  }
  dataBuffer[dataBlockIndex].id = ${e};
  dataByteIndex = 0;

  compoundSerializer${u};
}`
      .$uses({
        indexBuffer: n,
        dataBuffer: r,
        dataBlockIndex: s,
        dataByteIndex: a,
        compoundSerializer: c,
      })
      .$name(`log${e}`);
  }
  var cS = { logCountLimit: 64, logSizeLimit: 252, messagePrefix: " GPU " },
    uy = b("/* console.log() */", we, "runtime"),
    Bu = class {
      get logResources() {}
      generateLog() {
        return (!1, uy);
      }
    },
    Bn,
    Zi,
    _a,
    Ji,
    es,
    ka,
    tl,
    Lu = class {
      constructor(t) {
        I(this, ka);
        I(this, Bn);
        I(this, Zi);
        I(this, _a, 1);
        I(this, Ji);
        I(this, es);
        (T(this, Ji, t), T(this, Bn, { ...cS, ...t[l].logOptions }), T(this, Zi, new Map()));
      }
      generateLog(t, r, n) {
        if (Uu.$ === "vertex") return (!1, uy);
        let o = Is(this, _a)._++,
          i = n
            .map((p) => {
              var y;
              if (p.dataType === Q) return p;
              let h = (y = Cr(t, [p], [Vr(p.dataType)])) == null ? void 0 : y[0];
              return (
                ne(
                  h,
                  `Internal error. Expected type ${p.dataType} to be convertible to ${Vr(p.dataType)}`,
                ),
                h
              );
            })
            .map(pm),
          s = i.filter((p) => p.dataType !== Q),
          { dataBuffer: a, indexBuffer: c } = z(this, ka, tl).call(this),
          u = cy(
            o,
            s.map((p) => p.dataType),
            a,
            c,
            d(this, Bn),
          ),
          f = b(_`${t.resolve(u).value}(${s})`, we, "runtime");
        return (
          d(this, Zi).set(o, {
            op: r,
            argTypes: i.map((p) =>
              (p == null ? void 0 : p.dataType) === Q
                ? p == null
                  ? void 0
                  : p.value
                : p == null
                  ? void 0
                  : p.dataType,
            ),
          }),
          f
        );
      }
      get logResources() {
        return d(this, _a) === 1
          ? void 0
          : { ...z(this, ka, tl).call(this), options: d(this, Bn), logIdToMeta: d(this, Zi) };
      }
    };
  ((Bn = new WeakMap()),
    (Zi = new WeakMap()),
    (_a = new WeakMap()),
    (Ji = new WeakMap()),
    (es = new WeakMap()),
    (ka = new WeakSet()),
    (tl = function () {
      if (!d(this, es)) {
        let t = Oc({ id: k, serializedData: yr(k, Math.ceil(d(this, Bn).logSizeLimit / 4)) }).$name(
          "SerializedLogData",
        );
        T(this, es, {
          dataBuffer: d(this, Ji)
            .createMutable(yr(t, d(this, Bn).logCountLimit))
            .$name("dataBuffer"),
          indexBuffer: d(this, Ji).createMutable(Ou(k)).$name("indexBuffer"),
        });
      }
      return d(this, es);
    }));
  function fy(e) {
    return (e == null ? void 0 : e.resourceType) === "shellless-impl";
  }
  function py(e, t) {
    let r = Xt(t, "normal");
    return {
      [l]: !0,
      [$e]: r,
      resourceType: "shellless-impl",
      argTypes: e,
      [F](n) {
        return r.resolve(n, e, void 0);
      },
      toString() {
        var n;
        return `fn*:${(n = w(r)) != null ? n : "<unnamed>"}(${e.map((o) => o.toString()).join(", ")})`;
      },
    };
  }
  var uS = new RegExp(`[${[...Hc].join("")}]+`, "ug"),
    ly = /[.\p{XID_Continue}]/u;
  function rl(e) {
    let r = pS(e)
        .split(uS)
        .filter((o) => o !== ""),
      n = "";
    for (let o = 0; o < r.length; o++) {
      let i = r[o],
        s = r[o + 1];
      (ne(i), (n += i), fS(i, s) && (n += " "));
    }
    return n;
  }
  function fS(e, t) {
    if (t === void 0) return !1;
    let r = e.at(-1),
      n = t.at(0);
    return (
      ne(
        (r == null ? void 0 : r.length) === 1 && (n == null ? void 0 : n.length) === 1,
        "Expected tokens during minification to not be empty.",
      ),
      !!((ly.test(r) && ly.test(n)) || ["//", "/*", "*/"].includes(`${r}${n}`))
    );
  }
  function pS(e) {
    let t = "",
      r = 0,
      n = 0;
    for (; n < e.length;) {
      if (e.startsWith("//", n)) {
        for (t += `${e.slice(r, n)} `, n += 2; n < e.length && !na.has(e.charAt(n));) n += 1;
        r = n;
        continue;
      }
      if (e.startsWith("/*", n)) {
        t += `${e.slice(r, n)} `;
        let o = 1;
        for (n += 2; n < e.length && o > 0;)
          e.startsWith("/*", n)
            ? ((o += 1), (n += 2))
            : e.startsWith("*/", n)
              ? ((o -= 1), (n += 2))
              : (n += 1);
        if (o > 0)
          throw new SyntaxError(
            "Block comment opening without corresponding closing found during minification.",
          );
        r = n;
        continue;
      }
      if (e.startsWith("*/", n))
        throw new SyntaxError(
          "Block comment closing without corresponding opening found during minification.",
        );
      n += 1;
    }
    return t + e.slice(r);
  }
  var ol = "#CATCHALL#",
    il = class {
      constructor() {
        m(this, "_stack", []);
        m(this, "_itemDepth", 0);
      }
      get itemDepth() {
        return this._itemDepth;
      }
      get topItem() {
        let t = this._stack[this._stack.length - 1];
        if (!t || t.type !== "item")
          throw new Error("Internal error, expected item layer to be on top.");
        return t;
      }
      get topFunctionScope() {
        return this._stack.findLast((t) => t.type === "functionScope");
      }
      get topBlockScope() {
        return this._stack.findLast((t) => t.type === "blockScope");
      }
      get blockDepth() {
        let t = 0;
        for (let r = this._stack.length - 1; r >= 0; --r) {
          let n = this._stack[r];
          if ((n == null ? void 0 : n.type) === "functionScope") break;
          (n == null ? void 0 : n.type) === "blockScope" && t++;
        }
        return t;
      }
      pushItem() {
        (this._itemDepth++, this._stack.push({ type: "item", usedSlots: new Set() }));
      }
      pushSlotBindings(t) {
        this._stack.push({ type: "slotBinding", bindingMap: new WeakMap(t) });
      }
      pushFunctionScope(t, r, n, o) {
        let i = {
          type: "functionScope",
          functionType: t,
          argAccess: r,
          returnType: n,
          externalMap: o,
          externalSnippets: new Map(),
          reportedReturnTypes: new Set(),
          placeholderForVariable: new Map(),
          modifiedVariables: new Set(),
        };
        return (this._stack.push(i), i);
      }
      pushBlockScope() {
        this._stack.push({
          type: "blockScope",
          takenLocalIdentifiers: new Set(),
          declarations: new Map(),
          externals: new Map(),
        });
      }
      pop(t) {
        let r = this._stack[this._stack.length - 1];
        if (!r || (t && r.type !== t))
          throw new Error(`Internal error, expected a ${t} layer to be on top.`);
        let n = this._stack.pop();
        return (t === "item" && this._itemDepth--, n);
      }
      readSlot(t) {
        for (let r = this._stack.length - 1; r >= 0; --r) {
          let n = this._stack[r];
          if ((n == null ? void 0 : n.type) === "item") n.usedSlots.add(t);
          else if ((n == null ? void 0 : n.type) === "slotBinding") {
            let o = n.bindingMap.get(t);
            if (o !== void 0) return o;
          } else if (!(
            (n == null ? void 0 : n.type) === "functionScope" ||
            (n == null ? void 0 : n.type) === "blockScope"
          ))
            throw new Error("Unknown layer type.");
        }
        return t.defaultValue;
      }
      getSnippetById(t) {
        var r;
        for (let n = this._stack.length - 1; n >= 0; --n) {
          let o = this._stack[n];
          if ((o == null ? void 0 : o.type) === "functionScope") {
            let i = o.argAccess[t];
            if (i) return i();
            let s = o.externalSnippets.get(t);
            if (s) return s;
            if (Object.hasOwn(o.externalMap, t)) {
              let a = o.externalMap[t];
              Sr(a) && w(a) === void 0 && P(a, t.replaceAll(".", "_"));
              let c = Ke(a);
              return (o.externalSnippets.set(t, c), c);
            }
            return;
          }
          if ((o == null ? void 0 : o.type) === "blockScope") {
            let i = (r = o.declarations.get(t)) != null ? r : o.externals.get(t);
            if (i !== void 0) return i;
          }
        }
      }
      isIdentifierTakenLocally(t) {
        for (let r = this._stack.length - 1; r >= 0; --r) {
          let n = this._stack[r];
          if ((n == null ? void 0 : n.type) === "functionScope") return !1;
          if ((n == null ? void 0 : n.type) === "blockScope" && n.takenLocalIdentifiers.has(t))
            return !0;
        }
        return !1;
      }
      isIdentifierTakenInCallStack(t) {
        for (let r = this._stack.length - 1; r >= 0; --r) {
          let n = this._stack[r];
          if ((n == null ? void 0 : n.type) === "blockScope" && n.takenLocalIdentifiers.has(t))
            return !0;
        }
        return !1;
      }
      defineBlockVariable(t, r) {
        if (r.dataType === Q) throw Error(`Tried to define variable '${t}' of unknown type`);
        for (let n = this._stack.length - 1; n >= 0; --n) {
          let o = this._stack[n];
          if ((o == null ? void 0 : o.type) === "blockScope") {
            o.declarations.set(t, r);
            return;
          }
        }
        throw new Error("No block scope found to define a variable in.");
      }
      setBlockExternals(t) {
        for (let r = this._stack.length - 1; r >= 0; --r) {
          let n = this._stack[r];
          if ((n == null ? void 0 : n.type) === "blockScope") {
            Object.entries(t).forEach(([o, i]) => {
              n.externals.set(o, i);
            });
            return;
          }
        }
        throw new Error("No block scope found to set externals in.");
      }
      clearBlockExternals() {
        for (let t = this._stack.length - 1; t >= 0; --t) {
          let r = this._stack[t];
          if ((r == null ? void 0 : r.type) === "blockScope") {
            r.externals.clear();
            return;
          }
        }
        throw new Error("No block scope found to clear externals in.");
      }
    },
    rs = [
      "",
      "  ",
      "    ",
      "      ",
      "        ",
      "          ",
      "            ",
      "              ",
      "                ",
    ],
    nl = rs.length - 1,
    sl = class {
      constructor() {
        m(this, "identLevel", 0);
      }
      get pre() {
        var t;
        return (t = rs[this.identLevel]) != null
          ? t
          : rs[nl].repeat(this.identLevel / nl) + rs[this.identLevel % nl];
      }
      indent() {
        let t = this.pre;
        return (this.identLevel++, t);
      }
      dedent() {
        return (this.identLevel--, this.pre);
      }
      withResetLevel(t) {
        let r = this.identLevel;
        this.identLevel = 0;
        try {
          return t();
        } finally {
          this.identLevel = r;
        }
      }
    };
  function ts(e, t, r = "argument") {
    let n = !1;
    return {
      name: e,
      access: () => ((n = !0), b(e, t, r, !1)),
      decoratedType: t,
      get used() {
        return n;
      },
    };
  }
  function my(e, t) {
    return () => {
      let r = e();
      if (r) return Ur(r, t);
    };
  }
  var dy, Vt, To, Pa, ns, rn, Ln, Aa, Nn, al, cl;
  dy = l;
  var Ca = class {
    constructor(t) {
      I(this, Nn);
      I(this, Vt);
      m(this, "_indentController", new sl());
      m(this, "_itemStateStack", new il());
      I(this, To, []);
      m(this, "_declarations", []);
      m(this, "_varyingLocations");
      I(this, Pa, new WeakSet());
      I(this, ns);
      m(this, "gen");
      m(this, dy, { itemStateStack: this._itemStateStack });
      m(this, "bindGroupLayoutsToPlaceholderMap", new Map());
      m(this, "_nextFreeLayoutPlaceholderIdx", 0);
      m(this, "fixedBindings", []);
      I(this, rn, new Ea());
      m(this, "enableExtensions");
      m(this, "expectedType");
      I(this, Ln);
      I(this, Aa, 0);
      var r;
      ((this.enableExtensions = t.enableExtensions),
        T(this, ns, t.root ? new Lu(t.root) : new Bu()),
        T(this, Vt, t.namespace[l]),
        (this.gen = (r = t.shaderGenerator) != null ? r : new ou()),
        this.gen.initGenerator(this));
    }
    get varyingLocations() {
      return this._varyingLocations;
    }
    registerImmediate(t) {
      var r, n;
      if (d(this, Ln) !== void 0 && d(this, Ln) !== t)
        throw new Error(
          `Cannot use both immediate variables '${(r = w(d(this, Ln))) != null ? r : "<unnamed>"}' and '${(n = w(t)) != null ? n : "<unnamed>"}' in a single shader. At most one immediate variable is allowed per resolution.`,
        );
      T(this, Ln, t);
    }
    get usedImmediate() {
      return d(this, Ln);
    }
    isIdentifierBanned(t) {
      return Ac.has(t);
    }
    isIdentifierTaken(t, r) {
      return (
        Ac.has(t) ||
        Bm.has(t) ||
        zm.has(t) ||
        d(this, Vt).takenGlobalIdentifiers.has(t) ||
        (r === "block"
          ? this._itemStateStack.isIdentifierTakenLocally(t)
          : this._itemStateStack.isIdentifierTakenInCallStack(t))
      );
    }
    makeUniqueIdentifier(t = "item", r) {
      if (r === "block" && mi(t).success && !this.isIdentifierTaken(t, r))
        return (this.reserveIdentifier(t, "block"), t);
      let n = Lm(t),
        o = 0,
        i = d(this, Vt).strategy === "random",
        s = i ? `${n}_${Is(this, Aa)._++}` : n;
      for (; this.isIdentifierTaken(s, r);) s = i ? `${n}_${Is(this, Aa)._++}` : `${n}_${++o}`;
      return (this.reserveIdentifier(s, r), s);
    }
    reserveIdentifier(t, r) {
      if (r === "block") {
        let n = this._itemStateStack.topBlockScope;
        if (n) {
          n.takenLocalIdentifiers.add(t);
          return;
        }
      }
      d(this, Vt).takenGlobalIdentifiers.add(t);
    }
    get pre() {
      return this._indentController.pre;
    }
    get topFunctionScope() {
      return this._itemStateStack.topFunctionScope;
    }
    get topFunctionReturnType() {
      let t = this._itemStateStack.topFunctionScope;
      return (ne(t, "Internal error, expected function scope to be present."), t.returnType);
    }
    get shelllessRepo() {
      return d(this, Vt).shelllessRepo;
    }
    get blockDepth() {
      return this._itemStateStack.blockDepth;
    }
    indent() {
      return this._indentController.indent();
    }
    dedent() {
      return this._indentController.dedent();
    }
    getDedented(t) {
      return t
        .replaceAll(
          `
${rs[1]}`,
          `
`,
        )
        .replaceAll(new RegExp(`^${rs[1]}`, "g"), "");
    }
    withResetIndentLevel(t) {
      return this._indentController.withResetLevel(t);
    }
    getById(t) {
      let r = this._itemStateStack.getSnippetById(t);
      return r === void 0 ? null : r;
    }
    defineVariable(t, r) {
      this._itemStateStack.defineBlockVariable(t, r);
    }
    reportReturnType(t) {
      let r = this._itemStateStack.topFunctionScope;
      (ne(r, "Internal error, expected function scope to be present."),
        r.reportedReturnTypes.add(t));
    }
    pushBlockScope() {
      this._itemStateStack.pushBlockScope();
    }
    popBlockScope() {
      this._itemStateStack.pop("blockScope");
    }
    setBlockExternals(t) {
      this._itemStateStack.setBlockExternals(t);
    }
    clearBlockExternals() {
      this._itemStateStack.clearBlockExternals();
    }
    generateLog(t, r) {
      return d(this, ns).generateLog(this, t, r);
    }
    get logResources() {
      return d(this, ns).logResources;
    }
    resolveFunction(t) {
      try {
        let r = this._itemStateStack.pushFunctionScope(
          t.functionType,
          {},
          t.returnType,
          t.externalMap,
        );
        this._itemStateStack.pushBlockScope();
        let n = [];
        if (t.entryInput) {
          let { dataSchema: s, positionalArgs: a } = t.entryInput,
            c = t.params[0],
            u = s ? ts(this.makeUniqueIdentifier("_arg_0", "block"), s) : void 0;
          if ((u && n.push(u), (c == null ? void 0 : c.type) === Qn.destructuredObject))
            for (let { name: f, alias: p } of c.props) {
              let h = a.find((y) => y.schemaKey === f);
              if (h) {
                let y = ts(this.makeUniqueIdentifier(p, "block"), h.type);
                (n.push(y), (r.argAccess[p] = y.access));
              } else u && (r.argAccess[p] = my(u.access, f));
            }
          else if ((c == null ? void 0 : c.type) === Qn.identifier) {
            let f = [];
            for (let h of a) {
              let y = this.makeUniqueIdentifier(h.schemaKey, "block"),
                g = ts(y, h.type);
              (n.push(g), f.push({ schemaKey: h.schemaKey, arg: g.access }));
            }
            let p = new hi(u == null ? void 0 : u.access, f);
            r.argAccess[c.name] = () => b("N/A", p, "argument");
          } else
            for (let f of a) {
              let p = this.makeUniqueIdentifier(`_arg_${f.schemaKey}`, "block"),
                h = ts(p, f.type);
              (n.push(h), (r.argAccess[p] = h.access));
            }
        } else
          for (let [s, a] of t.argTypes.entries()) {
            let c = t.params[s],
              u = Se(a)
                ? a.addressSpace === "storage"
                  ? a.access === "read"
                    ? "readonly"
                    : "mutable"
                  : a.addressSpace
                : "argument";
            switch (c == null ? void 0 : c.type) {
              case Qn.identifier: {
                let f = ts(this.makeUniqueIdentifier(c.name, "block"), a, u);
                (n.push(f), (r.argAccess[c.name] = f.access));
                break;
              }
              case Qn.destructuredObject: {
                let f = ts(this.makeUniqueIdentifier(`_arg_${s}`, "block"), a, u);
                n.push(f);
                for (let { name: p, alias: h } of c.props) r.argAccess[h] = my(f.access, p);
                break;
              }
              case void 0:
                a instanceof Mt ||
                  n.push({
                    name: this.makeUniqueIdentifier(`_arg_${s}`, "block"),
                    access: () => {
                      throw new Error(
                        "Unreachable: Accessing an argument that wasn't named in the function signature",
                      );
                    },
                    decoratedType: a,
                    used: !1,
                  });
            }
          }
        let o,
          i = this.gen.functionDefinition({
            functionType: t.functionType,
            name: t.name,
            workgroupSize: t.workgroupSize,
            args: n,
            body: t.body,
            determineReturnType: () => {
              if (o) return o;
              if (
                ((o = t.returnType),
                o instanceof Mt &&
                  (Y(r.reportedReturnTypes.values().next().value)
                    ? (o = o.completeStruct)
                    : (o = void 0)),
                !o)
              ) {
                let s = [...r.reportedReturnTypes];
                if (s.length === 0) o = we;
                else {
                  let a = Sc(s);
                  a && !a.hasImplicitConversions && (o = a.targetType);
                }
                if (!o)
                  throw new Error(
                    `Expected function to have a single return type, got [${s.join(", ")}]. Cast explicitly to the desired type.`,
                  );
                ((o = st(o)),
                  (t.functionType === "vertex" || t.functionType === "fragment") && (o = Kr(o)));
              }
              return o;
            },
          });
        if (!o) throw new Error("Failed to determine return type");
        return { code: i, returnType: o };
      } finally {
        (this._itemStateStack.pop("blockScope"), this._itemStateStack.pop("functionScope"));
      }
    }
    addDeclaration(t, r) {
      this._declarations.push({ name: r, code: t });
    }
    get declarations() {
      return this._declarations;
    }
    allocateLayoutEntry(t) {
      let r = this.bindGroupLayoutsToPlaceholderMap,
        n = r.get(t);
      return (
        n || ((n = `#BIND_GROUP_LAYOUT_${this._nextFreeLayoutPlaceholderIdx++}#`), r.set(t, n)), n
      );
    }
    allocateFixedEntry(t, r) {
      let n = this.fixedBindings.length,
        o = { layoutEntry: t, resource: r };
      return (
        this.fixedBindings.push(o),
        this.report(Au, { binding: o, entryStage: "none" }),
        { group: ol, binding: n }
      );
    }
    get rootProbes() {
      return d(this, rn);
    }
    report(t, r) {
      d(this, rn).report(t, r);
    }
    withProbeTransform(t, r, n) {
      return d(this, rn).withTransform(t, r, n);
    }
    withShaderStage(t, r) {
      let n = (o) => (o.entryStage === "none" ? { ...o, entryStage: t } : o);
      return this.withSlots([[Uu, t]], () => this.withProbeTransform(Au, n, r));
    }
    readSlot(t) {
      let r = this._itemStateStack.readSlot(t);
      if (r === void 0) throw new hc(t);
      return r;
    }
    withSlots(t, r) {
      if (t.length === 0) return r();
      this._itemStateStack.pushSlotBindings(t);
      try {
        return r();
      } finally {
        this._itemStateStack.pop("slotBinding");
      }
    }
    withVaryingLocations(t, r) {
      this._varyingLocations = t;
      try {
        return r();
      } finally {
        this._varyingLocations = void 0;
      }
    }
    withRenamed(t, r, n) {
      if (!r) return n();
      let o = w(t);
      try {
        return (P(t, r), n());
      } finally {
        o && P(t, o);
      }
    }
    unwrap(t) {
      if (Go(t))
        return this.withRenamed(t[nt].inner, w(t), () =>
          this.withSlots(t[nt].pairs, () => this.unwrap(t[nt].inner)),
        );
      let r = t;
      for (;;)
        if (zs(r)) r = this.readSlot(r);
        else if (Bs(r)) r = this._getOrCompute(r);
        else break;
      return r;
    }
    _getOrCompute(t) {
      var n;
      let r = (n = d(this, Vt).memoizedLazy.get(t)) != null ? n : [];
      this._itemStateStack.pushItem();
      try {
        for (let s of r) if (z(this, Nn, cl).call(this, s.slotToValueMap)) return s.result;
        this.pushMode(new Ft());
        let o;
        try {
          o = t[l].compute();
        } finally {
          this.popMode("normal");
        }
        let i = new Map();
        for (let s of this._itemStateStack.topItem.usedSlots)
          i.set(s, this._itemStateStack.readSlot(s));
        return (r.push({ slotToValueMap: i, result: o }), d(this, Vt).memoizedLazy.set(t, r), o);
      } catch (o) {
        throw o instanceof kr ? o.appendToTrace(t) : new kr(o, [t]);
      } finally {
        this._itemStateStack.pop("item");
      }
    }
    _getOrInstantiate(t) {
      var n;
      let r = (n = d(this, Vt).memoizedResolves.get(t)) != null ? n : [];
      this._itemStateStack.pushItem();
      try {
        for (let c of r)
          if (z(this, Nn, cl).call(this, c.slotToValueMap))
            return (c.probes && z(this, Nn, al).call(this, c.probes), c.result);
        let o = new Ea(),
          i = d(this, rn);
        T(this, rn, o);
        let s;
        try {
          if (qt(t)) s = b(this.gen.emitTypeAnnotation(t), we, "runtime");
          else if (Bs(t) || zs(t)) s = this.resolve(this.unwrap(t));
          else if (Pf(t)) s = t[F](this);
          else if (vr(t)) {
            let c = d(this, Vt).shelllessRepo.get(t, void 0);
            if (!c)
              throw new Error(
                `Couldn't resolve ${t.name}. Make sure it's a function that accepts no arguments, or call it from another TypeGPU function.`,
              );
            return this.withResetIndentLevel(() => this.resolve(c));
          } else throw new TypeError(`Unresolvable internal value: ${ft(t)}`);
        } finally {
          (T(this, rn, i), z(this, Nn, al).call(this, o));
        }
        let a = new Map();
        for (let c of this._itemStateStack.topItem.usedSlots)
          a.set(c, this._itemStateStack.readSlot(c));
        return (
          r.push({ slotToValueMap: a, result: s, probes: o.isEmpty ? void 0 : o }),
          d(this, Vt).memoizedResolves.set(t, r),
          s
        );
      } catch (o) {
        throw o instanceof kr ? o.appendToTrace(t) : new kr(o, [t]);
      } finally {
        this._itemStateStack.pop("item");
      }
    }
    resolve(t, r) {
      if (typeof t == "string") {
        if (!r || r === Q)
          throw new Error(
            `Strings cannot be injected into WGSL directly (tried to inject '${t}'). Look for TypeGPU APIs that cover your use-case, or resort to using tgpu['~unstable'].rawCodeSnippet for raw code injection.`,
          );
        return b(t, r, "runtime");
      }
      if ((Ti(t) || fy(t)) && !Go(t)) {
        if (d(this, Pa).has(t) && !d(this, Vt).memoizedResolves.has(t))
          throw new Error(`Recursive function ${t} detected. Recursion is not allowed on the GPU.`);
        d(this, Pa).add(t);
      }
      if (Go(t))
        return this.withRenamed(t[nt].inner, w(t), () =>
          this.withSlots(t[nt].pairs, () => this.resolve(t[nt].inner, r)),
        );
      if (R(t) || vr(t)) {
        if (this._itemStateStack.itemDepth === 0)
          try {
            this.pushMode(new uc());
            let n = mc(this, () => this._getOrInstantiate(t));
            return b(
              `${this._declarations.map((o) => o.code).join(`

`)}${n.value}`,
              we,
              "runtime",
            );
          } finally {
            this.popMode("codegen");
          }
        return this._getOrInstantiate(t);
      }
      if (typeof t == "number") {
        let n = r != null ? r : At(t).dataType;
        return (
          ne(n !== Q, "Schema has to be known for resolving numbers"), this.gen.numericLiteral(t, n)
        );
      }
      if (typeof t == "boolean") return b(t ? "true" : "false", q, "constant", !1);
      if (r && re(r)) {
        if (!Array.isArray(t)) throw new U(`Cannot coerce ${t} into value of type '${r}'`);
        if (r.elementCount !== t.length)
          throw new U(`Cannot create value of type '${r}' from an array of length: ${t.length}`);
        return this.gen.typeInstantiation(
          r,
          t.map((n) => b(n, r.elementType, "runtime")),
        );
      }
      if (r && Y(r))
        return this.gen.typeInstantiation(
          r,
          Object.entries(r.propTypes).map(([n, o]) => b(t[n], o, "runtime")),
        );
      throw t === null
        ? new U("'null' is not resolvable. 'null' is only allowed in comptime checks.")
        : new U(`Value ${ft(t)} is not resolvable${r && r !== Q ? ` to type ${ft(r)}` : ""}`);
    }
    resolveSnippet(t) {
      return mn(this.resolve(t.value, t.dataType).value, t);
    }
    pushMode(t) {
      d(this, To).push(t);
    }
    popMode(t) {
      let r = d(this, To).pop();
      t !== void 0 && ne((r == null ? void 0 : r.type) === t, "Unexpected mode");
    }
    get mode() {
      var t;
      return (t = d(this, To)[d(this, To).length - 1]) != null ? t : Af;
    }
  };
  ((Vt = new WeakMap()),
    (To = new WeakMap()),
    (Pa = new WeakMap()),
    (ns = new WeakMap()),
    (rn = new WeakMap()),
    (Ln = new WeakMap()),
    (Aa = new WeakMap()),
    (Nn = new WeakSet()),
    (al = function (t) {
      for (let [r, n] of t.entries()) for (let o of n) this.report(r, o);
    }),
    (cl = function (t) {
      for (let [r, n] of t) if (!r.areEqual(this._itemStateStack.readSlot(r), n)) return !1;
      return !0;
    }));
  function Io(e, t) {
    var $;
    let r = new Ca(t),
      o = (t.config ? r.withSlots(t.config(new kn([])).bindings, () => r.resolve(e)) : r.resolve(e))
        .value,
      i = r.bindGroupLayoutsToPlaceholderMap,
      s = [],
      a = new Set([...i.keys()].map((S) => S.index).filter((S) => S !== void 0)),
      c = ty(a),
      u = [...r.rootProbes.get(Au)],
      f = r.fixedBindings.map((S, v) => [String(v), Zg(S, u)]),
      p = [],
      h = () => {
        let S = c.next().value,
          v = Tu(Object.fromEntries(f));
        return (
          (s[S] = v),
          (o = o.replaceAll(ol, String(S))),
          p.push([ol, String(S)]),
          [
            S,
            new Hi(
              t.root,
              v,
              Object.fromEntries(r.fixedBindings.map((C, B) => [String(B), C.resource])),
            ),
          ]
        );
      },
      y = f.length > 0 ? h() : void 0;
    for (let [S, v] of i.entries()) {
      let C = ($ = S.index) != null ? $ : c.next().value;
      ((s[C] = S), (o = o.replaceAll(v, String(C))), p.push([v, String(C)]));
    }
    t.enableExtensions &&
      t.enableExtensions.length > 0 &&
      (o = `${t.enableExtensions.map((v) => `enable ${v};`).join(`
`)}

${o}`);
    let g = r.declarations.map(({ name: S, code: v }) => ({
      name: S,
      code: p.reduce((C, [B, M]) => C.replaceAll(B, M), v),
    }));
    return (
      t.minify && ((o = rl(o)), (g = g.map((S) => ({ ...S, code: rl(S.code) })))),
      {
        code: o,
        declarations: g,
        usedBindGroupLayouts: s,
        catchall: y,
        logResources: r.logResources,
        usedImmediate: r.usedImmediate,
      }
    );
  }
  var Ru = [k, te, j, K],
    Cz = E({
      name: "bitcastU32toF32",
      normalImpl: (e) => (N(e, Rc), typeof e == "number" ? or(e) : wt.bitcastU32toF32[e.kind](e)),
      codegenImpl: (e, [t], r) => e.gen.emitCall("bitcast", [Ke(r)], [t]),
      signature: (...e) => {
        let t = Ws(e, Ru);
        if (!t) throw new Ce(e, Ru);
        return {
          argTypes: t,
          returnType: X(t[0]) ? (t[0].type === "vec2u" ? L : t[0].type === "vec3u" ? Z : O) : A,
        };
      },
      sideEffects: !1,
    }),
    Pz = E({
      name: "bitcastU32toI32",
      normalImpl: (e) => (N(e, Rc), typeof e == "number" ? ir(e) : wt.bitcastU32toI32[e.kind](e)),
      codegenImpl: (e, [t], r) => e.gen.emitCall("bitcast", [Ke(r)], [t]),
      signature: (...e) => {
        let t = Ws(e, Ru);
        if (!t) throw new Ce(e, Ru);
        return {
          argTypes: t,
          returnType: X(t[0]) ? (t[0].type === "vec2u" ? ue : t[0].type === "vec3u" ? he : ee) : G,
        };
      },
      sideEffects: !1,
    }),
    hy = [A, L, Z, O],
    Az = E({
      name: "bitcastF32toU32",
      normalImpl: (e) => (N(e, Vc), typeof e == "number" ? sr(e) : wt.bitcastF32toU32[e.kind](e)),
      codegenImpl: (e, [t], r) => e.gen.emitCall("bitcast", [Ke(r)], [t]),
      signature: (...e) => {
        let t = Ws(e, hy);
        if (!t) throw new Ce(e, hy);
        return {
          argTypes: t,
          returnType: X(t[0]) ? (t[0].type === "vec2f" ? te : t[0].type === "vec3f" ? j : K) : k,
        };
      },
      sideEffects: !1,
    });
  var Nu = new ArrayBuffer(16),
    Fu = {
      f32: new Float32Array(Nu),
      u32: new Uint32Array(Nu),
      i32: new Int32Array(Nu),
      u16: new Uint16Array(Nu),
    };
  function lS(e, t) {
    if (typeof e == "number") t[0] = e;
    else for (let r = 0; r < e.length; r++) t[r] = e[r];
  }
  function mS(e, t) {
    if (typeof e == "number") t[0] = Ho(e);
    else for (let r = 0; r < e.length; r++) t[r] = Ho(e[r]);
  }
  function dS(e, t) {
    let r = "componentCount" in t ? t.componentCount : 1,
      n = [];
    for (let o = 0; o < r; o++) n.push(e[o]);
    return t(...n);
  }
  function hS(e, t) {
    let r = "componentCount" in t ? t.componentCount : 1,
      n = [];
    for (let o = 0; o < r; o++) n.push(Ds(e[o]));
    return t(...n);
  }
  var gS = (e, t) => {
    let r = "primitive" in e ? e.primitive : e,
      n = "primitive" in t ? t.primitive : t;
    return (o) => (
      r.type === "f16" ? mS(o, Fu.u16) : lS(o, Fu[r.type]),
      n.type === "f16" ? hS(Fu.u16, t) : dS(Fu[n.type], t)
    );
  };
  function H(e, t) {
    return E({
      name: "bitcast",
      normalImpl: gS(e, t),
      codegenImpl: (r, [n]) => r.gen.emitCall("bitcast", [Ke(t)], [n]),
      signature: (r) => {
        let n = Ws([r], [e]);
        if (!n) throw new Ce([r], [e]);
        return { argTypes: n, returnType: t };
      },
      sideEffects: !1,
    });
  }
  var gy = {
    f16: { f16: H(be, be) },
    f32: { f32: H(A, A), i32: H(A, G), u32: H(A, k), vec2h: H(A, Ue) },
    i32: { f32: H(G, A), i32: H(G, G), u32: H(G, k), vec2h: H(G, Ue) },
    u32: { f32: H(k, A), i32: H(k, G), u32: H(k, k), vec2h: H(k, Ue) },
    vec2h: { f32: H(Ue, A), i32: H(Ue, G), u32: H(Ue, k), vec2h: H(Ue, Ue) },
    vec3h: { vec3h: H(We, We) },
    vec2f: { vec2f: H(L, L), vec2i: H(L, ue), vec2u: H(L, te), vec4h: H(L, Oe) },
    vec2i: { vec2f: H(ue, L), vec2i: H(ue, ue), vec2u: H(ue, te), vec4h: H(ue, Oe) },
    vec2u: { vec2f: H(te, L), vec2i: H(te, ue), vec2u: H(te, te), vec4h: H(te, Oe) },
    vec4h: { vec2f: H(Oe, L), vec2i: H(Oe, ue), vec2u: H(Oe, te), vec4h: H(Oe, Oe) },
    vec3f: { vec3f: H(Z, Z), vec3i: H(Z, he), vec3u: H(Z, j) },
    vec3i: { vec3f: H(he, Z), vec3i: H(he, he), vec3u: H(he, j) },
    vec3u: { vec3f: H(j, Z), vec3i: H(j, he), vec3u: H(j, j) },
    vec4f: { vec4f: H(O, O), vec4i: H(O, ee), vec4u: H(O, K) },
    vec4i: { vec4f: H(ee, O), vec4i: H(ee, ee), vec4u: H(ee, K) },
    vec4u: { vec4f: H(K, O), vec4i: H(K, ee), vec4u: H(K, K) },
  };
  function yS(e, t) {
    if ("type" in e && e.type in gy) {
      let r = gy[e.type];
      if ("type" in t && t.type in r) return r[t.type];
    }
    throw new Error(`Incorrect bitcast from ${w(e)} to ${w(t)}.`);
  }
  var ul = Te(yS);
  var yy = { endianness: "little" },
    xy = new ArrayBuffer(4),
    Vu = new en(xy, yy),
    Gu = new lo(xy, yy);
  function Eo(e) {
    return (Vu.seekTo(0), Vu.writeUint32(e), Gu.seekTo(0), Gu);
  }
  function nn(e) {
    return (Vu.seekTo(0), e(Vu), Gu.seekTo(0), k(Gu.readUint32()));
  }
  var wy = E({
      name: "unpack2x16float",
      normalImpl: (e) => {
        let t = Eo(e);
        return L(et(t), et(t));
      },
      signature: { argTypes: [k], returnType: L },
      codegenImpl: (e, [t]) => _`unpack2x16float(${t})`,
      sideEffects: !1,
    }),
    Fz = E({
      name: "pack2x16float",
      normalImpl: (e) =>
        nn((t) => {
          (Je(t, e.x), Je(t, e.y));
        }),
      signature: { argTypes: [L], returnType: k },
      codegenImpl: (e, [t]) => _`pack2x16float(${t})`,
      sideEffects: !1,
    }),
    Rz = E({
      name: "pack2x16snorm",
      normalImpl: (e) => {
        let t = Math.floor(0.5 + 32767 * Re(e.x, -1, 1)),
          r = Math.floor(0.5 + 32767 * Re(e.y, -1, 1));
        return nn((n) => {
          (n.writeInt16(t), n.writeInt16(r));
        });
      },
      signature: { argTypes: [L], returnType: k },
      codegenImpl: (e, [t]) => _`pack2x16snorm(${t})`,
      sideEffects: !1,
    }),
    Vz = E({
      name: "pack2x16unorm",
      normalImpl: (e) => {
        let t = Math.floor(0.5 + 65535 * Re(e.x, 0, 1)),
          r = Math.floor(0.5 + 65535 * Re(e.y, 0, 1));
        return nn((n) => {
          (n.writeUint16(t), n.writeUint16(r));
        });
      },
      signature: { argTypes: [L], returnType: k },
      codegenImpl: (e, [t]) => _`pack2x16unorm(${t})`,
      sideEffects: !1,
    }),
    Gz = E({
      name: "unpack4x8unorm",
      normalImpl: (e) => {
        let t = Eo(e);
        return O(
          t.readUint8() / 255,
          t.readUint8() / 255,
          t.readUint8() / 255,
          t.readUint8() / 255,
        );
      },
      signature: { argTypes: [k], returnType: O },
      codegenImpl: (e, [t]) => e.gen.emitCall("unpack4x8unorm", [], [t]),
      sideEffects: !1,
    }),
    Wz = E({
      name: "unpack4x8snorm",
      normalImpl: (e) => {
        let t = Eo(e);
        return O(
          Math.max(t.readInt8() / 127, -1),
          Math.max(t.readInt8() / 127, -1),
          Math.max(t.readInt8() / 127, -1),
          Math.max(t.readInt8() / 127, -1),
        );
      },
      signature: { argTypes: [k], returnType: O },
      codegenImpl: (e, [t]) => e.gen.emitCall("unpack4x8snorm", [], [t]),
      sideEffects: !1,
    }),
    Dz = E({
      name: "unpack4xI8",
      normalImpl: (e) => {
        let t = Eo(e);
        return ee(t.readInt8(), t.readInt8(), t.readInt8(), t.readInt8());
      },
      signature: { argTypes: [k], returnType: ee },
      codegenImpl: (e, [t]) => e.gen.emitCall("unpack4xI8", [], [t]),
      sideEffects: !1,
    }),
    jz = E({
      name: "unpack4xU8",
      normalImpl: (e) => {
        let t = Eo(e);
        return K(t.readUint8(), t.readUint8(), t.readUint8(), t.readUint8());
      },
      signature: { argTypes: [k], returnType: K },
      codegenImpl: (e, [t]) => e.gen.emitCall("unpack4xU8", [], [t]),
      sideEffects: !1,
    }),
    qz = E({
      name: "unpack2x16snorm",
      normalImpl: (e) => {
        let t = Eo(e);
        return L(Math.max(t.readInt16() / 32767, -1), Math.max(t.readInt16() / 32767, -1));
      },
      signature: { argTypes: [k], returnType: L },
      codegenImpl: (e, [t]) => _`unpack2x16snorm(${t})`,
      sideEffects: !1,
    }),
    Kz = E({
      name: "unpack2x16unorm",
      normalImpl: (e) => {
        let t = Eo(e);
        return L(t.readUint16() / 65535, t.readUint16() / 65535);
      },
      signature: { argTypes: [k], returnType: L },
      codegenImpl: (e, [t]) => _`unpack2x16unorm(${t})`,
      sideEffects: !1,
    }),
    Hz = E({
      name: "pack4x8unorm",
      normalImpl: (e) =>
        nn((t) => {
          (t.writeUint8(Math.floor(0.5 + 255 * Re(e.x, 0, 1))),
            t.writeUint8(Math.floor(0.5 + 255 * Re(e.y, 0, 1))),
            t.writeUint8(Math.floor(0.5 + 255 * Re(e.z, 0, 1))),
            t.writeUint8(Math.floor(0.5 + 255 * Re(e.w, 0, 1))));
        }),
      signature: { argTypes: [O], returnType: k },
      codegenImpl: (e, [t]) => e.gen.emitCall("pack4x8unorm", [], [t]),
      sideEffects: !1,
    }),
    Yz = E({
      name: "pack4x8snorm",
      normalImpl: (e) =>
        nn((t) => {
          (t.writeInt8(Math.floor(0.5 + 127 * Re(e.x, -1, 1))),
            t.writeInt8(Math.floor(0.5 + 127 * Re(e.y, -1, 1))),
            t.writeInt8(Math.floor(0.5 + 127 * Re(e.z, -1, 1))),
            t.writeInt8(Math.floor(0.5 + 127 * Re(e.w, -1, 1))));
        }),
      signature: { argTypes: [O], returnType: k },
      codegenImpl: (e, [t]) => e.gen.emitCall("pack4x8snorm", [], [t]),
      sideEffects: !1,
    }),
    Qz = E({
      name: "pack4xI8",
      normalImpl: (e) =>
        nn((t) => {
          (t.writeInt8(e.x), t.writeInt8(e.y), t.writeInt8(e.z), t.writeInt8(e.w));
        }),
      signature: { argTypes: [ee], returnType: k },
      codegenImpl: (e, [t]) => e.gen.emitCall("pack4xI8", [], [t]),
      sideEffects: !1,
    }),
    Xz = E({
      name: "pack4xU8",
      normalImpl: (e) =>
        nn((t) => {
          (t.writeUint8(e.x), t.writeUint8(e.y), t.writeUint8(e.z), t.writeUint8(e.w));
        }),
      signature: { argTypes: [K], returnType: k },
      codegenImpl: (e, [t]) => e.gen.emitCall("pack4xU8", [], [t]),
      sideEffects: !1,
    }),
    Zz = E({
      name: "pack4xI8Clamp",
      normalImpl: (e) =>
        nn((t) => {
          (t.writeInt8(Re(e.x, -128, 127)),
            t.writeInt8(Re(e.y, -128, 127)),
            t.writeInt8(Re(e.z, -128, 127)),
            t.writeInt8(Re(e.w, -128, 127)));
        }),
      signature: { argTypes: [ee], returnType: k },
      codegenImpl: (e, [t]) => e.gen.emitCall("pack4xI8Clamp", [], [t]),
      sideEffects: !1,
    }),
    Jz = E({
      name: "pack4xU8Clamp",
      normalImpl: (e) =>
        nn((t) => {
          (t.writeUint8(Re(e.x, 0, 255)),
            t.writeUint8(Re(e.y, 0, 255)),
            t.writeUint8(Re(e.z, 0, 255)),
            t.writeUint8(Re(e.w, 0, 255)));
        }),
      signature: { argTypes: [K], returnType: k },
      codegenImpl: (e, [t]) => e.gen.emitCall("pack4xU8Clamp", [], [t]),
      sideEffects: !1,
    });
  var me = (e) => ul(k, A)(e != null ? e : 0),
    Lr = (e) => ul(k, G)(e != null ? e : 0),
    os = (e) => wy(e != null ? e : 0),
    xS = {
      f32: (e) => me(e[0]),
      f16: (e) => os(e[0]).x,
      i32: (e) => Lr(e[0]),
      u32: (e) => {
        var t;
        return (t = e[0]) != null ? t : 0;
      },
      bool: (e) => !!e[0],
      vec2f: (e) => L(me(e[0]), me(e[1])),
      vec3f: (e) => Z(me(e[0]), me(e[1]), me(e[2])),
      vec4f: (e) => O(me(e[0]), me(e[1]), me(e[2]), me(e[3])),
      vec2h(e) {
        let t = os(e[0]);
        return Ue(t.x, t.y);
      },
      vec3h(e) {
        let t = os(e[0]),
          r = os(e[1]);
        return We(t.x, t.y, r.x);
      },
      vec4h(e) {
        let t = os(e[0]),
          r = os(e[1]);
        return Oe(t.x, t.y, r.x, r.y);
      },
      vec2i: (e) => ue(Lr(e[0]), Lr(e[1])),
      vec3i: (e) => he(Lr(e[0]), Lr(e[1]), Lr(e[2])),
      vec4i: (e) => ee(Lr(e[0]), Lr(e[1]), Lr(e[2]), Lr(e[3])),
      vec2u: (e) => {
        var t, r;
        return te((t = e[0]) != null ? t : 0, (r = e[1]) != null ? r : 0);
      },
      vec3u: (e) => {
        var t, r, n;
        return j(
          (t = e[0]) != null ? t : 0,
          (r = e[1]) != null ? r : 0,
          (n = e[2]) != null ? n : 0,
        );
      },
      vec4u: (e) => {
        var t, r, n, o;
        return K(
          (t = e[0]) != null ? t : 0,
          (r = e[1]) != null ? r : 0,
          (n = e[2]) != null ? n : 0,
          (o = e[3]) != null ? o : 0,
        );
      },
      "vec2<bool>": (e) => lt(!!e[0], !!e[1]),
      "vec3<bool>": (e) => mt(!!e[0], !!e[1], !!e[2]),
      "vec4<bool>": (e) => dt(!!e[0], !!e[1], !!e[2], !!e[3]),
      mat2x2f: (e) => It(me(e[0]), me(e[1]), me(e[2]), me(e[3])),
      mat3x3f: (e) =>
        Et(
          me(e[0]),
          me(e[1]),
          me(e[2]),
          me(e[4]),
          me(e[5]),
          me(e[6]),
          me(e[8]),
          me(e[9]),
          me(e[10]),
        ),
      mat4x4f: (e) =>
        Le(
          me(e[0]),
          me(e[1]),
          me(e[2]),
          me(e[3]),
          me(e[4]),
          me(e[5]),
          me(e[6]),
          me(e[7]),
          me(e[8]),
          me(e[9]),
          me(e[10]),
          me(e[11]),
          me(e[12]),
          me(e[13]),
          me(e[14]),
          me(e[15]),
        ),
    };
  function wS(e, t) {
    let r = xS[t.type];
    if (r) return r(e);
    if (Y(t)) {
      let n = Object.keys(t.propTypes),
        o = Object.values(t.propTypes),
        i = fl(e, o);
      return Object.fromEntries(n.map((s, a) => [s, i[a]]));
    }
    if (re(t)) {
      let n = t.elementType,
        o = t.elementCount;
      return fl(
        e,
        Array.from({ length: o }, () => n),
      );
    }
    throw new Error(`Cannot deserialize data of type ${t.type}`);
  }
  function fl(e, t) {
    let r = 0;
    return t.map((n) => {
      if (!St(n)) return n;
      let o = Math.ceil(V(n) / 4),
        i = wS(e.subarray(r, r + o), n);
      return ((r += o), i);
    });
  }
  function bS(e, t) {
    return fl(e, t).map(oc);
  }
  function by(e) {
    let { indexBuffer: t, dataBuffer: r, logIdToMeta: n, options: o } = e;
    (r.read().then((i) => {
      i.filter((s) => s.id).forEach(({ id: s, serializedData: a }) => {
        let { argTypes: c, op: u } = n.get(s),
          f = bS(new Uint32Array(a), c);
        (f.length === 0 && f.push(""),
          u.bind(console)(
            `%c${o.messagePrefix}%c ${f[0]}`,
            "background: #936ff5; color: white;",
            "color: inherit; background: none",
            ...f.slice(1),
          ));
      });
    }),
      t.read().then((i) => {
        i > o.logCountLimit &&
          D.warn(
            "log-limit-exceeded",
            `Log count limit per dispatch (${o.logCountLimit}) exceeded by ${i - o.logCountLimit} calls. Consider increasing the limit by passing appropriate options to tgpu.init().`,
          );
      }),
      r.buffer.clear(),
      t.buffer.clear());
  }
  function vy(e, t, r, n) {
    return new pl(e, t, r, n);
  }
  function is(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "query-set" && !!t[l];
  }
  var $y, Sy, Ua, Fn, _o, Rn, on;
  ((Sy = x), ($y = l));
  var pl = class {
    constructor(t, r, n, o) {
      m(this, "resourceType", "query-set");
      I(this, Ua);
      I(this, Fn, !1);
      I(this, _o, !0);
      I(this, Rn);
      I(this, on);
      m(this, Sy);
      m(this, $y);
      (T(this, Ua, !o),
        (this[x] = {
          type: "query-set",
          device: t.device,
          queryType: r,
          count: n,
          raw: o,
          label: void 0,
        }));
      let i = this;
      this[l] = {
        get readBuffer() {
          return (
            d(i, Rn) ||
              T(
                i,
                Rn,
                i[x].device.createBuffer({
                  size: i.count * BigUint64Array.BYTES_PER_ELEMENT,
                  usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
                }),
              ),
            d(i, Rn)
          );
        },
        get resolveBuffer() {
          return (
            d(i, on) ||
              T(
                i,
                on,
                i[x].device.createBuffer({
                  size: i.count * BigUint64Array.BYTES_PER_ELEMENT,
                  usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
                }),
              ),
            d(i, on)
          );
        },
        materialize: () => {
          if (d(this, Fn)) throw new Error("This QuerySet has been destroyed.");
          let s = this[x];
          return (
            s.raw || (s.raw = s.device.createQuerySet({ type: s.queryType, count: s.count })), s.raw
          );
        },
      };
    }
    get type() {
      return this[x].queryType;
    }
    get count() {
      return this[x].count;
    }
    get querySet() {
      return this[l].materialize();
    }
    get destroyed() {
      return d(this, Fn);
    }
    get available() {
      return d(this, _o);
    }
    $name(t) {
      P(this, t);
      let r = this[x].raw;
      return (r && (r.label = t), this);
    }
    resolve() {
      if (d(this, Fn)) throw new Error("This QuerySet has been destroyed.");
      if (!d(this, _o)) throw new Error("This QuerySet is busy resolving or reading.");
      let t = this[x].device.createCommandEncoder();
      (t.resolveQuerySet(this.querySet, 0, this.count, this[l].resolveBuffer, 0),
        this[x].device.queue.submit([t.finish()]));
    }
    async read() {
      if (!d(this, on)) throw new Error("QuerySet must be resolved before reading.");
      T(this, _o, !1);
      try {
        let t = this[x].device.createCommandEncoder();
        (t.copyBufferToBuffer(
          this[l].resolveBuffer,
          0,
          this[l].readBuffer,
          0,
          this.count * BigUint64Array.BYTES_PER_ELEMENT,
        ),
          this[x].device.queue.submit([t.finish()]));
        let r = this[l].readBuffer;
        await r.mapAsync(GPUMapMode.READ);
        let n = new BigUint64Array(r.getMappedRange().slice());
        return (r.unmap(), Array.from(n));
      } finally {
        T(this, _o, !0);
      }
    }
    destroy() {
      var t, r;
      d(this, Fn) ||
        (T(this, Fn, !0),
        this[x].raw && d(this, Ua) && this[x].raw.destroy(),
        (t = d(this, Rn)) == null || t.destroy(),
        (r = d(this, on)) == null || r.destroy(),
        T(this, Rn, T(this, on, void 0)));
    }
  };
  ((Ua = new WeakMap()),
    (Fn = new WeakMap()),
    (_o = new WeakMap()),
    (Rn = new WeakMap()),
    (on = new WeakMap()));
  function Wu(e, t, r) {
    return e.timestampWrites
      ? { ...e, performanceCallback: t }
      : {
          ...e,
          performanceCallback: t,
          timestampWrites: { querySet: r, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
        };
  }
  function Du(e, t, r) {
    if (!r.enabledFeatures.has("timestamp-query"))
      throw new Error(
        'Timestamp writes require the "timestamp-query" feature to be enabled on GPU device.',
      );
    let n = { querySet: t.querySet };
    return (
      t.beginningOfPassWriteIndex !== void 0 &&
        (n.beginningOfPassWriteIndex = t.beginningOfPassWriteIndex),
      t.endOfPassWriteIndex !== void 0 && (n.endOfPassWriteIndex = t.endOfPassWriteIndex),
      { ...e, timestampWrites: n }
    );
  }
  var Ty = new WeakMap();
  async function $S(e, t) {
    var n, o, i, s;
    if (!e.available) return;
    let r;
    try {
      r = await e.read();
    } catch {
      return;
    }
    for (let { priors: a, callback: c } of t) {
      let u =
          r[
            (o = (n = a.timestampWrites) == null ? void 0 : n.beginningOfPassWriteIndex) != null
              ? o
              : 0
          ],
        f =
          r[(s = (i = a.timestampWrites) == null ? void 0 : i.endOfPassWriteIndex) != null ? s : 1];
      if (u === void 0 || f === void 0)
        throw new Error("QuerySet did not return valid timestamps.");
      try {
        await c(u, f);
      } catch (p) {
        console.error(
          "An error was thrown from a performance callback (withPerformanceCallback). Errors thrown here cannot be caught by the caller, so handle them within the callback itself.",
          p,
        );
      }
    }
  }
  function Iy(e, t) {
    var c;
    let r = (c = t.timestampWrites) == null ? void 0 : c.querySet,
      n = t.performanceCallback;
    if (!r)
      throw new Error("Cannot dispatch workgroups with performance callback without a query set.");
    if (!is(r))
      throw new Error(
        "Performance callback with raw GPUQuerySet is not supported. Use TgpuQuerySet instead.",
      );
    let o = e[l];
    if (o.adopted) return !1;
    let { root: i } = o;
    o.beforeFinish.set(r, (u) => {
      u.resolveQuerySet(i.unwrap(r), 0, r.count, r[l].resolveBuffer, 0);
    });
    let s = Ty.get(e);
    s || ((s = new Map()), Ty.set(e, s));
    let a = s.get(r);
    if (!a) {
      let u = [];
      ((a = u),
        s.set(r, u),
        o.afterSubmit.set(r, () => {
          (s.delete(r), $S(r, u));
        }));
    }
    return (a.some((u) => u.priors === t) ? !1 : a.push({ priors: t, callback: n }), !0);
  }
  var ju = class {
      constructor() {
        m(this, "bindGroups", new Map());
        m(this, "vertexBuffers", new Map());
        m(this, "immediates", new Ta());
        m(this, "currentPipeline");
        m(this, "indexBuffer");
        m(this, "stencilReference");
        m(this, "appliedStencilReference", 0);
        m(this, "version", 0);
        m(this, "rawAccessed", !1);
      }
    },
    qu = class {
      constructor() {
        m(this, "bindGroups", new Map());
        m(this, "immediates", new Ta());
        m(this, "currentPipeline");
        m(this, "version", 0);
        m(this, "rawAccessed", !1);
      }
    };
  function Ku(e, t, r) {
    (fr(t) ? e.bindGroups.set(t.layout, t) : e.bindGroups.set(t, r), e.version++);
  }
  function ss(e, t) {
    e.currentPipeline !== t && ((e.currentPipeline = t), e.version++);
  }
  function SS(e, t, r) {
    let { buffer: n, indexFormat: o, offsetBytes: i, sizeBytes: s } = r;
    hn(n) ? e.setIndexBuffer(t.unwrap(n), o, i, s) : e.setIndexBuffer(n, o, i, s);
  }
  function _y(e, t, r, n, o) {
    let i = new Set(r);
    if (
      (r.forEach((s, a) => {
        if (n && a === n[0]) (e.setBindGroup(a, t.unwrap(n[1])), i.delete(s));
        else {
          let c = o(s);
          c !== void 0 &&
            (i.delete(s), fr(c) ? e.setBindGroup(a, t.unwrap(c)) : e.setBindGroup(a, c));
        }
      }),
      i.size > 0)
    )
      throw new yc(i);
  }
  function vS(e, t, r, n) {
    let o = new Set();
    if (
      (r.forEach((i, s) => {
        let a = n(i);
        !a || !a.buffer
          ? o.add(i)
          : hn(a.buffer)
            ? e.setVertexBuffer(s, t.unwrap(a.buffer), a.offset, a.size)
            : e.setVertexBuffer(s, a.buffer, a.offset, a.size);
      }),
      o.size > 0)
    )
      throw new xc(o);
  }
  function TS(e, t, r, n) {
    var c, u, f;
    let { core: o, priors: i } = r[l],
      s = o.unwrap();
    (e.setPipeline(s.pipeline),
      _y(e, t, s.usedBindGroupLayouts, s.catchall, (p) => {
        var h, y;
        return (y = n.bindGroups.get(p)) != null
          ? y
          : (h = i.bindGroupLayoutMap) == null
            ? void 0
            : h.get(p);
      }),
      vS(e, t, s.usedVertexLayouts, (p) => {
        var g;
        let h = n.vertexBuffers.get(p);
        if (h !== void 0) return h;
        let y = (g = i.vertexLayoutMap) == null ? void 0 : g.get(p);
        return y !== void 0 ? { buffer: y } : void 0;
      }));
    let a = (c = n.indexBuffer) != null ? c : i.indexBuffer;
    if ((a !== void 0 && SS(e, t, a), typeof e.setStencilReference == "function")) {
      let p = (f = (u = n.stencilReference) != null ? u : i.stencilReference) != null ? f : 0;
      (n.rawAccessed || p !== n.appliedStencilReference) &&
        (e.setStencilReference(p), (n.appliedStencilReference = p));
    }
  }
  function IS(e, t, r, n) {
    let { core: o, priors: i } = r[l],
      s = o.unwrap();
    (e.setPipeline(s.pipeline),
      _y(e, t, s.usedBindGroupLayouts, s.catchall, (a) => {
        var c, u;
        return (u = n.bindGroups.get(a)) != null
          ? u
          : (c = i.bindGroupLayoutMap) == null
            ? void 0
            : c.get(a);
      }));
  }
  function ll(e) {
    if (!e)
      throw new Error(
        "No index buffer is set. Call pipeline.withIndexBuffer or pass.setIndexBuffer before drawing indexed geometry.",
      );
  }
  function Ey(e, t) {
    !1;
  }
  function ky(e, t) {
    return !e || e[l].adopted ? !1 : (e[l].afterSubmit.set(t, () => by(t)), !0);
  }
  function Hu(e, t, r, n) {
    (r && !ky(e, r) && Ey(t, "Shader console.log output"),
      n.performanceCallback && !Iy(e, n) && Ey(t, "The performance callback"),
      n.encoder === void 0 && e.submit());
  }
  var ES = {
    render: {
      into: "drawing into a render pass",
      intoRaw: "drawing into a render pass of a raw or wrapped GPUCommandEncoder",
      begin: "beginRenderPass",
    },
    compute: {
      into: "dispatching into a compute pass",
      intoRaw: "dispatching into a compute pass of a raw or wrapped GPUCommandEncoder",
      begin: "beginComputePass",
    },
  };
  function Cy(e, t, r, n, o, i = !1) {
    let s = ES[o];
    (!1,
      !1,
      n &&
        !ky(t, n) &&
        !1 &&
        D.warnOnce(
          "suspicious",
          e,
          "logs",
          `Shader console.log output is ignored when ${s.intoRaw}, since there is no submission to read it back after.`,
        ));
  }
  function Oa(e, t, r, n, o, i = !1) {
    var p;
    let { state: s, rawPass: a } = t,
      { core: c, priors: u } = r[l];
    (ss(s, r), n && ll((p = s.indexBuffer) != null ? p : u.indexBuffer));
    let f = c.unwrap();
    (i ||
      Cy(
        c,
        t.owner,
        !!u.timestampWrites,
        f.logResources,
        "render",
        !!u.colorAttachment || !!u.depthStencilAttachment,
      ),
      (s.rawAccessed || t.appliedVersion !== s.version) &&
        (TS(a, e, r, s), (t.appliedVersion = s.version)),
      f.usedImmediate !== void 0 &&
        s.immediates.write(a, f.usedImmediate, u.immediatesMap, !s.rawAccessed),
      o(a));
  }
  function Ma(e, t, r, n, o = !1) {
    let { state: i, rawPass: s } = t,
      { core: a, priors: c } = r[l];
    ss(i, r);
    let u = a.unwrap();
    (o || Cy(a, t.owner, !!c.timestampWrites, u.logResources, "compute"),
      (i.rawAccessed || t.appliedVersion !== i.version) &&
        (IS(s, e, r, i), (t.appliedVersion = i.version)),
      u.usedImmediate !== void 0 &&
        i.immediates.write(s, u.usedImmediate, c.immediatesMap, !i.rawAccessed),
      n(s));
  }
  var as,
    za,
    ko = class {
      constructor(t) {
        I(this, as, new WeakMap());
        I(this, za);
        T(this, za, t);
      }
      getOrMake(t, ...r) {
        if (d(this, as).has(t)) return d(this, as).get(t);
        let n = d(this, za).call(this, t, ...r);
        return (d(this, as).set(t, n), n);
      }
    };
  ((as = new WeakMap()), (za = new WeakMap()));
  function _S(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "compute-pipeline" && R(t);
  }
  function kS(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "render-pipeline" && R(t);
  }
  function Py(e) {
    return kS(e) || _S(e);
  }
  function cs(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "command-encoder" && R(t);
  }
  function Yu(e) {
    let t = e;
    return (
      ((t == null ? void 0 : t.resourceType) === "render-pass" ||
        (t == null ? void 0 : t.resourceType) === "render-bundle-encoder") &&
      R(t)
    );
  }
  function Qu(e) {
    let t = e;
    return (t == null ? void 0 : t.resourceType) === "compute-pass" && R(t);
  }
  function Ay(e) {
    return typeof (e == null ? void 0 : e.getCurrentTexture) == "function";
  }
  function us(e) {
    let t = e;
    return (
      !R(t) &&
      typeof (t == null ? void 0 : t.beginRenderPass) == "function" &&
      typeof (t == null ? void 0 : t.beginComputePass) == "function"
    );
  }
  function Uy(e) {
    let t = e;
    return (
      !R(t) &&
      typeof (t == null ? void 0 : t.dispatchWorkgroups) == "function" &&
      (t == null ? void 0 : t.beginRenderPass) === void 0
    );
  }
  function Oy(e) {
    let t = e;
    return (
      !R(t) &&
      typeof (t == null ? void 0 : t.executeBundles) == "function" &&
      typeof (t == null ? void 0 : t.draw) == "function"
    );
  }
  function My(e) {
    let t = e;
    return (
      !R(t) &&
      typeof (t == null ? void 0 : t.draw) == "function" &&
      typeof (t == null ? void 0 : t.finish) == "function" &&
      (t == null ? void 0 : t.executeBundles) === void 0 &&
      (t == null ? void 0 : t.beginRenderPass) === void 0 &&
      (t == null ? void 0 : t.dispatchWorkgroups) === void 0
    );
  }
  var zy = new ko((e) => e.createView());
  function Xu(e, t) {
    return zr(t)
      ? zy.getOrMake(e.unwrap(t))
      : ur(t)
        ? e.unwrap(t)
        : Ay(t)
          ? zy.getOrMake(t.getCurrentTexture())
          : t;
  }
  function Zu(e, t) {
    let { querySet: r, beginningOfPassWriteIndex: n, endOfPassWriteIndex: o } = t,
      i = { querySet: is(r) ? e.unwrap(r) : r };
    return (
      n !== void 0 && (i.beginningOfPassWriteIndex = n),
      o !== void 0 && (i.endOfPassWriteIndex = o),
      i
    );
  }
  function Ly(e, t) {
    let { rawEncoder: r, root: n } = e[l],
      o = {};
    return (
      (t == null ? void 0 : t.label) !== void 0 && (o.label = t.label),
      (t == null ? void 0 : t.timestampWrites) !== void 0 &&
        (o.timestampWrites = Zu(n, t.timestampWrites)),
      new Ju(n, r.beginComputePass(o), e)
    );
  }
  function Ny(e, t) {
    let r = new Ju(e, t, void 0);
    return ((r[l].state.rawAccessed = !0), r);
  }
  var By, Ba, La, ml;
  By = l;
  var Ju = class {
    constructor(t, r, n) {
      I(this, La);
      m(this, By);
      m(this, "resourceType", "compute-pass");
      I(this, Ba);
      (T(this, Ba, t),
        (this[l] = { rawPass: r, state: new qu(), owner: n, appliedVersion: void 0 }));
    }
    setPipeline(t) {
      ss(this[l].state, t);
    }
    setBindGroup(t, r) {
      Ku(this[l].state, t, r);
    }
    setImmediates(t, r) {
      this[l].state.immediates.set(t, r);
    }
    dispatchWorkgroups(t, r, n) {
      z(this, La, ml).call(this, (o) => o.dispatchWorkgroups(t, r, n));
    }
    dispatchWorkgroupsIndirect(t, r) {
      let n = Pt(t) ? t : t.buffer,
        o = Or(t, r, su, "dispatchWorkgroupsIndirect");
      z(this, La, ml).call(this, (i) => i.dispatchWorkgroupsIndirect(n, o));
    }
    end() {
      this[l].rawPass.end();
    }
    $name(t) {
      return (P(this, t), (this[l].rawPass.label = t), this);
    }
  };
  ((Ba = new WeakMap()),
    (La = new WeakSet()),
    (ml = function (t) {
      let r = this[l],
        n = r.state.currentPipeline;
      if (!n) throw new Error("Cannot dispatch without a call to pass.setPipeline");
      Ma(d(this, Ba), r, n, t);
    }));
  function CS(e) {
    var n;
    let t,
      r = "all";
    if (
      (zr(e)
        ? (t = e.props.format)
        : ur(e) && ((t = e[l].format), (r = (n = e[l].aspect) != null ? n : "all")),
      t !== void 0)
    )
      return {
        hasDepth: t.includes("depth") && r !== "stencil-only",
        hasStencil: t.includes("stencil") && r !== "depth-only",
      };
  }
  function PS(e, t) {
    var s, a, c, u, f;
    let r = { ...e, view: t },
      n = CS(e.view);
    if (
      n === void 0 &&
      (e.depthLoadOp !== void 0 ||
        e.depthStoreOp !== void 0 ||
        e.stencilLoadOp !== void 0 ||
        e.stencilStoreOp !== void 0)
    )
      return r;
    let { hasDepth: o, hasStencil: i } = n != null ? n : { hasDepth: !0, hasStencil: !1 };
    return (
      o &&
        !e.depthReadOnly &&
        ((s = r.depthLoadOp) != null || (r.depthLoadOp = "clear"),
        (a = r.depthStoreOp) != null || (r.depthStoreOp = "store"),
        (c = r.depthClearValue) != null || (r.depthClearValue = 1)),
      i &&
        !e.stencilReadOnly &&
        ((u = r.stencilLoadOp) != null || (r.stencilLoadOp = "clear"),
        (f = r.stencilStoreOp) != null || (r.stencilStoreOp = "store")),
      r
    );
  }
  function Ry(e, t) {
    let { rawEncoder: r, root: n } = e[l],
      i = {
        colorAttachments: (t.colorAttachments === void 0
          ? []
          : Array.isArray(t.colorAttachments)
            ? t.colorAttachments
            : [t.colorAttachments]
        ).map((s) => {
          var c, u;
          if (s === null) return null;
          let a = {
            ...s,
            loadOp: (c = s.loadOp) != null ? c : "clear",
            storeOp: (u = s.storeOp) != null ? u : "store",
            view: Xu(n, s.view),
          };
          return (s.resolveTarget !== void 0 && (a.resolveTarget = Xu(n, s.resolveTarget)), a);
        }),
      };
    return (
      t.label !== void 0 && (i.label = t.label),
      t.depthStencilAttachment !== void 0 &&
        (i.depthStencilAttachment = PS(
          t.depthStencilAttachment,
          Xu(n, t.depthStencilAttachment.view),
        )),
      t.occlusionQuerySet !== void 0 &&
        (i.occlusionQuerySet = is(t.occlusionQuerySet)
          ? n.unwrap(t.occlusionQuerySet)
          : t.occlusionQuerySet),
      t.timestampWrites !== void 0 && (i.timestampWrites = Zu(n, t.timestampWrites)),
      t.maxDrawCount !== void 0 && (i.maxDrawCount = t.maxDrawCount),
      new ef(n, r.beginRenderPass(i), e)
    );
  }
  function Vy(e, t) {
    return new dl(e, e.device.createRenderBundleEncoder(t), void 0);
  }
  function Gy(e, t) {
    let r = typeof t.executeBundles == "function" ? new ef(e, t, void 0) : new Fa(e, t, void 0);
    return ((r[l].state.rawAccessed = !0), r);
  }
  var Fy, Ra, Co, Na;
  Fy = l;
  var Fa = class {
    constructor(t, r, n) {
      I(this, Co);
      m(this, Fy);
      m(this, "resourceType", "render-bundle-encoder");
      I(this, Ra);
      (T(this, Ra, t),
        (this[l] = { rawPass: r, state: new ju(), owner: n, appliedVersion: void 0 }));
    }
    setPipeline(t) {
      ss(this[l].state, t);
    }
    setBindGroup(t, r) {
      Ku(this[l].state, t, r);
    }
    setVertexBuffer(t, r, n, o) {
      let { state: i } = this[l];
      (i.vertexBuffers.set(t, { buffer: r, offset: n, size: o }), i.version++);
    }
    setIndexBuffer(t, r, n, o) {
      let { state: i } = this[l];
      ((i.indexBuffer = { buffer: t, indexFormat: r, offsetBytes: n, sizeBytes: o }), i.version++);
    }
    setImmediates(t, r) {
      this[l].state.immediates.set(t, r);
    }
    draw(t, r, n, o) {
      z(this, Co, Na).call(this, !1, (i) => i.draw(t, r, n, o));
    }
    drawIndexed(t, r, n, o, i) {
      z(this, Co, Na).call(this, !0, (s) => s.drawIndexed(t, r, n, o, i));
    }
    drawIndirect(t, r) {
      let n = Pt(t) ? t : t.buffer,
        o = Or(t, r, au, "drawIndirect");
      z(this, Co, Na).call(this, !1, (i) => i.drawIndirect(n, o));
    }
    drawIndexedIndirect(t, r) {
      let n = Pt(t) ? t : t.buffer,
        o = Or(t, r, cu, "drawIndexedIndirect");
      z(this, Co, Na).call(this, !0, (i) => i.drawIndexedIndirect(n, o));
    }
    $name(t) {
      return (P(this, t), (this[l].rawPass.label = t), this);
    }
  };
  ((Ra = new WeakMap()),
    (Co = new WeakSet()),
    (Na = function (t, r) {
      let n = this[l],
        o = n.state.currentPipeline;
      if (!o) throw new Error("Cannot draw without a call to pass.setPipeline");
      Oa(d(this, Ra), n, o, t, r);
    }));
  var dl = class extends Fa {
      constructor() {
        super(...arguments);
        m(this, "resourceType", "render-bundle-encoder");
      }
      finish(r) {
        return this[l].rawPass.finish(r);
      }
    },
    ef = class extends Fa {
      constructor() {
        super(...arguments);
        m(this, "resourceType", "render-pass");
      }
      setViewport(r, n, o, i, s, a) {
        this[l].rawPass.setViewport(r, n, o, i, s, a);
      }
      setScissorRect(r, n, o, i) {
        this[l].rawPass.setScissorRect(r, n, o, i);
      }
      setBlendConstant(r) {
        this[l].rawPass.setBlendConstant(r);
      }
      setStencilReference(r) {
        let { state: n } = this[l];
        ((n.stencilReference = r), n.version++);
      }
      beginOcclusionQuery(r) {
        this[l].rawPass.beginOcclusionQuery(r);
      }
      endOcclusionQuery() {
        this[l].rawPass.endOcclusionQuery();
      }
      executeBundles(r) {
        let n = this[l];
        (n.rawPass.executeBundles(r), (n.appliedVersion = void 0), n.state.immediates.invalidate());
      }
      end() {
        this[l].rawPass.end();
      }
    };
  function fs(e, t) {
    return new tf(e, e.device.createCommandEncoder(t), !1);
  }
  function ps(e, t) {
    return new tf(e, t, !0);
  }
  var Wy, Va, hl;
  Wy = l;
  var tf = class {
    constructor(t, r, n) {
      I(this, Va);
      m(this, Wy);
      m(this, "resourceType", "command-encoder");
      this[l] = {
        rawEncoder: r,
        root: t,
        adopted: n,
        beforeFinish: new Map(),
        afterSubmit: new Map(),
      };
    }
    beginRenderPass(t) {
      return Ry(this, t);
    }
    beginComputePass(t) {
      return Ly(this, t);
    }
    submit() {
      let { rawEncoder: t, root: r, afterSubmit: n } = this[l];
      (z(this, Va, hl).call(this), r.device.queue.submit([t.finish()]));
      for (let o of n.values()) o();
      n.clear();
    }
    finish(t) {
      let { rawEncoder: r, root: n, afterSubmit: o } = this[l];
      return (z(this, Va, hl).call(this), !1, r.finish(t));
    }
    $name(t) {
      return (P(this, t), (this[l].rawEncoder.label = t), this);
    }
  };
  ((Va = new WeakSet()),
    (hl = function () {
      let { rawEncoder: t, beforeFinish: r } = this[l];
      for (let n of r.values()) n(t);
      r.clear();
    }));
  var rf = ["f16", "clip_distances", "dual_source_blending", "subgroups", "primitive_index"],
    nf = {
      f16: "shader-f16",
      clip_distances: "clip-distances",
      dual_source_blending: "dual-source-blending",
      subgroups: "subgroups",
      primitive_index: "primitive-index",
    };
  var of = class {
    constructor() {
      m(this, "cache", new Map());
    }
    get(t, r) {
      let n = Os(t);
      if (!n) return;
      if (!r && n.ast.params.length > 0)
        throw new Error(
          `Cannot resolve '${w(t)}' directly, because it expects arguments. Either call it from another function, or wrap it in a shell`,
        );
      let o = (r != null ? r : []).map((a, c) => {
          var f;
          if (a.dataType === Q) {
            let p = ve(a),
              h = String(a.value),
              y = p === h ? `'${p}'` : `'${p}' (${h})`;
            throw new Error(`Passed illegal value ${y} as the #${c} argument to ${(f = w(t)) != null ? f : "<unnamed>"}(...)
Shellless functions can only accept arguments representing WGSL resources: constructible WGSL types, d.refs, samplers or texture views.
Remember, that arguments such as samplers, texture views, accessors, slots etc. should be dereferenced via '.$' first.`);
          }
          let u = st(a.dataType);
          return (Se(u) && u.implicit && (u = u.inner), u);
        }),
        i = this.cache.get(t);
      if (i) {
        let a = i.find(
          (c) => c.argTypes.length === o.length && c.argTypes.every((u, f) => ao(u, o[f])),
        );
        if (a) return a;
      } else ((i = []), this.cache.set(t, i));
      let s = py(o, t);
      return (i.push(s), s);
    }
  };
  var Dy;
  Dy = l;
  var gl = class {
    constructor(t) {
      m(this, Dy);
      this[l] = {
        strategy: t,
        takenGlobalIdentifiers: new Set(),
        shelllessRepo: new of(),
        memoizedResolves: new WeakMap(),
        memoizedLazy: new WeakMap(),
      };
    }
  };
  function xr(e) {
    let { names: t = "strict" } = e != null ? e : {};
    return new gl(t);
  }
  var AS = new Set([
    "bindGroupLayoutMap",
    "immediatesMap",
    "vertexLayoutMap",
    "indexBuffer",
    "stencilReference",
    "timestampWrites",
    "performanceCallback",
  ]);
  function sf(e) {
    return Object.keys(e).filter((t) => !AS.has(t) && e[t] !== void 0);
  }
  var Ga,
    Wa,
    ls = class {
      constructor() {
        I(this, Ga);
        I(this, Wa);
      }
      measureResolve(t) {
        let r = performance.mark("typegpu:resolution:start"),
          n = t();
        return (
          T(this, Ga, performance.measure("typegpu:resolution", { start: r.name })),
          T(this, Wa, n.code.length),
          n
        );
      }
      measureCompile(t) {
        (async () => {
          var o, i;
          let r = performance.mark("typegpu:compile-start");
          await t.queue.onSubmittedWorkDone();
          let n = performance.measure("typegpu:compiled", { start: r.name });
          (i = Fo) == null ||
            i.record("resolution", {
              resolveDuration: (o = d(this, Ga)) == null ? void 0 : o.duration,
              compileDuration: n.duration,
              wgslSize: d(this, Wa),
            });
        })();
      }
    };
  ((Ga = new WeakMap()), (Wa = new WeakMap()));
  var ms = class {
    measureResolve(t) {
      return t();
    }
    measureCompile() {}
  };
  function Yy(e, t, r) {
    return new yl(new wl(e, t, r), {});
  }
  var jy,
    qy,
    Ky,
    ds,
    Bt,
    Nr,
    xl,
    bl = class bl {
      constructor(t, r) {
        I(this, Bt);
        m(this, Ky);
        I(this, ds);
        m(this, qy);
        m(this, "resourceType", "compute-pipeline");
        m(this, jy);
        ((this[x] = {
          type: "compute-pipeline",
          device: t.root.device,
          raw: void 0,
          label: void 0,
        }),
          (this[l] = {
            core: t,
            priors: r,
            root: t.root,
            materialize: () => {
              var o;
              let n = this[x];
              if (!n.raw) {
                let i = t.unwrap();
                ((n.raw = i.pipeline),
                  (n.usedBindGroupLayouts = i.usedBindGroupLayouts),
                  (n.bindGroups = uu(i.usedBindGroupLayouts, i.catchall, r.bindGroupLayoutMap)),
                  (n.usedImmediate = i.usedImmediate),
                  (n.immediates = [...((o = r.immediatesMap) != null ? o : [])]),
                  (n.timestampWrites = r.timestampWrites),
                  (n.performanceCallback = r.performanceCallback),
                  (n.nonTransferablePriors = sf(r)));
              }
              return n.raw;
            },
          }),
          (this[$e] = t));
      }
      [((Ky = l), (qy = x), (jy = $e), F)](t) {
        return t.resolve(this[l].core);
      }
      toString() {
        var t;
        return `computePipeline:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
      with(t, r) {
        var o, i;
        let n = this[l];
        if (Qu(t)) {
          let s = z(this, Bt, Nr).call(this, { pass: t, encoder: void 0 });
          return (T(s, ds, (o = d(this, ds)) != null ? o : this), s);
        }
        if (cs(t)) return z(this, Bt, Nr).call(this, { pass: void 0, encoder: t });
        if (Uy(t)) return z(this, Bt, Nr).call(this, { pass: Ny(n.root, t), encoder: void 0 });
        if (us(t)) return z(this, Bt, Nr).call(this, { pass: void 0, encoder: ps(n.root, t) });
        if (ku(t))
          return z(this, Bt, Nr).call(this, {
            immediatesMap: new Map(n.priors.immediatesMap).set(t, Xi(t, r)),
          });
        if (fr(t) || Un(t)) {
          let [s, a] = fr(t) ? [t.layout, t] : [t, r];
          return z(this, Bt, Nr).call(this, {
            bindGroupLayoutMap: new Map([
              ...((i = n.priors.bindGroupLayoutMap) != null ? i : []),
              [s, a],
            ]),
          });
        }
        throw new Error("Unsupported value passed into .with()");
      }
      pipe(t) {
        return t(this);
      }
      withPerformanceCallback(t) {
        let r = this[l];
        if (r.priors.timestampWrites) return z(this, Bt, Nr).call(this, { performanceCallback: t });
        let n = r.core.performanceCallbackQuerySet;
        return n
          ? z(this, Bt, Nr).call(this, Wu(r.priors, t, n))
          : (D.warn(
              "webgpu-feature-missing",
              "Performance callback cannot be used because the timestamp-query feature is not enabled on the root.",
            ),
            this);
      }
      withTimestampWrites(t) {
        let r = this[l];
        return z(this, Bt, Nr).call(this, Du(r.priors, t, r.root));
      }
      dispatchWorkgroups(t, r, n) {
        z(this, Bt, xl).call(this, (o) => o.dispatchWorkgroups(t, r, n));
      }
      dispatchWorkgroupsIndirect(t, r) {
        let n = Pt(t) ? t : t.buffer,
          o = Or(t, r, su, "dispatchWorkgroupsIndirect");
        z(this, Bt, xl).call(this, (i) => i.dispatchWorkgroupsIndirect(n, o));
      }
      initAsync() {
        return this[l].core.initAsync();
      }
      initSync() {
        this[l].core.initSync();
      }
      $name(t) {
        return (P(this, t), this);
      }
    };
  ((ds = new WeakMap()),
    (Bt = new WeakSet()),
    (Nr = function (t) {
      let { core: r, priors: n } = this[l];
      return new bl(r, { ...n, ...t });
    }),
    (xl = function (t) {
      var a, c, u;
      let { core: r, priors: n, root: o } = this[l];
      if (n.pass) {
        Ma(o, n.pass[l], (a = d(this, ds)) != null ? a : this, t);
        return;
      }
      let i = (c = n.encoder) != null ? c : fs(o),
        s = i.beginComputePass({
          label: (u = w(r)) != null ? u : "<unnamed>",
          timestampWrites: n.timestampWrites,
        });
      (Ma(o, s[l], this, t, !0), s.end(), Hu(i, r, r.unwrap().logResources, n));
    }));
  var yl = bl,
    Hy,
    Po,
    Vn,
    sn,
    Da,
    ja,
    af,
    $l = class $l {
      constructor(t, r, n) {
        m(this, Hy, !0);
        m(this, "root");
        I(this, Po);
        I(this, Vn);
        I(this, sn);
        I(this, Da);
        I(this, ja);
        I(this, af);
        var o;
        ((this.root = t),
          T(this, Da, r),
          T(this, ja, n),
          T(this, Po, (o = Fo) != null && o.enabled ? new ls() : new ms()));
      }
      static precompiled(t, r) {
        let n = new $l(t, [], void 0);
        return (T(n, sn, r), n);
      }
      [((Hy = l), F)](t) {
        let r = d(this, ja);
        return r
          ? t.withSlots(d(this, Da), () => (t.resolve(r.compute), b("", we, "runtime")))
          : b("", we, "runtime");
      }
      toString() {
        return "computePipelineCore";
      }
      get performanceCallbackQuerySet() {
        var t;
        if (this.root.enabledFeatures.has("timestamp-query"))
          return (t = d(this, af)) != null
            ? t
            : T(this, af, this.root.createQuerySet("timestamp", 2));
      }
      initAsync() {
        var t, r;
        if (d(this, sn) !== void 0) return Promise.resolve();
        if (d(this, Vn) === void 0) {
          let n = this.root.device,
            {
              resolutionResult: o,
              module: i,
              immediateSize: s,
            } = this.resolveAndCreateShaderModule(),
            { usedBindGroupLayouts: a, catchall: c, logResources: u, usedImmediate: f } = o;
          T(
            this,
            Vn,
            n
              .createComputePipelineAsync({
                label: (t = w(this)) != null ? t : "<unnamed>",
                layout: n.createPipelineLayout({
                  label: `${(r = w(this)) != null ? r : "<unnamed>"} - Pipeline Layout`,
                  bindGroupLayouts: a.map((p) => this.root.unwrap(p)),
                  immediateSize: s,
                }),
                compute: { module: i },
              })
              .then((p) => {
                (T(this, sn, {
                  pipeline: p,
                  usedBindGroupLayouts: a,
                  catchall: c,
                  logResources: u,
                  usedImmediate: f,
                }),
                  d(this, Po).measureCompile(n));
              })
              .finally(() => {
                T(this, Vn, void 0);
              }),
          );
        }
        return d(this, Vn);
      }
      initSync() {
        var u, f;
        if (d(this, sn) !== void 0) return;
        if (d(this, Vn) !== void 0)
          throw new Error("'pipeline.initAsync()' was called and is not yet resolved.");
        let t = this.root.device,
          {
            resolutionResult: r,
            module: n,
            immediateSize: o,
          } = this.resolveAndCreateShaderModule(),
          { usedBindGroupLayouts: i, catchall: s, logResources: a, usedImmediate: c } = r;
        (T(this, sn, {
          pipeline: t.createComputePipeline({
            label: (u = w(this)) != null ? u : "<unnamed>",
            layout: t.createPipelineLayout({
              label: `${(f = w(this)) != null ? f : "<unnamed>"} - Pipeline Layout`,
              bindGroupLayouts: i.map((p) => this.root.unwrap(p)),
              immediateSize: o,
            }),
            compute: { module: n },
          }),
          usedBindGroupLayouts: i,
          catchall: s,
          logResources: a,
          usedImmediate: c,
        }),
          d(this, Po).measureCompile(t));
      }
      unwrap() {
        return (this.initSync(), d(this, sn));
      }
      resolveAndCreateShaderModule() {
        var p, h, y;
        let t = this.root.device,
          r = rf.filter((g) => this.root.enabledFeatures.has(nf[g])),
          n = xr({ names: this.root.nameRegistrySetting }),
          o = d(this, Po).measureResolve(() =>
            Io(this, {
              namespace: n,
              minify: this.root.minify,
              enableExtensions: r,
              shaderGenerator: this.root.shaderGeneratorClass
                ? new this.root.shaderGeneratorClass()
                : void 0,
              root: this.root,
            }),
          ),
          { code: i, usedBindGroupLayouts: s, catchall: a, usedImmediate: c } = o;
        (a !== void 0 &&
          ((h = s[a[0]]) == null ||
            h.$name(`${(p = w(this)) != null ? p : "<unnamed>"} - Automatic Bind Group & Layout`)),
          Iu(s, t.limits));
        let u = c ? Cu(c, this.root) : 0,
          f = t.createShaderModule({
            label: `${(y = w(this)) != null ? y : "<unnamed>"} - Shader`,
            code: i,
          });
        return { resolutionResult: o, module: f, immediateSize: u };
      }
    };
  ((Po = new WeakMap()),
    (Vn = new WeakMap()),
    (sn = new WeakMap()),
    (Da = new WeakMap()),
    (ja = new WeakMap()),
    (af = new WeakMap()));
  var wl = $l;
  function ct(e, t) {
    return to(e, { [l]: !0, type: "@builtin", params: [t] });
  }
  var tt = {
    vertexIndex: ct(k, "vertex_index"),
    instanceIndex: ct(k, "instance_index"),
    clipDistances: ct(yr(A, 8), "clip_distances"),
    position: ct(O, "position"),
    frontFacing: ct(q, "front_facing"),
    fragDepth: ct(A, "frag_depth"),
    primitiveIndex: ct(k, "primitive_index"),
    sampleIndex: ct(k, "sample_index"),
    sampleMask: ct(k, "sample_mask"),
    localInvocationId: ct(j, "local_invocation_id"),
    localInvocationIndex: ct(k, "local_invocation_index"),
    globalInvocationId: ct(j, "global_invocation_id"),
    globalInvocationIndex: ct(k, "global_invocation_index"),
    workgroupId: ct(j, "workgroup_id"),
    workgroupIndex: ct(k, "workgroup_index"),
    numWorkgroups: ct(j, "num_workgroups"),
    subgroupInvocationId: ct(k, "subgroup_invocation_id"),
    subgroupSize: ct(k, "subgroup_size"),
    subgroupId: ct(k, "subgroup_id"),
    numSubgroups: ct(k, "num_subgroups"),
  };
  var OS = { $vertexIndex: tt.vertexIndex, $instanceIndex: tt.instanceIndex },
    MS = { $clipDistances: tt.clipDistances, $position: tt.position },
    zS = {
      $position: tt.position,
      $frontFacing: tt.frontFacing,
      $primitiveIndex: tt.primitiveIndex,
      $sampleIndex: tt.sampleIndex,
      $sampleMask: tt.sampleMask,
      $subgroupInvocationId: tt.subgroupInvocationId,
      $subgroupSize: tt.subgroupSize,
    },
    BS = { $fragDepth: tt.fragDepth, $sampleMask: tt.sampleMask },
    qa,
    hs = class {
      constructor(t, r, n) {
        I(this, qa);
        m(this, "autoIn");
        m(this, "autoOut");
        (w(t) || P(t, "fragmentFn"),
          T(this, qa, Xt(t, "fragment")),
          (this.autoIn = new Mt({ ...zS, ...r }, void 0, n, !0)),
          P(this.autoIn, "FragmentIn"),
          (this.autoOut = new Mt(BS, O)),
          P(this.autoOut, "FragmentOut"));
      }
      toString() {
        return "autoFragmentFn";
      }
      [F](t) {
        return t.withShaderStage("fragment", () =>
          d(this, qa).resolve(t, [this.autoIn], this.autoOut),
        );
      }
    };
  qa = new WeakMap();
  hs.prototype[l] = !0;
  hs.prototype.resourceType = "auto-fragment-fn";
  var Ka,
    gs = class {
      constructor(t, r, n) {
        I(this, Ka);
        m(this, "autoIn");
        m(this, "autoOut");
        (w(t) || P(t, "vertexFn"),
          T(this, Ka, Xt(t, "vertex")),
          (this.autoIn = new Mt({ ...OS, ...r }, void 0)),
          P(this.autoIn, "VertexIn"),
          (this.autoOut = new Mt(MS, void 0, n, !0)),
          P(this.autoOut, "VertexOut"));
      }
      toString() {
        return "autoVertexFn";
      }
      [F](t) {
        return t.withShaderStage("vertex", () =>
          d(this, Ka).resolve(t, [this.autoIn], this.autoOut),
        );
      }
    };
  Ka = new WeakMap();
  gs.prototype[l] = !0;
  gs.prototype.resourceType = "auto-vertex-fn";
  function cf(e, t = "vertex") {
    return new Tl(e, t);
  }
  function uf(e) {
    return (e == null ? void 0 : e.resourceType) === "vertex-layout";
  }
  var Sl = Symbol("defaultAttribEntry");
  function vl(e, t, r, n, o) {
    if (Ae(t) || ot(t)) {
      let i = vt(t);
      return (i !== void 0 && (n[o != null ? o : Sl] = i), vl(e, t.inner, r, n));
    }
    if (Y(t) || Fe(t)) {
      let i = Zt(t);
      return Object.fromEntries(
        Object.entries(t.propTypes).map(([s, a]) => [s, vl(e, a, r + i[s].offset, n, s)]),
      );
    }
    if ("type" in t && typeof t.type == "string") {
      if (sc.includes(t.type)) return { _layout: e, format: t.type, offset: r };
      let i = Kl[t.type];
      if (i) return { _layout: e, format: i, offset: r };
    }
    throw new Error(`Unsupported data used in vertex layout: ${String(t)}`);
  }
  var Qy, Xy, Gn;
  ((Xy = l), (Qy = x));
  var Tl = class {
    constructor(t, r) {
      m(this, Xy, !0);
      m(this, Qy);
      m(this, "resourceType", "vertex-layout");
      m(this, "stride");
      m(this, "attrib");
      m(this, "schemaForCount");
      I(this, Gn, {});
      this.schemaForCount = t;
      let n = t(0);
      ((this[x] = { type: "vertex-layout", schema: n, stepMode: r, label: void 0 }),
        (this.stride = at(n)),
        (this.attrib = vl(this, n.elementType, 0, d(this, Gn))));
    }
    get stepMode() {
      return this[x].stepMode;
    }
    get vertexLayout() {
      if (d(this, Gn)[Sl] !== void 0) {
        if (typeof this.attrib.format != "string" || typeof this.attrib.offset != "number")
          throw new Error("Single attribute vertex layouts must have a format and offset.");
        return {
          arrayStride: this.stride,
          stepMode: this.stepMode,
          attributes: [
            {
              format: this.attrib.format,
              offset: this.attrib.offset,
              shaderLocation: d(this, Gn)[Sl],
            },
          ],
        };
      }
      if (!Object.keys(this.attrib).every((r) => d(this, Gn)[r] !== void 0))
        throw new Error(
          "All attributes must have custom locations in order to unwrap a vertex layout.",
        );
      return {
        arrayStride: this.stride,
        stepMode: this.stepMode,
        attributes: Object.entries(this.attrib).map(([r, n]) => ({
          format: n.format,
          offset: n.offset,
          shaderLocation: d(this, Gn)[r],
        })),
      };
    }
    $name(t) {
      return (P(this, t), this);
    }
  };
  Gn = new WeakMap();
  function LS(e) {
    return !!(e != null && e.view);
  }
  function Zy(e, t) {
    return e
      ? e.map((r) => {
          if (!r) return null;
          if (r.key === void 0) {
            if (!LS(t)) throw new Error("Expected a single color attachment, not a record.");
            return t;
          }
          let n = t[r.key];
          if (!n)
            throw new Error(
              `A color attachment by the name of '${r.key}' was not provided to the shader.`,
            );
          return n;
        })
      : [];
  }
  function Jy(e, t) {
    var o, i, s;
    if ($r(e) || Tt(e)) return [];
    let r = [];
    function n(a, c, u) {
      for (; a > r.length;) r.push(null);
      r[a] = { key: c, target: u };
    }
    if (Y(e)) {
      let a = Object.entries(e.propTypes).filter(([, c]) => !Tt(c));
      for (let [c, u] of a) {
        let f = t == null ? void 0 : t[c],
          p = vt(u);
        (ne(p !== void 0, "'withLocations' failed or was not called."),
          n(p, c, {
            ...f,
            format:
              (o = f == null ? void 0 : f.format) != null
                ? o
                : navigator.gpu.getPreferredCanvasFormat(),
          }));
      }
    } else {
      let a = t;
      n((i = vt(e)) != null ? i : 0, void 0, {
        ...a,
        format:
          (s = a == null ? void 0 : a.format) != null
            ? s
            : navigator.gpu.getPreferredCanvasFormat(),
      });
    }
    return r;
  }
  function ox(e) {
    return new Il(new El(e), {});
  }
  var ex,
    tx,
    rx,
    ys,
    Ve,
    kt,
    ix,
    Ha,
    _l = class _l {
      constructor(t, r) {
        I(this, Ve);
        m(this, rx);
        I(this, ys);
        m(this, tx);
        m(this, "resourceType", "render-pipeline");
        m(this, ex);
        ((this[x] = {
          type: "render-pipeline",
          device: t.options.root.device,
          raw: void 0,
          label: void 0,
        }),
          (this[l] = {
            core: t,
            priors: r,
            root: t.options.root,
            materialize: () => {
              var o;
              let n = this[x];
              if (!n.raw) {
                let i = t.unwrap();
                ((n.raw = i.pipeline),
                  (n.usedBindGroupLayouts = i.usedBindGroupLayouts),
                  (n.usedVertexLayouts = i.usedVertexLayouts),
                  (n.connectedTargets = i.connectedTargets),
                  (n.bindGroups = uu(i.usedBindGroupLayouts, i.catchall, r.bindGroupLayoutMap)),
                  (n.usedImmediate = i.usedImmediate),
                  (n.immediates = [...((o = r.immediatesMap) != null ? o : [])]),
                  (n.vertexBuffers = Hh(i.usedVertexLayouts, r.vertexLayoutMap)),
                  (n.indexBuffer = r.indexBuffer),
                  (n.stencilReference = r.stencilReference),
                  (n.timestampWrites = r.timestampWrites),
                  (n.performanceCallback = r.performanceCallback),
                  (n.nonTransferablePriors = sf(r)));
              }
              return n.raw;
            },
          }),
          (this[$e] = t));
      }
      [((rx = l), (tx = x), (ex = $e), F)](t) {
        return t.resolve(this[l].core);
      }
      toString() {
        var t;
        return `renderPipeline:${(t = w(this)) != null ? t : "<unnamed>"}`;
      }
      $name(t) {
        return (P(this, t), this);
      }
      with(t, r) {
        var o, i, s;
        let n = this[l];
        if (Yu(t)) {
          let a = z(this, Ve, kt).call(this, { pass: t, encoder: void 0 });
          return (T(a, ys, (o = d(this, ys)) != null ? o : this), a);
        }
        if (cs(t)) return z(this, Ve, kt).call(this, { pass: void 0, encoder: t });
        if (Oy(t) || My(t))
          return z(this, Ve, kt).call(this, { pass: Gy(n.root, t), encoder: void 0 });
        if (us(t)) return z(this, Ve, kt).call(this, { pass: void 0, encoder: ps(n.root, t) });
        if (fr(t) || Un(t)) {
          let [a, c] = fr(t) ? [t.layout, t] : [t, r];
          return z(this, Ve, kt).call(this, {
            bindGroupLayoutMap: new Map([
              ...((i = n.priors.bindGroupLayoutMap) != null ? i : []),
              [a, c],
            ]),
          });
        }
        if (uf(t))
          return z(this, Ve, kt).call(this, {
            vertexLayoutMap: new Map([
              ...((s = n.priors.vertexLayoutMap) != null ? s : []),
              [t, r],
            ]),
          });
        if (ku(t))
          return z(this, Ve, kt).call(this, {
            immediatesMap: new Map(n.priors.immediatesMap).set(t, Xi(t, r)),
          });
        throw new Error("Unsupported value passed into .with()");
      }
      pipe(t) {
        return t(this);
      }
      withPerformanceCallback(t) {
        let r = this[l];
        if (r.priors.timestampWrites) return z(this, Ve, kt).call(this, { performanceCallback: t });
        let n = r.core.performanceCallbackQuerySet;
        return n
          ? z(this, Ve, kt).call(this, Wu(r.priors, t, n))
          : (D.warn(
              "webgpu-feature-missing",
              "Performance callback cannot be used because the timestamp-query feature is not enabled on the root.",
            ),
            this);
      }
      withTimestampWrites(t) {
        let r = this[l];
        return z(this, Ve, kt).call(this, Du(r.priors, t, r.root));
      }
      withColorAttachment(t) {
        return z(this, Ve, kt).call(this, { colorAttachment: t });
      }
      withDepthStencilAttachment(t) {
        return z(this, Ve, kt).call(this, { depthStencilAttachment: t });
      }
      withStencilReference(t) {
        return z(this, Ve, kt).call(this, { stencilReference: t });
      }
      withIndexBuffer(t, r, n, o) {
        if (Pt(t)) {
          if (typeof r != "string")
            throw new Error("If a GPUBuffer is passed, indexFormat must be provided.");
          return z(this, Ve, kt).call(this, {
            indexBuffer: { buffer: t, indexFormat: r, offsetBytes: n, sizeBytes: o },
          });
        }
        let i = { u32: "uint32", u16: "uint16" },
          s = t.dataType.elementType;
        return z(this, Ve, kt).call(this, {
          indexBuffer: {
            buffer: t,
            indexFormat: i[s.type],
            offsetBytes: r !== void 0 ? r * V(s) : void 0,
            sizeBytes: n !== void 0 ? n * V(s) : void 0,
          },
        });
      }
      initAsync() {
        return this[l].core.initAsync();
      }
      initSync() {
        this[l].core.initSync();
      }
      get hasIndexBuffer() {
        return this[l].priors.indexBuffer !== void 0;
      }
      draw(t, r, n, o) {
        z(this, Ve, Ha).call(this, !1, (i) => i.draw(t, r, n, o));
      }
      drawIndexed(t, r, n, o, i) {
        z(this, Ve, Ha).call(this, !0, (s) => s.drawIndexed(t, r, n, o, i));
      }
      drawIndirect(t, r) {
        let n = Pt(t) ? t : t.buffer,
          o = Or(t, r, au, "drawIndirect");
        z(this, Ve, Ha).call(this, !1, (i) => i.drawIndirect(n, o));
      }
      drawIndexedIndirect(t, r) {
        let n = Pt(t) ? t : t.buffer,
          o = Or(t, r, cu, "drawIndexedIndirect");
        z(this, Ve, Ha).call(this, !0, (i) => i.drawIndexedIndirect(n, o));
      }
    };
  ((ys = new WeakMap()),
    (Ve = new WeakSet()),
    (kt = function (t) {
      let { core: r, priors: n } = this[l];
      return new _l(r, { ...n, ...t });
    }),
    (ix = function () {
      var o, i;
      let { core: t, priors: r } = this[l],
        { connectedTargets: n } = t.unwrap();
      return {
        label: (o = w(t)) != null ? o : "<unnamed>",
        colorAttachments: Zy(n, (i = r.colorAttachment) != null ? i : {}),
        depthStencilAttachment: r.depthStencilAttachment,
        timestampWrites: r.timestampWrites,
      };
    }),
    (Ha = function (t, r) {
      var c, u;
      let { core: n, priors: o, root: i } = this[l];
      if (o.pass) {
        Oa(i, o.pass[l], (c = d(this, ys)) != null ? c : this, t, r);
        return;
      }
      t && ll(o.indexBuffer);
      let s = (u = o.encoder) != null ? u : fs(i),
        a = s.beginRenderPass(z(this, Ve, ix).call(this));
      (Oa(i, a[l], this, t, r, !0), a.end(), Hu(s, n, n.unwrap().logResources, o));
    }));
  var Il = _l,
    nx,
    Ao,
    Wn,
    an,
    xs,
    ws,
    ff,
    kl = class kl {
      constructor(t) {
        m(this, nx, !0);
        m(this, "options");
        I(this, Ao);
        I(this, Wn);
        I(this, an);
        I(this, xs);
        I(this, ws);
        I(this, ff);
        var r;
        ((this.options = t), T(this, Ao, (r = Fo) != null && r.enabled ? new ls() : new ms()));
      }
      static precompiled(t, r) {
        let n = new kl({ root: t, slotBindings: [], descriptor: void 0 });
        return (T(n, an, r), n);
      }
      [((nx = l), F)](t) {
        var a, c, u, f, p;
        let { slotBindings: r } = this.options,
          {
            vertex: n,
            fragment: o,
            attribs: i = {},
          } = (a = this.options.descriptor) != null ? a : {};
        if (!n) return b("", we, "runtime");
        (T(this, xs, void 0), T(this, ws, void 0));
        let s = NS(
          (c = n == null ? void 0 : n.shell) == null ? void 0 : c.out,
          (u = o == null ? void 0 : o.shell) == null ? void 0 : u.in,
          (f = w(n)) != null ? f : "<unnamed>",
          (p = w(o)) != null ? p : "<unnamed>",
        );
        return t.withVaryingLocations(s, () =>
          t.withSlots(r, () => {
            let h;
            if (typeof n == "function") {
              let y = Object.fromEntries(Object.entries(i).map(([$, S]) => [$, Yt[S.format]])),
                g = new gs(n, y, s);
              (t.resolve(g),
                T(this, xs, g.autoIn.completeStruct.propTypes),
                (h = g.autoOut.completeStruct));
            } else h = t.resolve(n).dataType;
            if (o)
              if (typeof o == "function") {
                let y = Object.fromEntries(Object.entries(h.propTypes).filter(([, $]) => !Tt($))),
                  g = t.resolve(new hs(o, y, s));
                T(this, ws, g.dataType);
              } else t.resolve(o);
            return b("", we, "runtime");
          }),
        );
      }
      toString() {
        return "renderPipelineCore";
      }
      get performanceCallbackQuerySet() {
        var t;
        if (this.options.root.enabledFeatures.has("timestamp-query"))
          return (t = d(this, ff)) != null
            ? t
            : T(this, ff, this.options.root.createQuerySet("timestamp", 2));
      }
      initAsync() {
        if (d(this, an) !== void 0) return Promise.resolve();
        if (d(this, Wn) === void 0) {
          let t = this.options.root.device,
            {
              resolutionResult: r,
              descriptor: n,
              connectedTargets: o,
              connectedAttribs: i,
            } = this.resolveAndCreateShaderModule(),
            { usedBindGroupLayouts: s, catchall: a, logResources: c } = r;
          T(
            this,
            Wn,
            t
              .createRenderPipelineAsync(n)
              .then((u) => {
                (T(this, an, {
                  pipeline: u,
                  usedBindGroupLayouts: s,
                  catchall: a,
                  logResources: c,
                  usedVertexLayouts: i.usedVertexLayouts,
                  connectedTargets: o,
                  usedImmediate: r.usedImmediate,
                }),
                  d(this, Ao).measureCompile(t));
              })
              .finally(() => {
                T(this, Wn, void 0);
              }),
          );
        }
        return d(this, Wn);
      }
      initSync() {
        if (d(this, an) !== void 0) return;
        if (d(this, Wn) !== void 0)
          throw new Error("'pipeline.initAsync()' was called and is not yet resolved.");
        let t = this.options.root.device,
          {
            resolutionResult: r,
            descriptor: n,
            connectedTargets: o,
            connectedAttribs: i,
          } = this.resolveAndCreateShaderModule(),
          { usedBindGroupLayouts: s, catchall: a, logResources: c } = r;
        (T(this, an, {
          pipeline: t.createRenderPipeline(n),
          usedBindGroupLayouts: s,
          catchall: a,
          logResources: c,
          usedVertexLayouts: i.usedVertexLayouts,
          connectedTargets: o,
          usedImmediate: r.usedImmediate,
        }),
          d(this, Ao).measureCompile(t));
      }
      unwrap() {
        return (this.initSync(), d(this, an));
      }
      resolveAndCreateShaderModule() {
        var oe, ie, Ee, De, rt, _e, ze, Gt, Wt;
        let { root: t, descriptor: r } = this.options;
        if (!r) throw new Error("Precompiled pipelines are never resolved again.");
        let n = t.device,
          o = rf.filter((fn) => t.enabledFeatures.has(nf[fn])),
          i = xr({ names: t.nameRegistrySetting }),
          s = d(this, Ao).measureResolve(() =>
            Io(this, {
              namespace: i,
              minify: t.minify,
              enableExtensions: o,
              shaderGenerator: t.shaderGeneratorClass ? new t.shaderGeneratorClass() : void 0,
              root: t,
            }),
          ),
          { code: a, usedBindGroupLayouts: c, catchall: u, usedImmediate: f } = s;
        (u !== void 0 &&
          ((ie = c[u[0]]) == null ||
            ie.$name(
              `${(oe = w(this)) != null ? oe : "<unnamed>"} - Automatic Bind Group & Layout`,
            )),
          Iu(c, n.limits));
        let p = f ? Cu(f, t) : 0,
          h = n.createShaderModule({
            label: `${(Ee = w(this)) != null ? Ee : "<unnamed>"} - Shader`,
            code: a,
          }),
          { vertex: y, fragment: g, attribs: $ = {}, targets: S } = r,
          v = Eh(
            (_e =
              (rt = (De = y == null ? void 0 : y.shell) == null ? void 0 : De.in) != null
                ? rt
                : d(this, xs)) != null
              ? _e
              : {},
            $,
          ),
          C =
            (Gt = (ze = g == null ? void 0 : g.shell) == null ? void 0 : ze.returnType) != null
              ? Gt
              : d(this, ws),
          B = C ? Jy(C, S) : [],
          M = {
            layout: n.createPipelineLayout({
              label: `${(Wt = w(this)) != null ? Wt : "<unnamed>"} - Pipeline Layout`,
              bindGroupLayouts: c.map((fn) => t.unwrap(fn)),
              immediateSize: p,
            }),
            vertex: { module: h, buffers: v.bufferDefinitions },
          },
          ye = w(this);
        return (
          ye !== void 0 && (M.label = ye),
          r.fragment &&
            (M.fragment = { module: h, targets: B.map((fn) => (fn ? fn.target : null)) }),
          r.primitive &&
            (St(r.primitive.stripIndexFormat)
              ? (M.primitive = {
                  ...r.primitive,
                  stripIndexFormat: { u32: "uint32", u16: "uint16" }[
                    r.primitive.stripIndexFormat.type
                  ],
                })
              : (M.primitive = r.primitive)),
          r.depthStencil && (M.depthStencil = r.depthStencil),
          r.multisample && (M.multisample = r.multisample),
          { resolutionResult: s, descriptor: M, connectedTargets: B, connectedAttribs: v }
        );
      }
    };
  ((Ao = new WeakMap()),
    (Wn = new WeakMap()),
    (an = new WeakMap()),
    (xs = new WeakMap()),
    (ws = new WeakMap()),
    (ff = new WeakMap()));
  var El = kl;
  function NS(e = {}, t = {}, r, n) {
    let o = {},
      i = new Set();
    function s(c, u) {
      ((o[c] = u), i.add(u));
    }
    for (let [c, u] of Object.entries(e)) {
      let f = vt(u);
      f !== void 0 && s(c, f);
    }
    for (let [c, u] of Object.entries(t)) {
      let f = vt(u);
      if (f !== void 0) {
        if (o[c] === void 0) s(c, f);
        else if (o[c] !== f)
          throw new Error(
            `Mismatched location between vertexFn (${r}) output (${o[c]}) and fragmentFn (${n}) input (${f}) for the key "${c}".`,
          );
      }
    }
    let a = 0;
    for (let [c, u] of [...Object.entries(e), ...Object.entries(t)])
      if (!(Tt(u) || o[c] !== void 0)) {
        for (; i.has(a);) a++;
        s(c, a);
      }
    return o;
  }
  function bs(e) {
    var o, i;
    let t = {
        argTypes: Object.values((o = e.in) != null ? o : {}),
        returnType: we,
        workgroupSize: e.workgroupSize,
        entryPoint: "compute",
      },
      r = Mc((i = e.in) != null ? i : {});
    return Object.assign((s, ...a) => FS(t, e.workgroupSize, _n(s, ...a), r), t);
  }
  function FS(e, t, r, n) {
    let o = Xt(r, "compute", t);
    return {
      shell: e,
      $uses(s) {
        return (o.setExternals("userProvided", s), this);
      },
      [l]: !0,
      [$e]: o,
      $name(s) {
        return (P(this, s), this);
      },
      [F](s) {
        return s.withShaderStage("compute", () => o.resolve(s, [], e.returnType, n));
      },
      toString() {
        var s;
        return `computeFn:${(s = w(o)) != null ? s : "<unnamed>"}`;
      },
    };
  }
  function RS(e) {
    var t, r, n;
    if (e.includes(0)) throw new Error("Size and workgroupSize cannot contain zeroes.");
    return j((t = e[0]) != null ? t : 1, (r = e[1]) != null ? r : 1, (n = e[2]) != null ? n : 1);
  }
  var VS = [j(1, 1, 1), j(256, 1, 1), j(16, 16, 1), j(8, 8, 4)],
    sx,
    ax,
    Uo,
    Ya = class Ya {
      constructor(t, r, n, o) {
        m(this, "resourceType", "guarded-compute-pipeline");
        m(this, ax);
        I(this, Uo);
        m(this, sx, !0);
        (T(this, Uo, t),
          (this[x] = {
            type: "guarded-compute-pipeline",
            device: t.device,
            pipeline: r,
            size: n,
            workgroupSize: o,
            label: void 0,
          }));
      }
      with(t) {
        if (!fr(t))
          throw new Error(
            "Guarded pipelines only accept bind groups in .with(). To record into passes or encoders, use a regular compute pipeline.",
          );
        return new Ya(d(this, Uo), this[x].pipeline.with(t), this[x].size, this[x].workgroupSize);
      }
      withPerformanceCallback(t) {
        return new Ya(
          d(this, Uo),
          this[x].pipeline.withPerformanceCallback(t),
          this[x].size,
          this[x].workgroupSize,
        );
      }
      withTimestampWrites(t) {
        return new Ya(
          d(this, Uo),
          this[x].pipeline.withTimestampWrites(t),
          this[x].size,
          this[x].workgroupSize,
        );
      }
      dispatchThreads(...t) {
        let r = RS(t),
          n = Xc(Z(r).div(Z(this[x].workgroupSize))),
          { size: o } = this[x];
        (yh(r, o.lastValue) || ((o.lastValue = r), o.uniform.write(r)),
          this[x].pipeline.dispatchWorkgroups(n.x, n.y, n.z));
      }
      initAsync() {
        return this[x].pipeline.initAsync();
      }
      initSync() {
        this[x].pipeline.initSync();
      }
      get pipeline() {
        return this[x].pipeline;
      }
      get sizeUniform() {
        return this[x].size.uniform;
      }
      get [((ax = x), (sx = l), $e)]() {
        return this[x].pipeline;
      }
      $name(t) {
        return (P(this, t), this);
      }
    };
  Uo = new WeakMap();
  var Cl = Ya;
  var cn,
    Dn,
    lf = class lf {
      constructor(t, r) {
        I(this, cn);
        I(this, Dn);
        (T(this, cn, t), T(this, Dn, r));
      }
      with(t, r) {
        return new lf(d(this, cn), [...d(this, Dn), [Tr(t) || Ir(t) ? t.slot : t, r]]);
      }
      createComputePipeline(t) {
        return Yy(d(this, cn).call(this), d(this, Dn), t);
      }
      createRenderPipeline(t) {
        return ox({ root: d(this, cn).call(this), slotBindings: d(this, Dn), descriptor: t });
      }
      createGuardedComputePipeline(t) {
        let r = d(this, cn).call(this);
        if (t.length >= 4)
          throw new Error("Guarded compute callback only supports up to three dimensions.");
        let n = VS[t.length],
          o = ge([k, k, k])(t);
        w(o) === void 0 && o.$name("wrappedCallback");
        let i = r.createUniform(j),
          s = bs({ workgroupSize: n, in: { id: tt.globalInvocationId } })`{
  if (any(in.id >= sizeUniform)) {
    return;
  }
  wrappedCallback(in.id.x, in.id.y, in.id.z);
}`.$uses({ sizeUniform: i, wrappedCallback: o }),
          a = this.createComputePipeline({ compute: s });
        return new Cl(r, a, { uniform: i, lastValue: j() }, n);
      }
      pipe(t) {
        let r = t(new kn([]));
        return new lf(d(this, cn), [...d(this, Dn), ...r.bindings]);
      }
    };
  ((cn = new WeakMap()), (Dn = new WeakMap()));
  var Pl = lf,
    cx,
    ux,
    fx,
    mf,
    df,
    Qa,
    pf = class extends ((fx = Pl), (ux = x), (cx = l), fx) {
      constructor(r, n, o, i, s, a) {
        super(() => this, []);
        m(this, "~unstable");
        m(this, "resourceType", "root");
        m(this, ux);
        m(this, "device");
        m(this, "nameRegistrySetting");
        m(this, "shaderGeneratorClass");
        I(this, mf, new ko((r) => r.unwrap(this)));
        I(this, df, new ko((r) => r.unwrap(this)));
        I(this, Qa);
        m(this, cx);
        ((this.device = r),
          (this.nameRegistrySetting = n),
          T(this, Qa, i),
          (this.shaderGeneratorClass = a),
          (this["~unstable"] = this),
          (this[x] = {
            type: "root",
            device: r,
            nameRegistrySetting: n,
            logOptions: s,
            minify: o,
            nonTransferablePriors: a ? ["shaderGeneratorClass"] : void 0,
            label: void 0,
          }),
          (this[l] = { logOptions: s }));
      }
      configureContext(r) {
        var o;
        let n = r.canvas.getContext("webgpu");
        if (!n) throw new Error("Unable to initialize 'webgpu' context on the provided canvas.");
        return (
          n.configure({
            ...r,
            device: this.device,
            format: (o = r.format) != null ? o : navigator.gpu.getPreferredCanvasFormat(),
          }),
          n
        );
      }
      get enabledFeatures() {
        return new Set(this.device.features);
      }
      get minify() {
        return this[x].minify;
      }
      get enabledWgslLanguageFeatures() {
        var r, n;
        return (n = (r = navigator.gpu) == null ? void 0 : r.wgslLanguageFeatures) != null
          ? n
          : new Set();
      }
      createBuffer(r, n) {
        return va(this, r, n);
      }
      createUniform(r, n) {
        let o = va(this, r, n).$usage("uniform");
        return new Mr("uniform", o);
      }
      createMutable(r, n) {
        let o = va(this, r, n).$usage("storage");
        return new Mr("mutable", o);
      }
      createReadonly(r, n) {
        let o = va(this, r, n).$usage("storage");
        return new Mr("readonly", o);
      }
      createQuerySet(r, n, o) {
        return vy(this, r, n, o);
      }
      createBindGroup(r, n) {
        return new Hi(this, r, n);
      }
      destroy() {
        (Tg(this.device), d(this, Qa) && this.device.destroy());
      }
      createTexture(r, n) {
        return Lg(r, this, n);
      }
      createSampler(r) {
        return xg(r, this);
      }
      createComparisonSampler(r) {
        return wg(r, this);
      }
      unwrap(r) {
        if (cs(r)) return r[l].rawEncoder;
        if (Yu(r) || Qu(r)) return ((r[l].state.rawAccessed = !0), r[l].rawPass);
        if (Un(r)) return d(this, mf).getOrMake(r);
        if (fr(r)) return d(this, df).getOrMake(r);
        if (ho(r)) return r.buffer.buffer;
        if (ur(r)) {
          if (!r[l].unwrap)
            throw new Error(
              "Cannot unwrap laid-out texture view as it has no underlying resource.",
            );
          return r[l].unwrap();
        }
        if (uf(r)) return r.vertexLayout;
        let n = r[l];
        if (n != null && n.materialize) return n.materialize();
        throw Ni(r) || Fi(r)
          ? new Error("Cannot unwrap laid-out sampler.")
          : new Error(`Unknown resource type: ${ft(r)}`);
      }
      createCommandEncoder(r) {
        return us(r) ? ps(this, r) : fs(this, r);
      }
      createRenderBundleEncoder(r) {
        return Vy(this, r);
      }
    };
  ((mf = new WeakMap()), (df = new WeakMap()), (Qa = new WeakMap()));
  async function px(e) {
    var h;
    let {
        adapter: t,
        device: r,
        unstable_names: n = "strict",
        unstable_minify: o = !1,
        unstable_logOptions: i,
        unstable_shaderGeneratorClass: s,
      } = e != null ? e : {},
      { optionalFeatures: a, ...c } = r != null ? r : {};
    if (!navigator.gpu) throw new Error("WebGPU is not supported by this browser.");
    let u = await navigator.gpu.requestAdapter(t);
    if (!u) throw new Error("Could not find a compatible GPU");
    let f = [];
    for (let y of (h = c.requiredFeatures) != null ? h : []) {
      if (!u.features.has(y))
        throw new Error(`Requested feature "${y}" is not supported by the adapter.`);
      f.push(y);
    }
    for (let y of a != null ? a : [])
      u.features.has(y)
        ? f.push(y)
        : D.warn(
            "webgpu-feature-missing",
            `Optional feature "${y}" is not supported by the adapter.`,
          );
    let p = await u.requestDevice({ ...c, requiredFeatures: f });
    return new pf(p, n, o, !0, i != null ? i : {}, s);
  }
  function lx(e) {
    let {
      device: t,
      unstable_names: r = "strict",
      unstable_minify: n = !1,
      unstable_logOptions: o,
      unstable_shaderGeneratorClass: i,
    } = e != null ? e : {};
    return new pf(t, r, n, !1, o != null ? o : {}, i);
  }
  function wf(e, t) {
    return new Al(e, t);
  }
  function bf(e, t) {
    return new Ul(e, t);
  }
  function GS(e, t) {
    if (re(e) && e.elementCount === 0 && Array.isArray(t)) {
      if (t.length === 0)
        throw new Error(
          "Cannot use empty array as an accessor value. Empty arrays aren't representable in shader code.",
        );
      return yr(e.elementType, t.length);
    }
    return e;
  }
  var WS = new Set(["mutable", "workgroup", "private", "handle"]);
  function DS(e, t) {
    if (t === Q) return !1;
    let r = ke(e),
      n = ke(t);
    return re(r) && r.elementCount === 0 && re(n) ? Si(r.elementType, n.elementType) : Si(r, n);
  }
  function jS(e, t) {
    var o;
    let r = e.resourceType === "mutable-accessor",
      n = `${r ? "mutable accessor" : "accessor"} '${(o = w(e)) != null ? o : "<unnamed>"}'`;
    if (r && !WS.has(t.origin))
      throw new Error(
        `Values provided to ${n} must be mutable (e.g. mutable buffers, private or workgroup variables), got a value with origin '${t.origin}'. Use tgpu.accessor for read-only access.`,
      );
    if (!DS(e.schema, t.dataType))
      throw new Error(
        `Value of type '${String(t.dataType)}' does not match the schema of ${n}: '${String(e.schema)}'.`,
      );
  }
  function Ol(e) {
    let t = qS(e);
    return (jS(e, t), t);
  }
  function qS(e) {
    let t = er(),
      r = Tn(t.unwrap(e.slot));
    for (; typeof r == "function" && !Ti(r) && !dn(r) && !vr(r);)
      ((r = r()), lr(r) && (r = r.value), (r = Tn(r)));
    let n = Wo(r);
    if (n) return n;
    if (dn(r)) {
      let o = r[xe](t, []);
      if (o.dataType !== Q && !Vl(o.dataType)) return o;
      r = o.value;
    }
    if (Ti(r) || vr(r)) {
      let o = t.resolve(r);
      return t.withResetIndentLevel(() =>
        b(`${o.value}()`, o.dataType, "runtime", o.possibleSideEffects),
      );
    }
    t.pushMode(new Ft());
    try {
      let o = GS(e.schema, r),
        i = bt(o, r);
      return b(i, o, "constant", !1);
    } finally {
      t.popMode("normal");
    }
  }
  var mx, dx;
  ((dx = $e), (mx = x));
  var gf = class gf {
    constructor(t, r, n = void 0) {
      m(this, dx);
      m(this, mx);
      m(this, "slot");
      ((this[x] = { type: t, schema: qt(r) ? r : r(0), defaultValue: n, label: void 0 }),
        (this.slot = Br(n)),
        (this[$e] = this.slot));
    }
    get schema() {
      return this[x].schema;
    }
    get defaultValue() {
      return this[x].defaultValue;
    }
    $name(t) {
      return (
        P(this, t),
        this.defaultValue &&
          typeof this.defaultValue == "function" &&
          !w(this.defaultValue) &&
          P(this.defaultValue, t),
        this
      );
    }
  };
  ((gf.prototype[l] = !0),
    Ze(gf.prototype, {
      asString() {
        var t;
        return `${this.resourceType}:${(t = w(this)) != null ? t : "<unnamed>"}`;
      },
      resolve(t) {
        return t.resolveSnippet(Ol(this));
      },
    }));
  var hf = gf,
    yf = class yf extends hf {
      constructor(t, r = void 0) {
        super("accessor", t, r);
      }
    };
  ((yf.prototype.resourceType = "accessor"),
    He(yf.prototype, {
      codegenMode: {
        get() {
          return Ol(this);
        },
      },
      normalMode: {
        get() {
          throw new Error(
            "`tgpu.accessor` relies on GPU resources and cannot be accessed outside of a compute dispatch or draw call. Use `tgpu.slot` for non-WGSL values instead.",
          );
        },
      },
    }));
  var Al = yf,
    xf = class xf extends hf {
      constructor(t, r = void 0) {
        super("mutable-accessor", t, r);
      }
    };
  ((xf.prototype.resourceType = "mutable-accessor"),
    He(xf.prototype, {
      codegenMode: {
        get() {
          return Ol(this);
        },
      },
      normalMode: {
        get() {
          throw new Error(
            "`tgpu.mutableAccessor` relies on GPU resources and cannot be accessed outside of a compute dispatch or draw call. Use `tgpu.slot` for non-WGSL values instead.",
          );
        },
      },
    }));
  var Ul = xf;
  var gx = Te((e, t) => (t === void 0 ? (r) => hx(e, r) : hx(e, t))).$name("disarrayOf");
  function hx(e, t) {
    let r = (n) => {
      if (n && n.length !== t)
        throw new Error(
          `Disarray schema of ${t} elements of type ${e.type} called with ${n.length} argument(s).`,
        );
      return Array.from({ length: t }, (o, i) => bt(e, n == null ? void 0 : n[i]));
    };
    if ((Object.setPrototypeOf(r, yx), (r.elementType = e), !Number.isInteger(t) || t < 0))
      throw new Error(`Cannot create disarray schema with invalid element count: ${t}.`);
    return ((r.elementCount = t), r);
  }
  var yx = {
    [l]: !0,
    type: "disarray",
    toString() {
      return `disarrayOf(${this.elementType}, ${this.elementCount})`;
    },
  };
  Object.setPrototypeOf(yx, Function.prototype);
  var Ie = {};
  Oo(Ie, {
    Void: () => we,
    abstractFloat: () => rr,
    abstractInt: () => Ar,
    align: () => Um,
    alignmentOf: () => vm,
    arrayOf: () => yr,
    atomic: () => Ou,
    bool: () => q,
    builtin: () => tt,
    comparisonSampler: () => _i,
    deepEqual: () => Si,
    disarrayOf: () => gx,
    f16: () => be,
    f32: () => A,
    float16: () => Zw,
    float16x2: () => Jw,
    float16x4: () => eb,
    float32: () => tb,
    float32x2: () => rb,
    float32x3: () => nb,
    float32x4: () => ob,
    formatToWGSLType: () => Yt,
    getLongestContiguousPrefix: () => Dh,
    i32: () => G,
    interpolate: () => Pc,
    invariant: () => Mm,
    isAlignAttrib: () => Bo,
    isAtomic: () => br,
    isBuiltin: () => Tt,
    isBuiltinAttrib: () => Ps,
    isContiguous: () => Wh,
    isData: () => qt,
    isDecorated: () => Ae,
    isDisarray: () => pt,
    isInterpolateAttrib: () => rc,
    isInvariantAttrib: () => Rl,
    isLocationAttrib: () => No,
    isLooseData: () => Gr,
    isLooseDecorated: () => ot,
    isPackedData: () => js,
    isPtr: () => Se,
    isSizeAttrib: () => Lo,
    isUnstruct: () => Fe,
    isWgslArray: () => re,
    isWgslData: () => St,
    isWgslStruct: () => Y,
    location: () => li,
    mat2x2f: () => cv,
    mat3x3f: () => uv,
    mat4x4f: () => fv,
    matToArray: () => Ym,
    memoryLayoutOf: () => Cn,
    packedFormats: () => Ec,
    ptrFn: () => xn,
    ptrHandle: () => gm,
    ptrPrivate: () => lm,
    ptrStorage: () => dm,
    ptrUniform: () => hm,
    ptrWorkgroup: () => mm,
    ref: () => Ic,
    sampler: () => Ei,
    schemasEqualNominally: () => ao,
    schemasEqualStructurally: () => Si,
    sint16: () => Ww,
    sint16x2: () => Dw,
    sint16x4: () => jw,
    sint32: () => ub,
    sint32x2: () => fb,
    sint32x3: () => pb,
    sint32x4: () => lb,
    sint8: () => Aw,
    sint8x2: () => Uw,
    sint8x4: () => Ow,
    size: () => Om,
    sizeOf: () => Im,
    snorm16: () => Yw,
    snorm16x2: () => Qw,
    snorm16x4: () => Xw,
    snorm8: () => Lw,
    snorm8x2: () => Nw,
    snorm8x4: () => Fw,
    struct: () => Oc,
    texture1d: () => ip,
    texture2d: () => ta,
    texture2dArray: () => ap,
    texture3d: () => fp,
    textureCube: () => cp,
    textureCubeArray: () => up,
    textureDepth2d: () => Id,
    textureDepth2dArray: () => _d,
    textureDepthCube: () => kd,
    textureDepthCubeArray: () => Cd,
    textureDepthMultisampled2d: () => Ed,
    textureExternal: () => jc,
    textureMultisampled2d: () => sp,
    textureStorage1d: () => pp,
    textureStorage2d: () => lp,
    textureStorage2dArray: () => mp,
    textureStorage3d: () => dp,
    u16: () => cm,
    u32: () => k,
    uint16: () => Rw,
    uint16x2: () => Vw,
    uint16x4: () => Gw,
    uint32: () => ib,
    uint32x2: () => sb,
    uint32x3: () => ab,
    uint32x4: () => cb,
    uint8: () => kw,
    uint8x2: () => Cw,
    uint8x4: () => Pw,
    unorm10_10_10_2: () => mb,
    unorm16: () => qw,
    unorm16x2: () => Kw,
    unorm16x4: () => Hw,
    unorm8: () => Mw,
    unorm8x2: () => zw,
    unorm8x4: () => Bw,
    unorm8x4_bgra: () => db,
    unstruct: () => wx,
    vec2b: () => KS,
    vec2f: () => HS,
    vec2h: () => YS,
    vec2i: () => QS,
    vec2u: () => XS,
    vec3b: () => ZS,
    vec3f: () => JS,
    vec3h: () => ev,
    vec3i: () => tv,
    vec3u: () => rv,
    vec4b: () => nv,
    vec4f: () => ov,
    vec4h: () => iv,
    vec4i: () => sv,
    vec4u: () => av,
  });
  var xx = !1;
  function gt() {
    xx ||
      ((xx = !0),
      hr(Ht, "add", yt.plus),
      hr(Yr, "add", yt.plus),
      hr(Ht, "sub", yt.minus),
      hr(Yr, "sub", yt.minus),
      hr(Ht, "mul", yt.star),
      hr(Yr, "mul", yt.star),
      hr(Ht, "div", yt.slash),
      hr(Ht, "mod", yt.percent),
      hr(Ht, "bitShiftLeft", Symbol()),
      hr(Ht, "bitShiftRight", Symbol()));
  }
  function wx(e) {
    let t = (r) =>
      Object.fromEntries(Object.entries(e).map(([n, o]) => [n, bt(o, r == null ? void 0 : r[n])]));
    return (Object.setPrototypeOf(t, bx), (t.propTypes = e), t);
  }
  var bx = {
    [l]: !0,
    type: "unstruct",
    $name(e) {
      return (P(this, e), this);
    },
    toString() {
      var e;
      return `unstruct:${(e = w(this)) != null ? e : "<unnamed>"}`;
    },
  };
  Object.setPrototypeOf(bx, Function.prototype);
  var KS = (gt(), lt),
    HS = (gt(), L),
    YS = (gt(), Ue),
    QS = (gt(), ue),
    XS = (gt(), te),
    ZS = (gt(), mt),
    JS = (gt(), Z),
    ev = (gt(), We),
    tv = (gt(), he),
    rv = (gt(), j),
    nv = (gt(), dt),
    ov = (gt(), O),
    iv = (gt(), Oe),
    sv = (gt(), ee),
    av = (gt(), K),
    cv = (gt(), It),
    uv = (gt(), Et),
    fv = (gt(), Le);
  function $f(e, t) {
    return Array.isArray(e) ? lv(e, t) : pv(e);
  }
  function $x(e, t) {
    return Array.isArray(e) ? $f(e, t).code : $f(e).code;
  }
  function pv(e) {
    var f;
    let {
      template: t,
      externals: r,
      unstable_shaderGenerator: n,
      names: o = "strict",
      unstable_minify: i,
      config: s,
      enableExtensions: a,
    } = e;
    !1;
    let c = {
        [l]: !0,
        [F](p) {
          return b(En(p, r, t != null ? t : ""), we, "runtime");
        },
        toString: () => "<root>",
      },
      u = Sx(Object.values(r));
    return Io(c, {
      namespace: typeof o == "string" ? xr({ names: o }) : o,
      minify: (f = i != null ? i : u == null ? void 0 : u.minify) != null ? f : !1,
      enableExtensions: a,
      shaderGenerator: n,
      config: s,
      root: u,
    });
  }
  function lv(e, t) {
    var u;
    let {
        unstable_shaderGenerator: r,
        names: n = "strict",
        unstable_minify: o,
        config: i,
        enableExtensions: s,
      } = t != null ? t : {},
      a = {
        [l]: !0,
        [F](f) {
          for (let p of e)
            if (Un(p)) for (let h of Object.values(p[l])) f.resolve(h);
            else f.resolve(p);
          return b("", we, "runtime");
        },
        toString: () => "<root>",
      },
      c = Sx(e);
    return Io(a, {
      namespace: typeof n == "string" ? xr({ names: n }) : n,
      minify: (u = o != null ? o : c == null ? void 0 : c.minify) != null ? u : !1,
      enableExtensions: s,
      shaderGenerator: r,
      config: i,
      root: c,
    });
  }
  function Sx(e) {
    var r;
    let t = new Map();
    for (let n of e) {
      let o = Ml(n);
      if (o) {
        let i = (r = t.get(o)) != null ? r : new Set();
        (t.set(o, i), i.add(n));
      }
    }
    if (t.size > 1) {
      let n = [...t.values()]
        .map(
          (o, i) =>
            `root ${i + 1}: ${[...o]
              .map((s) => {
                var a;
                return (a = w(s)) != null ? a : "<unnamed>";
              })
              .join(", ")}`,
        )
        .join("; ");
      throw new Error(
        `Found resources originating from different roots in a single resolve (${n}).`,
      );
    }
    return [...t.keys()][0];
  }
  function Ml(e) {
    var t;
    if (Py(e) || hn(e) || zr(e) || Ni(e) || Fi(e)) return e[l].root;
    if (ho(e)) return Ml(e.buffer);
    if (ur(e)) return Ml((t = e == null ? void 0 : e[x]) == null ? void 0 : t.texture);
  }
  function Sf(e) {
    if (er()) throw new Error("Cannot create tgpu.lazy objects during shader resolution.");
    return new zl(e, void 0);
  }
  var vx,
    Tx,
    Za,
    Bl,
    Xa = class Xa {
      constructor(t, r) {
        I(this, Za);
        m(this, Tx);
        m(this, vx);
        ((this[l] = { compute: t }), (this[nt] = r));
      }
      get [((Tx = l), (vx = nt), Xe)]() {
        let t = er();
        if (!t) throw new Error("Cannot access tgpu.lazy's value outside of resolution.");
        return Tn(t.unwrap(this));
      }
      get $() {
        return this[Xe];
      }
      with(t, r) {
        var n, o, i, s;
        return new Xa(this[l].compute.bind(this), {
          inner: (o = (n = this[nt]) == null ? void 0 : n.inner) != null ? o : this,
          pairs: [
            ...((s = (i = this[nt]) == null ? void 0 : i.pairs) != null ? s : []),
            [Tr(t) || Ir(t) ? t.slot : t, r],
          ],
        });
      }
    };
  ((Za = new WeakSet()),
    (Bl = function () {
      let t = er();
      if (!t) throw new Error("Cannot access tgpu.lazy's value outside of resolution.");
      return Tn(t.unwrap(this));
    }),
    (Xa.prototype.resourceType = "lazy"),
    He(
      Ze(Xa.prototype, {
        asString: () => "lazy",
        resolve(t) {
          throw new Error("Unreachable, is never resolved directly");
        },
      }),
      {
        codegenMode: {
          get() {
            return z(this, Za, Bl).call(this);
          },
        },
        normalMode: {
          get() {
            return z(this, Za, Bl).call(this);
          },
        },
      },
    ));
  var zl = Xa;
  function vf(e) {
    let t = { in: e.in, out: e.out, returnType: Kr(e.out), entryPoint: "fragment" };
    return Object.assign((n, ...o) => mv(t, _n(n, ...o)), t);
  }
  function mv(e, t) {
    let r = Xt(t, "fragment"),
      n = e.returnType;
    return (
      typeof t == "string" && qc(t, n, r),
      {
        shell: e,
        outputType: n,
        $uses(i) {
          return (r.setExternals("userProvided", i), this);
        },
        [l]: !0,
        [$e]: r,
        $name(i) {
          return (P(this, i), Sr(n) && n.$name(`${i}_Output`), this);
        },
        [F](i) {
          var a, c, u, f;
          zc(e.in, `fragmentFn (${(a = w(this)) != null ? a : "<unnamed>"}) input`);
          let s = Mc((c = e.in) != null ? c : {}, (u = i.varyingLocations) != null ? u : {});
          return (
            s.dataSchema &&
              Sr(s.dataSchema) &&
              s.dataSchema.$name(`${(f = w(this)) != null ? f : ""}_Input`),
            typeof t == "string" && r.setExternals("out", { Out: n }),
            i.withShaderStage("fragment", () => r.resolve(i, [], e.returnType, s))
          );
        },
        toString() {
          var i;
          return `fragmentFn:${(i = w(r)) != null ? i : "<unnamed>"}`;
        },
      }
    );
  }
  function $s(e) {
    if (Object.keys(e.out).length === 0)
      throw new Error(
        "A vertexFn output cannot be empty since it must include the 'position' builtin.",
      );
    let t = {
      in: e.in,
      out: e.out,
      argTypes: e.in && Object.keys(e.in).length !== 0 ? [Kr(e.in)] : [],
      entryPoint: "vertex",
    };
    return Object.assign((n, ...o) => dv(t, _n(n, ...o)), t);
  }
  function dv(e, t) {
    var i;
    let r = Xt(t, "vertex"),
      n = Fm((i = e.in) != null ? i : {});
    return {
      shell: e,
      $uses(s) {
        return (r.setExternals("userProvided", s), this);
      },
      [l]: !0,
      [$e]: r,
      $name(s) {
        return (P(this, s), this);
      },
      [F](s) {
        var c, u;
        zc(e.out, `vertexFn (${(c = w(this)) != null ? c : "<unnamed>"}) output`);
        let a = Kr(e.out, s.varyingLocations).$name(`${(u = w(this)) != null ? u : ""}_Output`);
        return (
          typeof t == "string" && r.setExternals("out", { Out: a }),
          s.withShaderStage("vertex", () => r.resolve(s, [], a, n))
        );
      },
      toString() {
        var s;
        return `vertexFn:${(s = w(r)) != null ? s : "<unnamed>"}`;
      },
    };
  }
  var Ja = {};
  Oo(Ja, {
    accessor: () => $v,
    comptime: () => gv,
    computeFn: () => yv,
    const: () => hv,
    declare: () => Mh,
    derived: () => vv,
    fn: () => xv,
    fragmentFn: () => wv,
    immediateVar: () => Yg,
    mutableAccessor: () => Sv,
    namespace: () => xr,
    privateVar: () => Iv,
    rawCodeSnippet: () => Ix,
    simulate: () => Ex,
    slot: () => Tv,
    vertexFn: () => bv,
    vertexLayout: () => _v,
    workgroupVar: () => Ev,
  });
  function Ix(e, t, r = "runtime", n = !0) {
    return new Ll(e, t, r, n);
  }
  var Ss,
    vs,
    Tf = class Tf {
      constructor(t, r, n, o) {
        m(this, "dataType");
        m(this, "origin");
        m(this, "possibleSideEffects");
        I(this, Ss);
        I(this, vs);
        ((this.dataType = r), (this.origin = n), (this.possibleSideEffects = o), T(this, Ss, t));
      }
      $uses(t) {
        if (d(this, vs) !== void 0)
          throw new Error(
            "Cannot call '$uses' multiple times. If you wish to override dependencies, use slots or accessors instead.",
          );
        return (T(this, vs, t), this);
      }
    };
  ((Ss = new WeakMap()),
    (vs = new WeakMap()),
    (Tf.prototype[l] = !0),
    He(
      Ze(Tf.prototype, {
        asString() {
          return `raw(${String(this.dataType)}): "${d(this, Ss)}"`;
        },
        resolve(t) {
          var n;
          let r = En(t, (n = d(this, vs)) != null ? n : {}, d(this, Ss));
          return b(r, this.dataType, this.origin, this.possibleSideEffects);
        },
      }),
      {
        codegenMode: {
          getBaseSnippet(t) {
            return b(t, this.dataType, this.origin, this.possibleSideEffects);
          },
        },
        normalMode: {
          get() {
            throw new Error("Raw code snippets can only be used on the GPU.");
          },
        },
      },
    ));
  var Ll = Tf;
  function Ex(e) {
    var u;
    let t = (u = er()) != null ? u : new Ca({ minify: !1, namespace: xr() }),
      r = [1, 1, 1],
      n = [1, 1, 1],
      o = [r[0] * n[0], r[1] * n[1], r[2] * n[2]],
      i = new Map(),
      s = Array.from({ length: r[0] }, () =>
        Array.from({ length: r[1] }, () => Array.from({ length: r[2] }, () => new Map())),
      ),
      a = Array.from({ length: o[0] }, () =>
        Array.from({ length: o[1] }, () => Array.from({ length: o[2] }, () => new Map())),
      ),
      c = Array.from({ length: o[0] }, (f, p) =>
        Array.from({ length: o[1] }, (h, y) =>
          Array.from({ length: o[2] }, (g, $) => {
            let S = Math.floor(p / n[0]),
              v = Math.floor(y / n[1]),
              C = Math.floor($ / n[2]);
            return new fc(i, { private: a[p][y][$], workgroup: s[S][v][C] });
          }),
        ),
      );
    t.pushMode(c[0][0][0]);
    try {
      return { value: mc(t, e), buffers: i, privateVars: a, workgroupVars: s };
    } finally {
      t.popMode("simulate");
    }
  }
  var hv = bi,
    gv = Te,
    yv = bs,
    xv = ge,
    wv = vf,
    bv = $s,
    $v = wf,
    Sv = bf,
    vv = Sf,
    Tv = Br,
    Iv = vo,
    Ev = zu,
    _v = cf;
  var Ts = {};
  Oo(Ts, {
    attachAutoResizer: () => Cx,
    fullScreenTriangle: () => _x,
    writeChannels: () => kx,
    writeSoA: () => Ux,
  });
  var _x = $s({ in: { vertexIndex: tt.vertexIndex }, out: { pos: tt.position, uv: L } })`{
  const pos = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  const uv = array<vec2f, 3>(vec2f(0, 1), vec2f(2, 1), vec2f(0, -1));

  return Out(vec4f(pos[in.vertexIndex], 0, 1), uv[in.vertexIndex]);
}`;
  function kx(e, t, r = {}) {
    let n = [];
    for (let o of ["r", "g", "b", "a"]) {
      let i = t[o];
      i && n.push({ ...$u(e.props, i.source, r), channel: { from: i.from, to: o } });
    }
    Su(e[x].device, e[l].materialize(), n);
  }
  function kv(e) {
    var i;
    let t = (i = e.devicePixelContentBoxSize) == null ? void 0 : i[0];
    if (t) return [t.inlineSize, t.blockSize];
    let r = window.devicePixelRatio || 1,
      n = e.contentBoxSize,
      o = Array.isArray(n) ? n[0] : n;
    return o
      ? [o.inlineSize * r, o.blockSize * r]
      : [e.contentRect.width * r, e.contentRect.height * r];
  }
  function Cv(e) {
    try {
      return e.device.limits.maxTextureDimension2D;
    } catch {
      return 8192;
    }
  }
  function Cx({ root: e, canvas: t, onResize: r }) {
    let n = Cv(e),
      o = new ResizeObserver((i) => {
        for (let s of i) {
          let [a, c] = kv(s),
            u = s.target;
          ((u.width = Math.max(1, Math.min(Math.round(a), n))),
            (u.height = Math.max(1, Math.min(Math.round(c), n))),
            r == null || r());
        }
      });
    try {
      o.observe(t, { box: "device-pixel-content-box" });
    } catch {
      try {
        o.observe(t, { box: "content-box" });
      } catch {
        o.observe(t);
      }
    }
    return {
      detach: () => {
        o.disconnect();
      },
    };
  }
  function Pv(e) {
    let t = ke(e);
    return br(t) ? t.inner : t;
  }
  function Px(e) {
    return _s(e) ? 3 : Es(e) ? 2 : qe(e) ? 4 : void 0;
  }
  function If(e) {
    let t = Pv(e),
      r = Px(t);
    return r ? r * r * 4 : re(t) ? t.elementCount * If(t.elementType) : V(t);
  }
  function Av(e, t) {
    let r = e.elementType,
      n;
    for (let i in r.propTypes) {
      let s = t[i],
        a = r.propTypes[i];
      if (s === void 0 || a === void 0) continue;
      let c = If(a);
      if (c === 0) continue;
      let u = Math.floor(s.byteLength / c);
      n = n === void 0 ? u : Math.min(n, u);
    }
    if (n === void 0) return;
    let o = at(e);
    return n * o;
  }
  function Ax(e, t, r, n, o) {
    let i = ke(t),
      s = br(i) ? i.inner : i,
      a = Px(s);
    if (a) {
      let c = a * 4,
        u = Ot(c, xt(t));
      for (let f = 0; f < a; f++) e.set(r.subarray(o + f * c, o + f * c + c), n + f * u);
      return;
    }
    if (re(i)) {
      let c = If(i.elementType),
        u = at(i);
      for (let f = 0; f < i.elementCount; f++) Ax(e, i.elementType, r, n + f * u, o + f * c);
      return;
    }
    e.set(r.subarray(o, o + V(s)), n);
  }
  function Uv(e, t, r, n, o) {
    var p;
    let i = t.elementType,
      s = at(t);
    ne(n % s === 0, `startOffset (${n}) must be aligned to the element stride (${s})`);
    let a = Math.floor(n / s),
      c = Math.min(t.elementCount, Math.ceil(o / s)),
      u = Math.max(0, c - a),
      f = Zt(i);
    for (let h in i.propTypes) {
      let y = i.propTypes[h];
      if (y === void 0) continue;
      let g = r[h];
      ne(g !== void 0, `Missing SoA data for field '${h}'`);
      let $ = (p = f[h]) == null ? void 0 : p.offset;
      ne($ !== void 0, `Field ${h} not found in struct schema`);
      let S = If(y),
        v = new Uint8Array(g.buffer, g.byteOffset, g.byteLength);
      for (let C = 0; C < u; C++) Ax(e, y, v, (a + C) * s + $, C * S);
    }
  }
  function Ov(e, t, r) {
    var o;
    let n = r === V(e.dataType) ? Ot(r, 4) : r;
    if (t % 4 !== 0 || (n - t) % 4 !== 0)
      throw new Error(
        `Cannot write to bytes ${t}-${r} of buffer '${(o = w(e)) != null ? o : "<unnamed>"}'. WebGPU requires writes to start and end at a multiple of 4 bytes. Align the range to 4 bytes, write the whole buffer, or use 4-byte elements (e.g. d.u32 instead of d.u16).`,
      );
  }
  function Ux(e, t, r) {
    var c, u;
    let n = e.arrayBuffer,
      o = (c = r == null ? void 0 : r.startOffset) != null ? c : 0,
      i = V(e.dataType),
      s = Av(e.dataType, t),
      a =
        (u = r == null ? void 0 : r.endOffset) != null ? u : s === void 0 ? i : Math.min(o + s, i);
    (e.buffer.mapState !== "mapped" && Ov(e, o, a),
      Uv(new Uint8Array(n), e.dataType, t, o, a),
      e.write(n, { startOffset: o, endOffset: a }));
  }
  var Mv = Ie.struct({
    res: Ie.vec2f,
    time: Ie.f32,
    flow: Ie.f32,
    level: Ie.f32,
    bass: Ie.f32,
    high: Ie.f32,
    breath: Ie.f32,
    warm: Ie.f32,
    ripple: Ie.f32,
    core: Ie.vec2f,
    off: Ie.vec3f,
    flick: Ie.f32,
  });
  async function zv(e) {
    let t = await un.init(),
      r = t.configureContext({ canvas: e, alphaMode: "opaque" }),
      n = t.createUniform(Mv),
      o = un.fn([Ie.vec3f], Ie.f32)`(p) {
    let q = 50.0 * fract(p * 0.3183099 + vec3f(0.71, 0.113, 0.419));
    return -1.0 + 2.0 * fract(q.x * q.y * q.z * (q.x + q.y + q.z));
  }`,
      i = un.fn([Ie.vec3f], Ie.f32)`(x) {
    let i = floor(x);
    var f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    let a = mix(hash3(i + vec3f(0, 0, 0)), hash3(i + vec3f(1, 0, 0)), f.x);
    let b = mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), f.x);
    let c = mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), f.x);
    let e = mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), f.x);
    return mix(mix(a, b, f.y), mix(c, e, f.y), f.z);
  }`.$uses({ hash3: o }),
      s = un.fn([Ie.vec2f, Ie.vec2f], Ie.vec3f)`(uv0, fragCoord) {
    let aspect = params.res.x / params.res.y;
    var uv = (uv0 - 0.5) * 2.0;
    uv.x = uv.x * aspect;
    let t = params.time; let flow = params.flow;
    let L = params.level; let B = params.bass; let H = params.high;
    let off = params.off; let tint = vec3f(1.0, 1.0 + 0.35 * params.warm, 1.0 + 0.6 * params.warm);

    let breath = params.breath;
    var R = 0.62 * (1.0 + 0.02 * breath + 0.075 * L + 0.035 * B);
    R = R * min(1.0, aspect / 1.05);
    let p = uv / R;
    let r = length(p);
    let ang = atan2(p.y, p.x);
    let dn = vec2f(cos(ang), sin(ang));

    let disp = (0.04 * (1.0 + 2.0 * L) * noise3(vec3f(dn * 1.7, flow * 0.35) + off)
             + 0.025 * B * noise3(vec3f(dn * 4.0, flow * 1.3) + off)) * params.ripple;
    let Rd = 1.0 + disp;
    let e = r - Rd;

    var col = vec3f(0.0);
    let od = max(e, 0.0);
    col += tint * vec3f(1.0, 0.16, 0.035) * exp(-od * 5.0) * (0.10 + 0.11 * L + 0.03 * breath);
    col += tint * vec3f(0.9, 0.07, 0.02) * exp(-od * 1.6) * (0.045 + 0.06 * L);

    let inside = 1.0 - smoothstep(-0.012, 0.010, e);
    if (inside > 0.0) {
      let z = sqrt(max(Rd * Rd - r * r, 0.0));
      let fres = pow(clamp(1.0 - z / Rd, 0.0, 1.0), 1.9);
      let jitter = fract(sin(dot(fragCoord, vec2f(12.9898, 78.233))) * 43758.5453);
      let fpatch = smoothstep(-0.25, 0.35, noise3(vec3f(dn * 1.2, flow * 0.35) + off + 9.0));
      let fk = params.flick * fpatch;
      var acc = vec3f(0.0);
      for (var i = 0; i < 32; i++) {
        let s = (f32(i) + jitter) / 32.0;
        var q = vec3f(p, mix(z, -z, s));
        let rr = length(q);
        let tw = (1.0 - rr) * 3.4 + flow * 0.13;
        let xy = mat2x2f(cos(tw), -sin(tw), sin(tw), cos(tw)) * q.xy;
        q = vec3f(xy, q.z);
        let a2 = flow * 0.07 + 0.6;
        let xz = mat2x2f(cos(a2), -sin(a2), sin(a2), cos(a2)) * q.xz;
        q = vec3f(xz.x, q.y, xz.y);
        var w = q * 2.1 + vec3f(0.0, 0.0, flow * 0.10) + off;
        w += 0.55 * vec3f(noise3(q * 1.25 + flow * 0.06 + off),
                          noise3(q * 1.25 + 7.3 + flow * 0.05),
                          noise3(q * 1.25 + 13.1));
        let n = noise3(w) * 0.66 + noise3(w * 2.15 + 3.0) * 0.34;
        var f = 1.0 - abs(n);
        f = pow(f, 30.0 - 8.0 * H);
        let wgt = 0.14 + 1.9 * exp(-rr * rr * 3.4);
        var c = tint * mix(vec3f(0.72, 0.03, 0.01), vec3f(1.0, 0.25, 0.06), f);
        c = mix(c, vec3f(0.42, 0.30, 1.0), fk * 0.85);
        acc += c * f * wgt;
      }
      acc = acc * (11.0 / 32.0) * (0.8 + 0.8 * L + 0.45 * H);

      let cp = p - params.core;
      let cd2 = dot(cp, cp);
      let coreGain = 1.0 + 1.6 * L + 0.4 * breath;
      let core = tint * vec3f(1.0, 0.16, 0.04) * exp(-cd2 * 9.0) * 0.34 * coreGain
               + tint * vec3f(1.0, 0.28, 0.07) * exp(-cd2 * 50.0) * 0.75 * coreGain
               + vec3f(1.0, 0.50, 0.25) * exp(-cd2 * 220.0) * 1.1 * coreGain;

      let rimN = 0.55 + 0.45 * noise3(vec3f(dn * 2.4, flow * 0.25) + off);
      let rim = vec3f(0.62, 0.035, 0.03) * fres * rimN * (0.7 + 0.5 * L)
              + vec3f(1.0, 0.20, 0.05) * pow(fres, 5.0) * 0.5
              + vec3f(0.46, 0.30, 1.0) * fres * rimN * fk * 0.9;
      let body = vec3f(0.030, 0.004, 0.004) * (1.0 - r * 0.5);
      col += inside * (acc + core + rim + body);
    }

    col = 1.0 - exp(-col * 1.35);
    let dth = fract(sin(dot(fragCoord + t, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
    col += vec3f(dth / 255.0 * step(0.004, max(col.r, max(col.g, col.b))));
    return max(col, vec3f(0.0));
  }`.$uses({ params: n, noise3: i }),
      a = un.fragmentFn({ in: { uv: Ie.vec2f, pos: Ie.builtin.position }, out: Ie.vec4f })`{
    return vec4f(orbColor(vec2f(in.uv.x, 1.0 - in.uv.y), in.pos.xy), 1.0);
  }`.$uses({ orbColor: s }),
      c = (h, y = e.width, g = e.height) =>
        n.write({
          res: Ie.vec2f(y, g),
          time: h.time,
          flow: h.flow,
          level: h.level,
          bass: h.bass,
          high: h.high,
          breath: h.breath,
          warm: h.warm,
          ripple: h.ripple,
          core: Ie.vec2f(h.core[0], h.core[1]),
          off: Ie.vec3f(h.off[0], h.off[1], h.off[2]),
          flick: h.flick,
        }),
      u = t.createRenderPipeline({ vertex: Ts.fullScreenTriangle, fragment: a }),
      f = null;
    async function p(h) {
      let y = e.width,
        g = e.height,
        $ = t.device;
      ((f =
        f ||
        t.createRenderPipeline({
          vertex: Ts.fullScreenTriangle,
          fragment: a,
          targets: { format: "rgba8unorm" },
        })),
        c(h, y, g));
      let S = $.createTexture({
        size: [y, g],
        format: "rgba8unorm",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      f.withColorAttachment({ view: S.createView() }).draw(3);
      let v = Math.ceil((y * 4) / 256) * 256,
        C = $.createBuffer({
          size: v * g,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        }),
        B = $.createCommandEncoder();
      (B.copyTextureToBuffer({ texture: S }, { buffer: C, bytesPerRow: v }, [y, g]),
        $.queue.submit([B.finish()]),
        await C.mapAsync(GPUMapMode.READ));
      let M = new Uint8Array(C.getMappedRange()),
        ye = new Uint8ClampedArray(y * g * 4);
      for (let oe = 0; oe < g; oe++) ye.set(M.subarray(oe * v, oe * v + y * 4), oe * y * 4);
      return (C.unmap(), C.destroy(), S.destroy(), { width: y, height: g, data: ye });
    }
    return {
      captureFrame: p,
      render(h) {
        (c(h), u.withColorAttachment({ view: r }).draw(3));
      },
      destroy() {
        t.destroy();
      },
    };
  }
  return Nx(Bv);
})();
