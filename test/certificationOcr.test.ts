import assert from "node:assert/strict";
import test from "node:test";
import { batchCertificationImages, certificationImageMetadata, selectCertificationImages } from "../src/normalization/certificationOcr.js";
import { parseGenericHtml } from "../src/scraper/parser.js";

test("parser preserves image evidence needed for certification recognition", () => {
  const parsed = parseGenericHtml(`
    <html><body><section class="quality-certifications">
      <img src="/badges/iso-22716.png" alt="ISO 22716 Certified" title="Cosmetics GMP">
    </section></body></html>
  `, "https://manufacturer.example/about");

  assert.deepEqual(parsed.imageCandidates, [{
    url: "https://manufacturer.example/badges/iso-22716.png",
    alt: "ISO 22716 Certified",
    title: "Cosmetics GMP",
    context: "quality-certifications",
  }]);
});

test("vision OCR requests never exceed the provider's three-image limit", () => {
  const images = Array.from({ length: 5 }, (_, index) => ({
    url: `https://example.com/certification-${index}.png`, alt: "Certification", title: "", context: "quality",
  }));
  const selected = selectCertificationImages(images);
  const batches = batchCertificationImages(selected);

  assert.equal(selected.length, 5);
  assert.deepEqual(batches.map((batch) => batch.length), [3, 2]);
  assert.ok(batches.every((batch) => batch.length <= 3));
});

test("OCR selection is bounded to likely certification images", () => {
  const images = [
    { url: "https://example.com/hero.jpg", alt: "Factory", title: "", context: "hero" },
    { url: "https://example.com/gmp-badge.png", alt: "", title: "", context: "quality" },
    { url: "https://example.com/leaping.png", alt: "Leaping Bunny", title: "", context: "footer" },
  ];
  const selected = selectCertificationImages(images);

  assert.equal(selected.length, 2);
  assert.match(certificationImageMetadata(images), /gmp-badge\.png/);
  assert.match(certificationImageMetadata(images), /Leaping Bunny/);
});
