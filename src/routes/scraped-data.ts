import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import validateJwt from "../middleware/auth.js";
import { requirePermission } from "../middleware/authorization.js";
import { pageMetadata, parsePagination } from "./pagination.js";

const scrapedDataRouter = Router();

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => typeof item === "string" ? [item.trim()] : [])
    .filter(Boolean);
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function bool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "yes", "1", "available", "capable"].includes(normalized)) return true;
    if (["false", "no", "0", "unavailable"].includes(normalized)) return false;
  }
  return undefined;
}

scrapedDataRouter.get("/:id/summary", validateJwt, requirePermission("manufacturers:read"), async (req, res) => {
  try {
    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!id || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        error: { type: "INVALID_REQUEST", message: "Manufacturer id is invalid" },
      });
      return;
    }

    const database = await getDatabase();
    const document = await database.collection("scraped-data").findOne({ _id: new ObjectId(id) });
    if (!document) {
      res.status(404).json({
        success: false,
        error: { type: "NOT_FOUND", message: "Manufacturer not found" },
      });
      return;
    }

    const manufacturer = {
      id,
      companyName: text(document.company_name) ?? "Unknown manufacturer",
      website: text(document.website),
      about: text(document.about_blurb) ?? text(document.service_model),
      headquarters: {
        country: text(document.hq_country),
        state: text(document.hq_state),
        city: text(document.hq_city),
      },
      categories: list(document.categories),
      subcategories: list(document.subcategories),
      formats: list(document.formats),
      certifications: list(document.certifications),
      moqBand: text(document.moq_band),
      annualUnitsCapacity: numberValue(document.annual_units_capacity),
      otcCapable: bool(document.does_otc_drug_products) ?? bool(document.otc_monograph_capable),
      lastUpdatedAt: document.scrapedAt instanceof Date
        ? document.scrapedAt
        : text(document.scrapedAt),
    };

    res.json({ success: true, manufacturer });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load manufacturer summary",
      },
    });
  }
});

scrapedDataRouter.get("/", validateJwt, requirePermission("manufacturers:read"), async (req, res) => {
  try {
    const { limit, before } = parsePagination(req.query);
    const database = await getDatabase();
    const documents = await database.collection("scraped-data")
      .find(before ? { _id: { $lt: before } } : {})
      .sort({ _id: -1 })
      .limit(limit)
      .toArray();
    const data = documents.map(({ _id, ...document }) => ({ id: _id.toHexString(), ...document }));

    res.json({ success: true, data, page: pageMetadata(documents.map(({ _id }) => _id), limit) });
  } catch (error) {
    const invalidRequest = error instanceof Error && error.message.startsWith("Query parameter");
    res.status(invalidRequest ? 400 : 500).json({
      success: false,
      error: {
        type: invalidRequest ? "INVALID_REQUEST" : "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load scraped data",
      },
    });
  }
});

export default scrapedDataRouter;
