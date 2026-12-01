import { downloadBlob } from "@/lib/download-file";

export interface Box { x: number; y: number; w: number; h: number }

/** CSS rules from this page that style the board, copied into the exported SVG. */
function boardCss(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule && /\.(iso-|edge-|slab-ring|pill|flow-)/.test(rule.selectorText)) out.push(rule.cssText);
    }
  }
  return out.join("\n");
}

/**
 * Render the board SVG to a PNG: animations, handles and previews are stripped,
 * the view is cropped to `box`, and styles/variables are inlined so it renders standalone.
 */
export async function exportBoardPng(svg: SVGSVGElement, box: Box, filename: string, scale = 2): Promise<void> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll(".packet, .iso-handle, .connect-preview, .iso-empty, animateMotion").forEach((el) => el.remove());
  clone.querySelectorAll(".is-dim").forEach((el) => el.classList.remove("is-dim"));
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("viewBox", `${box.x} ${box.y} ${box.w} ${box.h}`);
  clone.setAttribute("width", String(Math.round(box.w * scale)));
  clone.setAttribute("height", String(Math.round(box.h * scale)));

  const host = svg.closest(".studio, .mini-board") ?? document.documentElement;
  const vars = getComputedStyle(host);
  const varText = ["--ink", "--mono", "--paper", "--cream", "--accent"].map((v) => `${v}:${vars.getPropertyValue(v).trim() || "initial"}`).join(";");
  clone.setAttribute("style", `${varText};font-family:${vars.getPropertyValue("--mono") || "monospace"}`);

  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = boardCss();
  clone.insertBefore(style, clone.firstChild);
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  Object.entries({ x: box.x, y: box.y, width: box.w, height: box.h, fill: "#eceff0" }).forEach(([k, v]) => bg.setAttribute(k, String(v)));
  style.after(bg);

  const markup = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("The board image could not be rendered.")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(box.w * scale);
    canvas.height = Math.round(box.h * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available in this browser.");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The PNG could not be created.");
    downloadBlob(blob, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}
