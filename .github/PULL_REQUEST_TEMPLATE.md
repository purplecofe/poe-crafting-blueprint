## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue

<!-- Fixes # -->

## Checklist

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run build` succeeds
- [ ] Did not manually edit `public/data/poe2-weapons.json` (if data changed, updated `scripts/sync-repoe-weapons.mjs`)
- [ ] If crafting rules changed, updated both the solver and `src/solver/monteCarlo.ts` (plus regression tests if applicable)
- [ ] User-facing UI text is in both `src/i18n/zh.ts` (Taiwan-server terms) and `src/i18n/en.ts` (English client terms); code/comments are in English
