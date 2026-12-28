import { mediaUrl } from "../../core/session";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { EventBus, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import "pdfjs-dist/web/pdf_viewer.css";
import { api } from "../../core/api";
import type { Highlight, PageText, Rect } from "./data";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// PDF.js fonts, character maps and image decoders, served by the app: nothing comes from the Internet.
const parts = import.meta.glob<string>([
  "/node_modules/pdfjs-dist/cmaps/*.bcmap", "/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}",
  "/node_modules/pdfjs-dist/wasm/*.wasm", "/node_modules/pdfjs-dist/wasm/*_fallback.js",
], { query: "?url", import: "default", eager: true });
const byName = new Map(Object.entries(parts).map(([path, url]) => [path.split("/").at(-1)!, url]));

class LocalParts {
  async fetch({ filename }: { filename: string }) {
    const url = byName.get(filename);
    if (!url) throw new Error(`Missing PDF.js part: ${filename}`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

export interface Hit { page: number; rects: Rect[] }
export interface Picked { page: number; start: number; end: number; text: string }

interface Events {
  ready: () => void;
  page: (n: number) => void;
  scale: (s: number) => void;
  error: (message: string) => void;
  mark: (h: Highlight, at: DOMRect) => void;
}

const ruler = document.createElement("canvas").getContext("2d")!;
ruler.font = "100px Helvetica, Arial, sans-serif";

/** Reader: PDF.js draws the visible pages; selectable text and colours come from the library. */
export class Reader {
  private viewer: PDFViewer;
  private bus = new EventBus();
  private abort = new AbortController();
  private task: pdfjs.PDFDocumentLoadingTask;
  private texts = new Map<number, Promise<PageText>>();
  private marks: Highlight[] = [];
  private hits: Hit[] = [];
  private hit = -1;
  private spot: Hit | null = null;
  private pending: Hit | null = null;
  private ready = false;
  private fitted = true;

  constructor(private box: HTMLDivElement, private doc: number, private on: Events) {
    const links = new PDFLinkService({ eventBus: this.bus, externalLinkTarget: 2 });
    this.viewer = new PDFViewer({
      container: box, eventBus: this.bus, linkService: links, textLayerMode: 0, annotationEditorMode: -1,
      annotationMode: pdfjs.AnnotationMode.ENABLE, abortSignal: this.abort.signal, enableAutoLinking: false,
    } as ConstructorParameters<typeof PDFViewer>[0]); // abortSignal is missing from the PDF.js types
    links.setViewer(this.viewer);
    this.bus.on("pagesinit", () => {
      this.fit();
      this.ready = true;
      on.ready();
    });
    this.bus.on("pagechanging", (e: { pageNumber: number }) => this.ready && on.page(e.pageNumber));
    this.bus.on("scalechanging", (e: { scale: number }) => on.scale(e.scale));
    this.bus.on("pagerendered", (e: { pageNumber: number }) => {
      this.dress(e.pageNumber);
      if (this.pending?.page === e.pageNumber) this.aim(this.pending); // the height of the previous pages is now known
    });
    box.addEventListener("click", this.click, { signal: this.abort.signal });
    box.addEventListener("copy", this.copy, { signal: this.abort.signal });
    box.addEventListener("wheel", () => (this.pending = null), { signal: this.abort.signal, passive: true });
    let width = box.clientWidth;
    const size = new ResizeObserver(() => {
      if (!this.ready || !this.fitted || box.clientWidth === width || !box.clientWidth) return;
      width = box.clientWidth;
      this.fit();
    });
    size.observe(box);
    this.abort.signal.addEventListener("abort", () => size.disconnect());
    this.task = pdfjs.getDocument({
      url: mediaUrl(`/api/library/documents/${doc}/file`), BinaryDataFactory: LocalParts, useWorkerFetch: false,
      cMapUrl: "local/", standardFontDataUrl: "local/", wasmUrl: "local/", isEvalSupported: false,
    } as Parameters<typeof pdfjs.getDocument>[0]);
    this.task.promise.then((pdf) => {
      if (this.abort.signal.aborted) return;
      this.viewer.setDocument(pdf);
      links.setDocument(pdf);
    }, (e: Error) => {
      if (!this.abort.signal.aborted) on.error(`This PDF cannot be displayed (${e.message}).`);
    });
  }

  destroy() {
    this.abort.abort();
    this.viewer.setDocument(null as unknown as pdfjs.PDFDocumentProxy);
    void this.task.destroy();
  }

  // --- moving around

  goTo(page: number, rects: Rect[] = []) {
    this.pending = { page, rects };
    this.aim(this.pending);
  }

  private aim({ page, rects }: Hit) {
    const div = this.page(page);
    if (!div) return;
    const top = rects[0] ? rects[0][1] * div.clientHeight - this.box.clientHeight * 0.25 : -8;
    this.box.scrollTop = div.offsetTop + div.clientTop + top;
    if (rects[0]) this.box.scrollLeft = Math.max(0, div.offsetLeft + rects[0][0] * div.clientWidth - this.box.clientWidth * 0.5);
  }

  /** Full width, without over-enlarging. Follows the window and the chat opening. */
  private fit() {
    this.fitted = true;
    this.viewer.currentScaleValue = "page-width";
    if (this.viewer.currentScale > 1.6) this.viewer.currentScale = 1.6;
  }

  zoom(step: 1 | -1 | 0) {
    this.fitted = false;
    if (step === 0) this.fit();
    else if (step > 0) this.viewer.increaseScale();
    else this.viewer.decreaseScale();
  }

  // --- colours

  setMarks(marks: Highlight[]) {
    this.marks = marks;
    this.repaint();
  }

  setHits(hits: Hit[], current: number) {
    this.hits = hits;
    this.hit = current;
    this.repaint();
  }

  setSpot(spot: Hit | null) {
    this.spot = spot;
    this.repaint();
  }

  /** Forget the page texts, for example when OCR has just finished. */
  forget() {
    this.texts.clear();
    for (const div of this.box.querySelectorAll<HTMLElement>(".page")) {
      if (div.querySelector(".library-text")) this.dress(Number(div.dataset.pageNumber));
    }
  }

  text(page: number): Promise<PageText> {
    let t = this.texts.get(page);
    if (!t) {
      t = api.get<PageText>(`/library/documents/${this.doc}/pages/${page}`, this.abort.signal);
      t.catch(() => this.texts.delete(page));
      this.texts.set(page, t);
    }
    return t;
  }

  private page(n: number) {
    return this.box.querySelector<HTMLElement>(`.page[data-page-number="${n}"]`);
  }

  private repaint() {
    for (const div of this.box.querySelectorAll<HTMLElement>(".page")) {
      if (div.querySelector(".library-marks")) this.paint(div, Number(div.dataset.pageNumber));
    }
  }

  private paint(div: HTMLElement, page: number) {
    let layer = div.querySelector<HTMLElement>(".library-marks");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "library-marks";
      div.append(layer);
    }
    const add = (rects: Rect[], name: string) => rects.map(([x0, y0, x1, y1]) => {
      const i = document.createElement("i");
      i.className = name;
      Object.assign(i.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` });
      return i;
    });
    layer.replaceChildren(
      ...this.marks.filter((m) => m.page === page).flatMap((m) => add(m.rects, `${m.color} ${m.note ? "noted" : ""}`)),
      ...(this.spot?.page === page ? add(this.spot.rects, "spot") : []),
      ...this.hits.flatMap((h, i) => (h.page === page ? add(h.rects, i === this.hit ? "hit now" : "hit") : [])));
  }

  private async dress(page: number) {
    const div = this.page(page);
    if (!div) return;
    this.paint(div, page);
    let data: PageText;
    try {
      data = await this.text(page);
    } catch {
      return; // the page stays readable; only selection is missing
    }
    div.querySelector(".library-text")?.remove();
    const layer = document.createElement("div");
    layer.className = "library-text";
    layer.append(...lay(data, div.clientHeight / div.clientWidth));
    div.append(layer);
  }

  // --- selection

  /** Selected pieces of text, one per page. */
  async picked(): Promise<Picked[]> {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
    const range = sel.getRangeAt(0);
    const out: Picked[] = [];
    for (const layer of this.box.querySelectorAll<HTMLElement>(".library-text")) {
      if (!range.intersectsNode(layer)) continue;
      const words = [...layer.querySelectorAll<HTMLElement>("span")].filter((w) => range.intersectsNode(w));
      const first = words[0], last = words.at(-1);
      if (!first || !last) continue;
      const begin = (w: HTMLElement) => Number(w.dataset.s);
      const size = (w: HTMLElement) => w.textContent!.trimEnd().length;
      let start = begin(first), end = begin(last) + size(last);
      if (first.contains(range.startContainer)) start += Math.min(range.startOffset, size(first));
      if (last.contains(range.endContainer)) end = begin(last) + Math.min(range.endOffset, size(last));
      const page = Number(layer.closest<HTMLElement>(".page")!.dataset.pageNumber);
      const { text } = await this.text(page);
      if (text.slice(start, end).trim()) out.push({ page, start, end, text: text.slice(start, end) });
    }
    return out;
  }

  /** Copy the corrected text, with its line breaks. */
  private copy = (e: ClipboardEvent) => {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const words = [...this.box.querySelectorAll<HTMLElement>(".library-text span")].filter((w) => range.intersectsNode(w));
    if (!words.length) return;
    const text = words.map((w) => {
      const s = w.textContent!;
      const a = w.contains(range.startContainer) ? range.startOffset : 0;
      const b = w.contains(range.endContainer) ? range.endOffset : s.length;
      return s.slice(a, b) + (w.dataset.end ? "\n" : "");
    }).join("");
    e.clipboardData?.setData("text/plain", text.trim());
    e.preventDefault();
  };

  private click = (e: MouseEvent) => {
    if (!getSelection()?.isCollapsed) return;
    const div = (e.target as Element).closest<HTMLElement>(".page");
    const layer = div?.querySelector(".library-marks");
    if (!div || !layer) return;
    const box = layer.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    const page = Number(div.dataset.pageNumber);
    const found = this.marks.findLast((m) => m.page === page && m.rects.some((r) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]));
    if (found) this.on.mark(found, new DOMRect(e.clientX, e.clientY, 0, 0));
  };
}

/** Transparent words laid over the page. Each extends to the next one and to the line below: no gaps in the selection. */
function lay(page: PageText, ratio: number): HTMLElement[] {
  const lines = page.lines.map((l) => l.words).filter((w) => w.length);
  return lines.flatMap((words, i) => {
    const below = lines[i + 1]?.[0]?.b;
    return words.map((w, j) => {
      const [x0, y0, x1, y1] = w.b;
      const span = document.createElement("span");
      const last = j === words.length - 1;
      span.dataset.s = String(w.s);
      if (last) span.dataset.end = "1";
      span.textContent = last ? w.t : `${w.t} `;
      const height = y1 - y0, after = words[j + 1]?.b;
      const right = after && after[0] > x0 && after[0] - x1 < 0.06 ? after[0] : x1;
      const gap = below && below[1] > y0 && below[1] - y1 < 2 * height ? below[1] : y1;
      // width is measured once; the rest is relative to the page, so it follows the zoom
      const natural = (ruler.measureText(w.t).width / 100) * height * 0.8 * ratio;
      const k = natural > 0 ? (x1 - x0) / natural : 1;
      span.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${((right - x0) / k) * 100}%;height:${(gap - y0) * 100}%;` +
        `font-size:${height * 80}cqh;line-height:${height * 100}cqh;transform:scaleX(${k})`;
      return span;
    });
  });
}
