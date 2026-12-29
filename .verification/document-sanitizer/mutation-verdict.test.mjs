import assert from "node:assert/strict";
import { test } from "node:test";
import { assessMutationReport, mutationIdentity, sourceHash } from "./mutation-verdict.mjs";

const file = "fixture.ts";
const mutant = {
  id: "one",
  mutatorName: "BooleanLiteral",
  location: { start: { line: 1, column: 1 }, end: { line: 1, column: 5 } },
  replacement: "true",
  status: "Survived",
};
function fixture() {
  const report = { files: { [file]: { source: "false", mutants: [{ ...mutant }] } } };
  const options = {
    readSource: () => "false",
    inventory: [mutationIdentity(file, mutant)],
    exceptions: {
      source_files: { [file]: sourceHash("false") },
      cases: [{ file, ...mutant, classification: "KNOWN_DIFFERENCE" }],
    },
  };
  return { report, options };
}
test("accepts exactly approved surviving identity without changing native outcome", () => {
  const { report, options } = fixture();
  const before = JSON.stringify(report);
  const result = assessMutationReport(report, options);
  assert.equal(result.passed, true);
  assert.deepEqual(result.native_outcomes, { Survived: 1 });
  assert.equal(result.approved_survivors[0].classification, "KNOWN_DIFFERENCE");
  assert.equal(JSON.stringify(report), before);
});
test("accepts killed cases without using exceptions", () => {
  const { report, options } = fixture();
  report.files[file].mutants[0].status = "Killed";
  options.exceptions.cases = [];
  assert.equal(assessMutationReport(report, options).passed, true);
});
test("rejects every non-killed outcome other than exact approved survival", () => {
  for (const status of [
    "NoCoverage",
    "Timeout",
    "CompileError",
    "RuntimeError",
    "Pending",
    "unknown",
  ]) {
    const { report, options } = fixture();
    report.files[file].mutants[0].status = status;
    const result = assessMutationReport(report, options);
    assert.equal(result.passed, false);
    assert.equal(result.unresolved.length, 1);
  }
});
test("rejects an unapproved identity including changed span or replacement", () => {
  for (const alter of [
    (m) => {
      m.replacement = "different";
    },
    (m) => {
      m.location = { ...m.location, end: { line: 2, column: 1 } };
    },
  ]) {
    const { report, options } = fixture();
    alter(report.files[file].mutants[0]);
    assert.equal(assessMutationReport(report, options).passed, false);
  }
});
test("rejects missing, duplicated or additional native sites", () => {
  for (const change of [
    () => [],
    (ms) => [...ms, ...ms],
    (ms) => [...ms, { ...mutant, replacement: "other" }],
  ]) {
    const { report, options } = fixture();
    report.files[file].mutants = change(report.files[file].mutants);
    const result = assessMutationReport(report, options);
    assert.equal(result.passed, false);
    assert.equal(result.inventory_complete, false);
  }
});
test("rejects current source drift even when report source and approval agree", () => {
  const { report, options } = fixture();
  options.readSource = () => "changed";
  const result = assessMutationReport(report, options);
  assert.equal(result.passed, false);
  assert.equal(result.approval_sources_match, false);
  assert.deepEqual(result.mismatches, [file]);
});
test("rejects native report source mismatch even when current source is approved", () => {
  const { report, options } = fixture();
  report.files[file].source = "changed";
  assert.equal(assessMutationReport(report, options).passed, false);
});
test("rejects no native files even when inventory is empty", () => {
  const { options } = fixture();
  options.inventory = [];
  assert.equal(assessMutationReport({ files: {} }, options).passed, false);
});

test("rejects extra empty-mutant files before any source read", () => {
  const { report, options } = fixture();
  report.files["../outside"] = { source: "private", mutants: [] };
  let reads = 0;
  options.readSource = () => {
    reads += 1;
    throw new Error("Must not read");
  };
  assert.equal(assessMutationReport(report, options).passed, false);
  assert.equal(reads, 0);
});
test("rejects unsafe pinned paths before any source read", () => {
  for (const unsafe of [
    "../outside",
    "/absolute",
    "C:/outside",
    "safe/../outside",
    "safe\\outside",
  ]) {
    const { report, options } = fixture();
    options.exceptions.source_files = { [unsafe]: sourceHash("false") };
    report.files = { [unsafe]: { source: "false", mutants: [] } };
    let reads = 0;
    options.readSource = () => {
      reads += 1;
      throw new Error("Must not read");
    };
    assert.equal(assessMutationReport(report, options).passed, false);
    assert.equal(reads, 0);
  }
});
