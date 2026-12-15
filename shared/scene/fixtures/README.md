# Scene fixtures

- `valid/*.json`: full scenes that must validate.
- `invalid/*.json`: `{ "base": "valid/<fixture>.json", "patch": [RFC 6902 ops], "expectedPath": "<JSON pointer>" }`.
  The patched base must fail validation.

## `expectedPath` rule (copy it in pydantic and zod tests)

- Set `expectedPath` to the **most specific** path of the offending value
  (`/plan/calibration/areaM2`, `/levels/0/walls/0/colour`, `/levels/0/heightProv/confidence`),
  even when a validator reports the error on a parent (`required`, `confidence: false`, `anyOf`).
- A test passes if **any** reported error has a path that is an ancestor or a descendant of
  `expectedPath`, compared by whole segments (not by string prefix).
- The root path (`""`, an error on the whole document) only counts when `expectedPath` is itself `""`;
  otherwise it would match every fixture.
- Each fixture breaks one rule only; the unpatched base must be valid.
