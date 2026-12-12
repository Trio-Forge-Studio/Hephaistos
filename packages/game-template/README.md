# Game instructions and skills

Hephaistos owns this original pack. Its workflows follow the game starter and the [spec](../../docs/spec.md#game-template) and [playtest evidence](../../docs/lessons.md#the-playtest-verdict). The topics follow the engineering and Roblox skills in Tristack 0.6.0. The pack contains no upstream plugin files and requires no plugin installation.

The heading in `template/AGENTS.md` pins the pack version. Claude imports that file through `CLAUDE.md`. Edit the skills under `template/.agents/skills` and mirror them as ordinary files for Claude. From this directory run

```sh
bun -e "require('node:fs').cpSync('template/.agents/skills', 'template/.claude/skills', { recursive: true })"
bun verify.mjs
```

Remove retired skills from both trees. Bump the pack version with instruction or skill changes and commit both trees. New games inherit the pack in their initial commit. Existing games keep their copy until the user requests an update.
