/* Runs in a card's isolated iframe, before its own scripts. No access to the app: only messages. */
(() => {
  const say = (message) => parent.postMessage(message, "*");
  const typing = (el) => el instanceof Element && el.closest("input, textarea, select, [contenteditable]");

  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const inField = typing(e.target);
    if (e.key === "Enter" ? inField && inField.id !== "typeans" : inField) return;
    if (e.key === " " || e.key === "Enter" || /^Digit[1-4]$|^Numpad[1-4]$/.test(e.code)) {
      e.preventDefault();
      say({ type: "key", key: e.key, code: e.code });
    }
  });
  // A simple click gives the keyboard back to the app; a selection keeps it so you can copy.
  addEventListener("pointerup", (e) => {
    setTimeout(() => {
      if (!typing(e.target) && String(getSelection()) === "") say({ type: "idle" });
    });
  });
  addEventListener("click", (e) => {
    const link = e.target instanceof Element && e.target.closest("a[href]");
    if (!link || link.getAttribute("href").startsWith("#")) return;
    e.preventDefault();
    say({ type: "link", href: link.getAttribute("href") });
  }, true);
  addEventListener("input", (e) => {
    if (e.target instanceof Element && e.target.id === "typeans") say({ type: "typed", text: e.target.value });
  });
  addEventListener("load", () => {
    document.getElementById("typeans")?.focus?.();
    for (const fn of [...globalThis.onUpdateHook, ...globalThis.onShownHook]) try { fn(); } catch (err) { console.warn(err); }
  });

  // What Anki templates expect from the page
  globalThis.onUpdateHook = [];
  globalThis.onShownHook = [];

  function draw(ctx, shape, w, h, fill, border) {
    const n = (name) => Number(shape.dataset[name] || 0);
    let [bw, color] = border.trim().split(/\s+/);
    ctx.save();
    ctx.fillStyle = fill;
    ctx.strokeStyle = color || "#212121";
    ctx.lineWidth = parseFloat(bw) || 1;
    ctx.beginPath();
    const kind = shape.dataset.shape;
    if (kind === "polygon") {
      (shape.dataset.points || "").trim().split(/\s+/).forEach((p, i) => {
        const [x, y] = p.split(",").map(Number);
        ctx[i ? "lineTo" : "moveTo"](x * w, y * h);
      });
      ctx.closePath();
    } else {
      ctx.translate(n("left") * w, n("top") * h);
      ctx.rotate((n("angle") * Math.PI) / 180);
      if (kind === "ellipse") ctx.ellipse(n("rx") * w, n("ry") * h, n("rx") * w, n("ry") * h, 0, 0, 2 * Math.PI);
      else if (kind === "text") {
        const size = (n("fs") || 0.055) * h * (n("scale") || 1);
        ctx.font = `${size}px sans-serif`;
        ctx.textBaseline = "top";
        const lines = (shape.dataset.text || "").split("\n");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 6, lines.length * size * 1.2 + 4);
        ctx.fillStyle = shape.dataset.fill || "#000";
        lines.forEach((l, i) => ctx.fillText(l, 3, 3 + i * size * 1.2));
        ctx.restore();
        return;
      } else ctx.rect(0, 0, n("width") * w, n("height") * h);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function occlude() {
    const canvas = document.getElementById("image-occlusion-canvas");
    const image = document.querySelector("#image-occlusion-container img");
    if (!canvas || !image) return;
    const w = image.clientWidth, h = image.clientHeight, dpr = devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    Object.assign(canvas.style, { width: `${w}px`, height: `${h}px`, left: `${image.offsetLeft}px`, top: `${image.offsetTop}px` });
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    const css = getComputedStyle(canvas);
    const look = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const all = (query) => document.querySelectorAll(query);
    for (const s of all(".cloze-inactive[data-shape]"))
      if (s.dataset.occludeinactive === "1" || s.dataset.shape === "text")
        draw(ctx, s, w, h, s.dataset.fill || look("--inactive-shape-color", "#ffeba2"), look("--inactive-shape-border", "1px #212121"));
    for (const s of all(".cloze[data-shape]"))
      draw(ctx, s, w, h, look("--active-shape-color", "#ff8e8e"), look("--active-shape-border", "1px #212121"));
    for (const s of all(".cloze-highlight[data-shape]"))
      draw(ctx, s, w, h, look("--highlight-shape-color", "#ff8e8e00"), look("--highlight-shape-border", "1px #ff8e8e"));
  }

  globalThis.anki = {
    imageOcclusion: {
      setup() {
        const image = document.querySelector("#image-occlusion-container img");
        image?.addEventListener("load", occlude);
        addEventListener("load", occlude);
        addEventListener("resize", occlude);
        document.getElementById("toggle")?.addEventListener("click", () => {
          const canvas = document.getElementById("image-occlusion-canvas");
          canvas.hidden = !canvas.hidden;
        });
      },
    },
  };
})();
