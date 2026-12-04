// Srcset URLs can contain commas. Descriptors terminate at a comma outside parentheses.
export function candidates(srcset) {
  const input = srcset.trim();
  const result = [];
  const token = /\s*([^\s]+)\s*/y;
  let index = 0;
  while (index < input.length) {
    if (/[\s,]/.test(input[index])) {
      index += 1;
      continue;
    }
    token.lastIndex = index;
    const [, url] = token.exec(input);
    index = token.lastIndex;
    if (url.endsWith(',')) {
      result.push({ url: url.replace(/,+$/, ''), density: 1 });
      continue;
    }
    const start = index;
    let depth = 0;
    while (index < input.length) {
      const char = input[index];
      if (char === ',' && !depth) break;
      if (char === '(') depth += 1;
      if (char === ')') depth -= 1;
      index += 1;
    }
    const descriptor = input.slice(start, index).trim();
    if (!descriptor) result.push({ url, density: 1 });
    else if (/^[1-9]\d*w$/.test(descriptor)) result.push({ url, width: parseInt(descriptor, 10) });
    else if (/^(?:\d*\.\d+|\d+\.?\d*)x$/.test(descriptor) && parseFloat(descriptor) > 0) {
      result.push({ url, density: parseFloat(descriptor) });
    }
  }
  return result;
}

export function chooseSource(srcset, fallback, width, scale) {
  const sources = candidates(srcset);
  if (!sources.length) return fallback;
  if (fallback && sources.every(source => source.density && source.density !== 1)) {
    sources.push({ url: fallback, density: 1 });
  }
  const density = source => source.density ?? source.width / Math.max(1, width);
  sources.sort((a, b) => density(a) - density(b));
  return (sources.find(source => density(source) >= scale) ?? sources.at(-1)).url;
}

const urls = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*?))\s*\)/gi;

export async function inlineUrls(value, embed) {
  const matches = [...value.matchAll(urls)];
  if (!matches.length) return value;
  const replacements = await Promise.all(matches.map(async ([original, double, single, bare]) => {
    const url = (double ?? single ?? bare).replace(/\\(["'\\() ])/g, '$1');
    if (url.startsWith('#') || url.startsWith('data:')) return original;
    const embedded = await embed(url);
    return embedded ? `url("${embedded}")` : 'url("data:,")';
  }));
  let index = 0;
  return value.replace(urls, () => replacements[index++]);
}

const resolution = /\(\s*(?:(min-|max-)?resolution\s*:\s*([\d.]+)\s*(dppx|dpi|dpcm|x)|(?:([\d.]+)\s*(dppx|dpi|dpcm|x)\s*([<>=]=?)\s*)?resolution(?:\s*([<>=]=?)\s*([\d.]+)\s*(dppx|dpi|dpcm|x))?)\s*\)/gi;
const comparison = {
  '<': (a, b) => a < b, '<=': (a, b) => a <= b, '=': (a, b) => a === b,
  '>=': (a, b) => a >= b, '>': (a, b) => a > b,
};
const dppx = (value, unit) => Number(value) / ({ dpi: 96, dpcm: 96 / 2.54 }[unit.toLowerCase()] ?? 1);

export function mediaAtScale(query, scale) {
  return query.replace(resolution, (_rule, prefix, value, unit, left, leftUnit, leftOp, rightOp, right, rightUnit) => {
    const matches = value
      ? comparison[prefix === 'min-' ? '>=' : prefix === 'max-' ? '<=' : '='](scale, dppx(value, unit))
      : (!left || comparison[leftOp]?.(dppx(left, leftUnit), scale))
        && (!right || comparison[rightOp]?.(scale, dppx(right, rightUnit)));
    return matches ? '(width >= 0px)' : '(width < 0px)';
  });
}
