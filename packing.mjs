// Текстовые PDF из 1С. Ячейки передаются в порядке печати, пустые поля 1С пропускает.
export function parsePacking(cells) {
  const text = cells.join(" ").replace(/\s+/g, " ");
  const ids = [...new Set(Array.from(text.matchAll(/((?:УУ)?ЦБ)\s*[-–—‑]?\s*(\d+)/gi),
    m => m[1].toUpperCase() + "-" + m[2]))];
  if (ids.length !== 1) return null;
  const result = {cb: ids[0]};
  const total = /Всего наименований (\d+), паллет (\d+), упаковок (\d+), штук (\d+), вес ([\d ]+(?:[.,]\d+)?) кг/i.exec(text);
  if (!total || +total[2] || +total[4]) return result;
  const number = value => Number(value.replace(/\s/g, "").replace(",", "."));
  const kg = number(total[5]);
  const count = +total[3];
  if (!(kg > 0 && count > 0)) return result;
  const start = cells.findIndex(x => /^Вес$/i.test(x));
  const end = cells.findIndex(x => /^ИТОГО:?$/i.test(x));
  if (start < 0 || end <= start) return result;
  const table = cells.slice(start + 1, end);
  const items = [];
  let position = 0;
  for (let i = 1; i <= +total[1]; i++) {
    if (table[position++] !== String(i)) return result;
    const next = i === +total[1] ? table.length : table.indexOf(String(i + 1), position);
    if (next < position) return result;
    const row = table.slice(position, next);
    position = next;
    const firstNumber = row.findIndex(v => /^[\d ]+[.,]\d{3}$/.test(v));
    if (firstNumber < 1) return result;
    const name = row.slice(0, firstNumber).join(" ");
    const values = row.slice(firstNumber).map(number);
    if (values.length === 1 && /^Клей\s/i.test(name)) {
      items.push({name, packs: 0, kg: 0, extra: true});
      continue;
    }
    const sku = name.match(/\b[A-Z]{2,6}\d{5,8}\b/i);
    if (!sku || values.length !== 3 || !Number.isInteger(values[1]) || values[1] <= 0 || !(values[2] > 0)) return result;
    const product = name.slice(name.lastIndexOf(sku[0])).replace(/\s+м2\b.*$/i, "");
    items.push({name: product, packs: values[1], kg: values[2]});
  }
  if (items.reduce((sum, x) => sum + x.packs, 0) !== count ||
      Math.abs(items.reduce((sum, x) => sum + x.kg, 0) - kg) > 0.005) return result;
  const lines = items.map(x => x.extra ? x.name + " (количество уточнить)" : x.packs + " уп · " + x.name);
  return {...result, count, kg, items, packs: lines.join("; ") + " | Всего упаковок: " + count + " | Вес 1С: " + String(kg).replace(".", ",") + " кг"};
}

export async function readPacking(file) {
  if (!file || file.size > 8 * 1024 * 1024 || !(file.type === "application/pdf" || /\.pdf$/i.test(file.name))) return null;
  const pdf = await import("./vendor/pdfjs/pdf.min.mjs");
  pdf.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const task = pdf.getDocument({data: await file.arrayBuffer(), isEvalSupported: false, stopAtErrors: true});
  try {
    const doc = await task.promise;
    const cells = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      cells.push(...content.items.map(item => item.str?.trim()).filter(Boolean));
    }
    return parsePacking(cells);
  } finally {
    await task.destroy();
  }
}
