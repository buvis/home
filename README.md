# Bob's Universal and Very Intelligent System

This repository contains more than my dotfiles, so I don't stick to the convention, and I'm not naming it "dotfiles".

Feel free to reuse anything, but proceed with caution.

If you find something I could be doing a better way, please drop me an email at <tomas@buvis.net>.
I always appreciate any opportunity to learn. Thank you!

## Install

### macOS, WSL, and potentially any Linux distro

```sh
curl -fsSL https://tinyurl.com/install-buvis | sh
```

### Windows

```powershell
irm https://tinyurl.com/install-ps-buvis | iex
```

## Documentation

For prerequisites, post-install steps, operations, and the full catalogue of managed configurations, see [docs.buvis.net/home](https://docs.buvis.net/home/).

## Host-specific agent settings

Before pulling the host-link migration, upgrade `dot` to a release that supports `host-link-seeds`. It preserves existing settings and seeds missing Copilot settings and Moshi hooks.

Existing local Moshi hooks are not changed. If they contain another user's home path, update them using `.config/buvis/seeds/copilot-moshi-hooks.json` as a reference. Kiro MCP and permission files are host-specific and are not seeded.
