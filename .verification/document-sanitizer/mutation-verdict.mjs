import crypto from "node:crypto";

export const sourceHash = (source) => crypto.createHash("sha256").update(source).digest("hex");
export const mutationIdentity = (file, mutant) =>
  JSON.stringify([
    file,
    mutant.mutatorName ?? mutant.mutator,
    mutant.location.start.line,
    mutant.location.start.column,
    mutant.location.end.line,
    mutant.location.end.column,
    mutant.replacement,
  ]);

export function assessMutationReport(report, { readSource, inventory, exceptions }) {
  const outcomes = {},
    unresolved = [],
    approved = [],
    mismatches = [],
    identities = [];
  const approvedCases = new Map(
    exceptions.cases.map((item) => [mutationIdentity(item.file, item), item]),
  );
  const files = Object.entries(report.files);
  const expectedFiles = Object.keys(exceptions.source_files).toSorted();
  const actualFiles = files.map(([file]) => file).toSorted();
  const safePath = (file) =>
    /^[A-Za-z0-9._/-]+$/.test(file) &&
    !file.startsWith("/") &&
    !file.split("/").includes("..") &&
    !file.split("/").includes("");
  if (
    !expectedFiles.every(safePath) ||
    JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)
  ) {
    return {
      passed: false,
      reason: "Report file set is not the pinned source-file set",
      native_outcomes: {},
      inventory_complete: false,
      approval_sources_match: false,
      approved_survivors: [],
      unresolved: [],
      mismatches: actualFiles,
    };
  }
  const approvalSourcesMatch = Object.entries(exceptions.source_files).every(
    ([file, hash]) => sourceHash(readSource(file)) === hash,
  );
  for (const [filename, file] of files) {
    if (readSource(filename) !== file.source) {
      mismatches.push(filename);
    }
    for (const mutant of file.mutants) {
      const identity = mutationIdentity(filename, mutant);
      identities.push(identity);
      outcomes[mutant.status] = (outcomes[mutant.status] || 0) + 1;
      if (mutant.status === "Killed") {
        continue;
      }
      const allowed = approvedCases.get(identity);
      if (mutant.status === "Survived" && approvalSourcesMatch && allowed) {
        approved.push({ file: filename, id: mutant.id, classification: allowed.classification });
      } else {
        unresolved.push({ file: filename, ...mutant });
      }
    }
  }
  const inventoryComplete =
    identities.length > 0 &&
    JSON.stringify(identities.toSorted()) === JSON.stringify(inventory.toSorted());
  return {
    passed:
      files.length > 0 &&
      inventoryComplete &&
      approvalSourcesMatch &&
      !mismatches.length &&
      !unresolved.length,
    native_outcomes: outcomes,
    inventory_complete: inventoryComplete,
    approval_sources_match: approvalSourcesMatch,
    approved_survivors: approved,
    unresolved,
    mismatches,
  };
}
