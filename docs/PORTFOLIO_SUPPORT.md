# Supporting saved evidence

portfolio-support.cjs reads bounded UTF-8 files and rejects a source that changes during its read. Public defaults use example paths, with local app receipts under data/. Automation parsing extracts allowlisted metadata and prompt character counts; it does not return prompt contents. Schedule rates and characters/4 are labeled static proxies, not actual tokens, money or savings.

Actual usage requires an explicitly supplied versioned receipt with project identity, provenance, valid period boundaries and nonnegative integer counts. Missing cache counts stay null. Overlapping periods may be shown individually but are not summed. Installation receipts and explicit tool adoption are separate; configuration alone is not operational acceptance.

Resource lease history is read-only. Expiry or release does not prove a paused job was restored. Restoration needs a saved owning-manager report or request-bound independent receipt. No reader changes schedules, leases or running processes.
