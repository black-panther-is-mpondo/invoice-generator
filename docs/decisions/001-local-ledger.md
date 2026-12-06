# ADR 001 · Local-first financial ledger

**Status** Accepted for Version 1.0.

**Context** Initial use is local, with future PostgreSQL migration. Payment settlement, number allocation and recurring reconciliation must survive concurrent tabs and interrupted writes.

**Decision** Use Dexie over IndexedDB. Expose operation-level persistence contracts and enforce each financial commit with one write transaction. Keep calculation and calendar rules in a pure domain. Use UUIDs, business scope, exact decimal records and immutable history.

**Consequences** The current origin is the ledger's authority. Browser data loss and separate device ledgers require explicit backup and migration. PostgreSQL can implement the same operations using row locks and database constraints. See [architecture](../architecture.md) and [database design](../database-design.md).
