import groq from "../config/groq.js";
import { existsSync } from "node:fs";
import fs from 'node:fs/promises'
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { ScrapedData, WebsiteData } from "../scraper/types.js";
import { unwrapNormalizedData } from "./completenessChecker.js";
import { extractCapacityEvidence } from "./capacityEvidence.js";
import { extractFacilityEvidence } from "./facilityEvidence.js";
import { filterScrapedWebsiteData } from "./filterRelevantText.js";
import { findSynonymCandidates, getLearnedSynonyms, saveLearnedSynonyms } from "./learnedSynonyms.js";
import { getTaxonomyDictionary, serializeRelevantTaxonomyDictionary } from "./taxonomyDictionary.js";
import { applyTaxonomyMatches, extractTaxonomyMatches } from "./taxonomyMatches.js";
import { parseModelJsonObject } from "./modelJson.js";
import { fallbackNormalization } from "./fallbackNormalization.js";

const builtPromptPath = fileURLToPath(new URL("../prompts/DATA_NORMALIZATION_PROMPT.md", import.meta.url));
const sourcePromptPath = resolve(process.cwd(), "src/prompts/DATA_NORMALIZATION_PROMPT.md");
const systemPrompt = await fs.readFile(existsSync(builtPromptPath) ? builtPromptPath : sourcePromptPath, "utf8");

export async function normalizeData(scrapedData: ScrapedData | WebsiteData): Promise<Record<string, unknown>> {
    
    const dictionary = await getTaxonomyDictionary();
    const learnedSynonyms = await getLearnedSynonyms();
    const filteredData = filterScrapedWebsiteData(scrapedData, dictionary);
    const taxonomyMatches = extractTaxonomyMatches(scrapedData.text, dictionary, learnedSynonyms);
    const facilityEvidence = extractFacilityEvidence(scrapedData.text);
    const capacityEvidence = extractCapacityEvidence(scrapedData.text);

    const model = process.env.NORMALIZATION_MODEL?.trim() || "openai/gpt-oss-20b";
    const completion = await groq.chat.completions.create({
        model,
        temperature: 0,
        reasoning_effort: "low",

        messages: [
            {
                role: "system",
                content: `${systemPrompt}\n\nCOMPACT REFERENCE DICTIONARY (complete schema, evidence-matched values):\n${serializeRelevantTaxonomyDictionary(dictionary, scrapedData.text)}`,
            },
            {
                role: "user",
                content: JSON.stringify({ ...filteredData, taxonomyMatches, facilityEvidence, capacityEvidence }),
            },
        ],
    });

    const content = completion.choices[0]?.message.content;
    let normalized: Record<string, unknown>;
    if (!content) {
        console.warn("[normalizer] Model returned empty content; using deterministic evidence fallback");
        normalized = fallbackNormalization(
            scrapedData, taxonomyMatches, facilityEvidence, capacityEvidence,
        );
    } else try {
        normalized = parseModelJsonObject(content);
    } catch {
        try {
            const repair = await groq.chat.completions.create({
                model,
                temperature: 0,
                reasoning_effort: "low",
                messages: [
                    { role: "system", content: "Convert the supplied model output into one valid JSON object. Return JSON only. Preserve supported keys and values; do not add facts." },
                    { role: "user", content: content.slice(0, 100_000) },
                ],
            });
            const repairedContent = repair.choices[0]?.message.content;
            if (!repairedContent) throw new Error("The normalization repair model returned an empty response");
            normalized = parseModelJsonObject(repairedContent);
        } catch (repairError) {
            console.warn("[normalizer] Model JSON repair failed; using deterministic evidence fallback",
                repairError instanceof Error ? repairError.message : repairError);
            normalized = fallbackNormalization(
                scrapedData, taxonomyMatches, facilityEvidence, capacityEvidence,
            );
        }
    }

    const candidates = findSynonymCandidates(normalized);
    const sourceUrl = "url" in scrapedData ? scrapedData.url : scrapedData.canonicalUrl ?? "";
    const learnedCount = candidates.length === 0 ? 0 : await saveLearnedSynonyms(
        candidates, scrapedData.text, sourceUrl, dictionary,
    );
    if (learnedCount > 0) console.log(`[normalizer] Learned ${learnedCount} validated synonym mapping(s)`);

    return applyTaxonomyMatches(
        unwrapNormalizedData(normalized, dictionary),
        taxonomyMatches,
    );
    
};
