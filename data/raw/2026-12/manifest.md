# Cycle 2026-12 raw exports

Six clashspot.net exports, one members file and one war-statistics file
per clan. Consumed by `build_cycle.py --cycle 2026-12` to produce
`frosted_cwl_members.csv` (112 players). Recorded at build time so the export that
produced a roster is never in doubt.

```
  clan  pull_date earliest_war  attack_ceiling  players
  Cake 2026-11-29   2026-08-02            67.0       42
  Fire 2026-11-29   2026-08-13            93.8       43
Flakes 2026-11-30   2026-08-01            61.0       76
```

`pull_date` is the most recent war anyone fought and doubles as the
cycle's reference date for idle-day and tier calculations.
