// Draws a quotation or invoice as a .docx file (QT7, S5). Google Drive turns it into a Google
// Doc with the letterhead, tables and bullets kept. Server only: uses node:zlib.
import { zip } from "../documents/zip.ts";
import { LETTERHEAD_HEIGHT_PX, LETTERHEAD_PNG_BASE64, LETTERHEAD_WIDTH_PX } from "./letterhead.ts";
import type { DocumentContent, TermsBlock } from "./document-content.ts";

// Page measures in twips (1/1440 inch). A4, with room at the top for the letterhead.
const PAGE_WIDTH = 11906;
const PAGE_HEIGHT = 16838;
const SIDE_MARGIN = 1020;
const TOP_MARGIN = 2600;
const BOTTOM_MARGIN = 850;
const TEXT_WIDTH = PAGE_WIDTH - 2 * SIDE_MARGIN;
const EMU_PER_TWIP = 635;
const LINE = 330;

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

type ParagraphOptions = {
  align?: "center" | "right";
  bold?: boolean;
  /** Font size in points. */
  size?: number;
  before?: number;
  after?: number;
  indentLeft?: number;
  bullet?: 0 | 1;
};

function escapeXml(value: string): string {
  return value
    .replace(/[^\t\n\r\x20-퟿-�\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function paragraph(value: string, options: ParagraphOptions = {}): string {
  const { align, bold, size, before, after, indentLeft, bullet } = options;
  const props = [
    bullet === undefined ? "" : `<w:numPr><w:ilvl w:val="${bullet}"/><w:numId w:val="1"/></w:numPr>`,
    before === undefined && after === undefined ? "" : `<w:spacing w:before="${before ?? 0}" w:after="${after ?? 0}"/>`,
    indentLeft === undefined ? "" : `<w:ind w:left="${indentLeft}"/>`,
    align ? `<w:jc w:val="${align}"/>` : "",
  ].join("");
  const runProps = `${bold ? "<w:b/><w:bCs/>" : ""}${size ? `<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>` : ""}`;
  const text = value
    .split(/\r?\n/)
    .map((part) => `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`)
    .join("<w:br/>");
  const run = value === "" ? "" : `<w:r>${runProps ? `<w:rPr>${runProps}</w:rPr>` : ""}${text}</w:r>`;
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${run}</w:p>`;
}

const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function border(side: string, shown: boolean): string {
  return shown ? `<w:${side} w:val="single" w:sz="12" w:color="000000"/>` : `<w:${side} w:val="nil"/>`;
}

/** A table with fixed column widths. Without `ruled`, it has no lines at all. */
function table(widths: number[], rows: string[][], options: { ruled?: boolean; align?: "right" } = {}): string {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const borders = [
    border("top", options.ruled === true),
    border("left", false),
    border("bottom", options.ruled === true),
    border("right", false),
    border("insideH", false),
    border("insideV", false),
  ].join("");
  const body = rows
    .map(
      (cells) =>
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells
          .map((content, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/></w:tcPr>${content}</w:tc>`)
          .join("")}</w:tr>`,
    )
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/>${options.align ? `<w:jc w:val="${options.align}"/>` : ""}` +
    `<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
    `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>${body}</w:tbl>`
  );
}

/** Space that pushes the page 1 total towards the foot, without risking a spill onto a new page. */
function totalSpacer(content: DocumentContent): number {
  const wraps = (value: string, perLine: number): number => Math.max(1, Math.ceil(value.length / perLine));
  const headerLines = 10 + content.details.length + content.customer.length;
  const rowTwips = content.rows.reduce(
    (sum, row) =>
      sum + 240 + LINE * (wraps(row.title, 44) + row.bullets.reduce((n, bullet) => n + wraps(bullet, 42), 0)),
    0,
  );
  const free = PAGE_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN - headerLines * LINE - rowTwips - 1600;
  return Math.max(240, free);
}

function firstPage(content: DocumentContent): string {
  const columns = [900, TEXT_WIDTH - 900 - 2500, 2500];
  const rows = content.rows.map((row) => [
    paragraph(String(row.no), { before: 120, after: 120, indentLeft: 120 }),
    paragraph(row.title, { before: 120, after: 120 }) +
      row.bullets.map((bullet) => paragraph(bullet, { bullet: 0, size: 11 })).join(""),
    paragraph(row.amount, { before: 120, after: 120, align: "right" }),
  ]);

  return [
    paragraph(content.title, { align: "center", size: 14, after: 600 }),
    ...content.details.map((value) => paragraph(value)),
    paragraph("", { before: 360 }),
    ...content.customer.map((value) => paragraph(value)),
    paragraph("SERVICE / PRODUCT DETAILS", { bold: true, before: 480, after: 360 }),
    table(columns, [
      [paragraph("No", { after: 120 }), paragraph("Description", { align: "center", after: 120 }), paragraph("Total Price", { align: "right", after: 120 })],
      ...rows,
    ]),
    paragraph("", { before: totalSpacer(content) }),
    table([2700], [[paragraph(content.rowsTotal, { align: "center", before: 160, after: 160 })]], { ruled: true, align: "right" }),
  ].join("");
}

function termsBlock(block: TermsBlock, index: number, all: TermsBlock[]): string {
  if (block.type === "pageBreak") return PAGE_BREAK;
  if (block.type === "heading") return paragraph(block.text, { bold: true, before: 260, after: 160 });
  // The closing sentence stands apart, as on the template.
  if (block.type === "text") return paragraph(block.text, { before: index === all.length - 1 ? 400 : 80, after: 80 });
  return paragraph(block.text, { bullet: block.level });
}

function laterPages(content: DocumentContent): string {
  const amounts = content.payment.map((row) => [
    paragraph(row.label, { before: 80, after: 80 }),
    paragraph(row.amount, { align: "right", before: 80, after: 80 }),
  ]);
  return [
    PAGE_BREAK,
    paragraph("PAYMENT DETAILS", { bold: true, after: 480 }),
    table([TEXT_WIDTH - 3000, 3000], amounts),
    content.notes ? paragraph(`Notes: ${content.notes}`, { before: 240 }) : "",
    paragraph("", { before: 240 }),
    ...content.terms.map(termsBlock),
    paragraph("", { before: 960 }),
    ...content.signature.map((value) => paragraph(value, { align: "center", indentLeft: TEXT_WIDTH - 3200, size: 11 })),
  ].join("");
}

function documentXml(content: DocumentContent): string {
  const section =
    `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/>` +
    `<w:pgSz w:w="${PAGE_WIDTH}" w:h="${PAGE_HEIGHT}"/>` +
    `<w:pgMar w:top="${TOP_MARGIN}" w:right="${SIDE_MARGIN}" w:bottom="${BOTTOM_MARGIN}" w:left="${SIDE_MARGIN}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
  return `${XML}<w:document ${W} ${R}><w:body>${firstPage(content)}${laterPages(content)}${section}</w:body></w:document>`;
}

/** The letterhead, the full width of the page: the negative indents cancel the side margins. */
function headerXml(): string {
  const cx = PAGE_WIDTH * EMU_PER_TWIP;
  const cy = Math.round((cx * LETTERHEAD_HEIGHT_PX) / LETTERHEAD_WIDTH_PX);
  return (
    `${XML}<w:hdr ${W} ${R} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="-${SIDE_MARGIN}" w:right="-${SIDE_MARGIN}"/></w:pPr>` +
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Kodernet letterhead"/>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="letterhead.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rIdLetterhead"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:hdr>`
  );
}

const STYLES =
  `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>` +
  `<w:rFonts w:ascii="Noto Sans" w:hAnsi="Noto Sans" w:cs="Noto Sans" w:eastAsia="Noto Sans"/><w:sz w:val="24"/><w:szCs w:val="24"/>` +
  `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;

function bulletLevel(level: number, mark: string): string {
  return (
    `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${mark}"/><w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:left="${(level + 1) * 480}" w:hanging="240"/></w:pPr></w:lvl>`
  );
}

const NUMBERING =
  `${XML}<w:numbering ${W}><w:abstractNum w:abstractNumId="0">${bulletLevel(0, "•")}${bulletLevel(1, "○")}</w:abstractNum>` +
  `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";

const CONTENT_TYPES =
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>` +
  `<Override PartName="/word/document.xml" ContentType="${WORD_TYPE}.document.main+xml"/>` +
  `<Override PartName="/word/header1.xml" ContentType="${WORD_TYPE}.header+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="${WORD_TYPE}.styles+xml"/>` +
  `<Override PartName="/word/numbering.xml" ContentType="${WORD_TYPE}.numbering+xml"/></Types>`;

function relationships(entries: [id: string, type: string, target: string][]): string {
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL_TYPE}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;
}

export function renderDocumentDocx(content: DocumentContent): Buffer {
  const part = (name: string, xml: string): { name: string; data: Buffer } => ({ name, data: Buffer.from(xml, "utf8") });
  return zip([
    part("[Content_Types].xml", CONTENT_TYPES),
    part("_rels/.rels", relationships([["rIdDocument", "officeDocument", "word/document.xml"]])),
    part("word/document.xml", documentXml(content)),
    part(
      "word/_rels/document.xml.rels",
      relationships([
        ["rIdHeader", "header", "header1.xml"],
        ["rIdStyles", "styles", "styles.xml"],
        ["rIdNumbering", "numbering", "numbering.xml"],
      ]),
    ),
    part("word/header1.xml", headerXml()),
    part("word/_rels/header1.xml.rels", relationships([["rIdLetterhead", "image", "media/letterhead.png"]])),
    part("word/styles.xml", STYLES),
    part("word/numbering.xml", NUMBERING),
    { name: "word/media/letterhead.png", data: Buffer.from(LETTERHEAD_PNG_BASE64, "base64") },
  ]);
}
