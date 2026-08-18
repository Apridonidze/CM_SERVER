import assert from "node:assert/strict";
import test from "node:test";
import { parseModelJsonObject } from "../src/normalization/modelJson.js";

test("parses plain and fenced normalization JSON", () => {
  assert.deepEqual(parseModelJsonObject('{"company_name":"Example Labs"}'), { company_name: "Example Labs" });
  assert.deepEqual(parseModelJsonObject('```json\n{"company_name":"Example Labs"}\n```'), { company_name: "Example Labs" });
});

test("extracts an object from model prose and rejects unsafe output shapes", () => {
  assert.deepEqual(parseModelJsonObject('Result:\n{"company_name":"Example Labs"}\nDone.'), { company_name: "Example Labs" });
  assert.deepEqual(parseModelJsonObject('Reasoning {not json}\nResult: {"company_name":"Example Labs"}\nDone.'), { company_name: "Example Labs" });
  assert.deepEqual(parseModelJsonObject('{"notes":"a } brace in a string","valid":true}'), { notes: "a } brace in a string", valid: true });
  assert.throws(() => parseModelJsonObject("not json"), /valid JSON object/);
  assert.throws(() => parseModelJsonObject("[]"), /valid JSON object/);
});
