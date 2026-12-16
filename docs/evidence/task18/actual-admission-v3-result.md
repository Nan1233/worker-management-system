# Actual Contract V3 admission

Exit code: 2

```json
{
  "exit_code": 2,
  "stdout": "{\"status\": \"OPEN\", \"pending\": [\"D6\", \"D7\", \"E\", \"F\", \"G\", \"H\", \"OF-01\", \"OF-02\", \"OF-03\", \"OF-04\", \"OF-05\", \"OF-06\", \"OF-07\", \"OF-08\", \"OF-09\", \"OF-10\"], \"source\": \"5d230f0b2d91f2736c94eddec0c44bb73701c032\", \"package_sha256\": null, \"official_acceptance\": false, \"inherited\": [], \"native_acceptance\": false, \"distribution_approval\": false, \"accepted_components\": [], \"historical\": [], \"partial\": [], \"missing_components\": {}}\n",
  "stderr": "",
  "validator_result": {
    "status": "OPEN",
    "pending": [
      "D6",
      "D7",
      "E",
      "F",
      "G",
      "H",
      "OF-01",
      "OF-02",
      "OF-03",
      "OF-04",
      "OF-05",
      "OF-06",
      "OF-07",
      "OF-08",
      "OF-09",
      "OF-10"
    ],
    "source": "5d230f0b2d91f2736c94eddec0c44bb73701c032",
    "package_sha256": null,
    "official_acceptance": false,
    "inherited": [],
    "native_acceptance": false,
    "distribution_approval": false,
    "accepted_components": [],
    "historical": [],
    "partial": [],
    "missing_components": {}
  },
  "catalog_sha256": "f93e4a610203cb37ff61bb2c99d9fd48f474a478cda1e2e521f79d60b850e9f4",
  "candidates": [
    {
      "requirement": "D6",
      "status": "HISTORICAL_PASS_LOCK",
      "source": "4e071b57f8e49dfc95618f87b9df15cedae91469",
      "run_id": 49701192424,
      "job_id": 153098686922,
      "package_sha256": null,
      "path": "docs/evidence/task18/d6-actual-run-49701192424.txt",
      "reason": "Original technical lock; no retained exact binary identity or independently pinned V3 binding."
    },
    {
      "requirement": "OF-08",
      "status": "CANDIDATE",
      "source": "d8747a38bff4647781f841e1e9b1136fa48d18ac",
      "run_id": 49537429300,
      "job_id": 152517330330,
      "path": "docs/evidence/task18/run-49537429300-evidence.json",
      "reason": "Actual packaged runtime, synthetic workload; no target review binding.",
      "binaries": [
        {
          "name": "1.9.26/KTC-Task18-Setup.exe",
          "sha256": "ea80cb4fef7d1e4f8c047bc380d0583913966eaca3e5fd0b2ecd1c2ee8c34397",
          "signature": "NotSigned"
        },
        {
          "name": "1.9.26/KTC-Task18-Portable.exe",
          "sha256": "5ce642d2356644b0e1c891bb1522341c6ace5e8fb8c041bb90a12beedfb87b36",
          "signature": "NotSigned"
        },
        {
          "name": "1.9.27/KTC-Task18-Setup.exe",
          "sha256": "5360c01fac543afcf2eba1fdea8326c06223cf97594a0710954a61c2fd56f14",
          "signature": "NotSigned"
        }
      ]
    },
    {
      "requirement": "OF-10",
      "status": "CANDIDATE",
      "source": "017aeeaf2e0c5b11539e9c7e0ee28d418e3afd43",
      "run_id": 49578628379,
      "job_id": 152663543775,
      "path": "docs/evidence/task18/delivery-run-49578628379-audit.json",
      "reason": "Historical binary integrity; no target binding or signing acceptance.",
      "binaries": [
        {
          "name": "1.9.26/KTC-Task18-Setup.exe",
          "sha256": "d96cb3d128dca7a480a5548a7911fe52147995efd8f0e5261d85f2dab62c3bc4",
          "signature": "NotSigned"
        },
        {
          "name": "1.9.26/KTC-Task18-Portable.exe",
          "sha256": "86b737b8abc723cf3b3b4834703f9676b88324107addeb637efb351a9c35abaa",
          "signature": "NotSigned"
        },
        {
          "name": "1.9.27/KTC-Task18-Setup.exe",
          "sha256": "e1b234976c72a2f43ef524aca0d8b18a6fb92a77d1fb77111e6cb71c86ce0017",
          "signature": "NotSigned"
        }
      ]
    },
    {
      "requirement": "OF-02/03/04/05/07",
      "status": "CANDIDATE",
      "source": "be1aa70742dbe67cce3b68d41589d1a69023cb8c",
      "run_id": 49581472913,
      "job_id": 152673767952,
      "path": "docs/evidence/task18/fixture-contract-run-49581472913.json",
      "reason": "Stored formula/cache fixtures, not Native Excel."
    },
    {
      "requirement": "OF-09",
      "status": "CANDIDATE",
      "source": "894d7d07d819ebf96e63b813b12c91ad451e767f",
      "run_id": 49707691640,
      "job_id": 153120275306,
      "path": "docs/evidence/task18/impact-acceptance-run-49707691640.txt",
      "reason": "Local fixture; source changed; no target review binding."
    },
    {
      "requirement": "OF-09",
      "status": "CANDIDATE",
      "source": "5d230f0b2d91f2736c94eddec0c44bb73701c032",
      "run_id": 49709068843,
      "job_id": 153124838694,
      "reason": "Same-source local fixture PASS; no independent catalog review or native SMB."
    }
  ],
  "counts": {
    "PASS": 0,
    "PARTIAL": 0,
    "OPEN": 16
  },
  "mandatory_missing": {
    "D6": [
      "complete"
    ],
    "D7": [
      "complete"
    ],
    "E": [
      "complete"
    ],
    "F": [
      "complete"
    ],
    "G": [
      "complete"
    ],
    "H": [
      "complete"
    ],
    "OF-01": [
      "native-excel"
    ],
    "OF-02": [
      "native-excel"
    ],
    "OF-03": [
      "native-excel"
    ],
    "OF-04": [
      "native-excel"
    ],
    "OF-05": [
      "native-excel"
    ],
    "OF-06": [
      "native-excel"
    ],
    "OF-07": [
      "native-excel"
    ],
    "OF-08": [
      "ipc",
      "native-desktop"
    ],
    "OF-09": [
      "local-recovery",
      "nas-smb"
    ],
    "OF-10": [
      "checksum-signing",
      "upgrade-rollback"
    ]
  }
}
```
