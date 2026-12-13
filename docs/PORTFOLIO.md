# Saved portfolio contract

The source schema is app/schemas/portfolio-state-v1.schema.json. Each adapter declares schema_version, project identity, canonical_root, generated_at, source_files and tasks. The reader accepts only its configured project/root pair, a valid timezone-aware calendar timestamp and fewer than 16,000 UTF-8 bytes. Optional fields remain null when absent. A stale adapter may show historical tasks but contributes unknown current health.

Task states are queued, active, review, blocked and accepted. Native authority gates are retained as supplied; delivery and chat activity do not override them. Evidence paths are displayed without executing or recursively reading their targets. The fixture example uses synthetic source paths and a fixed clock.

Public defaults point only to example directories. Configure local adapters separately before attaching real projects. The app does not generate adapters, execute their source helpers, change project policies or place orders.
