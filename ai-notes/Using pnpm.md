The user prefers pnpm 11. The system `pnpm` was 11.29.0 on 2026-12-04; if `pnpm --version` says 12, use `nix shell nixpkgs#pnpm_11`.

Edit `package.json` by hand instead of running `pnpm init`: pnpm 12's `pnpm init` added a `packageManager`/`devEngines` pin, and the pnpm that the pin downloads can't run on NixOS.

pnpm 11's `minimumReleaseAge` (1 day) skips versions published less than a day ago. Asking for such a version explicitly makes pnpm add it to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. The user said that bypassing the age check is fine (2026-10-27, for a PGlite release with a fix we wanted), but tell the user when you do it.
