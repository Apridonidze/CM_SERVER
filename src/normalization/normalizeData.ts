import groq from "../config/groq.js";
import fs from 'node:fs/promises'

import type { ScrapedData } from "../scraper/types.js";

const systemPrompt = await fs.readFile(
    new URL("../prompts/DATA_NORMALIZATION_PROMPT.md", import.meta.url), "utf8"
);

export async function normalizeData(scrapedData : ScrapedData){
    const completion = await groq.chat.completions.create({
        model: "llama-3.3-70b-versatile",

        messages: [
            {
                role: "system",
                content: systemPrompt,
            },
            {
                role: "user",
                content: JSON.stringify(scrapedData),
            },
        ],
    });

    return completion.choices[0]?.message.content
}
