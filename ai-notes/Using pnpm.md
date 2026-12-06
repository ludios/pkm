Use pnpm 11. If `pnpm --version` fails or doesn't print 11.x, use `/run/current-system/sw/bin/pnpm` (the NixOS pnpm) or `nix shell nixpkgs#pnpm_11`.

Don't let a `package.json` pin a pnpm version. Since 11.25.0, `pnpm init` pins the latest pnpm (now 12.x) in both `packageManager` and `devEngines.packageManager`; every later pnpm command in that directory, even one started from pnpm 11, then runs a downloaded pnpm, which fails to start on NixOS. Run `pnpm init --no-init-package-manager` or write the file by hand. If a `package.json` already has the pin, delete both fields.

Both `pnpm-workspace.yaml` files (the root's and pglite-eval's) set `minimumReleaseAgeStrict`, so when pnpm would install a version published less than a day ago, even for a transitive dependency, it fails instead (or asks, if stdin is a terminal and CI is unset). Ask the user before adding such a version to `minimumReleaseAgeExclude`, and remove the entry once the version is a day old.
