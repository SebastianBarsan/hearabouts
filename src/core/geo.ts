// Country lookups over the precomputed data in public/data/countries.json.

export interface CountryData {
  codes: string[];
  names: string[];
  aliases: string[][];
  centroids: [number, number][];
  /** Flat n×n matrix of border-to-border distances in km. */
  dist: number[];
}

export class Geo {
  readonly codes: string[];
  private readonly index = new Map<string, number>();
  private readonly data: CountryData;

  constructor(data: CountryData) {
    this.data = data;
    this.codes = data.codes;
    data.codes.forEach((c, i) => this.index.set(c, i));
  }

  has(code: string): boolean {
    return this.index.has(code);
  }

  private idx(code: string): number {
    const i = this.index.get(code);
    if (i === undefined) throw new Error(`Unknown country ${code}`);
    return i;
  }

  name(code: string): string {
    return this.data.names[this.idx(code)];
  }

  aliases(code: string): string[] {
    return this.data.aliases[this.idx(code)];
  }

  centroid(code: string): [number, number] {
    return this.data.centroids[this.idx(code)];
  }

  /** Shortest border-to-border distance in km; 0 when the countries touch. */
  distance(a: string, b: string): number {
    if (a === b) return 0;
    return this.data.dist[this.idx(a) * this.codes.length + this.idx(b)];
  }
}

const RAD = Math.PI / 180;

/** Initial compass bearing (0 = north, clockwise) from one lon/lat to another. */
export function bearing([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Great-circle distance in km between two lon/lat points. */
export function haversine([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const a =
    Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function compassPoint(deg: number): string {
  return POINTS[Math.round(deg / 45) % 8];
}
