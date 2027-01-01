// Reads numbers from pasted text or from a CSV file, whatever the separators are.

const MISSING = /^(na|n\/a|nan|null|-|\.)?$/i;
const DECIMAL_COMMA = /^[-+]?\d+(\.\d{3})*,\d+$/;
const THOUSANDS = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/;

// Splits into rows of cells, minding the separators and line breaks inside quotes.
function splitCells(text, separator) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ""; };
  const endRow = () => { endCell(); if (row.some((c) => c)) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++; }
    else if (char === '"' && (quoted || !cell.trim())) quoted = !quoted;
    else if (quoted) cell += char;
    else if (char === separator) endCell();
    else if (char === "\n") endRow();
    else cell += char;
  }
  endRow();
  return rows;
}

const splitSpaces = (text) => text.split("\n").filter((line) => line.trim()).map((line) => line.trim().split(/\s+/));

// The separator is the one that most of the lines have, leaving aside what is in quotes.
function findSeparator(text) {
  const lines = text.split("\n").filter((line) => line.trim()).slice(0, 200).map((line) => line.replace(/"[^"]*"/g, ""));
  const separator = ["\t", ";", ","].find((candidate) => lines.filter((line) => line.includes(candidate)).length > lines.length / 2);
  if (separator !== ",") return separator;
  // "1,5 2,3" and one "1,5" per line are decimals; "1,5,2,3" is a list.
  const tokens = lines.join(" ").split(/\s+/).filter((token) => token.includes(","));
  return lines.join(" ").trim().split(/\s+/).length > 1 && tokens.every((token) => DECIMAL_COMMA.test(token)) ? undefined : separator;
}

function createReader(cells, separator) {
  const decimalComma = separator !== "," && cells.some((cell) => DECIMAL_COMMA.test(cell)) && !cells.some((cell) => /^[-+]?\d+\.\d+$/.test(cell) && !/^[-+]?\d{1,3}\.\d{3}$/.test(cell));
  const toNumber = (cell) => {
    let clean = cell.replace(/^([-+]?)\s*[$€£]\s*|\s*[$€£]$/g, "$1");
    if (clean === "") return NaN;
    if (decimalComma) clean = clean.replace(/\.(?=\d{3})/g, "").replace(",", ".");
    else if (THOUSANDS.test(clean)) clean = clean.replaceAll(",", "");
    return /^[-+]?(\d|\.\d)/.test(clean) ? Number(clean) : NaN;
  };
  return { decimalComma, toNumber };
}

const IDENTIFIER = /^id$|[\s_.-]id$|^ID$|[\s_.-]ID$|[a-z]I[dD]$/;
const isSequence = (values) => values.length > 2 && values.every((v, i) => i === 0 || v === values[i - 1] + 1);

// Returns the columns with numbers, and which one to start with: the first that is not an identifier.
function parseNumbers(input, { isFile = false } = {}) {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/^\s*\[\d+\]/gm, ""); // the [1] that R prints
  const separator = findSeparator(text);
  let rows = separator ? splitCells(text, separator) : splitSpaces(text.replaceAll('"', ""));
  if (!rows.length) return { columns: [], start: 0, decimalComma: false };
  const { decimalComma, toNumber } = createReader(rows.flat(), separator);
  const isText = (cell) => Number.isNaN(toNumber(cell)) && !MISSING.test(cell);

  // Files with columns separated by spaces often start with a title: leave only the rows with numbers.
  if (isFile && !separator) {
    const candidates = rows.filter((row) => !row.some(isText));
    const lengths = candidates.map((row) => row.length).sort((x, y) => x - y);
    const length = lengths[lengths.length >> 1]; // the usual one: some rows may be cut short
    const numeric = candidates.filter((row) => row.length === length);
    if (length > 1 && numeric.length > candidates.length / 2) {
      const header = rows.slice(0, rows.indexOf(numeric[0])).reverse().find((row) => row.length === length && row.every(isText));
      rows = header ? [header, ...numeric] : numeric;
    }
  }

  // The same with any separator: a title has a single cell with text.
  if (isFile && separator) {
    const first = rows.findIndex((row) => row.filter((cell) => cell).length > 1);
    if (first > 0) rows = rows.slice(first);
  }

  const hasHeader = rows[0].some(isText);
  const body = hasHeader ? rows.slice(1) : rows;
  let header = hasHeader ? rows[0] : rows[0].map(() => "");
  if (body.length && body.every((row) => row.length === header.length + 1)) header = ["", ...header]; // R does not name the row names
  const sameLength = body.filter((row) => row.length === header.length).length;
  const isTable = header.length > 1 && body.length > 0 && (hasHeader || isFile) && sameLength >= body.length * (separator ? 0.9 : 1);

  const read = (name, cells) => {
    const values = cells.map(toNumber).filter(Number.isFinite);
    const empty = isTable ? 0 : cells.filter((cell) => cell === "").length;
    return { name, values, ignored: cells.length - values.length - empty };
  };
  if (!isTable) return { columns: [read(header.length === 1 ? header[0] : "", (rows[0].every(isText) ? body : rows).flat())], start: 0, decimalComma };
  const columns = header
    .map((name, i) => read(name || `Column ${i + 1}`, body.map((row) => row[i] ?? "")))
    .filter((column) => column.values.length > body.length / 2);
  return { columns, start: Math.max(0, columns.findIndex(({ name, values }) => !IDENTIFIER.test(name) && !isSequence(values))), decimalComma };
}
