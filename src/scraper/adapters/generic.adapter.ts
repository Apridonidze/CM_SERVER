import { parseGenericHtml } from "../parser.js";
import type { ManufacturerAdapter } from "../types.js";

export const genericAdapter: ManufacturerAdapter = {
  name: "generic",
  canHandle: (_url) => true,
  parse: (html, url) => parseGenericHtml(html, url),
};