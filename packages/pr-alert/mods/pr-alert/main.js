import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, notify, theme, checking, props, window as app } from "herdr";
import { args, lista, parse, nuevos, recienListos, resumen, tono } from "./prs.js";

const CADA = 120_000;

export default class PrAlert extends View {
  init(_props, cx) {
    this.prs = null;
    this.err = null;
    if (checking()) return;
    this.timer = cx.timer.every(CADA, (cx) => {
      if (app()?.active !== false) cx.spawn(async (cx) => this.look(cx));
    });
    cx.spawn(async (cx) => this.look(cx));
  }

  async close() { this.timer?.cancel(); }

  async look(cx) {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await exec("gh", args(props()?.query), { timeout: 20_000 });
      if (r.code !== 0) { this.err = (r.stderr || "gh falló").trim().split("\n")[0]; return; }
      const prs = parse(r.stdout);
      for (const p of nuevos(this.prs, prs))
        notify({ title: `PR abierto en ${p.repo}`, body: `#${p.n} ${p.title}`, level: "info", timeout: 15_000 });
      for (const p of recienListos(this.prs, prs))
        notify({ title: `Listo para mergear en ${p.repo}`, body: `#${p.n} ${p.title}`, level: "success", timeout: 15_000 });
      this.prs = prs;
      this.err = null;
    } catch (e) {
      this.err = String(e?.message ?? e);
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  open() {
    const prs = this.prs ?? [];
    exec("open", [prs.length === 1 ? prs[0].url : lista(props()?.query)]);
  }

  render() {
    const t = theme();
    const prs = this.prs ?? [];
    const texto = this.err ? `PRs: ${this.err}` : this.prs ? resumen(prs) : "Buscando PRs…";
    const color = this.err ? t.blocked : { nada: t.dim, mal: t.blocked, espera: t.ansi3, bien: t.ansi2 }[tono(prs)];
    return h_flex().id("pr-alert").size_full().px(14).gap(8).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => this.open())
      .child(div().size(7).rounded(4).bg(color))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(prs.length ? t.foreground : t.muted).child(texto));
  }
}
