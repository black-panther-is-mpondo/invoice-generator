# ADR 002 · Recoverable document issuance

**Status** Accepted for Version 1.0.

**Context** PDF rendering may fail after a number or payment has been committed. The original downloadable document must survive later changes in profiles or renderers.

**Decision** Reserve the identifier and freeze the payload transactionally, render outside the transaction, then commit the PDF bytes and issuance state together. Retries use the reservation. Downloads read the stored bytes. Receipt issuance consumes a separately confirmed payment.

**Consequences** Reserved or void numbers can create gaps. A confirmed payment remains recorded through a receipt rendering failure. Durable bytes take browser storage space and belong in backups. See [financial rules](../financial-rules.md) and the [PDF specification](../pdf-specification.md).
