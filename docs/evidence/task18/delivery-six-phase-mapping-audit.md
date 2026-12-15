# Six-phase delivery mapping audit

Source: 017aeeaf2e0c5b11539e9c7e0ee28d418e3afd43

Cross-checked assemble-delivery.py, verify-delivery.py, packaged-runtime.cjs and test_delivery_manifest.py. The selected post-mutation workbook is now consistent with the phase snapshot. Expectations are unchanged.

| Phase | File | Schema | Revision | Expected B3 UTC | Expected output |
|---|---|---:|---:|---|---:|
| setup-initial | final-MAI.xlsx | 1 | 2 | 2026-12-14T02:00:02.000Z | 192 |
| setup-restart | restart-MAI.xlsx | 1 | 2 | 2026-12-14T02:00:02.000Z | 192 |
| setup-upgrade | upgrade-MAI.xlsx | 2 | 3 | 2026-12-14T02:00:03.000Z | 193 |
| setup-rollback | restart-MAI.xlsx | 1 | 2 | 2026-12-14T02:00:02.000Z | 192 |
| portable-initial | final-MAI.xlsx | 1 | 2 | 2026-12-14T02:00:02.000Z | 192 |
| portable-restart | restart-MAI.xlsx | 1 | 2 | 2026-12-14T02:00:02.000Z | 192 |

Actual run 49578628379 job 152663543775: affected manifest regression step completed successfully; full log not yet available (GitHub BlobNotFound while running). Exact actual B3, outputs and checksums must be confirmed from completed run, not inferred from this table. No full technical acceptance claim.
