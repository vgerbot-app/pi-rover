// Generates the extension's PNG icon set from `public/icons/icon.svg`.
//
// The source SVG only uses axis-aligned M/H/V/Z subpaths with solid fills, so
// rasterization needs no native dependency: polygons are scanline-filled into a
// 4x-supersampled RGBA buffer, box-downsampled, and encoded as PNG with Node's
// built-in zlib. Run: pnpm icons
//
// The PNG app icons add the dark rounded tile + centered mark composition;
// edit ICON constants below (or the SVG paths/colors) and regenerate.

import { deflateSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const iconDir = join(here, "..", "public", "icons");
const sourceSvg = join(iconDir, "icon.svg");

// Output sizes referenced by manifest.common.json and manifest.firefox.json.
const SIZES = [16, 32, 48, 128, 192, 512];

// App-tile composition, expressed in the source SVG's 560-unit viewBox.
const VIEW_BOX = 560;
const TILE_BG = [20, 22, 28]; // #14161C
const TILE_RADIUS = 124;
const MARK_SCALE = 0.72;
const MARK_OFFSET = (VIEW_BOX - VIEW_BOX * MARK_SCALE) / 2; // 78.4, centers the mark
const SUPERSAMPLE = 4;

/** @param {string} svg */
function parseIconSvg(svg) {
	const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
	if (!vb || Number(vb[1]) !== VIEW_BOX || Number(vb[2]) !== VIEW_BOX) {
		throw new Error(`Expected a 0 0 ${VIEW_BOX} ${VIEW_BOX} viewBox in icon.svg`);
	}

	const paths = [];
	const pathRe = /<path\b([^>]*)\/?>/g;
	for (const match of svg.matchAll(pathRe)) {
		const attrs = match[1];
		const d = /\bd="([^"]+)"/.exec(attrs)?.[1];
		if (!d) continue;

		let fill = /\bfill="([^"]+)"/.exec(attrs)?.[1];
		if (!fill) fill = /style="[^"]*fill:\s*([^;"']+)/.exec(attrs)?.[1];
		if (!fill || fill === "none" || fill.startsWith("url(")) {
			throw new Error("Icon generator supports solid fills only");
		}
		const color = parseColor(fill);
		const points = parseOrthogonalPath(d);
		paths.push({ color, points });
	}
	if (paths.length === 0) throw new Error("No filled <path> elements found in icon.svg");
	return paths;
}

/** @param {string} value @returns {[number, number, number]} */
function parseColor(value) {
	const v = value.trim();
	const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(v);
	if (hex) {
		let h = hex[1];
		if (h.length === 3) h = h.split("").map((c) => c + c).join("");
		const n = Number.parseInt(h, 16);
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	}
	const rgb = /^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/i.exec(v);
	if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
	throw new Error(`Unsupported fill color: ${value}`);
}

// Handles the absolute M/H/V/L/Z command subset produced for this icon.
// Coordinates may be sign- or dot-prefixed and commands may be directly
// adjacent to their numbers (e.g. "V280H280").
/** @param {string} d @returns {Array<[number, number]>} */
function parseOrthogonalPath(d) {
	/** @type {Array<[number, number]>} */
	const points = [];
	let x = 0;
	let y = 0;
	let startX = 0;
	let startY = 0;
	let cmd = "";
	let i = 0;

	const readNumber = () => {
		while (i < d.length && /[\s,]/.test(d[i])) i++;
		const match = /^[+-]?(?:\d+\.?\d*|\.\d+)/.exec(d.slice(i));
		if (!match) throw new Error(`Expected a number in path: ${d.slice(i)}`);
		i += match[0].length;
		return Number(match[0]);
	};

	while (i < d.length) {
		const ch = d[i];
		if (/[\s,]/.test(ch)) {
			i++;
			continue;
		}
		if (/[MHLVZ]/.test(ch)) {
			cmd = ch;
			i++;
			if (cmd === "Z") {
				x = startX;
				y = startY;
			}
			continue;
		}
		if (!cmd) throw new Error(`Path begins without a command: ${d}`);

		if (cmd === "M" || cmd === "L") {
			x = readNumber();
			y = readNumber();
			if (cmd === "M") {
				startX = x;
				startY = y;
				// Subsequent coordinate pairs after M are implicit L.
				cmd = "L";
			}
			points.push([x, y]);
		} else if (cmd === "H") {
			x = readNumber();
			points.push([x, y]);
		} else if (cmd === "V") {
			y = readNumber();
			points.push([x, y]);
		} else {
			throw new Error(`Unsupported path command: ${cmd}`);
		}
	}
	return points;
}

/**
 * Rasterize the composed app icon at `size` physical pixels.
 * @param {number} size
 * @param {Array<{color:[number,number,number], points:Array<[number,number]>}>} paths
 */
function render(size, paths) {
	const S = size * SUPERSAMPLE;
	const scale = (MARK_SCALE * S) / VIEW_BOX;
	const offset = (MARK_OFFSET * S) / VIEW_BOX;
	const radius = (TILE_RADIUS * S) / VIEW_BOX;
	/** @type {Uint8Array} */
	const buf = new Uint8Array(S * S * 4);

	const setPixel = (x, y, [r, g, b], a = 255) => {
		if (x < 0 || y < 0 || x >= S || y >= S) return;
		const i = (y * S + x) * 4;
		if (a === 255 || buf[i + 3] === 0) {
			buf[i] = r;
			buf[i + 1] = g;
			buf[i + 2] = b;
			buf[i + 3] = a;
		} else {
			const ia = a / 255;
			const ba = buf[i + 3] / 255;
			const outA = ia + ba * (1 - ia);
			for (let c = 0; c < 3; c++) {
				const src = [r, g, b][c];
				buf[i + c] = Math.round((src * ia + buf[i + c] * ba * (1 - ia)) / outA);
			}
			buf[i + 3] = Math.round(outA * 255);
		}
	};

	// Rounded dark tile.
	for (let y = 0; y < S; y++) {
		for (let x = 0; x < S; x++) {
			const cx = x + 0.5;
			const cy = y + 0.5;
			const qx = Math.max(Math.abs(cx - S / 2) - (S / 2 - radius), 0);
			const qy = Math.max(Math.abs(cy - S / 2) - (S / 2 - radius), 0);
			if (qx * qx + qy * qy <= radius * radius) setPixel(x, y, TILE_BG);
		}
	}

	// Concave-polygon scanline fill (even-odd pairs).
	for (const { color, points } of paths) {
		const poly = points.map(([px, py]) => [offset + px * scale, offset + py * scale]);
		let minY = Infinity;
		let maxY = -Infinity;
		for (const [, py] of poly) {
			minY = Math.min(minY, py);
			maxY = Math.max(maxY, py);
		}
		for (let y = Math.floor(minY); y < Math.ceil(maxY); y++) {
			const yc = y + 0.5;
			/** @type {number[]} */
			const xs = [];
			for (let i = 0; i < poly.length; i++) {
				const [x1, y1] = poly[i];
				const [x2, y2] = poly[(i + 1) % poly.length];
				if (y1 === y2) continue;
				if (yc >= Math.min(y1, y2) && yc < Math.max(y1, y2)) {
					xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
				}
			}
			xs.sort((a, b) => a - b);
			for (let i = 0; i + 1 < xs.length; i += 2) {
				const xStart = Math.ceil(xs[i] - 0.5);
				const xEnd = Math.floor(xs[i + 1] - 0.5);
				for (let x = xStart; x <= xEnd; x++) setPixel(x, y, color);
			}
		}
	}

	// Box downsample with premultiplied alpha for clean rounded edges.
	const out = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let sy = 0; sy < SUPERSAMPLE; sy++) {
				for (let sx = 0; sx < SUPERSAMPLE; sx++) {
					const i = (((y * SUPERSAMPLE + sy) * S) + x * SUPERSAMPLE + sx) * 4;
					const alpha = buf[i + 3];
					a += alpha;
					r += buf[i] * alpha;
					g += buf[i + 1] * alpha;
					b += buf[i + 2] * alpha;
				}
			}
			const n = SUPERSAMPLE * SUPERSAMPLE;
			const oi = (y * size + x) * 4;
			out[oi + 3] = Math.round(a / n);
			if (a > 0) {
				out[oi] = Math.round(r / a);
				out[oi + 1] = Math.round(g / a);
				out[oi + 2] = Math.round(b / a);
			}
		}
	}
	return encodePng(size, size, out);
}

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

/** @param {Buffer} buf */
function crc32(buf) {
	let c = 0xffffffff;
	for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} rgba
 */
function encodePng(width, height, rgba) {
	const stride = width * 4;
	const raw = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (stride + 1)] = 0; // filter type 0
		Buffer.from(rgba.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1);
	}

	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const typeBuf = Buffer.from(type, "ascii");
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
		return Buffer.concat([len, typeBuf, data, crc]);
	};

	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", ihdr),
		chunk("IDAT", deflateSync(raw, { level: 9 })),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

const paths = parseIconSvg(readFileSync(sourceSvg, "utf8"));
mkdirSync(iconDir, { recursive: true });
for (const size of SIZES) {
	const png = render(size, paths);
	const target = join(iconDir, `icon-${size}.png`);
	writeFileSync(target, png);
	console.log(`wrote ${target} (${size}x${size}, ${png.length} bytes)`);
}
