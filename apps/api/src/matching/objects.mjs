/**
 * What a shoe's or a bag's title says about which model it is.
 *
 * Shoes of one brand share a price, a shape and often a colour, and differ by a
 * model number ("Elan 21", "C6019") or a model name ("Edgeride"). Numbers that
 * disagree mean another model; numbers that agree are strong evidence of the
 * same one. A title that names neither proves nothing.
 */
import { tokens } from '../lib/normalize.mjs';
import { COLOR_FAMILY, COLOR_WORDS, FIT_TOKENS, GARMENT_RULES } from '../lib/taxonomy.mjs';

// Numbers with a unit are sizes of the product: a 55 cm trolley is not the 75 cm one.
const UNITS = [['cm', /(?<![a-z\d.])(\d+(?:\.\d+)?)\s*-?\s*(?:cms?|centimet\w+)\b/g], ['mm', /(?<![a-z\d.])(\d+(?:\.\d+)?)\s*-?\s*mm\b/g], ['inch', /(?<![a-z\d.])(\d+(?:\.\d+)?)\s*-?\s*(?:inch(?:es)?\b|in\b|")/g],
  ['litre', /(?<![a-z\d.])(\d+(?:\.\d+)?)\s*-?\s*(?:l|ltrs?|lit(?:re|er)s?)\b/g], ['pack', /\b(?:pack|set) of (\d+)\b/g], ['pack', /\b(\d+)\s*-?\s*(?:pcs?|pieces?)\b/g]];
// Numbers that describe, or are a wearer's size.
const DROP = [/\b\d+\s*-?\s*(?:wheels?|wheeler|compartments?|pockets?|ways?|cards?|slots?|degrees?|years?|yrs|days?|months?|eyes?|eyelets?|straps?)\b/g, /\b\d+\s*%/g, /\b(?:uk|us|eu|ind|size)\s*-?\s*\d+(?:\.\d+)?\b/g, /\b[234]\s?d\b/g];
// What titles of shoes and bags say about any model.
const COMMON = new Set(`shoe sneaker sandal heel flat boot loafer slipper slider slide flop flip clog trainer footwear bag handbag backpack wallet trolley luggage suitcase duffel duffle tote sling satchel clutch pouch purse shoulder
 crossbody hobo laptop travel cabin check office college school hand
 men man women woman boy girl kid unisex adult male female casual formal sport sporty party ethnic daily outdoor indoor everyday
 running walking training gym tennis badminton cricket basketball football skate skateboarding hiking trekking court workout road trail
 lace laces up slip on off zip velcro buckle strap strappy ankle high low mid top toe round pointed square open peep closed block wedge kitten platform stiletto pencil
 leather suede canvas mesh knit synthetic faux pu patent rubber textile nubuck eva jute woven quilted croc
 colourblock colourblocked colorblock colorblocked colour color coloured solid printed print logo textured embossed perforated perforation perforations striped stripe panelled panel detail detailing design designed embellished
 comfort comfortable cushioned cushion lightweight light soft foam memory sole soled non marking slipon breathable insole arch grip waterproof resistant water anti skid
 small medium large mini big size regular wide fit classic new style stylish fashion trendy premium original originals the with for and in of by co set pack pair
 hard side soft sided spinner wheel wheels expandable compartment pocket medium checkin rain cover
 derby derbys derbies oxford oxfords brogue brogues monk ballerina ballerinas mule mules moccasin moccasins espadrille espadrilles pump pumps`.split(/\s+/));

const setOf = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, '');

/** { numbers: Set, sizes: { unit: Set }, names: Set } */
export function modelFacts(title, brands = []) {
  let t = ` ${setOf(title)} `;
  const sizes = {};
  for (const [unit, re] of UNITS) t = t.replace(re, (_, n) => { (sizes[unit] ??= new Set()).add(String(Number(n))); return ' '; });
  for (const re of DROP) t = t.replace(re, ' ');
  const own = new Set(brands.flatMap((b) => tokens(b, { keepStop: true })));
  const numbers = new Set((t.match(/[a-z]*\d[a-z0-9]*(?:\.\d+)?/g) ?? []).filter((n) => !own.has(n)).map((n) => n.replace(/\.0+$/, '').replace(/^v(?=\d)/, '')));
  const names = new Set(tokens(t).filter((w) => w.length > 2 && !/\d/.test(w) && !own.has(w) && !COMMON.has(w) && !COMMON.has(w.replace(/s$/, '')) && !COLOR_WORDS.includes(w) && !COLOR_FAMILY[w] && !FIT_TOKENS.includes(w)
    && !GARMENT_RULES.some(([, re]) => re.test(` ${w} `))));
  return { numbers, sizes, names };
}

const parts = (a, b) => ({ both: [...a].filter((x) => b.has(x)), a: [...a].filter((x) => !b.has(x)), b: [...b].filter((x) => !a.has(x)) });

/**
 * Two titles compared: { conflict: 'number' | 'size' | 'name' | null, shared }.
 * Each side naming a number the other lacks is a conflict even when another
 * number agrees: "C6030 001" and "C6030 065" are two versions of one shoe.
 */
export function modelMatch(a, b) {
  const brands = [a.brand, b.brand], A = modelFacts(a.title, brands), B = modelFacts(b.title, brands);
  const n = parts(A.numbers, B.numbers), w = parts(A.names, B.names);
  const size = Object.keys(A.sizes).some((u) => B.sizes[u] && ![...A.sizes[u]].some((x) => B.sizes[u].has(x)));
  const conflict = n.a.length && n.b.length ? 'number' : size ? 'size' : A.names.size && B.names.size && !w.both.length ? 'name' : null;
  return { conflict, shared: !conflict && n.both.length ? n.both : [], names: w.both };
}

const shade = (p) => { const of = (t) => tokens(t, { keepStop: true }).filter((w) => w === 'off' || w === 'light' || w === 'dark' || COLOR_WORDS.includes(w) || COLOR_FAMILY[w]).sort().join(' '); return of(p.color) || of(p.title); };
/** Do the shops use different words for the colour, even where both mean one family (white and cream)? */
export const otherShade = (a, b) => { const x = shade(a), y = shade(b); return Boolean(x && y && x !== y); };
