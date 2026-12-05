# CunLian (寸链) ASME Benchmark Scoreboard

- **Generated**: `2026-12-05T13:04:31.465Z`
- **Git SHA**: `930f628`
- **Standards**: ASME Y14.5-2018 / ASME Y14.3 / ASME Y14.2
- **Overall**: **4/4 PASS** (334.19 ms)

| Benchmark Dimension | Status | Duration | Key Metrics |
| :--- | :---: | :---: | :--- |
| 1. NIST MBE PMI (ASME Y14.5 / Y14.3) | **PASS** | 172.62 ms | `calibrationStepParseRatePct=100`, `cachedNistStepCount=0`, `cachedNistStepParsed=0`, `asmeDxfConformancePct=100`, `optimizedCpk=1.33` |
| 2. CADGenBench (2D Third-Angle <-> 3D STEP) | **PASS** | 32.55 ms | `sampleCount=3`, `geometricValidityPct=100`, `editRoundTripFidelityPct=100`, `cadScore=100` |
| 3. Fusion 360 Gallery Assembly (3D Multi-Part & Mates) | **PASS** | 29.88 ms | `multiPartStepParsePct=100`, `solidCount=3`, `interferencePairsEvaluated=3`, `thermalWorstCaseCpk=1.7002`, `paretoFrontierCount=2` |
| 4. MechVQA (ASME Blueprint Extraction & Zero-Hallucination) | **PASS** | 16.57 ms | `extractedCandidateCount=3`, `fieldRecallPct=100`, `hallucinatedOnBlankSheet=0`, `zeroHallucinationPct=100` |
