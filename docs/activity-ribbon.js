/* ============================================================================
   ActivityRibbon — Faithful Vanilla JS Port of React Bits <ActivityRibbon />
   Features: Monotone cubic Hermite spline (zero overshoot), critically damped
   rolling digit odometer, pointer/touch/keyboard scrubbing, ResizeObserver tick
   collision fade, and financial auto-baseline scaling for real price curves.
   ============================================================================ */

(function (global) {
  "use strict";

  let _uid = 0;
  const clamp = (i, n) => Math.max(0, Math.min(n - 1, Math.round(i)));
  const defaultFormat = new Intl.NumberFormat("en-US");
  const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

  function trace(data, rounded, autoBaseline) {
    const values = data.map((p) => Math.max(0, Number(p.value) || 0));
    const rawMin = values.reduce((m, v) => Math.min(m, v), Infinity);
    const rawMax = values.reduce((m, v) => Math.max(m, v), 0) || 1;

    let bottom = 0;
    let top = 1;
    if (autoBaseline && rawMax > rawMin && rawMin > 0) {
      const span = rawMax - rawMin;
      const pad = span * 0.14;
      bottom = Math.max(0, rawMin - pad);
      top = rawMax + pad;
    } else {
      const order = 10 ** Math.floor(Math.log10(rawMax || 1));
      top = Math.ceil(rawMax / order) * order;
      bottom = 0;
    }
    const range = Math.max(1e-9, top - bottom);
    const last = values.length - 1;
    const y = values.map((v) => 100 - ((v - bottom) / range) * 100);

    const tangent = y.map((v, i) => {
      const left = v - y[i - 1];
      const right = y[i + 1] - v;
      if (i === 0) return right;
      if (i === last) return left;
      return left * right > 0 ? (2 * left * right) / (left + right) : 0;
    });

    const step = 1000 / Math.max(1, last);
    const d = y
      .map((v, i) => {
        if (i === 0) return `M0 ${v.toFixed(3)}`;
        if (!rounded) return `L${(i * step).toFixed(2)} ${v.toFixed(3)}`;
        const c1x = ((i - 2 / 3) * step).toFixed(2);
        const c1y = (y[i - 1] + tangent[i - 1] / 3).toFixed(3);
        const c2x = ((i - 1 / 3) * step).toFixed(2);
        const c2y = (v - tangent[i] / 3).toFixed(3);
        return `C${c1x} ${c1y} ${c2x} ${c2y} ${(i * step).toFixed(2)} ${v.toFixed(3)}`;
      })
      .join("");

    const sampleY = (f) => {
      if (last < 1) return y[0] ?? 100;
      const i = Math.min(Math.floor(f * last), last - 1);
      const u = f * last - i;
      if (!rounded) return y[i] + (y[i + 1] - y[i]) * u;
      return (
        y[i] +
        (y[i + 1] - y[i]) * u * u * (3 - 2 * u) +
        u * (1 - u) * ((1 - u) * tangent[i] - u * tangent[i + 1])
      );
    };

    return {
      d: last === 0 ? `M0 ${y[0]}H1000` : d,
      sampleY,
      top,
      mid: (top + bottom) / 2,
      bottom,
    };
  }

  function createRollingReadout(hostEl, initialText, initialIndex, measure) {
    const numberEl = document.createElement("span");
    numberEl.className = "activity-ribbon__number";
    numberEl.dataset.measure = measure;
    const digitsEl = document.createElement("span");
    digitsEl.className = "activity-ribbon__digits";
    numberEl.appendChild(digitsEl);
    hostEl.appendChild(numberEl);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let target = { text: initialText, index: initialIndex };
    const wheel = { from: target, to: target, direction: 1, position: 0, velocity: 0 };
    let frame = 0;
    let last = 0;

    function renderWheel() {
      const before = Array.from(wheel.from.text);
      const after = Array.from(wheel.to.text);
      const aligned = before.length === after.length;
      const blur = Math.min(1.05, Math.abs(wheel.velocity) * 0.072);

      const styleStr = (offset) => {
        const y = (offset - wheel.position) * wheel.direction;
        const opacity = Math.min(1, (1 - Math.abs(y)) * 2.5);
        const filt = blur > 0.1 ? `filter:blur(${blur.toFixed(2)}px);` : "";
        return `transform:translateY(${(y * 84).toFixed(2)}%) scaleY(${(1 - y * y * 0.15).toFixed(4)});opacity:${opacity.toFixed(3)};${filt}`;
      };

      const items = aligned ? before : [wheel.from.text];
      let html = "";
      for (let i = 0; i < items.length; i++) {
        const ch = items[i];
        const next = aligned ? after[i] : wheel.to.text;
        if (ch === next) {
          html += `<span class="activity-ribbon__glyph">${ch}</span>`;
        } else {
          html += `<span class="activity-ribbon__glyph"><span class="activity-ribbon__digit" style="${styleStr(0)}">${ch}</span><span class="activity-ribbon__ghost" style="${styleStr(1)}" data-in="${next}"></span></span>`;
        }
      }
      digitsEl.innerHTML = html;
    }

    function settle() {
      cancelAnimationFrame(frame);
      frame = 0;
      wheel.from = wheel.to = target;
      wheel.position = wheel.velocity = 0;
      renderWheel();
    }

    function tick(now) {
      const goal = target;
      const reverse = (goal.index - wheel.from.index) * wheel.direction < 0;
      const dest = goal.text === wheel.from.text ? 0 : goal.text === wheel.to.text ? 1 : reverse ? -1 : 2;
      const dt = Math.max(0, Math.min((now - last) / 1000, 0.05));
      last = now;
      const rate = dest === 2 || dest === -1 ? 18 : 27;
      const distance = wheel.position - dest;
      const slope = wheel.velocity + rate * distance;
      const decay = Math.exp(-rate * dt);
      wheel.position = dest + (distance + slope * dt) * decay;
      wheel.velocity = (wheel.velocity - rate * slope * dt) * decay;

      if (dest === 2 && wheel.position >= 1) {
        wheel.from = wheel.to;
        wheel.to = goal;
        wheel.position -= 1;
      } else if (dest === -1 && wheel.position <= 0) {
        wheel.to = wheel.from;
        wheel.from = goal;
        wheel.position += 1;
      }
      if ((dest === 0 && wheel.position < 0.002) || (dest === 1 && wheel.position > 0.998)) {
        settle();
        return;
      }
      renderWheel();
      frame = requestAnimationFrame(tick);
    }

    function update(nextText, nextIndex) {
      target = { text: nextText, index: nextIndex };
      if (reduced.matches) {
        settle();
        return;
      }
      if (frame) {
        if (wheel.position < 0.03 && (target.index - wheel.from.index) * wheel.direction > 0) {
          wheel.to = target;
        }
        return;
      }
      if (target.text === wheel.from.text) {
        wheel.from = target;
        return;
      }
      wheel.direction = target.index >= wheel.from.index ? 1 : -1;
      wheel.to = target;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }

    renderWheel();
    return {
      update,
      destroy() {
        cancelAnimationFrame(frame);
      },
    };
  }

  /**
   * Mounts an interactive ActivityRibbon inside `container`.
   * Returns a handle with `.destroy()`.
   */
  function mount(container, opts) {
    if (!container) return null;
    if (container._activityRibbonDestroy) {
      container._activityRibbonDestroy();
    }

    const {
      data = [],
      label = "روند قیمت",
      unit = "تومان",
      defaultIndex,
      onIndexChange,
      formatValue = (v) => defaultFormat.format(Math.round(v)),
      color = "#d4af37",
      height = 118,
      strokeWidth = 2.1,
      rounded = true,
      showGrid = true,
      showDelta = true,
      showRange = true,
      autoBaseline = true,
      className = "",
    } = opts || {};

    if (!data.length) {
      container.innerHTML = "";
      return null;
    }

    const n = data.length;
    let selected = clamp(defaultIndex ?? n - 1, n);
    const graphic = trace(data, rounded, autoBaseline);
    const measure = data.reduce((widest, p) => {
      const next = formatValue(p.value);
      return next.length > widest.length ? next : widest;
    }, "");

    const gradId = `acRibbonGrad_${++_uid}`;
    const initFrac = n > 1 ? selected / (n - 1) : 0.5;
    const scaleVals = [graphic.top, graphic.mid, graphic.bottom];
    const labelIdxs = [...new Set([0, Math.floor(n / 2), n - 1])];

    const root = document.createElement("div");
    root.className = `activity-ribbon ${className}`.trim();
    root.style.setProperty("--ac-ink", color);
    root.style.setProperty("--ac-x", `${initFrac * 100}%`);
    root.style.setProperty("--ac-y", `${graphic.sampleY(initFrac)}%`);

    root.innerHTML = `
      <div class="activity-ribbon__header">
        <span class="activity-ribbon__label">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <path d="M2 12V9m4 3V4m4 8V7m4 5V2" />
          </svg>
          <span>${label}</span>
        </span>
        <span class="activity-ribbon__delta" data-delta style="display:none;"></span>
      </div>
      <div class="activity-ribbon__line" data-line></div>
      <div class="activity-ribbon__chart">
        <div
          role="slider"
          aria-label="${label}"
          aria-valuemin="0"
          aria-valuemax="${n - 1}"
          aria-valuenow="${selected}"
          tabindex="0"
          class="activity-ribbon__plot"
          style="height:${height}px;"
          data-plot
          data-engaged="false"
        >
          ${showGrid ? scaleVals.map((_, i) => `<span aria-hidden="true" class="activity-ribbon__guide" style="top:${i * 50}%"></span>`).join("") : ""}
          <svg aria-hidden="true" class="activity-ribbon__curve" viewBox="0 0 1000 100" preserveAspectRatio="none" fill="none">
            <defs>
              <linearGradient id="${gradId}" x1="0" x2="0" y1="0" y2="100" gradientUnits="userSpaceOnUse">
                <stop stop-color="var(--ac-ink)" stop-opacity="0.34" />
                <stop offset="1" stop-color="var(--ac-ink)" stop-opacity="0.015" />
              </linearGradient>
            </defs>
            <path d="${graphic.d}" vector-effect="non-scaling-stroke" stroke="currentColor" opacity="0.22" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />
            <g style="clip-path: inset(-10% calc(100% - var(--ac-x)) -10% -1%)">
              <path d="${graphic.d}L1000 100H0Z" fill="url(#${gradId})" />
              <path d="${graphic.d}" vector-effect="non-scaling-stroke" stroke="var(--ac-ink)" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />
            </g>
          </svg>
          <div class="activity-ribbon__hairline" aria-hidden="true"></div>
          <div class="activity-ribbon__point" aria-hidden="true"></div>
          ${showRange
            ? labelIdxs
                .map((idx) => {
                  const at = n === 1 ? 0.5 : idx / (n - 1);
                  return `<span aria-hidden="true" data-tick="${at}" class="activity-ribbon__tick" style="left:${at * 100}%;transform:translateX(-${at * 100}%);opacity:0;">${data[idx].label}</span>`;
                })
                .join("")
            : ""}
          <span data-stamp class="activity-ribbon__stamp" aria-hidden="true">${data[selected].label}</span>
        </div>
        ${showGrid ? `<div class="activity-ribbon__scale" aria-hidden="true">${scaleVals.map((v) => `<span>${compactFmt.format(v)}</span>`).join("")}</div>` : ""}
      </div>
    `;

    container.innerHTML = "";
    container.appendChild(root);

    const lineEl = root.querySelector("[data-line]");
    const deltaEl = root.querySelector("[data-delta]");
    const plotEl = root.querySelector("[data-plot]");
    const stampEl = root.querySelector("[data-stamp]");
    const ticks = Array.from(root.querySelectorAll("[data-tick]"));

    const readout = createRollingReadout(lineEl, formatValue(data[selected].value), selected, measure);
    if (unit) {
      const unitSpan = document.createElement("span");
      unitSpan.className = "activity-ribbon__unit";
      unitSpan.textContent = unit;
      lineEl.appendChild(unitSpan);
    }

    // ResizeObserver for smooth tick fade near active date stamp
    let progress = initFrac;
    let animFrame = 0;
    let layoutLabels = () => {};

    const observer = new ResizeObserver(() => {
      if (!showRange || !plotEl || !stampEl) return;
      const w = plotEl.clientWidth;
      const half = stampEl.offsetWidth / 2;
      const boxes = ticks.map((tick) => {
        const left = Number(tick.dataset.tick) * (w - tick.offsetWidth);
        return { tick, left, right: left + tick.offsetWidth };
      });
      layoutLabels = (f) => {
        const x = Math.min(w - 12, Math.max(12, w * f));
        for (const { tick, left, right } of boxes) {
          const gap = Math.max(left - x, x - right) - half;
          tick.style.opacity = String(Math.max(0, Math.min(1, (gap - 4) / 12)));
        }
      };
      layoutLabels(progress);
    });
    if (showRange) {
      [plotEl, stampEl, ...ticks].forEach((t) => t && observer.observe(t));
    }

    function animateTo(targetFrac) {
      cancelAnimationFrame(animFrame);
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const from = progress;
      const duration = still ? 0 : Math.min(240, 75 + Math.abs(from - targetFrac) * 320);
      const start = performance.now();

      function draw(now) {
        const t = duration ? Math.max(0, Math.min(1, (now - start) / duration)) : 1;
        const f = targetFrac + (from - targetFrac) * Math.pow(1 - t, 3);
        progress = f;
        layoutLabels(f);
        root.style.setProperty("--ac-x", `${f * 100}%`);
        root.style.setProperty("--ac-y", `${graphic.sampleY(f)}%`);
        if (t < 1 && from !== targetFrac) {
          animFrame = requestAnimationFrame(draw);
        }
      }
      draw(start);
    }

    function syncReadout() {
      const cur = data[selected];
      const valStr = formatValue(cur.value);
      readout.update(valStr, selected);
      stampEl.textContent = cur.label;
      plotEl.setAttribute("aria-valuenow", String(selected));
      plotEl.setAttribute("aria-valuetext", `${cur.label}, ${valStr} ${unit}`);

      if (showDelta && deltaEl) {
        const prev = data[selected - 1]?.value;
        if (prev > 0) {
          const d = ((cur.value - prev) / prev) * 100;
          deltaEl.style.display = "inline-flex";
          deltaEl.dataset.up = String(d >= 0);
          deltaEl.title = `${d.toFixed(1)}% نسبت به روز قبل`;
          const pathD = d === 0 ? "M2 8h12" : "M1.5 11.5 6 7l3 3 5.5-6M10 4h4.5v4.5";
          deltaEl.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" style="${d < 0 ? "transform:scaleY(-1)" : ""}"><path d="${pathD}" /></svg>${d > 0 ? "+" : ""}${d.toFixed(2)}%`;
        } else {
          deltaEl.style.display = "none";
        }
      }

      const nextFrac = n > 1 ? selected / (n - 1) : 0.5;
      animateTo(nextFrac);
    }

    function choose(i) {
      const next = clamp(i, n);
      if (selected === next) return;
      selected = next;
      syncReadout();
      if (typeof onIndexChange === "function") onIndexChange(next, data[next]);
    }

    function pointEvent(e) {
      const bounds = plotEl.getBoundingClientRect();
      if (bounds.width) {
        choose(((n - 1) * (e.clientX - bounds.left)) / bounds.width);
      }
    }

    plotEl.addEventListener("keydown", (e) => {
      const page = Math.max(1, Math.floor(n / 10));
      const map = {
        ArrowLeft: selected - 1,
        ArrowDown: selected - 1,
        ArrowUp: selected + 1,
        ArrowRight: selected + 1,
        Home: 0,
        End: n - 1,
        PageUp: selected + page,
        PageDown: selected - page,
      };
      if (Object.prototype.hasOwnProperty.call(map, e.key)) {
        e.preventDefault();
        choose(map[e.key]);
      }
    });
    plotEl.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") plotEl.dataset.engaged = "true";
    });
    plotEl.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" || plotEl.hasPointerCapture(e.pointerId)) pointEvent(e);
    });
    plotEl.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      plotEl.setPointerCapture(e.pointerId);
      plotEl.focus({ preventScroll: true });
      plotEl.dataset.engaged = "true";
      pointEvent(e);
    });
    plotEl.addEventListener("pointerleave", (e) => {
      if (!plotEl.hasPointerCapture(e.pointerId)) plotEl.dataset.engaged = "false";
    });
    plotEl.addEventListener("lostpointercapture", (e) => {
      if (e.pointerType !== "mouse" || !plotEl.matches(":hover")) plotEl.dataset.engaged = "false";
    });
    plotEl.addEventListener("focus", () => {
      if (plotEl.matches(":focus-visible")) plotEl.dataset.engaged = "true";
    });
    plotEl.addEventListener("blur", () => {
      plotEl.dataset.engaged = "false";
    });

    syncReadout();

    const destroy = () => {
      cancelAnimationFrame(animFrame);
      observer.disconnect();
      readout.destroy();
      container._activityRibbonDestroy = null;
    };
    container._activityRibbonDestroy = destroy;
    return { destroy, choose };
  }

  global.ActivityRibbon = { mount };
})(window);
