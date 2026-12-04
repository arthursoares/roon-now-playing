# Bundled Roon library reader

`roon-internal-api-0.1.1-c3bdc4c.tgz` is the compiled npm package from
[`roon-api-reverse-engineering@c3bdc4c02bd09a5b2abdbd4a34e672ee6dd337ee`](https://github.com/arthursoares/roon-api-reverse-engineering/tree/c3bdc4c02bd09a5b2abdbd4a34e672ee6dd337ee/roon-internal-api).
It includes the upstream MIT license. SHA-256:
`b162106ee60550239a5ba70710aa80ed9bfb94123d7fd66f8fc8e22d4801d46e`.

To rebuild from a local checkout of the upstream repository:

```sh
upstream=/path/to/roon-api-reverse-engineering
ref=c3bdc4c02bd09a5b2abdbd4a34e672ee6dd337ee
work=$(mktemp -d)
git -C "$upstream" archive "$ref:roon-internal-api" | tar -xf - -C "$work"
git -C "$upstream" show "$ref:LICENSE" > "$work/LICENSE"
npm --prefix "$work" ci --ignore-scripts
npm --prefix "$work" run build
npm pack --ignore-scripts "$work" --pack-destination "$work"
shasum -a 256 "$work"/*.tgz
```

When updating, record the new pin and checksum, update the server dependency and
pnpm lockfile, and test the read-only adapter against a paired Core. Do not copy
captures, local configuration, or `node_modules` into this directory.
