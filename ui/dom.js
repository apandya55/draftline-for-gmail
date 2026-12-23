// Small DOM helpers and the icon set. Everything is built node by node: Gmail's
// content security policy makes HTML strings a bad idea.
(() => {
  const D = (globalThis.Draftline ??= {});
  const SVG = "http://www.w3.org/2000/svg";

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  }

  function svg(tag, attributes, ...children) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }

  // Line icons on a 24px grid (Lucide shapes, ISC licence).
  const paths = {
    close: "M18 6 6 18M6 6l12 12",
    check: "M20 6 9 17l-5-5",
    stop: "M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z",
    retry: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5",
    undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
    send: "M12 19V5M5 12l7-7 7 7",
  };

  function icon(name, size = 16) {
    return svg("svg", {
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: name === "stop" ? "currentColor" : "none",
      stroke: "currentColor",
      "stroke-width": "1.75",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
    }, svg("path", { d: paths[name] }));
  }

  // The logo: a fountain-pen nib on an ink tile. Same drawing as the toolbar icon.
  function mark(size = 24) {
    return svg("svg", { viewBox: "0 0 32 32", width: size, height: size, "aria-hidden": "true", focusable: "false", class: "mark" },
      svg("rect", { width: 32, height: 32, rx: 8, class: "mark-tile", fill: "#2b47c9" }),
      svg("g", { transform: "rotate(45 16 16)" },
        svg("path", { d: "M16 27.5C12.4 22.800 9 18.600 9 14.600L11.600 6h8.800L23 14.600c0 4-3.400 8.200-7 12.900z", fill: "#fff" }),
        svg("path", { d: "M16 27v-10", stroke: "#2b47c9", "stroke-width": 1.5, "stroke-linecap": "round", fill: "none" }),
        svg("circle", { cx: 16, cy: 15.200, r: 2.200, fill: "#2b47c9" }),
      ),
    );
  }

  // Gmail has its own themes, so follow the page behind the message rather than the system setting.
  function isDark(node) {
    for (; node; node = node.parentElement) {
      const [r, g, b, a = 1] = (getComputedStyle(node).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
      if (b !== undefined && a > 0.5) return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  }

  D.ui = { el, svg, icon, mark, isDark };
})();
