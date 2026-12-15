import { geoEqualEarth, geoGraticule10, geoPath } from 'd3-geo';
import { select, type Selection } from 'd3-selection';
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom';
import 'd3-transition';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, Geometry } from 'geojson';
import type { Band } from '../core/scoring.ts';

const W = 1000;
const H = 520;
/** Countries smaller than this (in unzoomed map units) get an extra round hit target. */
const SMALL = 6;
const HIT_R = 7;

type CountryFeature = Feature<Geometry, { name: string }> & { id: string };

export interface MapOptions {
  topo: Topology;
  centroids: Map<string, [number, number]>;
  onSelect: (code: string) => void;
}

export class WorldMap {
  readonly el: HTMLElement;
  private svg: Selection<SVGSVGElement, unknown, null, undefined>;
  private layer: Selection<SVGGElement, unknown, null, undefined>;
  private zoomer: ZoomBehavior<SVGSVGElement, unknown>;
  private path = geoPath(geoEqualEarth().fitExtent([[6, 6], [W - 6, H - 6]], { type: 'Sphere' }));
  private shapes = new Map<string, { path: SVGPathElement; hit?: SVGCircleElement; feature: CountryFeature }>();
  private selected: string | null = null;
  private tip: HTMLElement;
  private k = 1;
  locked = false;

  constructor(container: HTMLElement, opts: MapOptions) {
    this.el = container;
    const projection = this.path.projection() as ReturnType<typeof geoEqualEarth>;

    this.svg = select(container)
      .append('svg')
      .attr('viewBox', `0 0 ${W} ${H}`)
      .attr('class', 'map-svg')
      .attr('role', 'img')
      .attr('aria-label', 'World map. Select a country to guess, or use the search box.');

    this.layer = this.svg.append('g');
    this.layer.append('path').attr('class', 'sphere').attr('d', this.path({ type: 'Sphere' }));
    this.layer.append('path').attr('class', 'graticule').attr('d', this.path(geoGraticule10()));

    const countries = feature(opts.topo, opts.topo.objects.countries as GeometryCollection<{ name: string }>)
      .features as CountryFeature[];
    const inert = feature(opts.topo, opts.topo.objects.inert as GeometryCollection).features;

    const land = this.layer.append('g').attr('class', 'countries');
    for (const f of inert) {
      land.append('path').attr('class', 'inert').attr('d', this.path(f));
    }
    const hits = this.layer.append('g').attr('class', 'hits');
    for (const f of countries) {
      const p = land.append('path')
        .attr('class', 'country')
        .attr('d', this.path(f))
        .attr('data-code', f.id)
        .node()!;
      const [[x0, y0], [x1, y1]] = this.path.bounds(f);
      let hit: SVGCircleElement | undefined;
      const c = opts.centroids.get(f.id);
      if (Math.max(x1 - x0, y1 - y0) < SMALL && c) {
        const [cx, cy] = projection(c)!;
        hit = hits.append('circle')
          .attr('class', 'hit')
          .attr('cx', cx).attr('cy', cy).attr('r', HIT_R)
          .attr('data-code', f.id)
          .node()!;
      }
      this.shapes.set(f.id, { path: p, hit, feature: f });
    }

    this.zoomer = zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 40])
      .translateExtent([[0, 0], [W, H]])
      .clickDistance(6)
      .tapDistance(12)
      .on('zoom', (e) => {
        this.k = e.transform.k;
        this.layer.attr('transform', e.transform.toString());
        hits.selectAll('circle').attr('r', HIT_R / Math.sqrt(this.k));
      });
    this.svg.call(this.zoomer).on('dblclick.zoom', null);

    // Tooltip that follows the pointer on devices that hover.
    this.tip = document.createElement('div');
    this.tip.className = 'map-tip';
    container.append(this.tip);

    const codeAt = (t: EventTarget | null) =>
      (t instanceof Element ? t.closest('[data-code]')?.getAttribute('data-code') : null) ?? null;

    this.svg.on('click', (e: MouseEvent) => {
      const code = codeAt(e.target);
      if (code && !this.locked) opts.onSelect(code);
    });
    this.svg.on('pointermove', (e: PointerEvent) => {
      const code = codeAt(e.target);
      if (!code || e.pointerType === 'touch') { this.tip.hidden = true; return; }
      const shape = this.shapes.get(code)!;
      this.tip.textContent = shape.feature.properties.name;
      const r = container.getBoundingClientRect();
      this.tip.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 14}px)`;
      this.tip.hidden = false;
      this.setHover(code);
    });
    this.svg.on('pointerleave', () => { this.tip.hidden = true; this.setHover(null); });
    this.tip.hidden = true;
  }

  private hovered: string | null = null;
  private setHover(code: string | null) {
    if (code === this.hovered) return;
    if (this.hovered) this.forEachEl(this.hovered, (el) => el.classList.remove('hover'));
    this.hovered = code;
    if (code) this.forEachEl(code, (el) => el.classList.add('hover'));
  }

  private forEachEl(code: string, fn: (el: SVGElement) => void) {
    const s = this.shapes.get(code);
    if (!s) return;
    fn(s.path);
    if (s.hit) fn(s.hit);
  }

  name(code: string): string {
    return this.shapes.get(code)?.feature.properties.name ?? code;
  }

  setSelected(code: string | null) {
    if (this.selected) this.forEachEl(this.selected, (el) => el.classList.remove('selected'));
    this.selected = code;
    if (code) {
      this.forEachEl(code, (el) => el.classList.add('selected'));
      // Keep the selection drawn above its neighbours.
      const s = this.shapes.get(code)!;
      s.path.parentNode?.append(s.path);
    }
  }

  /** Colour a country by guess band, or 'answer' to reveal a correct country not guessed. */
  setBand(code: string, band: Band | 'answer' | null) {
    this.forEachEl(code, (el) => {
      if (band) el.setAttribute('data-band', band);
      else el.removeAttribute('data-band');
    });
  }

  /** Back to a blank map: no colours, no selection, unlocked (used when switching mode). */
  clear() {
    this.setSelected(null);
    for (const code of this.shapes.keys()) this.setBand(code, null);
    this.locked = false;
  }

  /** Smoothly zoom so the given countries fill the view (capped for tiny ones). */
  zoomTo(codes: string[], maxK = 8) {
    const fs = codes.map((c) => this.shapes.get(c)?.feature).filter(Boolean) as CountryFeature[];
    if (!fs.length) return;
    let [[x0, y0], [x1, y1]] = this.path.bounds(fs[0]);
    for (const f of fs.slice(1)) {
      const [[a, b], [c, d]] = this.path.bounds(f);
      x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);
    }
    const k = Math.max(1, Math.min(maxK, 0.8 / Math.max((x1 - x0) / W, (y1 - y0) / H)));
    const t = zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    this.svg.transition().duration(650).call(this.zoomer.transform, t);
  }

  zoomBy(factor: number) {
    this.svg.transition().duration(250).call(this.zoomer.scaleBy, factor);
  }

  reset() {
    this.svg.transition().duration(450).call(this.zoomer.transform, zoomIdentity);
  }
}

